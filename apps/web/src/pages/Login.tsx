import { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { useAuth } from '../lib/auth.js';
import { Feedback } from '../components/Feedback.js';

export function Login() {
  const { client, state } = useAuth(), location = useLocation();
  const [login, setLogin] = useState(''), [password, setPassword] = useState(''), [code, setCode] = useState('');
  const [step, setStep] = useState<'credentials' | 'verification'>('credentials'), [recovery, setRecovery] = useState(false);
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  if (state.phase === 'authenticated') {
    const from: unknown = location.state?.from;
    return <Navigate to={state.scope === 'BOOTSTRAP' ? '/admin/mfa' : typeof from === 'string' && from.startsWith('/admin/') && !from.includes('login') ? from : '/admin'} replace />;
  }
  return <main className="auth-page">
    <Link className="wordmark auth-wordmark" to="/admin" aria-label="Markora home">Markora</Link>
    <section className="auth-card"><div className="eyebrow">ADMINISTRATION</div><h1>{step === 'credentials' ? 'Sign in to Markora' : 'Verify your sign-in'}</h1>
      <p>{step === 'credentials' ? 'Your people, accounts and approved devices, in one workspace.' : 'Use your authenticator or a single-use recovery code.'}</p>
      <Feedback error={error} />{state.message && <div className="notice" role="status">{state.message}</div>}
      <form className="form-stack" onSubmit={async event => {
        event.preventDefault(); setError(undefined);
        const fields = new FormData(event.currentTarget);
        if (step === 'credentials') {
          // Capture autofilled credentials before their inputs leave the form.
          setLogin(String(fields.get('username') ?? ''));
          setPassword(String(fields.get('password') ?? ''));
          setStep('verification'); return;
        }
        const verification = String(fields.get('verification') ?? '').trim();
        setBusy(true);
        try {
          await client.login(login, password, verification ? recovery ? { recovery_code: verification } : { totp_code: verification } : {});
          setPassword(''); setCode('');
        } catch (failure) { setError(failure); setCode(''); } finally { setBusy(false); }
      }}>
        {step === 'credentials' ? <>
          <label>Login<input name="username" autoComplete="username" required minLength={3} maxLength={120} defaultValue={login} onChange={event => setLogin(event.target.value)} /></label>
          <label>Password<input name="password" type="password" autoComplete="current-password" required maxLength={128} defaultValue={password} onChange={event => setPassword(event.target.value)} /></label>
          <button className="button button-solid" type="submit">Continue</button>
        </> : <>
          <div className="verification-account">{login}<button className="text-link" type="button" disabled={busy} onClick={() => { setStep('credentials'); setError(undefined); }}>Edit login</button></div>
          <label>{recovery ? 'Recovery code' : 'Verification code'}<input name="verification" autoComplete="one-time-code"
            inputMode={recovery ? 'text' : 'numeric'} pattern={recovery ? '[A-Fa-f0-9]{8}(-[A-Fa-f0-9]{8}){3}' : '[0-9]{6}'}
            maxLength={recovery ? 35 : 6} value={code} onChange={event => setCode(event.target.value)} autoFocus /></label>
          <p className="field-help">For your first sign-in before MFA enrollment, leave this blank and set up your authenticator next.</p>
          <button className="text-link" type="button" onClick={() => { setRecovery(value => !value); setCode(''); }} disabled={busy}>{recovery ? 'Use an authenticator' : 'Use a recovery code'}</button>
          <button className="button button-solid" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </>}
      </form>
      <div className="auth-links"><Link to="/admin/password-reset">Reset your password</Link><Link to="/admin/activate">Activate an account</Link></div>
      <details className="setup-note"><summary>First administrator setup</summary><p>Your system operator provides a private, one-time Markora activation link. Set your password, then enroll MFA before managing accounts.</p></details>
    </section><p className="auth-footer">Markora · Account administration</p>
  </main>;
}
