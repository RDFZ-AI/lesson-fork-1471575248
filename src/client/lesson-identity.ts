import { appUrl } from './paths';

async function announceIdentity() {
  try {
    const response = await fetch(appUrl('/api/session'), { cache: 'no-store' });
    if (!response.ok) return;
    const data = await response.json();
    if (!data.identity) return;
    window.frameElement?.dispatchEvent(new CustomEvent('rdfz:lesson-identity', {
      detail: data.identity,
    }));
  } catch {
    // 会话读取失败时由原页面的请求错误处理展示连接状态。
  }
}
window.addEventListener('message', event => {
  if (event.source !== window.parent || event.origin !== location.origin) return;
  if (event.data?.type !== 'rdfz:lesson-identity-changed' && event.data !== 'rdfz:lesson-identity-changed') return;
  // 完整重读会话，同时清除上一身份的表单、详情、列表和请求状态。
  location.reload();
});
void announceIdentity();
