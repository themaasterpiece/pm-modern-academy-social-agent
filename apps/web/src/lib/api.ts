/** Small fetch wrapper. The session lives in an httpOnly cookie; state-changing calls send the CSRF token. */
import { ORG } from "./org";

let csrfToken: string | null = null;
export const setCsrf = (t: string | null) => { csrfToken = t; };

export class ApiError extends Error {
  constructor(public status: number, public code: string, message: string, public details?: unknown) { super(message); }
}

async function request<T>(method: string, url: string, body?: unknown): Promise<T> {
  const headers: Record<string, string> = {};
  let payload: BodyInit | undefined;
  if (body instanceof FormData) payload = body;
  else if (body !== undefined) { headers["content-type"] = "application/json"; payload = JSON.stringify(body); }
  if (method !== "GET" && csrfToken) headers["x-csrf-token"] = csrfToken;
  if (ORG) headers["x-org"] = ORG;
  const res = await fetch(url, { method, headers, body: payload, credentials: "same-origin" });
  const text = await res.text();
  const data = text ? (() => { try { return JSON.parse(text); } catch { return text; } })() : null;
  if (!res.ok) {
    if (res.status === 401 && !url.includes("/auth/")) window.dispatchEvent(new Event("pmma:unauthorised"));
    throw new ApiError(res.status, data?.error ?? "error", data?.message ?? `Request failed (${res.status})`, data?.details);
  }
  return data as T;
}

export const api = {
  get: <T = any>(url: string) => request<T>("GET", url),
  post: <T = any>(url: string, body: unknown = {}) => request<T>("POST", url, body),
  put: <T = any>(url: string, body: unknown = {}) => request<T>("PUT", url, body),
  patch: <T = any>(url: string, body: unknown = {}) => request<T>("PATCH", url, body),
  del: <T = any>(url: string, body?: unknown) => request<T>("DELETE", url, body),
  upload: <T = any>(url: string, form: FormData) => request<T>("POST", url, form),
};

export const qs = (o: Record<string, string | number | boolean | undefined | null>) => {
  const p = new URLSearchParams();
  for (const [k, v] of Object.entries(o)) if (v !== undefined && v !== null && v !== "") p.set(k, String(v));
  const s = p.toString();
  return s ? `?${s}` : "";
};
