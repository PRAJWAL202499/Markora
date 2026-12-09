import React, { createContext, startTransition, useCallback, useContext, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, Navigate, Outlet, useLocation, useNavigate } from 'react-router';
import { authRequest, sessionEvents } from './auth.js';
import { AccountForm } from './Workspace.jsx';
import { RecoveryForm } from './Recovery.jsx';
import { AdminIcon } from './AdminVisuals.jsx';
import { dashboardAccessDestination, dashboardDestination } from './authDestinations.js';
import { AuthField, AuthLayout, organizationCodeError, useAuthForm } from './AuthUi.jsx';

const SessionContext = createContext(null);

export function SessionProvider({ children }) {
  const [session, setSession] = useState({ status: 'idle' });
  const pending = useRef(null);

  const check = useCallback(() => {
    if (pending.current) return pending.current.result;
    const controller = new AbortController();
    setSession({ status: 'checking' });
    const result = (async () => {
      let next;
      try {
        const user = await authRequest('me', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]),
        });
        next = { status: 'ready', user };
      } catch (error) {
        if (error.code === 'PASSWORD_CHANGE_REQUIRED') {
          next = { status: 'ready', user: { mustChangePassword: true } };
        } else if (error.status === 401 || error.code === 'ACCOUNT_DISABLED') {
          next = { status: 'ready', user: null, notice: error.code === 'ACCOUNT_DISABLED' ? error.message : undefined };
        } else {
          next = { status: 'error' };
        }
      }
      if (controller.signal.aborted) return;
      pending.current = null;
      setSession(next);
      return next;
    })();
    pending.current = { controller, result };
    return result;
  }, []);

  const setUser = useCallback((user, notice) => {
    pending.current?.controller.abort();
    pending.current = null;
    setSession({ status: 'ready', user, notice });
  }, []);

  useEffect(() => {
    const endSession = event => setUser(null, event.detail);
    sessionEvents.addEventListener('ended', endSession);
    return () => sessionEvents.removeEventListener('ended', endSession);
  }, [setUser]);

  return <SessionContext.Provider value={{ session, check, setUser }}>{children}</SessionContext.Provider>;
}

export function useSession() {
  return useContext(SessionContext);
}

export function useDashboardAccess() {
  const { check } = useSession();
  const navigate = useNavigate();
  const active = useRef(null);
  const [busy, setBusy] = useState(false);
  useLayoutEffect(() => () => { active.current = null; }, []);

  const open = useCallback(async (replace = false) => {
    if (active.current) return;
    const request = check();
    active.current = request;
    setBusy(true);
    const result = await request;
    if (active.current !== request) return;
    active.current = null;
    setBusy(false);
    if (!result) return;
    navigate(dashboardAccessDestination(result.user), {
      replace,
      state: { sessionUnavailable: result.status === 'error', notice: result.notice },
    });
  }, [check, navigate]);

  return { open, busy };
}

export function DashboardAccessLink({ open, busy, className }) {
  return <Link className={className} to="/access?open=dashboard" aria-busy={busy} onClick={event => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
    event.preventDefault();
    void open();
  }}>{busy ? 'Opening…' : 'Open Dashboard'}</Link>;
}

export function RequireSession({ changingPassword = false }) {
  const { session, check } = useSession();
  const { pathname, search, hash, state } = useLocation();
  const from = changingPassword ? state?.from : pathname + search + hash;
  useEffect(() => {
    if (session.status === 'idle') check();
  }, [session.status, check]);

  if (session.status !== 'ready') return <AuthLayout><SessionStatus from={from} /></AuthLayout>;
  if (!session.user) return <Navigate to="/login" replace state={{ from, notice: session.notice }} />;
  if (changingPassword && !session.user.mustChangePassword) {
    return <Navigate to={dashboardDestination(session.user, state?.from)} replace />;
  }
  if (!changingPassword && session.user.mustChangePassword) {
    return <Navigate to="/change-password" replace state={{ from }} />;
  }
  return <Outlet />;
}

function SessionStatus({ from }) {
  const { session, check } = useSession();
  if (session.status === 'error') return <>
    <h1 id="page-title">Open Dashboard</h1>
    <p className="error" role="alert">Could not check your session. Try again or sign in.</p>
    <div className="auth-links">
      <button className="text-action" type="button" onClick={check}>Retry</button>
      <Link className="text-action" to="/login" replace state={{ from }}>Sign in</Link>
    </div>
  </>;
  return <p role="status">Checking session…</p>;
}

export function LoginPage() {
  const { setUser } = useSession();
  const { state, search } = useLocation();
  const navigate = useNavigate();
  const access = new URLSearchParams(search).get('access');
  return <AuthLayout><LoginForm access={access} notice={state?.notice} initialCode={state?.organizationCode} onLogin={user => {
    setUser(user);
    if (user.mustChangePassword) {
      navigate('/change-password', { replace: true, state: { from: state?.from } });
    } else {
      navigate(dashboardDestination(user, state?.from), { replace: true });
    }
  }} /></AuthLayout>;
}

