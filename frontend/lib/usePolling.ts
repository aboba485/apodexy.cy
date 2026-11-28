"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const DEFAULT_INTERVAL_MS = 5000;

interface PollState<T> {
  key: string;
  data: T | null;
  error: string | null;
}

/**
 * Fetch on mount, then refetch every 5 s so changes made in another tab show up.
 * `key` identifies the resource; changing it restarts polling with a clean state.
 */
export function usePolling<T>(key: string, fetcher: () => Promise<T>, intervalMs = DEFAULT_INTERVAL_MS) {
  const [state, setState] = useState<PollState<T>>({ key, data: null, error: null });
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });

  const refresh = useCallback(async () => {
    try {
      const data = await fetcherRef.current();
      setState({ key, data, error: null });
    } catch (e) {
      const error = e instanceof Error ? e.message : "Something went wrong";
      setState((prev) => ({ key, data: prev.key === key ? prev.data : null, error }));
    }
  }, [key]);

  useEffect(() => {
    let alive = true;
    const run = () => {
      if (alive) void refresh();
    };
    run();
    const timer = setInterval(run, intervalMs);
    // The mock keeps its state in localStorage: react at once to other tabs.
    window.addEventListener("storage", run);
    return () => {
      alive = false;
      clearInterval(timer);
      window.removeEventListener("storage", run);
    };
  }, [refresh, intervalMs]);

  const fresh = state.key === key;
  return {
    data: fresh ? state.data : null,
    error: fresh ? state.error : null,
    loading: !fresh || (state.data === null && state.error === null),
    refresh,
    /** Put a response from a mutation on screen without waiting for the next poll. */
    setData: (data: T) => setState({ key, data, error: null }),
  };
}
