import { useState } from 'react';
import { activationSchema, pageSchema, userSchema, type User } from '@markora/contracts';
import { useAuth } from '../lib/auth.js';
import { useResource } from '../lib/useResource.js';
import { activationLink } from '../lib/activationLink.js';
import { AccountEditor } from '../components/AccountEditor.js';
import { ConfirmDialog } from '../components/Modal.js';
import { PageControls } from '../components/PageControls.js';
import { SecretPanel } from '../components/SecretPanel.js';
import { Feedback, Loading, ResourceError } from '../components/Feedback.js';

const adminsPage = pageSchema(userSchema);
export function Admins() {
  const { client } = useAuth();
  const [search, setSearch] = useState(''), [draft, setDraft] = useState(''), [cursor, setCursor] = useState<string | null>(null);
  const [editor, setEditor] = useState<User | 'create' | null>(null), [activation, setActivation] = useState<User | null>(null);
  const [link, setLink] = useState(''), [notice, setNotice] = useState('');
  const resource = useResource('/super/admins?limit=100&search=' + encodeURIComponent(search) + (cursor ? '&cursor=' + encodeURIComponent(cursor) : ''), adminsPage);
  return <>
    <div className="page-heading"><div><div className="eyebrow">ADMINISTRATIVE ACCESS</div><h1>Administrators</h1><p>System-wide and outlet-scoped accounts. MFA is required for administration.</p></div><button className="button button-solid" onClick={() => setEditor('create')}>Create administrator</button></div>
    <Feedback success={notice} />{link && <SecretPanel title="Administrator access link" value={link} onDismiss={() => setLink('')} />}
    <form className="search-form" onSubmit={event => { event.preventDefault(); setSearch(draft.trim()); setCursor(null); }}><label>Search administrators<input type="search" maxLength={120} value={draft} onChange={event => setDraft(event.target.value)} /></label><button className="button button-quiet">Search</button></form>
    <section className="data-panel">{resource.loading ? <Loading text="Loading administrators…" /> : resource.error ? <ResourceError message={resource.error} retry={resource.refresh} denied={resource.denied} /> :
      !resource.data?.items.length ? <div className="empty-state"><h2>No administrators found</h2><p>Try another search or create an account.</p></div> :
        <div className="table-scroll"><table><thead><tr><th>Name</th><th>Login</th><th>Access</th><th>Status</th><th>Actions</th></tr></thead><tbody>
          {resource.data.items.map(user => <tr key={user.id}><td>{user.name}</td><td>{user.login}</td><td>{user.role === 'SUPER_ADMIN' ? 'Super administrator' : 'Outlet administrator'}<span className="cell-detail">{user.mfa_enrolled ? 'MFA enrolled' : 'MFA enrollment required'}</span></td><td>{user.active ? 'Active' : 'Inactive'}</td>
            <td className="row-actions"><button className="text-link" onClick={() => setEditor(user)}>Edit account</button>{user.active && <button className="text-link" onClick={() => setActivation(user)}>Issue access link</button>}</td></tr>)}
        </tbody></table></div>}</section>
    <PageControls first previous={!!cursor} next={resource.data?.next_cursor} busy={resource.loading} onPrevious={() => setCursor(null)} onNext={() => setCursor(resource.data?.next_cursor ?? null)} />
    {editor && <AccountEditor admin target={editor === 'create' ? undefined : editor} onClose={() => setEditor(null)} onSaved={(token, warning) => {
      resource.refresh(); setNotice(warning ?? (editor === 'create' ? 'Administrator created.' : 'Administrative access updated.')); if (token) setLink(activationLink(token));
    }} />}
    {activation && <ConfirmDialog title="Issue administrator access link" description="A new link replaces any outstanding link. Existing MFA remains required after password setup or reset."
      onClose={() => setActivation(null)} onConfirm={async reason => {
        setLink(activationLink(activationSchema.parse(await client.request('/super/admins/' + activation.id + '/activation', 'POST', { reason }))));
        setNotice('Private administrator link issued.');
      }} />}
  </>;
}
