import { useState } from 'react';
import { Navigate, useNavigate } from 'react-router-dom';
import { mfaSetupSchema } from '@markora/contracts';
import type { z } from 'zod';
import { useAuth } from '../lib/auth.js';
import { Feedback } from '../components/Feedback.js';

export function MfaEnrollment() {
  const { client, state } = useAuth(), navigate = useNavigate();
  const [setup, setSetup] = useState<z.infer<typeof mfaSetupSchema> | null>(null), [code, setCode] = useState('');
  const [saved, setSaved] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>(), [confirmed, setConfirmed] = useState(false);
  if (state.scope === 'FULL') return <Navigate to="/admin" replace />;
  return <main className="auth-page"><span className="wordmark auth-wordmark">Markora</span><section className="auth-card auth-card-wide">
    <div className="eyebrow">SECURE YOUR ACCOUNT</div><h1>Set up multi-factor verification</h1><p>Protect your administrator account with an authenticator and private recovery codes.</p>
    <Feedback error={error} />
    {confirmed ? <button className="button button-solid" disabled={busy} onClick={async () => {
      setBusy(true); setError(undefined);
      try { await client.refresh(); navigate('/admin', { replace: true }); } catch (failure) { setError(failure); } finally { setBusy(false); }
    }}>Continue to workspace</button> : !setup ? <button className="button button-solid" disabled={busy} onClick={async () => {
      setBusy(true); setError(undefined);
      try { setSetup(mfaSetupSchema.parse(await client.request('/auth/mfa/setup', 'POST', {}))); setSaved(false); }
      catch (failure) { setError(failure); } finally { setBusy(false); }
    }}>{busy ? 'Preparing…' : 'Set up authenticator'}</button> : <>
      <section className="enrollment-panel"><h2>1. Add Markora to your authenticator</h2><p>Choose a time-based account, 6 digits, 30 seconds. Use this secret key:</p>
        <code className="secret-value">{new URL(setup.provisioning_uri).searchParams.get('secret')}</code>
        <p className="field-help">Account: {state.user?.login}. Enrollment expires at {new Date(setup.expires_at).toLocaleTimeString()}.</p>
      </section>
      <section className="enrollment-panel"><h2>2. Save your recovery codes privately</h2><p>Each code works once. These codes are shown only during this enrollment.</p><div className="recovery-grid">{setup.recovery_codes.map(value => <code key={value}>{value}</code>)}</div></section>
      <form className="form-stack" onSubmit={async event => {
        event.preventDefault(); setBusy(true); setError(undefined);
        const submittedCode = String(new FormData(event.currentTarget).get('verification') ?? '').trim();
        try {
          await client.request('/auth/mfa/confirm', 'POST', { code: submittedCode });
          setConfirmed(true); setSetup(null); setCode(''); await client.refresh(); navigate('/admin', { replace: true });
        } catch (failure) { setError(failure); } finally { setBusy(false); }
      }}>
        <label className="check-label"><input type="checkbox" required checked={saved} onChange={event => setSaved(event.target.checked)} />I saved my recovery codes privately</label>
        <label>Verification code<input name="verification" inputMode="numeric" pattern="[0-9]{6}" autoComplete="one-time-code" required maxLength={6} value={code} onChange={event => setCode(event.target.value)} /></label>
        <button className="button button-solid" disabled={busy}>{busy ? 'Verifying…' : 'Confirm MFA'}</button>
      </form>
      <button className="text-link" disabled={busy} onClick={async () => {
        setBusy(true); setError(undefined);
        try { setSetup(mfaSetupSchema.parse(await client.request('/auth/mfa/setup', 'POST', {}))); setSaved(false); setCode(''); }
        catch (failure) { setError(failure); } finally { setBusy(false); }
      }}>Restart enrollment</button>
    </>}
    <button className="text-link" disabled={busy} onClick={async () => { try { await client.logout(); } catch (failure) { setError(failure); } }}>Sign out</button>
  </section></main>;
}
