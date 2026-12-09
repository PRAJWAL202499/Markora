import React, { useEffect, useState } from 'react';
import { Link, Navigate } from 'react-router';
import { dashboardDestination, SessionStatus, useSession } from './AuthRoutes.jsx';
import { androidRelease } from './androidRelease.js';
import { AndroidPreview, IllustrationIcon } from './home/AttendanceIllustrations.jsx';

export { HomePage } from './home/HomePage.jsx';

function PublicPage({ children, contentClass = '' }) {
  return <div className="public-site">
    <header className="public-header">
      <Link className="wordmark" to="/"><span className="mark" aria-hidden="true" />Markora</Link>
      <nav aria-label="Public pages"><Link to="/download">Android app</Link></nav>
    </header>
    <main className={`public-content ${contentClass}`.trim()}>{children}</main>
  </div>;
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
  return <PublicPage contentClass="android-download">
    <div className="android-download-intro">
      <div>
        <h1>Markora for Android</h1>
        <p>Use the app to scan your outlet’s kiosk QR code and view your attendance.</p>
        {androidRelease ? <>
          <p className="android-release-version">Version {androidRelease.version}</p>
          <a className="secondary accent-action link-button" href={androidRelease.url}>
            <IllustrationIcon name="download" /> Download APK
          </a>
        </> : <p className="android-release-unavailable" role="status">
          <strong>APK unavailable</strong>
          <span>A download link hasn’t been published yet. Ask your organization administrator for the app.</span>
        </p>}
      </div>
      <AndroidPreview />
    </div>
    <section className="android-install" aria-labelledby="android-install-title">
      <h2 id="android-install-title">Install on Android</h2>
      <ol>
        <li>Download the APK on your Android phone and open the file.</li>
        <li>If Android asks for permission, open Settings from the prompt and turn on <strong>Allow from this source</strong> for the app that opened the file.</li>
        <li>Return to the installer and tap <strong>Install</strong> to confirm. You can turn the permission off again afterward.</li>
      </ol>
      <h2>Sign in and get device approval</h2>
      <p>Use the organization code, username and password your organization gives you. Your administrator must approve your device before you can scan a kiosk QR code.</p>
    </section>
  </PublicPage>;
}

export function NotFoundPage() {
  return <PublicPage>
    <h1>Page not found</h1>
    <Link className="text-action" to="/">Return to Markora</Link>
  </PublicPage>;
}
