import { useEffect, useState } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { passwordSchema } from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { Feedback } from '../components/Feedback.js';

export function Activate({ reset = false }: { reset?: boolean }) {
  const { client } = useAuth(), location = useLocation();
  const [token] = useState(() => new URLSearchParams(location.hash.slice(1)).get('token') ?? '');
  const [password, setPassword] = useState(''), [confirmation, setConfirmation] = useState(''), [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(), [complete, setComplete] = useState(false);
  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', window.location.pathname + window.location.search);
  }, []);
  return <main className="auth-page"><Link className="wordmark auth-wordmark" to="/admin">Markora</Link><section className="auth-card">
    <div className="eyebrow">ACCOUNT ACCESS</div><h1>{reset ? 'Reset your password' : 'Activate your account'}</h1>
    {complete ? <><div className="notice notice-success" role="status">Your password has been set.</div><p>Administrators can sign in and complete MFA. Employees can sign in through the Markora employee app.</p><Link className="button button-solid" to="/admin/login">Return to sign in</Link></> :
      !token ? <><p>{reset ? 'Request a private reset link from your Markora administrator, then open it here.' : 'Open the private activation link your Markora administrator provides.'}</p><Link className="text-link" to="/admin/login">Return to sign in</Link></> :
        <><p>{reset ? 'Set a new password. Your existing sessions will end.' : 'Choose a password for your Markora account.'}</p>
          <Feedback error={error} /><form className="form-stack" onSubmit={async event => {
            event.preventDefault(); setError(undefined);
            const fields = new FormData(event.currentTarget);
            const submittedPassword = String(fields.get('new-password') ?? '');
            const submittedConfirmation = String(fields.get('confirm-password') ?? '');
            if (!passwordSchema.safeParse(submittedPassword).success || submittedPassword !== submittedConfirmation) { setError(new Error('Use 12–128 characters and matching passwords.')); return; }
            setBusy(true);
            try { await client.setPassword(token, submittedPassword, reset); setPassword(''); setConfirmation(''); setComplete(true); }
            catch (failure) { setError(failure); } finally { setBusy(false); }
          }}>
            <label>New password<input type="password" name="new-password" autoComplete="new-password" required minLength={12} maxLength={128} defaultValue={password} onChange={event => setPassword(event.target.value)} /></label>
            <label>Confirm password<input type="password" name="confirm-password" autoComplete="new-password" required minLength={12} maxLength={128} defaultValue={confirmation} onChange={event => setConfirmation(event.target.value)} /></label>
            <p className="field-help">Use a unique passphrase with at least 12 characters.</p><button className="button button-solid" disabled={busy}>{busy ? 'Setting password…' : 'Set password'}</button>
          </form></>}
  </section></main>;
}
