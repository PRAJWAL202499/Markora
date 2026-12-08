import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { authRequest } from './auth.js';
import { AccountForm } from './Workspace.jsx';
import { Management } from './Management.jsx';
import { KioskDisplay } from './Kiosk.jsx';
import { AdminIcon } from './AdminVisuals.jsx';
import { readRecoveryLink, RecoveryForm } from './Recovery.jsx';
import './styles.css';
import './admin.css';

function BrandPanel() {
  return (
    <aside className="brand">
      <div className="wordmark"><span className="mark" aria-hidden="true" />Markora</div>
      <p className="brand-footer">Attendance workspace</p>
    </aside>
  );
}

function LoginForm({ onLogin, notice, onRegister, onForgot }) {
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

  return (
    <>
      <header>
        <h1 id="page-title">Sign in</h1>
        <p>Use your organization account to access Markora.</p>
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
        <button className="text-action" onClick={onRegister}>Register an organization</button>
        <button className="text-action" onClick={onForgot}>Forgot password?</button>
      </div>
      <p className="help">Need your organization code? Contact your administrator.</p>
    </>
  );
}

function SessionView({ user, onLogout, onPasswordChanged }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);

  async function signOut() {
    setError('');
    setBusy(true);
    try {
      await authRequest('logout', { body: {}, signal: AbortSignal.timeout(15000) });
      onLogout();
    } catch (failure) {
      if (failure.status === 401) onLogout();
      else setError(failure.status ? failure.message : 'Could not reach the sign-in service. Try again.');
    } finally {
      setBusy(false);
    }
  }

  if (user.mustChangePassword) return (
    <>
      <AccountForm mode="password" role={user.role} onDone={onPasswordChanged} />
      {error && <p className="error" role="alert">{error}</p>}
      <button className="text-action" disabled={busy} onClick={signOut}>{busy ? 'Signing out…' : 'Sign out'}</button>
    </>
  );

  const admin = user.role === 'SUPER_ADMIN' || user.role === 'OUTLET_ADMIN';
  const renderHeader = notifications => (
    <header className="dashboard-header">
        <div className="wordmark"><span className="mark" aria-hidden="true" />Markora</div>
        {admin && <h1 className="workspace-title" id="page-title">Attendance workspace</h1>}
        {notifications}
        <div className="dashboard-account">
          <strong>{user.username}</strong>
          <span>{admin && <><span>{user.role === 'SUPER_ADMIN' ? 'Organization administrator' : 'Outlet administrator'}</span><span aria-hidden="true"> · </span></>}{user.organizationCode}</span>
        </div>
        <button className="secondary" disabled={busy} onClick={signOut}>{admin && <AdminIcon name="logout" />}{busy ? 'Signing out…' : 'Sign out'}</button>
      </header>
  );
  return (
    <div className={admin ? 'dashboard admin' : 'dashboard'}>

      {admin ? <Management user={user} sessionError={error} renderHeader={renderHeader} /> : <>{renderHeader(null)}<main className="dashboard-content">
        <h1 id="page-title">Employee account</h1>
        {error && <p className="error" role="alert">{error}</p>}
        <p>Open the Markora Android app to access employee attendance.</p>
      </main></>}
    </div>
  );
}

function AuthLayout({ children }) {
  return <div className="layout">
    <BrandPanel />
    <main className="workspace" aria-labelledby="page-title"><div className="content">{children}</div></main>
  </div>;
}

function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);
  const [register, setRegister] = useState(false);
  const [forgot, setForgot] = useState(() => new URLSearchParams(location.search).get('auth') === 'forgot-password');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    authRequest('me', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) })
      .then(setUser)
      .catch(error => {
        if (!controller.signal.aborted && error.code === 'PASSWORD_CHANGE_REQUIRED') {
          setUser({ mustChangePassword: true });
        }
      })
      .finally(() => {
        if (!controller.signal.aborted) setCheckingSession(false);
      });
    return () => controller.abort();
  }, []);

  if (forgot) return <AuthLayout><RecoveryForm action="forgot-password" onBack={() => {
    if (new URLSearchParams(location.search).get('auth') === 'forgot-password') {
      const url = new URL(location.href);
      url.searchParams.delete('auth');
      history.replaceState(history.state, '', url);
    }
    setForgot(false);
  }} /></AuthLayout>;
  if (user && !user.mustChangePassword) return <SessionView user={user} onLogout={() => setUser(null)} />;

  return (
    <AuthLayout>
          {checkingSession ? <h1 id="page-title" role="status">Checking session…</h1>
            : user ? <SessionView user={user} onLogout={() => setUser(null)} onPasswordChanged={() => {
              setUser(null);
              setNotice('Password changed. Sign in with your new password.');
            }} />
            : register ? <>
              <AccountForm mode="register" onDone={({ organizationCode }) => {
                setRegister(false);
                setNotice(`Organization created. Save your organization code: ${organizationCode}`);
              }} />
              <button className="text-action" onClick={() => setRegister(false)}>Back to sign in</button>
            </> : <LoginForm notice={notice} onLogin={setUser} onRegister={() => setRegister(true)} onForgot={() => setForgot(true)} />}
    </AuthLayout>
  );
}

const recovery = readRecoveryLink();
createRoot(document.getElementById('root')).render(location.pathname === '/kiosk' ? <KioskDisplay />
  : recovery ? <AuthLayout><RecoveryForm {...recovery} /></AuthLayout> : <App />);
