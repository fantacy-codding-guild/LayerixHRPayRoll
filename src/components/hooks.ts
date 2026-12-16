import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "@/lib/client";

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type Any = any;

/** Runs an async action once at a time. A ref (not state) is the lock, so a fast double-click can't fire twice. */
export function useSubmit() {
  const lock = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (fn: () => Promise<void>) => {
    if (lock.current) return;
    lock.current = true;
    setBusy(true);
    try { await fn(); } finally { lock.current = false; setBusy(false); }
  }, []);
  return { run, busy };
}

export function useApi<T = Any>(url: string | null, deps: unknown[] = []) {
  const [data, setData] = useState<T | null>(null);
  const [err, setErr] = useState("");
  const [tick, setTick] = useState(0);
  useEffect(() => {
    if (!url) return;
    let live = true;
    api<T>(url).then((d) => { if (live) { setData(d); setErr(""); } }).catch((e) => live && setErr(e.message));
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [url, tick, ...deps]);
  return { data, err, reload: () => setTick((t) => t + 1), setData };
}

export const useMeta = () => useApi<Any>("/api/meta");
