import { useEffect, useState } from 'react';
import { api, ApiError, type Me } from '../lib';

/** Loads `path` for the signed-in actor; reload() fetches again. */
export function useApi<T>(me: Me, path: string | null) {
  const [data, setData] = useState<T | null>(null),
    [error, setError] = useState<ApiError | null>(null),
    [revision, setRevision] = useState(0);
  useEffect(() => {
    if (!path) return;
    const abort = new AbortController();
    setError(null);
    api<T>(path, me, 'GET', undefined, abort.signal)
      .then(setData)
      .catch((e) => {
        if (!abort.signal.aborted) setError(e instanceof ApiError ? e : new ApiError(0, String(e)));
      });
    return () => abort.abort();
  }, [path, me.userId, me.tenantId, revision]);
  return { data, setData, error, setError, reload: () => setRevision((n) => n + 1) };
}
