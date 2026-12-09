import React, { useState } from 'react';
import { Link } from 'react-router';
import { authRequest } from './auth.js';
import { ActionForm } from './ManagementUi.jsx';
import { AuthField, organizationCodeError, passwordLengthError, useAuthForm } from './AuthUi.jsx';

export function RecoveryForm({ action, token, onReset }) {
  const forgot = action === 'forgot-password';
  const verify = action === 'verify-email';
  const reset = !forgot && !verify;
  const title = forgot ? 'Recover your account' : verify ? 'Verify your recovery email' : 'Reset password';
  const submitLabel = forgot ? 'Send recovery link' : verify ? 'Verify email' : 'Reset password';
  const [done, setDone] = useState(false);
  const [invalid, setInvalid] = useState('');
  const linkError = invalid || (!forgot && !token && 'This link is incomplete. Open the full link from your email.');
  const doneTitle = forgot ? 'Check your inbox' : verify ? 'Recovery email verified' : 'Password reset';
  const success = forgot ? 'If the details match an eligible super-admin account, you’ll receive a reset link. Check your inbox and spam folder.'
    : verify ? 'You can now use this address to reset your super-admin password.' : 'Sign in with your new password.';
  const { busy, fields, message, submit } = useAuthForm(action, {
    prepare: values => forgot ? {
      organizationCode: values.organizationCode.trim(), email: values.email.trim(),
    } : verify ? { token } : { token, newPassword: values.newPassword },
    validate: body => forgot ? { organizationCode: organizationCodeError(body.organizationCode) }
      : reset ? { newPassword: passwordLengthError(body.newPassword, 15) } : {},
    onSuccess: () => {
      setDone(true);
      if (reset) onReset();
    },
    onFailure: failure => {
      if (!failure.fields?.token) return false;
      setInvalid(failure.fields.token);
      return true;
    },
  });

  return <>
    <header>
      <h1 id="page-title">{done ? doneTitle : linkError ? (verify ? 'Verification link unavailable' : 'Reset link unavailable') : title}</h1>
      {!done && !linkError && <p>{forgot ? 'Super admins can reset a password using the organization code and verified recovery email.'
        : verify ? 'Confirm this address so you can use it to recover your account.' : 'Choose a new password for your super-admin account.'}</p>}
    </header>
    {done ? <p className="notice" role="status">{success}</p>
      : linkError ? <p className="error auth-error" role="alert">{linkError}</p>
      : <form className="auth-form" aria-busy={busy} onSubmit={submit}>
        {forgot && <>
          <AuthField id="recovery-code" name="organizationCode" label="Organization code" error={fields.organizationCode}
            spellCheck={false} autoCapitalize="none" />
          <AuthField id="recovery-email" name="email" label="Recovery email" error={fields.email}
            type="email" autoComplete="email" maxLength={254} />
        </>}
        {reset && <AuthField id="reset-password" name="newPassword" label="New password" hint="Use 15–128 characters."
          error={fields.newPassword} type="password" autoComplete="new-password" />}
        {message && <p className="error" role="alert">{message}</p>}
        <button className="primary" disabled={busy}>{busy ? 'Working…' : submitLabel}</button>
      </form>}
    {verify && linkError && <p className="help">Sign in as the super admin and resend verification from Settings.</p>}
    <div className="auth-links">
      <Link className={done ? 'primary auth-link-primary' : 'text-action'} to="/login">{done ? 'Continue to sign in' : 'Back to sign in'}</Link>
      {reset && !done && <Link className="text-action" to="/forgot-password">Request a new reset link</Link>}
    </div>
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
