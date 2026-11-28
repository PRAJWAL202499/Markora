import { useEffect, useState } from 'react';
import { readHealth, type HealthResult } from './health.js';

export type HealthSnapshot = { api: HealthResult; database: HealthResult; pending: boolean; checkedAt: Date | null };
const initial: HealthSnapshot = { api: { status: 'loading' }, database: { status: 'loading' }, pending: true, checkedAt: null };

export function useHealth() {
  const [snapshot, setSnapshot] = useState<HealthSnapshot>(initial);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;
    const timeout = setTimeout(() => controller.abort(), 5000);
    void Promise.all([
      readHealth('/health/live', controller.signal),
      readHealth('/health/ready', controller.signal)
    ]).then(([api, database]) => {
      if (!cancelled) setSnapshot({ api, database, pending: false, checkedAt: new Date() });
      clearTimeout(timeout);
    });
    return () => { cancelled = true; clearTimeout(timeout); controller.abort(); };
  }, [revision]);
  function refresh() { setSnapshot(initial); setRevision(value => value + 1); }
  return { ...snapshot, refresh };
}
