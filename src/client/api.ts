import { appUrl } from "./paths";
import type { ReviewIssue, ReviewStatus } from "../shared/publication";
export function getPublisherId() { return ""; }
let identityController = new AbortController();
let identityGeneration = 0;
export function clearIdentityRequests() {
  identityGeneration++;
  identityController.abort();
  identityController = new AbortController();
}
export class ApiError extends Error {
  constructor(
    text: string,
    public status: number,
    public issues: ReviewIssue[] = [],
    public reviewStatus?: ReviewStatus,
  ) { super(text); this.name = "ApiError"; }
}
export async function api<T>(url: string, options: RequestInit & { json?: unknown } = {}): Promise<T> {
  const generation = identityGeneration;
  const { json, ...init } = options;
  const signal = AbortSignal.any([identityController.signal, ...(init.signal ? [init.signal] : [])]);
  const headers = new Headers(init.headers);
  if (json !== undefined) headers.set("Content-Type", "application/json");
  let response: Response;
  try {
    response = await fetch(appUrl(url), {
      ...init, signal, headers,
      body: json !== undefined ? JSON.stringify(json) : init.body,
    });
  } catch (err) {
    signal.throwIfAborted();
    throw new Error("连不上服务器，请确认拾光服务已启动", { cause: err });
  }
  const data = (await response.json().catch(() => ({}))) as T & {
    error?: string; status?: ReviewStatus; issues?: ReviewIssue[];
  };
  signal.throwIfAborted();
  if (generation !== identityGeneration) throw new DOMException("身份已变化", "AbortError");
  if (!response.ok) throw new ApiError(
    data.error || `请求失败 (${response.status})`, response.status,
    Array.isArray(data.issues) ? data.issues : [],
    data.status || (response.status === 503 ? "unavailable" : response.status === 422 ? "rejected" : undefined),
  );
  return data;
}
export const message = (err: unknown) => err instanceof Error ? err.message : "操作失败，请稍后重试";
