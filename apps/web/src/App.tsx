import { Routes, Route, Navigate, Link } from 'react-router-dom';
import { PRODUCT_NAME } from '@markora/contracts';
import { AdminLayout } from './components/AdminLayout.js';
import { AttendanceDashboard as Overview } from './pages/Attendance.js';
import { Corrections } from './pages/Corrections.js';
import { Reviews, ReviewDetails } from './pages/Reviews.js';
import { Reports } from './pages/Reports.js';
import { Archives } from './pages/Archives.js';
import { SystemStatus } from './pages/SystemStatus.js';
import { Display } from './pages/Display.js';
import { AuthProvider } from './components/AuthProvider.js';
import { AuthGate } from './components/AuthGate.js';
import { Login } from './pages/Login.js';
import { Activate } from './pages/Activate.js';
import { MfaEnrollment } from './pages/MfaEnrollment.js';
import { Employees, EmployeeDetails } from './pages/Employees.js';
import { Admins } from './pages/Admins.js';
import { Outlets } from './pages/Outlets.js';
import { HardwareAdministration, HardwareBindings } from './pages/Hardware.js';
import { Audit } from './pages/Audit.js';
import { Security } from './pages/Security.js';
import { Outlet } from 'react-router-dom';
import type { BrowserApi } from './lib/api.js';

function SessionRoot({ client }: { client?: BrowserApi | undefined }) {
  return <AuthProvider client={client}><Outlet /></AuthProvider>;
}
export function App({ client }: { client?: BrowserApi | undefined }) {
  return <Routes>
    <Route path="/" element={<Navigate to="/admin" replace />} />
    <Route element={<SessionRoot client={client} />}>
      <Route path="/admin/login" element={<Login />} />
      <Route path="/admin/activate" element={<Activate />} />
      <Route path="/admin/password-reset" element={<Activate reset />} />
      <Route element={<AuthGate bootstrap />}><Route path="/admin/mfa" element={<MfaEnrollment />} /></Route>
      <Route element={<AuthGate />}><Route path="/admin" element={<AdminLayout />}>
        <Route index element={<Overview />} />
        <Route path="employees" element={<Employees />} />
        <Route path="employees/:employeeId" element={<EmployeeDetails />} />
        <Route path="employees/:employeeId/corrections" element={<Corrections />} />
        <Route path="reviews" element={<Reviews />} />
        <Route path="reviews/:reviewId" element={<ReviewDetails />} />
        <Route path="reports" element={<Reports />} />
        <Route path="archives" element={<Archives />} />
        <Route path="hardware" element={<HardwareAdministration />} />
        <Route path="hardware/:hwDeviceId" element={<HardwareBindings />} />
        <Route path="audit" element={<Audit />} />
        <Route path="security" element={<Security />} />
        <Route path="status" element={<SystemStatus />} />
        <Route element={<AuthGate superOnly />}>
          <Route path="outlets" element={<Outlets />} />
          <Route path="admins" element={<Admins />} />
          <Route path="displays" element={<HardwareAdministration displays />} />
        </Route>
      </Route></Route>
    </Route>
    <Route path="/display" element={<Display />} />
    <Route path="*" element={<main className="not-found"><span className="wordmark">{PRODUCT_NAME}</span><h1>Page not found</h1><Link className="text-link" to="/admin">Return to your workspace →</Link></main>} />
  </Routes>;
}
