import React, { useEffect, useState } from 'react';
import { Link, Navigate, NavLink, Outlet, Route, useLocation, useNavigate, useOutletContext, useSearchParams } from 'react-router';
import { DashboardHeader, useSession, useSignOut } from './AuthRoutes.jsx';
import { AttendanceSettings, DeviceManagement, EmployeeManagement, OutletManagement, ShiftManagement } from './Management.jsx';
import { OutletAdmins } from './OutletAdmins.jsx';
import { AttendanceRecords, BulkAttendance, queryPath } from './AttendanceAdmin.jsx';
import { AttendanceReports, Notifications } from './AttendanceReports.jsx';
import { AdminIcon } from './AdminVisuals.jsx';
import { DashboardDataProvider, Result, useDashboardData, useData } from './ManagementUi.jsx';
import { ExportHistory } from './DropboxExports.jsx';
import { KioskAdmin, KioskDisplay } from './Kiosk.jsx';

const groups = [
  { label: 'Workspace', pages: [
    { label: 'Overview', path: 'overview', element: <Overview /> },
  ] },
  { label: 'Organization', pages: [
    { label: 'Employees', path: 'employees', element: <WithOutlets Page={EmployeeManagement} /> },
    { label: 'Outlets', path: 'outlets', element: <WithOutlets Page={OutletManagement} /> },
    { label: 'Shifts', path: 'shifts', element: <WithOutlets Page={ShiftManagement} /> },
    { label: 'Devices', path: 'devices', element: <WithOutlets Page={DeviceManagement} /> },
  ] },
  { label: 'Attendance', pages: [
    { label: 'Attendance', path: 'attendance', element: <WithOutlets Page={AttendanceRecords} key="attendance" /> },
    { label: 'Reviews', path: 'reviews', element: <WithOutlets Page={AttendanceRecords} key="reviews" reviews /> },
    { label: 'Bulk attendance', path: 'bulk-attendance', element: <WithOutlets Page={BulkAttendance} /> },
    { label: 'Reports', path: 'reports', element: <WithOutlets Page={AttendanceReports} /> },
  ] },
  { label: 'Administration', pages: [
    { label: 'Kiosk', path: 'kiosks', element: <WithOutlets Page={KiosksPage} /> },
    { label: 'Outlet admins', path: 'outlet-admins', element: <WithOutlets Page={OutletAdmins} />, ownerOnly: true },
    { label: 'Settings', path: 'settings', element: <SettingsPage />, ownerOnly: true },
    { label: 'Exports', path: 'exports', element: <ExportsPage />, ownerOnly: true },
  ] },
];

export const dashboardRoutes = <Route path="/dashboard" element={<DashboardEntry />}>
  <Route index element={<Navigate to="overview" replace />} />
  {groups.flatMap(({ pages }) => pages.map(({ path, element, ownerOnly }) =>
    <Route key={path} path={path} element={ownerOnly ? <RequireOwner>{element}</RequireOwner> : element} />))}
  <Route path="notifications" element={<NotificationsPage />} />
  <Route path="*" element={<DashboardNotFound />} />
</Route>;

function DashboardEntry() {
  const { session: { user } } = useSession();
  if (user.role === 'EMPLOYEE') return <Navigate to="/employee" replace />;
  if (user.role !== 'SUPER_ADMIN' && user.role !== 'OUTLET_ADMIN') return <Navigate to="/login" replace />;
  return <DashboardDataProvider key={user.id}>
    <DashboardLayout user={user} />
  </DashboardDataProvider>;
}

