import { useEffect, useState } from "react";

export function useCustomerResource<T>(key: string | null, read: (signal: AbortSignal) => Promise<T>, delay = 0, refresh = 0) {
  const [result, setResult] = useState<{ key: string; value?: T; failed?: boolean }>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (key === null) return;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      read(AbortSignal.any([controller.signal, AbortSignal.timeout(10_000)])).then((value) => {
        if (!controller.signal.aborted) setResult({ key, value });
      }).catch(() => {
        if (!controller.signal.aborted) setResult((previous) => ({
          key, value: previous?.key === key ? previous.value : undefined, failed: true,
        }));
      });
    }, delay);
    return () => { controller.abort(); window.clearTimeout(timer); };
  }, [key, read, delay, attempt, refresh]);
  const current = key !== null && result?.key === key ? result : undefined;
  return { data: current?.value, previous: result?.value, failed: Boolean(current?.failed), retry: () => setAttempt((value) => value + 1) };
}
