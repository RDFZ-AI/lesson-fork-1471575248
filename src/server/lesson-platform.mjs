import express from "express";
import { createServer } from "node:http";
import { once } from "node:events";
import { randomUUID } from "node:crypto";
import { AsyncLocalStorage } from "node:async_hooks";
import runtime from "../../rdfz-runtime/server.cjs";
import { configFromEnv } from "./config.ts";
import { FileStore } from "./storage.ts";
import { createApp, errorHandler } from "./app.ts";
import { createLostMatching } from "./lost-matching/mount.ts";
import { createDefaultReviewer } from "./moderation/review.ts";
import { isApprovedVersion, guestActor, sessionView } from "../shared/identity.ts";

const config = { ...configFromEnv(), production: true, testActors: false, testReviewAllow: false };
const active = new AsyncLocalStorage();
const scopes = new Map();
const pending = new Map();
let stopping = false;
const json = (value, status = 200) => Response.json(value, { status });

function actorFor(context) {
  if (context.teacher) return {
    kind: "admin", userId: context.teacher.userId,
    name: "老师", className: context.teacher.classes.map((row) => row.name).join("、"),
  };
  const student = context.student;
  if (!student || student.kind !== "student") return guestActor();
  return { kind: "student", userId: student.studentId, name: student.name, className: student.className || "" };
}

function modelPart(part) {
  if (part.type !== "image_url") return part;
  const match = String(part.image_url?.url || "").match(/^data:([^;]+);base64,(.+)$/s);
  if (!match) throw Error("模型图片必须使用内嵌数据");
  return { type: "image", image: { data: match[2], mimeType: match[1] } };
}

// 只在当前 HTTP 业务请求内转接模型；作用域调度器不使用此函数。
async function platformFetch(_url, options) {
  const current = active.getStore();
  if (!current) throw Error("模型调用缺少有效请求上下文");
  const input = JSON.parse(String(options.body));
  const signal = options.signal
    ? AbortSignal.any([current.request.signal, options.signal])
    : current.request.signal;
  try {
    const result = await current.runtimeServices.chatCompletion({
      messages: input.messages.map((message) => ({ ...message,
        content: Array.isArray(message.content) ? message.content.map(modelPart) : message.content,
      })),
      maxTokens: input.max_tokens,
      timeoutMs: 45000,
      signal,
    });
    signal.throwIfAborted();
    return json({ choices: [{ message: { content: result.content } }] });
  } catch (error) {
    signal.throwIfAborted();
    throw error;
  }
}

function reviewerFor(cfg) {
  return createDefaultReviewer({ ...cfg, aiKey: "platform-request" }, platformFetch);
}

async function getScope(root) {
  let entry = scopes.get(root);
  if (!entry) {
    entry = { users: 0, closing: false };
    scopes.set(root, entry);
    entry.ready = (async () => {
      const cfg = { ...config, dataDir: root };
      const store = new FileStore(root);
      let matching;
      try {
        await store.acquire();
        matching = await createLostMatching({
          config: cfg, store,
          resolveActor: () => actorFor(active.getStore().context),
          reviewSubmission: (candidate) => reviewerFor(cfg)(candidate),
          isApprovedVersion,
          allowTestActor: false, allowTestModeration: false,
        });
        // 在空请求上下文中启动，定时任务只持有该作用域的存储及原供应商配置。
        active.run(undefined, () => matching.scheduler.start());
        return { cfg, store, matching };
      } catch (error) {
        if (matching) await matching.scheduler.stop().catch(() => {});
        await store.close().catch(() => {});
        if (scopes.get(root) === entry) scopes.delete(root);
        throw error;
      }
    })();
  }
  if (entry.closing) throw Error("数据作用域正在关闭");
  entry.users++;
  try { return { entry, value: await entry.ready }; }
  catch (error) { entry.users--; throw error; }
}

