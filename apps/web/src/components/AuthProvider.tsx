import { useEffect, useMemo, useSyncExternalStore, type ReactNode } from 'react';
import { BrowserApi, browserApi } from '../lib/api.js';
import { AuthContext } from '../lib/auth.js';

export function AuthProvider({ children, client = browserApi }: { children: ReactNode; client?: BrowserApi | undefined }) {
  const state = useSyncExternalStore(client.subscribe, client.snapshot, client.snapshot);
  const value = useMemo(() => ({ client, state }), [client, state]);
  useEffect(() => { void client.restore(); }, [client]);
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}