function LoginForm({ onLogin, notice, access, initialCode }) {
  const outlet = access === 'outlet';
  const superAdmin = access === 'organization';
  const { busy, fields, message, submit } = useAuthForm('login', {
    prepare: ({ organizationCode, username, password }) => ({
      organizationCode: organizationCode.trim(), username: username.trim(), password, client: 'web',
    }),
    validate: body => ({
      organizationCode: organizationCodeError(body.organizationCode),
      username: body.username ? undefined : 'Enter your username.',
    }),
    onSuccess: ({ user, mustChangePassword }) => onLogin({ ...user, mustChangePassword }),
  });

  return <>
    <header>
      <h1 id="page-title">{outlet ? 'Outlet admin sign in' : superAdmin ? 'Super admin sign in' : 'Sign in'}</h1>
      <p>{outlet ? 'Sign in to manage attendance at your assigned outlet.'
        : superAdmin ? 'Sign in to manage your organization and its outlets.'
        : 'Enter the credentials for your Markora workspace.'}</p>
    </header>
    {notice && <p className="notice" role="status">{notice}</p>}
    <form className="auth-form" onSubmit={submit} aria-busy={busy}>
      <AuthField id="organization-code" name="organizationCode" label="Organization code" error={fields.organizationCode}
        defaultValue={initialCode} autoCapitalize="none" spellCheck={false} />
      <AuthField name="username" label="Username" error={fields.username}
        autoComplete="username" autoCapitalize="none" spellCheck={false} />
      <AuthField name="password" label="Password" type="password" error={fields.password} autoComplete="current-password" />
      {message && <p className="error" role="alert">{message}</p>}
      <button className="primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
    </form>
    <div className="auth-links">
      {!outlet && <Link className="text-action" to="/forgot-password">Forgot password?</Link>}
      <Link className="text-action" to="/register">Create an organization</Link>
    </div>
    <p className="help">{outlet ? 'Need your code or a new password? Ask your organization’s super admin.'
      : 'Use the organization code you saved when creating your workspace or received from your administrator.'}</p>
  </>;
}

export function RegisterPage() {
  const [organizationCode, setOrganizationCode] = useState(null);
  return <AuthLayout>{organizationCode === null ? <>
    <AccountForm mode="register" onDone={data => setOrganizationCode(data.organizationCode)} />
    <div className="auth-links"><Link className="text-action" to="/login">Back to sign in</Link></div>
  </> : <RegistrationComplete organizationCode={organizationCode} />}</AuthLayout>;
}

function RegistrationComplete({ organizationCode }) {
  const [copyStatus, setCopyStatus] = useState('');
  const code = useRef(null);

  async function copyCode() {
    try {
      await navigator.clipboard.writeText(organizationCode);
      setCopyStatus('Organization code copied.');
    } catch {
      const selection = window.getSelection();
      if (selection && code.current) {
        selection.selectAllChildren(code.current);
        setCopyStatus('Copy the selected organization code.');
      }
    }
  }

  return <>
    <header>
      <h1 id="page-title">Check your recovery email</h1>
      <p>Your organization was created. Verify your recovery email to finish setting up account recovery.</p>
    </header>
    <div className="organization-code-box">
      <strong>Organization code</strong>
      <div className="organization-code-value">
        <code ref={code}>{organizationCode}</code>
        <button className="secondary" type="button" onClick={copyCode}>Copy code</button>
      </div>
      <div className="auth-hint" role="status">{copyStatus}</div>
      <p className="auth-hint">Save this code. You’ll need it every time you sign in.</p>
    </div>
    <ol className="verification-next">
      <li>Open the verification link in your recovery inbox.</li>
      <li>If it hasn’t arrived, check spam. You can also sign in and resend it from Settings.</li>
    </ol>
    <Link className="primary auth-link-primary" replace to="/login?access=organization" state={{ organizationCode }}>
      Continue to sign in
    </Link>
  </>;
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
    {error && <p className="error auth-error" role="alert">{error}</p>}
    <div className="auth-links">
      <button className="text-action" type="button" disabled={busy} onClick={signOut}>{busy ? 'Signing out…' : 'Sign out'}</button>
    </div>
  </AuthLayout>;
}

export function RecoveryPage({ action }) {
  const { hash, pathname, search } = useLocation();
  const { setUser } = useSession();
  const navigate = useNavigate();
  const [token, setToken] = useState(null);
  useEffect(() => {
    if (!hash) return;
    setToken(new URLSearchParams(hash.slice(1)).get('token'));
    navigate({ pathname, search }, { replace: true });
  }, [hash, pathname, search, navigate]);
  return <AuthLayout>{hash ? <p role="status">Opening link…</p>
    : <RecoveryForm key={token ?? action} action={action} token={token} onReset={() => setUser(null)} />}</AuthLayout>;
}

export function useSignOut() {
  const navigate = useNavigate();
  const { setUser } = useSession();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const pending = useRef(false);

  async function signOut() {
    if (pending.current) return;
    pending.current = true;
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
      pending.current = false;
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
