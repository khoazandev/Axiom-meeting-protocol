'use client';

import { useCallback, useEffect, useState } from 'react';
import { getErrorMessage } from '@/lib/errors';

export interface AsyncData<T> {
  data: T | null;
  loading: boolean;
  error: string | null;
  reload: () => void;
}

interface Settled<T> {
  key: string;
  data: T | null;
  error: string | null;
}

/** Fetches data, ignoring stale responses after unmount or dependency change. */
export function useAsyncData<T>(fetcher: (() => Promise<T>) | null, deps: unknown[]): AsyncData<T> {
  const [settled, setSettled] = useState<Settled<T> | null>(null);
  const [nonce, setNonce] = useState(0);
  const key = `${JSON.stringify(deps)}#${nonce}`;
  const enabled = fetcher !== null;

  useEffect(() => {
    if (!fetcher) return;
    let cancelled = false;
    fetcher()
      .then((res) => {
        if (!cancelled) setSettled({ key, data: res, error: null });
      })
      .catch((err: unknown) => {
        if (!cancelled)
          setSettled({
            key,
            data: null,
            error: getErrorMessage(err, 'Không thể tải dữ liệu biểu đồ.'),
          });
      });
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, enabled]);

  const reload = useCallback(() => setNonce((n) => n + 1), []);
  const current = settled && settled.key === key ? settled : null;
  return {
    data: current?.data ?? null,
    loading: enabled && current === null,
    error: current?.error ?? null,
    reload,
  };
}
