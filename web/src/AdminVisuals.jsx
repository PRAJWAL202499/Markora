import React from 'react';

const paths = {
  Overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  Employees: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M20 21v-2a4 4 0 0 0-3-3.87 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M17 3.2a4 4 0 0 1 0 7.6',
  Outlets: 'M3 9l2-6h14l2 6 M3 9h18v1a3 3 0 0 1-5 2 3 3 0 0 1-4 0 3 3 0 0 1-4 0 3 3 0 0 1-5-2z M5 13v8h14v-8 M9 21v-6h5v6',
  Shifts: 'M22 12a10 10 0 1 1-20 0 10 10 0 0 1 20 0z M12 6v6l4 2',
  Devices: 'M8 2h8a2 2 0 0 1 2 2v16a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2z M11 18h2',
  'Outlet admins': 'M12 2l8 3v6c0 5-4 9-8 11-4-2-8-6-8-11V5z M8.5 11.5l2.5 2.5 4.5-5',
  Kiosk: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h3v3h4v4h-4 M14 20v1',
  Settings: 'M4 6h16 M4 12h16 M4 18h16 M8 4v4 M16 10v4 M10 16v4',
  Attendance: 'M4 4h16v16H4z M4 9h16 M8 2v4 M16 2v4 M8 14l2 2 5-4',
  Reviews: 'M7 4H4v17h16V4h-3 M8 3h8v4H8z M8 12h8 M8 16h5',
  'Bulk attendance': 'M8 5h13 M8 12h13 M8 19h13 M3 5h1 M3 12h1 M3 19h1',
  Reports: 'M4 3v17h17 M8 16v-4 M13 16V8 M18 16V5',
  Notifications: 'M18 8a6 6 0 0 0-12 0c0 6-2 7-2 8h16c0-1-2-2-2-8 M10 20a2 2 0 0 0 4 0',
  Exports: 'M6 3h8l4 4v14H6z M14 3v5h4 M12 11v7 M9 15l3 3 3-3',
  plus: 'M12 5v14 M5 12h14',
  download: 'M12 3v13 M7 11l5 5 5-5 M4 16v5h16v-5',
  upload: 'M12 16V3 M7 8l5-5 5 5 M4 16v5h16v-5',
  search: 'M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0z M15 15l6 6',
  logout: 'M10 4H4v16h6 M9 12h12 M16 7l5 5-5 5',
};

export function AdminIcon({ name }) {
  return <svg className="admin-icon" aria-hidden="true" width="18" height="18" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={paths[name]} />
  </svg>;
}

export function StatusBadge({ status, children }) {
  return <span className="status-badge" data-status={status}>{children}</span>;
}
