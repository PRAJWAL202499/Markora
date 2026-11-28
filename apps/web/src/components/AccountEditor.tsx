import { useState } from 'react';
import { userSchema, activationSchema, type User } from '@markora/contracts';
import type { z } from 'zod';
import { useAuth } from '../lib/auth.js';
import { Feedback } from './Feedback.js';
import { Modal } from './Modal.js';
import { OutletPicker } from './OutletPicker.js';

type Activation = z.infer<typeof activationSchema>;
export function AccountEditor({ target, admin = false, outletId = '', onClose, onSaved }: {
  target?: User | undefined; admin?: boolean; outletId?: string; onClose: () => void;
  onSaved: (activation: Activation | null, warning?: string) => void
}) {
  const { client } = useAuth();
  const [name, setName] = useState(target?.name ?? ''), [login, setLogin] = useState('');
  const [role, setRole] = useState<'OUTLET_ADMIN' | 'SUPER_ADMIN'>(target?.role === 'SUPER_ADMIN' ? 'SUPER_ADMIN' : 'OUTLET_ADMIN');
  const [outlet, setOutlet] = useState(target?.outlet_id ?? outletId), [active, setActive] = useState(target?.active ?? true);
  const [reason, setReason] = useState(''), [confirmed, setConfirmed] = useState(false), [issueLink, setIssueLink] = useState(true);
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  const destructive = !!target && (!active || (admin && (role !== target.role || (role === 'SUPER_ADMIN' ? null : outlet) !== target.outlet_id)));
  return <Modal title={target ? 'Edit account' : admin ? 'Create administrator' : 'Create employee'} onClose={onClose} busy={busy}>
    <form className="form-stack" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError(undefined);
      try {
        const body = target ? admin
          ? { name: name.trim(), role, active, outlet_id: role === 'SUPER_ADMIN' ? null : outlet, reason: reason.trim() }
          : { name: name.trim(), active, reason: reason.trim() }
          : { id: crypto.randomUUID(), name: name.trim(), login: login.trim(), ...(admin ? { role, outlet_id: role === 'SUPER_ADMIN' ? null : outlet } : { outlet_id: outletId }) };
        const path = admin ? '/super/admins' : '/admin/employees';
        const result = userSchema.parse(await client.request(path + (target ? '/' + target.id : ''), target ? 'PATCH' : 'POST', body));
        let token: Activation | null = null, warning: string | undefined;
        if (!target && issueLink) {
          try { token = activationSchema.parse(await client.request(path + '/' + result.id + '/activation', 'POST', { reason: 'Initial Markora account provisioning' })); }
          catch { warning = 'Account created. The activation link could not be issued; use Issue access link to try again.'; }
        }
        onSaved(token, warning); onClose();
      } catch (failure) { setError(failure); } finally { setBusy(false); }
    }}>
      <label>Name<input required maxLength={100} value={name} onChange={event => setName(event.target.value)} /></label>
      {target ? <p className="field-help">Login: {target.login}. Saving ends this account’s existing sessions.</p> :
        <label>Login<input required minLength={3} maxLength={120} pattern="[A-Za-z0-9@._+\-]+" autoComplete="off" value={login} onChange={event => setLogin(event.target.value)} /></label>}
      {admin && <><label>Role<select value={role} onChange={event => { setRole(event.target.value as typeof role); setConfirmed(false); }}>
        <option value="OUTLET_ADMIN">Outlet administrator</option><option value="SUPER_ADMIN">Super administrator</option>
      </select></label>{role === 'OUTLET_ADMIN' && <OutletPicker value={outlet} onChange={setOutlet} activeOnly />}</>}
      {target ? <>
        <label className="check-label"><input type="checkbox" checked={active} onChange={event => { setActive(event.target.checked); setConfirmed(false); }} />Account active</label>
        <label>Reason<textarea required minLength={10} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label>
        {destructive && <label className="check-label"><input type="checkbox" required checked={confirmed} onChange={event => setConfirmed(event.target.checked)} />I confirm this access change and session revocation</label>}
      </> : <label className="check-label"><input type="checkbox" checked={issueLink} onChange={event => setIssueLink(event.target.checked)} />Issue a private activation link</label>}
      <Feedback error={error} /><div className="form-actions"><button className="button button-quiet" type="button" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="button button-solid" disabled={busy || (admin && role === 'OUTLET_ADMIN' && !outlet)}>{busy ? 'Saving…' : target ? 'Save account' : 'Create account'}</button></div>
    </form>
  </Modal>;
}
