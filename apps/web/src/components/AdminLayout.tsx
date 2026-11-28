import { NavLink, Link, Outlet } from 'react-router-dom';
import { PRODUCT_NAME } from '@markora/contracts';
import { useState } from 'react';
import { useAuth } from '../lib/auth.js';
import { Feedback } from './Feedback.js';

function NavIcon({ status = false }: { status?: boolean }) {
  return <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.5" aria-hidden="true">
    {status ? <path d="M3 12h4l3-7 4 14 3-7h4" /> : <><rect x="4" y="4" width="6" height="6" rx="1" /><rect x="14" y="4" width="6" height="6" rx="1" /><rect x="4" y="14" width="6" height="6" rx="1" /><rect x="14" y="14" width="6" height="6" rx="1" /></>}
  </svg>;
}

export function AdminLayout() {
  const { client, state } = useAuth();
  const [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  return <div className="admin-layout">
    <a href="#main-content" className="skip-link">Skip to content</a>
    <aside className="sidebar">
      <Link className="wordmark" to="/admin" aria-label={PRODUCT_NAME + ' home'}>{PRODUCT_NAME}</Link>
      <div className="sidebar-label">WORKSPACE</div>
      <nav className="admin-nav" aria-label="Administration">
        <NavLink to="/admin" end><NavIcon />Overview</NavLink>
        <NavLink to="/admin/employees"><NavIcon />Employees</NavLink>
        <NavLink to="/admin/hardware"><NavIcon />Terminals</NavLink>
        {state.user?.role === 'SUPER_ADMIN' && <><NavLink to="/admin/outlets"><NavIcon />Outlets</NavLink>
          <NavLink to="/admin/admins"><NavIcon />Administrators</NavLink>
          <NavLink to="/admin/displays"><NavIcon />Displays</NavLink></>}
        <NavLink to="/admin/reviews"><NavIcon />Review queue</NavLink>
        <NavLink to="/admin/reports"><NavIcon />Reports</NavLink>
        <NavLink to="/admin/archives"><NavIcon />Historical archives</NavLink>
        <NavLink to="/admin/audit"><NavIcon />Audit trail</NavLink>
        <NavLink to="/admin/security"><NavIcon />Account security</NavLink>
        <NavLink to="/admin/status"><NavIcon status />System status</NavLink>
      </nav>
      <div className="sidebar-note"><span className="note-mark" aria-hidden="true" />{state.user?.name}<br />{state.user?.role === 'SUPER_ADMIN' ? 'Super administrator' : 'Outlet administrator'}</div>
      <div className="sidebar-footer">Attendance workspace</div>
    </aside>
    <div className="main-column">
      <header className="topbar"><span>Administration</span><div className="topbar-actions"><Link className="text-link" to="/display">Outlet display <span aria-hidden="true">↗</span></Link>
        <button className="button button-quiet" disabled={busy} onClick={async () => {
          setBusy(true); setError(undefined); try { await client.logout(); } catch (failure) { setError(failure); } finally { setBusy(false); }
        }}>{busy ? 'Signing out…' : 'Sign out'}</button></div></header>
      <main id="main-content" className="main-content"><Feedback error={error} /><Outlet /></main>
      <footer className="main-footer">{PRODUCT_NAME}<span>Outlet administration</span></footer>
    </div>
  </div>;
}
