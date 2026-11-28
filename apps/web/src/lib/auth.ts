import { createContext, useContext } from 'react';
import { type AuthState, type BrowserApi } from './api.js';
export const AuthContext = createContext<{ client: BrowserApi; state: AuthState } | null>(null);
export function useAuth() {
  const value = useContext(AuthContext);
  if (!value) throw new Error('Missing Markora session provider');
  return value;
}
