"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { asApiError, type ApiError } from "./api/errors";

const DEFAULT_INTERVAL_MS = 5000;

interface PollState<T> {
  key: string;
  data: T | null;
  error: ApiError | null;
}

/**
 * The one polling hook. Fetches on mount, then every 5 s, so changes made elsewhere show up.
 *
 * - Stale answers are dropped: every request carries a sequence number, and only the
 *   newest one may write. A mutation result put on screen with setData also outranks
 *   any poll still in flight.
 * - A hidden tab does not poll (it still loads once). When it is shown again it refetches at once.
 * - A failed poll keeps the data already on screen and reports the error beside it.
 *
 * `key` identifies the resource; changing it restarts polling with a clean state.
 */
export function usePolling<T>(key: string, fetcher: () => Promise<T>, intervalMs = DEFAULT_INTERVAL_MS) {
  const [state, setState] = useState<PollState<T>>({ key, data: null, error: null });
  const fetcherRef = useRef(fetcher);
  useEffect(() => {
    fetcherRef.current = fetcher;
  });
  // The number of the newest request. An answer whose number is older is stale.
  const latest = useRef(0);

  const refresh = useCallback(async () => {
    const mine = ++latest.current;
    try {
      const data = await fetcherRef.current();
      if (mine === latest.current) setState({ key, data, error: null });
    } catch (e) {
      const error = asApiError(e);
      if (mine === latest.current) setState((prev) => ({ key, data: prev.key === key ? prev.data : null, error }));
    }
  }, [key]);

  useEffect(() => {
    let timer: ReturnType<typeof setInterval> | null = null;
    const start = () => {
      if (timer === null) timer = setInterval(() => void refresh(), intervalMs);
    };
    const stop = () => {
      if (timer === null) return;
      clearInterval(timer);
      timer = null;
    };
    const onVisibility = () => {
      if (document.hidden) return stop();
      void refresh();
      start();
    };
    // The mock keeps its state in localStorage: react at once to other tabs.
    const onStorage = () => {
      if (!document.hidden) void refresh();
    };
    // The first load happens even in a background tab, so the page is ready when it is shown.
    void refresh();
    if (!document.hidden) start();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("storage", onStorage);
    const requests = latest;
    return () => {
      stop();
      // Whatever is still in flight belongs to the old key: drop it.
      requests.current++;
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("storage", onStorage);
    };
  }, [refresh, intervalMs]);

  const fresh = state.key === key;
  return {
    data: fresh ? state.data : null,
    error: fresh ? state.error : null,
    loading: !fresh || (state.data === null && state.error === null),
    refresh,
    /** Put a response from a mutation on screen. Polls still in flight are dropped as stale. */
    setData: (data: T) => {
      latest.current++;
      setState({ key, data, error: null });
    },
  };
}
