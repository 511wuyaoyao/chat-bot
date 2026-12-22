// 从项目服务同步界面偏好；只有普通网页可以迁移旧本地值，保存时仅提交改动字段。
import { useEffect, useRef, useState } from "react";
import type { Dispatch, SetStateAction } from "react";
import type { FrontendPreferenceSnapshot } from "../contracts/output";

export function useSharedPreferences<T extends object>(initial: () => T, normalize: (values: Partial<T>) => T) {
  const [values, setValues] = useState(initial);
  const [error, setError] = useState<"failed" | "migration" | null>(null);
  const current = useRef(values);
  const pending = useRef<Partial<T>>({});
  const update: Dispatch<SetStateAction<T>> = next => {
    const resolved = typeof next === "function" ? (next as (previous: T) => T)(current.current) : next;
    for (const key of Object.keys(resolved) as (keyof T)[]) {
      if (JSON.stringify(resolved[key]) !== JSON.stringify(current.current[key])) pending.current[key] = resolved[key];
    }
    current.current = resolved;
    setValues(resolved);
  };
  useEffect(() => {
    let stopped = false, busy = false, ready = false, lastRead = 0;
    const url = "/frontend/preferences";
    const request = async (patch?: Partial<T>, initialize = false) => {
      const response = await fetch(url, patch ? {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ values: patch, initialize }),
      } : { cache: "no-store" });
      if (!response.ok) throw new Error(String(response.status));
      const snapshot = await response.json() as FrontendPreferenceSnapshot;
      return { values: snapshot.values as Partial<T> | null };
    };
    const tick = async () => {
      if (busy || stopped) return;
      const dirty = Object.keys(pending.current).length > 0;
      if (ready && !dirty && Date.now() - lastRead < 3000) return;
      busy = true;
      let saving: Partial<T> = {};
      try {
        let response;
        if (ready && dirty) {
          saving = pending.current;
          pending.current = {};
          response = await request(saving);
        } else {
          response = await request();
          if (!response.values && !(window as Window & { chrome?: { webview?: unknown } }).chrome?.webview) {
            response = await request(current.current, true);
          }
        }
        if (stopped) return;
        lastRead = Date.now();
        ready = response.values !== null;
        setError(ready ? null : "migration");
        if (response.values) {
          const next = normalize({ ...response.values, ...pending.current });
          if (JSON.stringify(next) !== JSON.stringify(current.current)) {
            current.current = next;
            setValues(next);
          }
        }
      } catch {
        pending.current = { ...saving, ...pending.current };
        if (!stopped) setError("failed");
      } finally { busy = false; }
    };
    void tick();
    const timer = window.setInterval(() => { void tick(); }, 500);
    const refresh = () => { lastRead = 0; void tick(); };
    window.addEventListener("focus", refresh);
    return () => { stopped = true; clearInterval(timer); window.removeEventListener("focus", refresh); };
  }, [normalize]);
  return [values, update, error] as const;
}
