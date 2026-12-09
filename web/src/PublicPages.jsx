import React, { useEffect } from 'react';
import { Link, useLocation } from 'react-router';
import { useDashboardAccess } from './AuthRoutes.jsx';
import { AccountHeader, OutletMap } from './AuthUi.jsx';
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

const accessOptions = [
  { title: 'Super Admin', description: 'Manage your entire organization, outlets and workforce.', icon: 'overview', to: '/login?access=organization' },
  { title: 'Outlet Admin', description: 'Manage employees and attendance at your assigned outlet.', icon: 'outlet', to: '/login?access=outlet' },
  { title: 'Create a New Organization', description: 'Set up your own Markora workspace.', icon: 'people', to: '/register' },
];

export function AccessPage() {
  const { search, state } = useLocation();
  const { open, busy } = useDashboardAccess();
  // This entry also supports opening the homepage link in a new tab.
  const checkingLink = new URLSearchParams(search).get('open') === 'dashboard';
  useEffect(() => {
    if (checkingLink) void open(true);
  }, [checkingLink, open]);

  const downloadLabel = <><IllustrationIcon name="download" /> Download Android app</>;
  return <div className="account-site">
    <AccountHeader showAccess={false} />
    <main className="account-wrap account-access">
      <div>
        <header>
          <h1>Open Dashboard</h1>
          <p>Choose how you use Markora.</p>
        </header>
        {checkingLink || busy ? <p role="status">Checking session…</p> : <>
          {state?.sessionUnavailable && <div className="notice">
            <span role="alert">Could not check your session. Try again or choose an account to sign in.</span>
            {' '}<button className="text-action" type="button" onClick={() => void open(true)}>Retry</button>
          </div>}
          {state?.notice && <p className="notice" role="status">{state.notice}</p>}
          <ul className="access-options">
            {accessOptions.map(({ title, description, icon, to }) => <li key={to}>
              <Link to={to}>
                <span className="access-option-icon"><IllustrationIcon name={icon} /></span>
                <span><strong>{title}</strong><span className="access-option-description">{description}</span></span>
              </Link>
            </li>)}
          </ul>
        </>}
        <div className="access-download">
          <span>For employees</span>
          {androidRelease ? <a className="text-action" href={androidRelease.url}>{downloadLabel}</a>
            : <Link className="text-action" to="/download">{downloadLabel}</Link>}
        </div>
      </div>
      <OutletMap />
    </main>
  </div>;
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