// Express 的上传、sendFile 和错误处理继续使用真实 Node 请求/响应。
// 此回环服务只接受本进程为当前请求生成的一次性键，不接受客户端身份头。
const transport = express();
transport.use((req, res, next) => {
  const key = req.get("x-shiguang-request");
  const current = pending.get(key);
  if (!current) { res.sendStatus(403); return; }
  pending.delete(key);
  active.run(current, () => {
    const actor = actorFor(current.context);
    const { cfg, store, matching } = current.scope;
    const app = express();
    app.use(express.json({ limit: "2mb" }));
    matching.mountRoutes(app);
    const review = reviewerFor(cfg);
    app.use(createApp({ ...cfg, aiKey: "platform-request" }, store, platformFetch, {
      resolveActor: () => actor,
      reviewSubmission: (candidate) => review({
        kind: candidate.kind, revision: candidate.revision,
        textFields: candidate.texts,
        imageRef: candidate.images.find((name) => name.startsWith("staging_")),
      }),
      lookupStudent: async (userId) => {
        if (!current.context.teacher) return { status: "unavailable" };
        try { return await current.runtimeServices.lookupStudent(userId); }
        catch { return { status: "unavailable" }; }
      },
    }));
    app.use(errorHandler);
    app(req, res, next);
  });
});
const server = createServer(transport);
server.listen({ host: "127.0.0.1", port: 0 });
await once(server, "listening");
const address = server.address();
const localOrigin = `http://127.0.0.1:${address.port}`;

runtime.startLessonApplication(async (current) => {
  const route = "/" + current.pathSegments.join("/");
  if (route === "/api/health") return json({ ok: !stopping }, stopping ? 503 : 200);
  if (route === "/api/session") {
    const actor = actorFor(current.context);
    return json({ session: {
      ...sessionView(actor, null, "none"),
      provenance: actor.kind === "guest" ? "none" : "platform",
      platformLogin: "ready",
    } });
  }
  if (stopping) return json({ error: "服务正在关闭" }, 503);
  if ((!current.context.student && !current.context.teacher) || !current.context.dataScope)
    return json({ error: "请先使用学校平台登录" }, 401);
  const { entry, value } = await getScope(current.context.dataScope.dataRoot);
  const key = randomUUID();
  pending.set(key, { ...current, scope: value });
  try {
    const url = new URL(current.request.url);
    // 历史记录仍保存 /uploads 地址；托管读图统一经鉴权 API。
    const target = route.startsWith("/api/uploads/") ? route.slice(4) : route;
    const headers = new Headers(current.request.headers);
    headers.delete("host");
    headers.delete("content-length");
    headers.set("x-shiguang-request", key);
    const init = {
      method: current.request.method, headers, signal: current.request.signal,
      redirect: "manual",
    };
    if (!["GET", "HEAD"].includes(init.method)) {
      init.body = current.request.body;
      init.duplex = "half";
    }
    const response = await fetch(localOrigin + target + url.search, init);
    // 消费完响应后才释放当前请求引用，避免关闭时提前释放文件锁。
    const body = await response.arrayBuffer();
    const outputHeaders = new Headers(response.headers);
    outputHeaders.delete("transfer-encoding");
    outputHeaders.delete("connection");
    outputHeaders.delete("content-length");
    return new Response(current.request.method === "HEAD" ? null : body, {
      status: response.status, headers: outputHeaders,
    });
  } finally {
    pending.delete(key);
    entry.users--;
  }
});

// SDK 先停止接收宿主请求；本监听器同步关闭内部传输并排空各作用域。
// 保留一个引用直到锁和后台任务完成，避免 SDK 的退出回调提前结束进程。
process.prependListener("SIGTERM", () => {
  stopping = true;
  const originalExit = process.exit;
  process.exit = () => undefined;
  server.close(async () => {
    try {
      for (const entry of scopes.values()) entry.closing = true;
      for (const entry of scopes.values()) {
        const scope = await entry.ready.catch(() => null);
        if (scope) {
          await scope.matching.scheduler.stop();
          await scope.store.close();
        }
      }
      originalExit.call(process, 0);
    } catch { originalExit.call(process, 1); }
  });
});
