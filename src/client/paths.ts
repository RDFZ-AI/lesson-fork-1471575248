const builtBase = import.meta.env.BASE_URL.replace(/\/$/, "");
const teacherMount = location.pathname.match(/^(\/lesson-app\/[^/]+\/_teacher\/[^/]+)(?:\/|$)/);
export const basePath = teacherMount ? teacherMount[1] : builtBase;
export function appUrl(value: string) {
  if (value.startsWith("/uploads/") && basePath.startsWith("/lesson-app/")) value = "/api" + value;
  return value.startsWith("/") && !value.startsWith("//") ? basePath + value : value;
}
