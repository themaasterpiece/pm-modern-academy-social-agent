import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "./api";

/** Loads a GET endpoint; `reload()` refetches. `url = null` skips loading. */
export function useApi<T = any>(url: string | null, opts: { refreshMs?: number } = {}) {
  const [data, setData] = useState<T | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(!!url);
  const seq = useRef(0);
  const load = useCallback(async (quiet = false) => {
    if (!url) return;
    const n = ++seq.current;
    if (!quiet) setLoading(true);
    try {
      const d = await api.get<T>(url);
      if (n === seq.current) { setData(d); setError(null); }
    } catch (e) {
      if (n === seq.current) setError((e as Error).message);
    } finally {
      if (n === seq.current) setLoading(false);
    }
  }, [url]);
  useEffect(() => { load(); }, [load]);
  useEffect(() => {
    if (!opts.refreshMs) return;
    const t = setInterval(() => load(true), opts.refreshMs);
    return () => clearInterval(t);
  }, [load, opts.refreshMs]);
  return { data, error, loading, reload: () => load(true), setData };
}

/** Wraps an async action with busy/error state and an optional success toast. */
export function useAction() {
  const [busy, setBusy] = useState(false);
  const run = useCallback(async <R,>(fn: () => Promise<R>, success?: string): Promise<R | undefined> => {
    setBusy(true);
    try {
      const r = await fn();
      if (success) toast(success, "success");
      return r;
    } catch (e) {
      toast((e as Error).message, "error");
      return undefined;
    } finally {
      setBusy(false);
    }
  }, []);
  return { busy, run };
}

export type ToastKind = "success" | "error" | "info";
export function toast(message: string, kind: ToastKind = "info") {
  window.dispatchEvent(new CustomEvent("pmma:toast", { detail: { message, kind } }));
}
