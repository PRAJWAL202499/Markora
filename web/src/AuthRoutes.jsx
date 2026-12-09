import React, { createContext, startTransition, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { authRequest } from './auth.js';
import { AccountForm } from './Workspace.jsx';
import { RecoveryForm } from './Recovery.jsx';
import { AdminIcon } from './AdminVisuals.jsx';

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [session, setSession] = useState({ status: 'idle' });
  const pending = useRef(null);

  const check = useCallback(async () => {
    if (pending.current) return;
    const controller = new AbortController();
    pending.current = controller;
    setSession({ status: 'checking' });
    try {
      const user = await authRequest('me', {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
      });
      if (!controller.signal.aborted) setSession({ status: 'ready', user });
    } catch (error) {
      if (controller.signal.aborted) return;
      if (error.code === 'PASSWORD_CHANGE_REQUIRED') {
        setSession({ status: 'ready', user: { mustChangePassword: true } });
      } else if (error.status === 401) {
        setSession({ status: 'ready', user: null });
      } else {
        setSession({ status: 'error' });
      }
    } finally {
      if (pending.current === controller) pending.current = null;
    }
  }, []);

  function setUser(user) {
    pending.current?.abort();
    pending.current = null;
    setSession({ status: 'ready', user });
  }

  return <SessionContext.Provider value={{ session, check, setUser }}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}

