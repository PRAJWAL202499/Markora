import { useEffect, useState } from 'react';
import { pageSchema, recoveryCodesSchema, sessionSchema, type Session } from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { useResource } from '../lib/useResource.js';
import { ConfirmDialog } from '../components/Modal.js';
import { SecretPanel } from '../components/SecretPanel.js';
import { Feedback, Loading, ResourceError } from '../components/Feedback.js';
import { PageControls } from '../components/PageControls.js';

const sessionsPage = pageSchema(sessionSchema);
export function Security() {
  const { client, state } = useAuth(), [cursor, setCursor] = useState<string | null>(null);
  const resource = useResource('/me/sessions?limit=100' + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), sessionsPage);
  const [action, setAction] = useState<'regenerate' | 'revoke' | 'remove' | null>(null), [session, setSession] = useState<Session | null>(null);
  const [password, setPassword] = useState(''), [code, setCode] = useState(''), [recovery, setRecovery] = useState(false);
  const [secret, setSecret] = useState(''), [notice, setNotice] = useState('');
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 30_000);
    return () => window.clearInterval(timer);
  }, []);
  return <>
    <div className="page-heading"><div><div className="eyebrow">YOUR ACCOUNT</div><h1>Account security</h1><p>{state.user?.name} · {state.user?.login}</p></div></div>
    <Feedback success={notice} />{secret && <SecretPanel title="New recovery codes" value={secret} onDismiss={() => setSecret('')} />}
    <section className="security-card"><div><h2>Multi-factor verification</h2><p>Your authenticator is enrolled. Store recovery codes privately; each code works once.</p></div>
      <div className="row-actions"><button className="button button-quiet" onClick={() => { setPassword(''); setCode(''); setAction('regenerate'); }}>Regenerate recovery codes</button>
        <button className="button button-quiet" onClick={() => { setPassword(''); setCode(''); setAction('revoke'); }}>Revoke recovery codes</button>
        <button className="button button-quiet danger-link" onClick={() => { setPassword(''); setCode(''); setAction('remove'); }}>Remove MFA</button></div>
    </section>
    <section className="data-panel"><div className="panel-header"><h2>Your sessions</h2><button className="button button-quiet" onClick={resource.refresh} disabled={resource.loading}>Refresh sessions</button></div>
      {resource.loading ? <Loading text="Loading sessions…" /> : resource.error ? <ResourceError message={resource.error} retry={resource.refresh} denied={resource.denied} /> :
        <div className="table-scroll"><table><thead><tr><th>Session</th><th>Expires</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {resource.data?.items.map(item => <tr key={item.id}><td>{item.channel === 'BROWSER' ? 'Browser' : 'Employee device'}{item.current && <span className="subtle-pill">This session</span>}</td><td>{new Date(item.expires_at).toLocaleString()}</td><td>{item.revoked_at ? 'Revoked' : new Date(item.expires_at).getTime() <= now ? 'Expired' : 'Active'}</td>
            <td>{!item.revoked_at && new Date(item.expires_at).getTime() > now && <button className="text-link danger-link" onClick={() => setSession(item)}>Revoke session</button>}</td></tr>)}
        </tbody></table></div>}
    </section>
    <PageControls first previous={!!cursor} next={resource.data?.next_cursor} busy={resource.loading} onPrevious={() => setCursor(null)} onNext={() => setCursor(resource.data?.next_cursor ?? null)} />
    {action && <ConfirmDialog title={action === 'regenerate' ? 'Regenerate recovery codes' : action === 'remove' ? 'Remove multi-factor verification' : 'Revoke recovery codes'}
      description={action === 'regenerate' ? 'Previous recovery codes stop working. New codes are shown once.' : action === 'remove' ? 'All sessions end. MFA must be enrolled again before administration. The last verified super administrator requires operator recovery.' : 'Every existing recovery code stops working. Your authenticator remains active.'}
      onClose={() => { setAction(null); setPassword(''); setCode(''); }} onConfirm={async (reason, fields) => {
        const path = action === 'remove' ? '/auth/mfa/remove' : '/auth/mfa/recovery-codes/' + action;
        const submittedPassword = String(fields.get('password') ?? '');
        const submittedCode = String(fields.get('verification') ?? '').trim();
        const result = await client.request(path, 'POST', { password: submittedPassword, reason, ...(recovery ? { recovery_code: submittedCode } : { totp_code: submittedCode }) });
        if (action === 'regenerate') setSecret(recoveryCodesSchema.parse(result).recovery_codes.join('\n'));
        if (action === 'remove') client.clear('Multi-factor verification removed. Sign in to enroll again.');
        else setNotice(action === 'regenerate' ? 'Recovery codes regenerated.' : 'Recovery codes revoked.');
      }}>
      <label>Current password<input name="password" type="password" required autoComplete="current-password" maxLength={128} defaultValue={password} onChange={event => setPassword(event.target.value)} /></label>
      <label className="check-label"><input type="checkbox" checked={recovery} onChange={event => { setRecovery(event.target.checked); setCode(''); }} />Use a recovery code</label>
      <label>{recovery ? 'Recovery code' : 'Fresh verification code'}<input name="verification" required autoComplete="one-time-code" inputMode={recovery ? 'text' : 'numeric'} maxLength={recovery ? 35 : 6}
        pattern={recovery ? '[A-Fa-f0-9]{8}(-[A-Fa-f0-9]{8}){3}' : '[0-9]{6}'} value={code} onChange={event => setCode(event.target.value)} /></label>
    </ConfirmDialog>}
    {session && <ConfirmDialog title="Revoke session" description={session.current ? 'This ends your current Markora session and returns you to sign-in.' : 'This ends the selected session immediately.'} onClose={() => setSession(null)} onConfirm={async reason => {
      await client.request('/me/sessions/' + session.id + '/revoke', 'POST', { reason });
      if (session.current) client.clear('Your session was revoked. Sign in again.'); else { resource.refresh(); setNotice('Session revoked.'); }
    }} />}
  </>;
}
