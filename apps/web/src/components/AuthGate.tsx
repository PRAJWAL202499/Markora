import { Navigate, Outlet, useLocation, Link } from 'react-router-dom';
import { useAuth } from '../lib/auth.js';
import { Loading } from './Feedback.js';
export function AuthGate({ superOnly = false, bootstrap = false }: { superOnly?: boolean; bootstrap?: boolean }) {
  const { client, state } = useAuth(), location = useLocation();
  if (state.phase === 'checking') return <Loading text="Checking your Markora session…" />;
  if (state.phase === 'unavailable') return <main className="auth-page"><section className="auth-card"><span className="wordmark">Markora</span><h1>Connection unavailable</h1><p role="alert">{state.message}</p><button className="button button-solid" onClick={() => { void client.restore(); }}>Try again</button></section></main>;
  if (state.phase !== 'authenticated') return <Navigate to="/admin/login" state={{ from: location.pathname }} replace />;
  if (!bootstrap && state.scope !== 'FULL') return <Navigate to="/admin/mfa" replace />;
  if (superOnly && state.user?.role !== 'SUPER_ADMIN') return <main className="auth-page"><section className="auth-card"><h1>Permission denied</h1><p>This page requires super administrator access.</p><Link className="text-link" to="/admin">Return to your workspace</Link></section></main>;
  return <Outlet />;
}
