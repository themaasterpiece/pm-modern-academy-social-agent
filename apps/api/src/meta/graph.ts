import { env } from "../config/env.js";

export class MetaError extends Error {
  constructor(
    message: string,
    public httpStatus: number,
    public code?: number,
    public subcode?: number,
    public type?: string,
    public fbtraceId?: string,
  ) {
    super(message);
  }
  /** Transient = safe to retry later with backoff. */
  get transient(): boolean {
    if (this.httpStatus >= 500 || this.httpStatus === 0 || this.httpStatus === 429) return true;
    if (this.code && [1, 2, 4, 17, 32, 341, 368, 613, 80001, 80002, 80004, 80005, 80006].includes(this.code)) return true;
    if (this.code === 9007 || this.subcode === 2207027 || this.subcode === 2207001 || this.subcode === 2207003 || this.subcode === 2207020 || this.subcode === 2207032) return true; // media not ready / server / fetch timeout
    return false;
  }
  get tokenProblem(): boolean {
    return this.code === 190 || this.code === 102 || this.code === 463 || this.code === 467;
  }
  get permissionProblem(): boolean {
    return this.code === 10 || this.code === 200 || (this.code !== undefined && this.code >= 200 && this.code <= 299);
  }
}

export function graphBase(): string {
  if (env.META_MODE === "sandbox") return `${(env.META_SANDBOX_URL ?? `http://127.0.0.1:${env.PORT}/__sandbox`).replace(/\/$/, "")}/graph/${env.META_GRAPH_VERSION}`;
  return `https://graph.facebook.com/${env.META_GRAPH_VERSION}`;
}

export function ruploadBase(): string {
  if (env.META_MODE === "sandbox") return `${(env.META_SANDBOX_URL ?? `http://127.0.0.1:${env.PORT}/__sandbox`).replace(/\/$/, "")}/rupload/video-upload/${env.META_GRAPH_VERSION}`;
  return `https://rupload.facebook.com/video-upload/${env.META_GRAPH_VERSION}`;
}

export function dialogBase(): string {
  if (env.META_MODE === "sandbox") return `${env.PUBLIC_BASE_URL.replace(/\/$/, "")}/__sandbox/dialog/oauth`;
  return `https://www.facebook.com/${env.META_GRAPH_VERSION}/dialog/oauth`;
}

type Params = Record<string, string | number | boolean | undefined | null>;

async function parse(res: Response) {
  const text = await res.text();
  let body: unknown;
  try {
    body = text ? JSON.parse(text) : {};
  } catch {
    body = { raw: text.slice(0, 500) };
  }
  const err = (body as { error?: { message?: string; code?: number; error_subcode?: number; type?: string; fbtrace_id?: string; error_user_msg?: string } }).error;
  // rupload.facebook.com reports failures as { debug_info: { type, message, retriable } }
  const dbg = (body as { debug_info?: { message?: string; type?: string } }).debug_info;
  if (!res.ok || err) {
    throw new MetaError(err?.error_user_msg || err?.message || (dbg?.message ? `${dbg.type ?? "Upload"}: ${dbg.message}` : `HTTP ${res.status}`), res.status, err?.code, err?.error_subcode, err?.type, err?.fbtrace_id);
  }
  return body;
}

async function call(method: "GET" | "POST" | "DELETE", url: string, params: Params, headers: Record<string, string> = {}) {
  const usp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null) usp.set(k, String(v));
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 90_000);
  try {
    const res =
      method === "GET"
        ? await fetch(`${url}?${usp}`, { signal: ctrl.signal, headers })
        : await fetch(url, { method, body: usp, signal: ctrl.signal, headers: { "content-type": "application/x-www-form-urlencoded", ...headers } });
    return await parse(res);
  } catch (err) {
    if (err instanceof MetaError) throw err;
    throw new MetaError(`Network error: ${(err as Error).message}`, 0);
  } finally {
    clearTimeout(timer);
  }
}

export const graph = {
  get: <T = Record<string, unknown>>(path: string, params: Params = {}) => call("GET", `${graphBase()}/${path.replace(/^\//, "")}`, params) as Promise<T>,
  post: <T = Record<string, unknown>>(path: string, params: Params = {}) => call("POST", `${graphBase()}/${path.replace(/^\//, "")}`, params) as Promise<T>,
  raw: call,
  /** Upload a whole file's bytes to a resumable-upload URL (rupload). Meta never has to fetch our server. */
  async uploadBytes(url: string, bytes: Buffer, token: string) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 600_000);
    try {
      const res = await fetch(url, {
        method: "POST",
        body: new Uint8Array(bytes),
        signal: ctrl.signal,
        headers: { Authorization: `OAuth ${token}`, offset: "0", file_size: String(bytes.length), "content-type": "application/octet-stream" },
      });
      return await parse(res);
    } catch (err) {
      if (err instanceof MetaError) throw err;
      throw new MetaError(`Network error: ${(err as Error).message}`, 0);
    } finally {
      clearTimeout(timer);
    }
  },
};
