const configuredBase = import.meta.env.BASE_URL.replace(/\/$/, '');
const teacherMount = location.pathname.match(/^(.*\/\_teacher\/[^/]+)(?:\/|$)/);
export const basePath = teacherMount ? teacherMount[1] : configuredBase;
export function appUrl(value: string) {
  if (!value.startsWith('/') || value.startsWith('//')) return value;
  // SDK 不将静态路径交给业务处理器，私有图片统一走鉴权 API。
  const relative = value.startsWith('/uploads/')
    ? '/api/private-uploads/' + value.slice('/uploads/'.length)
    : value;
  return basePath + relative;
}