function DashboardLayout({ user }) {
  const owner = user.role === 'SUPER_ADMIN';
  const cache = useDashboardData();
  const { pathname } = useLocation();
  const { error, busy, signOut } = useSignOut();
  const [notice, setNotice] = useState('');
  const [notificationPage, setNotificationPage] = useState(1);
  const notifications = useData(queryPath('notifications', {}, notificationPage));
  const unread = notifications.data?.unreadCount ?? 0;

  useEffect(() => setNotice(''), [pathname]);

  function changed(text, ...resources) {
    cache.invalidate(...resources);
    setNotice(text);
  }

  return <div className="dashboard admin">
    <DashboardHeader user={user} admin busy={busy} signOut={signOut} notifications={
      <NavLink to="notifications" className="secondary notification-bell" title="Notifications"
        aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
        onClick={() => { if (pathname !== '/dashboard/notifications') notifications.retry(); }}>
        <AdminIcon name="Notifications" />
        {unread > 0 && <span className="notification-count" aria-hidden="true">{unread}</span>}
      </NavLink>
    } />
    <div className="dashboard-layout">
      <nav className="manage-nav" aria-label="Workspace sections">
        {groups.map(({ label, pages }) => <div className="nav-group" key={label} role="group" aria-label={label}>
          <span className="nav-label" aria-hidden="true">{label}</span>
          {pages.filter(page => owner || !page.ownerOnly).map(page => <NavLink key={page.path} to={page.path} end>
            <AdminIcon name={page.label} />{page.label}
          </NavLink>)}
        </div>)}
      </nav>
      <main className="dashboard-content" aria-labelledby="page-title">
        {error && <p className="error" role="alert">{error}</p>}
        {notice && <p className="notice" role="status">{notice}</p>}
        <Outlet context={{ user, owner, changed, notifications, setNotificationPage }} />
      </main>
    </div>
  </div>;
}

function RequireOwner({ children }) {
  const { owner } = useOutletContext();
  return owner ? children : <Navigate to="/dashboard/overview" replace />;
}

function WithOutlets({ Page, ...props }) {
  const { user, owner, changed } = useOutletContext();
  const state = useData('outlets', true);
  return <Result state={state}>{outlets => <Page outlets={outlets} owner={owner}
    user={user} organizationCode={user.organizationCode} changed={changed} {...props} />}</Result>;
}

function Overview() {
  return <section aria-labelledby="overview-heading">
    <div className="manage-heading"><h2 id="overview-heading">Overview</h2></div>
    <div className="actions">
      <Link className="secondary link-button" to="/dashboard/employees">Manage employees</Link>
      <Link className="secondary link-button" to="/dashboard/reviews">Review attendance</Link>
    </div>
  </section>;
}

function KiosksPage({ owner, user, outlets, changed }) {
  return owner ? <KioskAdmin outlets={outlets} changed={changed} />
    : <KioskDisplay embedded outletId={user.outletId} outletName={outlets.find(item => item.id === user.outletId)?.name} />;
}

function SettingsPage() {
  const [params, setParams] = useSearchParams();
  const [callback, setCallback] = useState(null);
  const dropbox = params.get('dropbox');
  useEffect(() => {
    if (dropbox === null) return;
    setCallback(dropbox);
    const next = new URLSearchParams(params);
    next.delete('dropbox');
    setParams(next, { replace: true });
  }, [dropbox, params, setParams]);
  return <AttendanceSettings dropboxCallback={dropbox ?? callback} />;
}

function ExportsPage() {
  const [params, setParams] = useSearchParams();
  const relatedId = params.get('exportId');
  return <ExportHistory key={relatedId ?? 'all'} relatedId={relatedId} clearRelated={() => {
    const next = new URLSearchParams(params);
    next.delete('exportId');
    setParams(next);
  }} />;
}

function NotificationsPage() {
  const { notifications, setNotificationPage, owner, changed } = useOutletContext();
  const navigate = useNavigate();
  return <Notifications state={notifications} setPage={setNotificationPage} changed={changed}
    openReviews={() => navigate('/dashboard/reviews')}
    openExport={owner ? id => navigate('/dashboard/exports?' + new URLSearchParams({ exportId: id })) : undefined} />;
}

function DashboardNotFound() {
  return <>
    <div className="manage-heading"><h2>Page not found</h2></div>
    <Link className="text-action" to="/dashboard/overview">Dashboard overview</Link>
  </>;
}
