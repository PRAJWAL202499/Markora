import React, { useState } from 'react';
import { authRequest } from './auth.js';
import { ActionForm, message } from './ManagementUi.jsx';

export function readRecoveryLink() {
  const url = new URL(location.href);
  const action = url.pathname === '/' ? url.searchParams.get('auth') : url.pathname.slice(1);
  if (action !== 'verify-email' && action !== 'reset-password') return null;
  const token = new URLSearchParams(url.hash.slice(1)).get('token');
  if (url.hash) {
    url.hash = '';
    url.pathname = '/';
    url.searchParams.delete('auth');
    history.replaceState(history.state, '', url);
  }
  return { action, token };
}

export function RecoveryForm({ action, token, onBack }) {
  const forgot = action === 'forgot-password';
  const verify = action === 'verify-email';
  const title = forgot ? 'Recover your account' : verify ? 'Verify recovery email' : 'Reset password';
  const submitLabel = forgot ? 'Send recovery link' : verify ? 'Verify email' : 'Reset password';
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [done, setDone] = useState(false);
  const missing = !forgot && !token;
  const success = forgot ? 'If the details match an eligible account, a recovery link will be sent.'
    : verify ? 'Recovery email verified.' : 'Password reset. Sign in with your new password.';

  async function submit(event) {
    event.preventDefault();
    if (busy || missing || done) return;
    setError('');
    const fields = new FormData(event.currentTarget);
    const newPassword = fields.get('newPassword');
    if (action === 'reset-password') {
      const length = [...newPassword].length;
      if (length < 15 || length > 128) {
        setError('Use 15–128 characters.');
        return;
      }
    }
    const body = forgot ? {
      organizationCode: fields.get('organizationCode').trim(),
      email: fields.get('email').trim(),
    } : verify ? { token } : { token, newPassword };
    setBusy(true);
    try {
      await authRequest(action, { body });
      setDone(true);
    } catch (failure) {
      setError(message(failure));
    } finally {
      setBusy(false);
    }
  }

  return <>
    <header>
      <h1 id="page-title">{title}</h1>
      {!done && !missing && <p>{forgot ? 'For super admins. Enter your organization code and verified recovery email.'
        : verify ? 'Confirm this email for your Markora account.' : 'Choose a new password, then sign in again.'}</p>}
    </header>
    {done ? <p className="notice" role="status">{success}</p>
      : missing ? <p className="error" role="alert">This link is missing its token. Open the link from the email again.</p>
      : <form aria-busy={busy} onSubmit={submit}>
        {forgot && <>
          <div className="field">
            <label htmlFor="recovery-code">Organization code</label>
            <input id="recovery-code" name="organizationCode" spellCheck={false} autoCapitalize="none" required />
          </div>
          <div className="field">
            <label htmlFor="recovery-email">Recovery email</label>
            <input id="recovery-email" name="email" type="email" autoComplete="email" maxLength={254} required />
          </div>
        </>}
        {!forgot && !verify && <div className="field">
          <label htmlFor="reset-password">New password (15–128 characters)</label>
          <input id="reset-password" name="newPassword" type="password" autoComplete="new-password" required />
        </div>}
        {error && <p className="error" role="alert">{error}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Working…' : submitLabel}</button>
      </form>}
    {onBack ? <button className="text-action" onClick={onBack}>Back to sign in</button>
      : <a className="text-action" href="/">Back to sign in</a>}
    {action === 'reset-password' && !done && <p><a href="/?auth=forgot-password">Request a new reset link</a></p>}
  </>;
}

export function RecoveryEmailSettings() {
  const [requested, setRequested] = useState(false);
  return <ActionForm title="Recovery email" submit="Resend verification email" onSubmit={async () => {
    setRequested(false);
    await authRequest('resend-verification', { body: {} });
    setRequested(true);
  }}>
    <p>Your recovery email must be verified before you can request a password reset.</p>
    {requested && <p className="notice" role="status">If verification is still needed, check your recovery inbox for a link.</p>}
  </ActionForm>;
}
