// @ts-nocheck
import { AsyncLocalStorage } from 'node:async_hooks';
import { createServer } from 'node:http';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import express from 'express';
import { startLessonApplication } from '../../rdfz-runtime/server.cjs';
import { configFromEnv } from './config.js';
import { FileStore } from './storage.js';
import { createApp, errorHandler } from './app.js';
import { createLostMatching } from './lost-matching/mount.js';
import { createDefaultReviewer } from './moderation/review.js';
import { MODERATION_SYSTEM_PROMPT, MODERATION_RULE_VERSION } from './moderation/rules.js';
import { parseReviewModelOutput } from './moderation/parse.js';
import { isApprovedVersion, sessionView } from '../shared/identity.js';

const active = new AsyncLocalStorage();
const scopes = new Map();
const pending = new Map();
let closing = false;

function actor(context) {
  if (context.teacher) return {
    kind: 'admin', userId: context.teacher.userId, name: '老师',
    className: context.teacher.classes?.map(c => c.name).join('、') || '',
  };
  if (context.student) return {
    kind: 'student', userId: context.student.studentId,
    name: context.student.name, className: context.student.className || '',
  };
  return { kind: 'guest' };
}
function currentActor() { return actor(active.getStore().context); }
function json(value, status = 200) {
  return Response.json(value, { status, headers: { 'Cache-Control': 'private, no-store' } });
}
function convertMessages(messages) {
  return messages.map(message => ({ ...message, content: Array.isArray(message.content)
    ? message.content.map(part => {
      if (part.type !== 'image_url') return part;
      const match = /^data:([^;]+);base64,(.+)$/.exec(part.image_url.url);
      if (!match) throw Error('不支持的图片输入');
      return { type: 'image', image: { mimeType: match[1], data: match[2] } };
    }) : message.content }));
}
async function platformFetch(_url, init) {
  const request = active.getStore();
  if (!request) throw Error('模型调用缺少有效请求身份');
  const body = JSON.parse(init.body);
  const result = await request.runtimeServices.chatCompletion({
    messages: convertMessages(body.messages), maxTokens: body.max_tokens,
    timeoutMs: 40000, signal: request.request.signal,
  });
  return Response.json({ choices: [{ message: { content: result.content } }] });
}
function identityReviewer(config) {
  const legacy = createDefaultReviewer(config, platformFetch);
  return async candidate => {
    // 寻物模块使用 publication 格式；原招领入口使用 texts/images 格式。
    if (!candidate.texts) return legacy(candidate);
    try {
      const content = [{ type: 'text', text:
        `规则版本 ${MODERATION_RULE_VERSION}。kind=${candidate.kind} revision=${candidate.revision}\n文字字段：${JSON.stringify(candidate.texts)}` }];
      for (const image of candidate.images || []) {
        let file;
        if (/^\/uploads\/[A-Za-z0-9_.-]+$/.test(image))
          file = path.join(config.dataDir, 'uploads', path.basename(image));
        else if (/^[A-Za-z0-9_.-]+$/.test(image) && !image.includes('..'))
          file = path.join(config.dataDir, 'tmp', image);
        else throw Error('无效审核图片');
        const data = await readFile(file);
        const detected = await (await import('sharp')).default(data).jpeg().toBuffer();
        content.push({ type: 'image', image: { data: detected.toString('base64'), mimeType: 'image/jpeg' } });
      }
      const request = active.getStore();
      const result = await request.runtimeServices.chatCompletion({
        messages: [{ role: 'system', content: MODERATION_SYSTEM_PROMPT }, { role: 'user', content }],
        maxTokens: 500, timeoutMs: 45000, signal: request.request.signal,
      });
      return parseReviewModelOutput(result.content);
    } catch {
      return { status: 'unavailable', issues: [{ field: 'general', message: '审核服务超时或异常，请稍后重试' }] };
    }
  };
}
async function initialize(root) {
  const config = { ...configFromEnv(), production: true, testActors: false,
    testReviewAllow: false, dataDir: root, aiKey: 'platform-request-service' };
  const store = new FileStore(root);
  let matching, server;
  try {
    await store.acquire();
    const reviewer = identityReviewer(config);
    // 调度器只持有作用域及原供应商配置，不持有请求身份或 runtimeServices。
    matching = await createLostMatching({
      config: { ...config, aiKey: process.env.DEEPSEEK_API_KEY?.trim() || '' },
      store, resolveActor: currentActor, reviewSubmission: reviewer,
      isApprovedVersion, allowTestActor: false, allowTestModeration: false,
    });
    const app = express();
    app.use((req, res, next) => {
      const key = String(req.headers['x-shiguang-request'] || '');
      const request = pending.get(key);
      if (!request) return res.sendStatus(403);
      active.run(request, next);
    });
    // 原上传 URL 在内部映射回既有受控读图路由，外部只暴露 /api。
    app.use((req, _res, next) => {
      if (req.url.startsWith('/api/private-uploads/'))
        req.url = req.url.replace('/api/private-uploads/', '/uploads/');
      next();
    });
    matching.mountRoutes(app);
    app.use(createApp(config, store, platformFetch, {
      resolveActor: currentActor, reviewSubmission: reviewer,
      // 官方契约没有跨学生目录查询；保留原有明确的不可用反馈。
      lookupStudent: async () => ({ status: 'unavailable' }), stations: [],
    }));
    app.use(errorHandler);
    server = createServer(app);
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
    matching.scheduler.start();
    return {
      server, origin: 'http://127.0.0.1:' + server.address().port,
      async close() {
        await new Promise(resolve => server.close(resolve));
        await matching.scheduler.stop();
        await store.close();
      },
    };
  } catch (error) {
    server?.close();
    await matching?.scheduler.stop();
    await store.close();
    throw error;
  }
}
function scopeFor(root) {
  if (!scopes.has(root)) {
    const promise = initialize(root).catch(error => {
      scopes.delete(root);
      throw error;
    });
    scopes.set(root, promise);
  }
  return scopes.get(root);
}

