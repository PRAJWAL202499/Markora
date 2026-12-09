import React, { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { dashboardDestination, SessionStatus, useSession } from './AuthRoutes.jsx';

function PublicPage({ children }) {
  return <div className="public-site">
    <header className="public-header">
      <Link className="wordmark" to="/"><span className="mark" aria-hidden="true" />Markora</Link>
      <nav aria-label="Public pages"><Link to="/download">Android app</Link></nav>
    </header>
    <main className="public-content">{children}</main>
  </div>;
}

export function HomePage() {
  return <PublicPage>
    <h1>Attendance for every outlet</h1>
    <p>Manage employees, shifts and attendance across your organization. Employees check in and out with the Markora Android app.</p>
    <div className="actions">
      <Link className="secondary accent-action link-button" to="/access">Open Dashboard</Link>
      <Link className="secondary link-button" to="/register">Register an organization</Link>
    </div>
  </PublicPage>;
}

export function AccessPage() {
  const { session, check } = useSession();
  const [started, setStarted] = useState(false);
  useEffect(() => {
    check();
    setStarted(true);
  }, [check]);

  if (started && session.status === 'ready' && session.user) {
    return <Navigate replace to={session.user.mustChangePassword ? '/change-password' : dashboardDestination(session.user)} />;
  }
  return <PublicPage>
    <h1>Open Dashboard</h1>
    {started && session.status === 'ready' ? <>
      <p>Choose the type of administrator account you use.</p>
      <div className="public-access">
        <Link className="secondary link-button" to="/login?access=organization">Organization administrator</Link>
        <Link className="secondary link-button" to="/login?access=outlet">Outlet administrator</Link>
      </div>
      <Link className="text-action" to="/register">Register an organization</Link>
    </> : <SessionStatus />}
  </PublicPage>;
}

export function DownloadPage() {
  const url = import.meta.env.VITE_ANDROID_DOWNLOAD_URL?.trim();
  return <PublicPage>
    <h1>Markora for Android</h1>
    <p>Use the app to scan your outlet’s kiosk QR code and view your attendance.</p>
    {url ? <a className="secondary accent-action link-button" href={url}>Download for Android</a>
      : <p role="status">A download link hasn’t been published yet. Ask your organization administrator for the app.</p>}
  </PublicPage>;
}

export function NotFoundPage() {
  return <PublicPage>
    <h1>Page not found</h1>
    <Link className="text-action" to="/">Return to Markora</Link>
  </PublicPage>;
}
