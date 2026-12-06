import express from 'express';
import { adminAttendanceRouter } from './admin-attendance.js';
import { attendanceBulkRouter } from './attendance-bulk.js';
import { attendanceReportsRouter } from './attendance-reports.js';
import { attendanceRouter } from './attendance.js';
import { authRouter } from './auth.js';
import { devicesRouter } from './devices.js';
import { dropboxRouter } from './dropbox-routes.js';
import { employeesRouter } from './employees.js';
import { exportsRouter, scheduledExportHandler } from './export-routes.js';
import { apiError } from './http.js';
import { kiosksRouter } from './kiosks.js';
import { notificationsRouter } from './notifications.js';
import { outletAdminsRouter } from './outlet-admins.js';
import { outletsRouter } from './outlets.js';
import { settingsRouter } from './settings.js';
import { shiftsRouter } from './shifts.js';

export function createApp({
  webOrigin, trustProxyHops = 0, pool, sendVerification, sendRecovery, dropbox, exportTriggerSecret,
  qrSecret, now = () => new Date(),
} = {}) {
  const app = express();
  app.disable('x-powered-by');
  app.set('trust proxy', trustProxyHops);
  app.get('/healthz', (_req, res) => res.set('Cache-Control', 'no-store').status(204).end());

  app.use('/api/v1', (req, res, next) => {
    const origin = req.get('Origin');
    res.vary('Origin');
    if (origin && origin !== webOrigin) {
      return apiError(res, 403, 'FORBIDDEN', 'Origin is not allowed.');
    }
    if (origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Credentials', 'true');
      res.set('Access-Control-Expose-Headers', 'Content-Disposition');
    }
    if (req.method === 'OPTIONS' && origin) {
      res.set('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      return res.sendStatus(204);
    }
    next();
  });
  app.use(express.json({ limit: '16kb' }));
  if (pool) {
    app.post('/internal/exports/run', scheduledExportHandler({ pool, dropbox, exportTriggerSecret, now }));
    app.use('/api/v1/auth', authRouter({ pool, webOrigin, sendVerification, sendRecovery }));
    app.use('/api/v1/outlets', outletsRouter({ pool, webOrigin }));
    app.use('/api/v1/outlet-admins', outletAdminsRouter({ pool, webOrigin }));
    app.use('/api/v1/shifts', shiftsRouter({ pool, webOrigin }));
    app.use('/api/v1/employees', employeesRouter({ pool, webOrigin }));
    app.use('/api/v1/devices', devicesRouter({ pool, webOrigin }));
    app.use('/api/v1/dropbox', dropboxRouter({ pool, webOrigin, dropbox, now }));
    app.use('/api/v1/exports', exportsRouter({ pool, webOrigin, now }));
    app.use('/api/v1/settings', settingsRouter({ pool, webOrigin, now }));
    app.use('/api/v1/kiosks', kiosksRouter({ pool, webOrigin, qrSecret, now }));
    app.use('/api/v1/reports', attendanceReportsRouter({ pool, webOrigin, now }));
    app.use('/api/v1/notifications', notificationsRouter({ pool, webOrigin, now }));
    app.use('/api/v1', attendanceBulkRouter({ pool, webOrigin, now }));
    app.use('/api/v1', adminAttendanceRouter({ pool, webOrigin, now }));
    app.post('/api/v1/attendance/punch', (req, _res, next) => {
      req.punchReceivedAt = now();
      next();
    });
    app.use('/api/v1/attendance', attendanceRouter({ pool, webOrigin, qrSecret, now }));
  }

  app.use((_req, res) => apiError(res, 404, 'NOT_FOUND', 'Route not found.'));
  app.use((error, _req, res, next) => {
    if (res.headersSent) return next(error);
    if (error.type === 'entity.parse.failed' || error.type === 'entity.too.large' || error.status === 415) {
      return apiError(res, 400, 'INVALID_INPUT', 'Invalid JSON request body.');
    }
    console.error('An API request failed unexpectedly.');
    return apiError(res, 500, 'INTERNAL_ERROR', 'An unexpected error occurred.');
  });

  return app;
}
