import { createContext, useCallback, useContext, useEffect, useRef, useState } from "react";
import { api } from "./api";

export const BrandContext = createContext<{ brand: string; setBrand: (b: string) => void }>({ brand: "", setBrand: () => {} });
export const useBrand = () => useContext(BrandContext).brand;

/** Minimal data hook: load, reload, and optional polling (live counters). */
export function useApi<T>(path: string | null, opts: { pollMs?: number } = {}) {
  const [data, setData] = useState<T | undefined>();
  const [error, setError] = useState<Error | undefined>();
  const [loading, setLoading] = useState(true);
  const current = useRef(path);
  current.current = path;

  const reload = useCallback(async () => {
    if (!path) return;
    try {
      const d = await api<T>(path);
      if (current.current === path) {
        setData(d);
        setError(undefined);
      }
    } catch (e) {
      if (current.current === path) setError(e as Error);
    } finally {
      if (current.current === path) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    setLoading(true);
    void reload();
    if (!opts.pollMs) return;
    const t = setInterval(() => void reload(), opts.pollMs);
    return () => clearInterval(t);
  }, [reload, opts.pollMs]);

  return { data, error, loading, reload, setData };
}

export function useToast() {
  const [message, setMessage] = useState<string | null>(null);
  useEffect(() => {
    if (!message) return;
    const t = setTimeout(() => setMessage(null), 3200);
    return () => clearTimeout(t);
  }, [message]);
  return { message, show: setMessage };
}