export function dashboardDestination(user, from) {
  if (user.role === 'EMPLOYEE') return '/employee';
  return typeof from === 'string' && /^\/dashboard(?:[/?#]|$)/.test(from) ? from : '/dashboard/overview';
}

export function RequireSession({ changingPassword = false }) {
  const { session, check } = useSession();
  const { pathname, search, state } = useLocation();
  const from = pathname + search;
  useEffect(() => {
    if (session.status === 'idle') check();
  }, [session.status, check]);

  if (session.status !== 'ready') return <AuthLayout><SessionStatus /></AuthLayout>;
  if (!session.user) return <Navigate to="/login" replace state={{ from }} />;
  if (changingPassword && !session.user.mustChangePassword) {
    return <Navigate to={dashboardDestination(session.user, state?.from)} replace />;
  }
  if (!changingPassword && session.user.mustChangePassword) {
    return <Navigate to="/change-password" replace state={{ from }} />;
  }
  return <Outlet />;
}

export function SessionStatus() {
  const { session, check } = useSession();
  if (session.status === 'error') return <>
    <p className="error" role="alert">Could not check your session. Try again or sign in.</p>
    <div className="auth-actions">
      <button className="text-action" type="button" onClick={check}>Retry</button>
      <Link className="text-action" to="/login">Sign in</Link>
    </div>
  </>;
  return <p role="status">Checking session…</p>;
}

export function AuthLayout({ children }) {
  return <div className="layout">
    <aside className="brand">
      <Link className="wordmark" to="/"><span className="mark" aria-hidden="true" />Markora</Link>
      <p className="brand-footer">Attendance workspace</p>
    </aside>
    <main className="workspace"><div className="content">{children}</div></main>
  </div>;
}

export function LoginPage() {
  const { setUser } = useSession();
  const { state, search } = useLocation();
  const navigate = useNavigate();
  const access = new URLSearchParams(search).get('access');
  return <AuthLayout><LoginForm access={access} notice={state?.notice} onLogin={user => {
    setUser(user);
    if (user.mustChangePassword) {
      navigate('/change-password', { replace: true, state: { from: state?.from } });
    } else {
      navigate(dashboardDestination(user, state?.from), { replace: true });
    }
  }} /></AuthLayout>;
}

function LoginForm({ onLogin, notice, access }) {
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  async function signIn(event) {
    event.preventDefault();
    if (busy) return;

    const fields = new FormData(event.currentTarget);
    const organizationCode = fields.get('organizationCode').trim();
    const username = fields.get('username').trim();
    if (!organizationCode || !username) {
      setError('Enter your organization code and username.');
      return;
    }

    setError('');
    setBusy(true);
    try {
      const login = await authRequest('login', {
        body: { organizationCode, username, password: fields.get('password'), client: 'web' },
        signal: AbortSignal.timeout(15000),
      });
      onLogin({ ...login.user, mustChangePassword: login.mustChangePassword });
    } catch (failure) {
      setError(failure.status ? failure.message : 'Could not reach the sign-in service. Try again.');
    } finally {
      setBusy(false);
    }
  }

  return <>
    <header>
      <h1 id="page-title">Sign in</h1>
      <p>{access === 'outlet' ? 'Use the administrator account assigned to your outlet.'
        : access === 'organization' ? 'Use your organization administrator account.'
        : 'Use your organization account to access Markora.'}</p>
    </header>
    {notice && <p className="notice" role="status">{notice}</p>}
    <form onSubmit={signIn} aria-busy={busy}>
      <div className="field">
        <label htmlFor="organization-code">Organization code</label>
        <input id="organization-code" name="organizationCode" autoCapitalize="none" spellCheck={false} required />
      </div>
      <div className="field">
        <label htmlFor="username">Username</label>
        <input id="username" name="username" autoComplete="username" autoCapitalize="none" spellCheck={false} required />
      </div>
      <div className="field">
        <label htmlFor="password">Password</label>
        <div className="password-field">
          <input id="password" name="password" type={visible ? 'text' : 'password'} autoComplete="current-password" required />
          <button type="button" className="visibility" onClick={() => setVisible(!visible)} aria-controls="password">
            {visible ? 'Hide' : 'Show'}
          </button>
        </div>
      </div>
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}<span aria-hidden="true">→</span></button>
    </form>
    <div className="auth-actions">
      <Link className="text-action" to="/register">Register an organization</Link>
      <Link className="text-action" to="/forgot-password">Forgot password?</Link>
    </div>
    <p className="help">Need your organization code? Contact your administrator.</p>
  </>;
}

export function RegisterPage() {
  const navigate = useNavigate();
  return <AuthLayout>
    <AccountForm mode="register" onDone={({ organizationCode }) => {
      navigate('/login', { replace: true, state: {
        notice: `Organization created. Save your organization code: ${organizationCode}`,
      } });
    }} />
    <Link className="text-action" to="/login">Back to sign in</Link>
  </AuthLayout>;
}

export function PasswordPage() {
  const { session: { user }, setUser } = useSession();
  const { state } = useLocation();
  const navigate = useNavigate();
  const { error, busy, signOut } = useSignOut();
  return <AuthLayout>
    <AccountForm mode="password" role={user.role} onDone={() => startTransition(() => {
      setUser(null);
      navigate('/login', { replace: true, state: {
        notice: 'Password changed. Sign in with your new password.',
        from: state?.from,
      } });
    })} />
    {error && <p className="error" role="alert">{error}</p>}
    <button className="text-action" type="button" disabled={busy} onClick={signOut}>{busy ? 'Signing out…' : 'Sign out'}</button>
  </AuthLayout>;
}

export function RecoveryPage({ action }) {
  const { hash, pathname, search } = useLocation();
  const navigate = useNavigate();
  const [token, setToken] = useState(null);
  useEffect(() => {
    if (!hash) return;
    setToken(new URLSearchParams(hash.slice(1)).get('token'));
    navigate({ pathname, search }, { replace: true });
  }, [hash, pathname, search, navigate]);
  return <AuthLayout>{hash ? <p role="status">Opening link…</p>
    : <RecoveryForm key={token ?? action} action={action} token={token} />}</AuthLayout>;
}

export function useSignOut() {
  const navigate = useNavigate();
  const { setUser } = useSession();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signOut() {
    if (busy) return;
    setError('');
    setBusy(true);
    try {
      await authRequest('logout', { body: {} });
    } catch (failure) {
      if (failure.status !== 401) {
        setError(failure.status ? failure.message : 'Could not reach the sign-in service. Try again.');
        return;
      }
    } finally {
      setBusy(false);
    }
    setUser(null);
    navigate('/login', { replace: true });
  }

  return { error, busy, signOut };
}

export function DashboardHeader({ user, admin, notifications, busy, signOut }) {
  return <header className="dashboard-header">
    <div className="wordmark"><span className="mark" aria-hidden="true" />Markora</div>
    {admin && <h1 className="workspace-title" id="page-title">Attendance workspace</h1>}
    {notifications}
    <div className="dashboard-account">
      <strong>{user.username}</strong>
      <span>{admin && <>{user.role === 'SUPER_ADMIN' ? 'Organization administrator' : 'Outlet administrator'}
        <span aria-hidden="true"> · </span></>}{user.organizationCode}</span>
    </div>
    <button className="secondary" type="button" disabled={busy} onClick={signOut}>
      {admin && <AdminIcon name="logout" />}{busy ? 'Signing out…' : 'Sign out'}
    </button>
  </header>;
}

export function EmployeePage() {
  const { session: { user } } = useSession();
  const { error, busy, signOut } = useSignOut();
  if (user.role !== 'EMPLOYEE') return <Navigate to="/dashboard/overview" replace />;

  return <div className="dashboard">
    <DashboardHeader user={user} busy={busy} signOut={signOut} />
    <main className="dashboard-content">
      <h1>Employee account</h1>
      {error && <p className="error" role="alert">{error}</p>}
      <p>Open the Markora Android app to access employee attendance.</p>
      <Link className="text-action" to="/download">Android app</Link>
    </main>
  </div>;
}
