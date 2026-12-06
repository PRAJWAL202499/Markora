import React, { useEffect, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { authRequest } from './auth.js';
import './styles.css';

function BrandPanel() {
  return (
    <aside className="brand">
      <div className="wordmark"><span className="mark" aria-hidden="true" />Markora</div>
      <div className="brand-copy">
        <p>Workforce attendance</p>
        <h2>Every shift.<br />Every outlet.</h2>
      </div>
      <p className="brand-footer">Attendance workspace</p>
    </aside>
  );
}

function LoginForm({ onLogin }) {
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
      const user = await authRequest('me', { signal: AbortSignal.timeout(15000) });
      onLogin({ ...user, mustChangePassword: login.mustChangePassword ?? user.mustChangePassword });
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
      <p className="help">Need your organization code? Contact your administrator.</p>
    </>
  );
}

function SessionView({ user, onLogout }) {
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

  return (
    <>
      <header>
        <h1 id="page-title">{user.mustChangePassword ? 'Password change required' : 'Signed in'}</h1>
        <p>{user.username} · {user.organizationCode}</p>
      </header>
      {user.mustChangePassword && <p>Change your temporary password before accessing your workspace.</p>}
      {error && <p className="error" role="alert">{error}</p>}
      <button className="primary session-action" disabled={busy} onClick={signOut}>
        {busy ? 'Signing out…' : 'Sign out'}
      </button>
    </>
  );
}

function App() {
  const [user, setUser] = useState(null);
  const [checkingSession, setCheckingSession] = useState(true);

  useEffect(() => {
    const controller = new AbortController();
    authRequest('me', { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(5000)]) })
      .then(setUser)
      .catch(() => {})
      .finally(() => {
        if (!controller.signal.aborted) setCheckingSession(false);
      });
    return () => controller.abort();
  }, []);

  return (
    <div className="layout">
      <BrandPanel />
      <main className="workspace" aria-labelledby="page-title">
        <div className="content">
          {checkingSession ? <h1 id="page-title" role="status">Checking session…</h1>
            : user ? <SessionView user={user} onLogout={() => setUser(null)} />
            : <LoginForm onLogin={setUser} />}
        </div>
      </main>
    </div>
  );
}

createRoot(document.getElementById('root')).render(<App />);
