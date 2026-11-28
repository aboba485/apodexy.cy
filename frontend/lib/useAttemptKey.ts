import { useCallback, useRef } from "react";

/**
 * Idempotency keys for money actions: one key per attempt. Retrying the same request
 * (same signature) reuses its key, so the backend answers with the first result and
 * never pays twice; a changed request gets a new key.
 */
export function useAttemptKey(): (signature: string) => string {
  const last = useRef<{ signature: string; key: string } | null>(null);
  return useCallback((signature: string) => {
    if (last.current?.signature !== signature) last.current = { signature, key: crypto.randomUUID() };
    return last.current.key;
  }, []);
}
