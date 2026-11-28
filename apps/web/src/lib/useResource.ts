import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { useAuth } from './auth.js';
import { ApiError, errorMessage } from './api.js';

export function useResource<T>(path: string | null, schema: z.ZodType<T>) {
  const { client } = useAuth();
  const [revision, setRevision] = useState(0);
  const [result, setResult] = useState<{ key: string | null; revision: number; data: T | null; error: string; denied: boolean }>({
    key: null, revision: -1, data: null, error: '', denied: false
  });
  useEffect(() => {
    if (!path) return;
    let current = true;
    client.request(path).then(raw => {
      const data = schema.parse(raw);
      if (current) setResult({ key: path, revision, data, error: '', denied: false });
    }).catch(error => {
      if (current) setResult({ key: path, revision, data: null, error: errorMessage(error),
        denied: error instanceof ApiError && [403,404].includes(error.status) });
    });
    return () => { current = false; };
  }, [client, path, revision, schema]);
  const matches = result.key === path && result.revision === revision;
  return { data: matches ? result.data : null, error: matches ? result.error : '', denied: matches && result.denied,
    loading: !!path && !matches, refresh: () => { setRevision(value => value + 1); } };
}