if (!process.env.RDFZ_APPLICATION_TOKEN) {
  await import('./index.js');
} else {
  // SDK 以工作目录 public 提供静态文件；发布目录从实际入口定位。
  process.chdir(path.resolve(import.meta.dirname, '..'));
  const originalExit = process.exit.bind(process);
  let exitStarted = false;
  process.exit = code => {
    if (exitStarted) return;
    exitStarted = true;
    closing = true;
    void Promise.allSettled([...scopes.values()].map(async promise => (await promise).close()))
      .then(results => originalExit(results.some(r => r.status === 'rejected') ? 1 : code));
  };
  startLessonApplication(async input => {
    const route = '/' + input.pathSegments.join('/');
    if (route === '/api/health') return json({ ok: true });
    if (route === '/api/session') {
      const session = sessionView(actor(input.context), null, 'none');
      session.provenance = input.context.student || input.context.teacher ? 'platform' : 'none';
      session.platformLogin = 'ready';
      return json({ session, identity: {
        student: input.context.student || null, teacher: input.context.teacher || null,
      } });
    }
    if (!input.context.student && !input.context.teacher)
      return json({ error: '请先通过学校平台登录' }, 401);
    const root = input.context.dataScope?.dataRoot;
    if (!root) return json({ error: '平台尚未提供业务数据作用域' }, 403);
    if (closing) return json({ error: '服务正在关闭' }, 503);
    const scope = await scopeFor(root);
    const key = randomUUID();
    pending.set(key, input);
    try {
      const headers = new Headers(input.request.headers);
      for (const name of ['host', 'content-length', 'connection', 'x-rdfz-application-context', 'x-rdfz-application-token']) headers.delete(name);
      headers.set('x-shiguang-request', key);
      const url = new URL(input.request.url);
      const response = await fetch(scope.origin + route + url.search, {
        method: input.request.method, headers,
        body: ['GET', 'HEAD'].includes(input.request.method) ? undefined : input.request.body,
        duplex: 'half', signal: input.request.signal, redirect: 'manual',
      });
      const resultHeaders = new Headers(response.headers);
      resultHeaders.set('Cache-Control', 'private, no-store');
      resultHeaders.delete('connection');
      resultHeaders.delete('transfer-encoding');
      return new Response(response.body, { status: response.status, headers: resultHeaders });
    } finally { pending.delete(key); }
  });
}
