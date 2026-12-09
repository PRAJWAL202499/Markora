import React from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter, Navigate, Route, Routes, useLocation } from 'react-router';
import { EmployeePage, LoginPage, PasswordPage, RecoveryPage, RegisterPage, RequireSession, SessionProvider } from './AuthRoutes.jsx';
import { dashboardRoutes } from './Dashboard.jsx';
import { AccessPage, DownloadPage, HomePage, NotFoundPage } from './PublicPages.jsx';
import { KioskDisplay } from './Kiosk.jsx';
import './styles.css';
import './admin.css';
import './public.css';

function LegacySettings() {
  const { search } = useLocation();
  return <Navigate to={{ pathname: '/dashboard/settings', search }} replace />;
}

function HomeEntry() {
  const { search } = useLocation();
  const params = new URLSearchParams(search);
  const action = params.get('auth');
  if (action === 'verify-email' || action === 'reset-password') {
    return <RecoveryPage key={action} action={action} />;
  }
  if (action === 'forgot-password') return <Navigate to="/forgot-password" replace />;
  if (params.has('dropbox')) return <LegacySettings />;
  return <HomePage />;
}

function App() {
  return <BrowserRouter>
    <SessionProvider>
      <Routes>
        <Route path="/" element={<HomeEntry />} />
        <Route path="/access" element={<AccessPage />} />
        <Route path="/login" element={<LoginPage />} />
        <Route path="/register" element={<RegisterPage />} />
        <Route path="/download" element={<DownloadPage />} />
        <Route path="/forgot-password" element={<RecoveryPage key="forgot" action="forgot-password" />} />
        <Route path="/verify-email" element={<RecoveryPage key="verify" action="verify-email" />} />
        <Route path="/reset-password" element={<RecoveryPage key="reset" action="reset-password" />} />
        <Route path="/settings" element={<LegacySettings />} />
        <Route path="/kiosk" element={<KioskDisplay />} />
        <Route element={<RequireSession />}>
          {dashboardRoutes}
          <Route path="/employee" element={<EmployeePage />} />
        </Route>
        <Route element={<RequireSession changingPassword />}>
          <Route path="/change-password" element={<PasswordPage />} />
        </Route>
        <Route path="*" element={<NotFoundPage />} />
      </Routes>
    </SessionProvider>
  </BrowserRouter>;
}

createRoot(document.getElementById('root')).render(<App />);
