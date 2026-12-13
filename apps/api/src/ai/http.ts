import { ProviderError } from "./types.js";

/** fetch with timeout; maps HTTP errors to ProviderError (429/5xx retryable, other 4xx permanent). */
export async function httpJson<T = unknown>(provider: string, url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<T> {
  const res = await httpRaw(provider, url, init);
  return (await res.json()) as T;
}

export async function httpRaw(provider: string, url: string, init: RequestInit & { timeoutMs?: number } = {}): Promise<Response> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), init.timeoutMs ?? 120_000);
  try {
    const res = await fetch(url, { ...init, signal: ctrl.signal });
    if (!res.ok) {
      const body = (await res.text().catch(() => "")).slice(0, 500);
      const retryable = res.status === 429 || res.status >= 500;
      throw new ProviderError(provider, `HTTP ${res.status}: ${body}`, retryable, res.status);
    }
    return res;
  } catch (err) {
    if (err instanceof ProviderError) throw err;
    throw new ProviderError(provider, (err as Error).name === "AbortError" ? "Request timed out" : (err as Error).message, true);
  } finally {
    clearTimeout(timer);
  }
}
