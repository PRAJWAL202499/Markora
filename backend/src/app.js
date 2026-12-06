import express from 'express';

export function apiError(res, status, code, message, fields = {}) {
  return res.status(status).json({ error: { code, message, fields } });
}

export function createApp({ webOrigin } = {}) {
  const app = express();
  app.disable('x-powered-by');

  app.use('/api/v1', (req, res, next) => {
    const origin = req.get('Origin');
    res.vary('Origin');
    if (origin && origin !== webOrigin) {
      return apiError(res, 403, 'FORBIDDEN', 'Origin is not allowed.');
    }
    if (origin) {
      res.set('Access-Control-Allow-Origin', origin);
      res.set('Access-Control-Allow-Credentials', 'true');
    }
    if (req.method === 'OPTIONS' && origin) {
      res.set('Access-Control-Allow-Methods', 'GET, POST');
      res.set('Access-Control-Allow-Headers', 'Content-Type, Authorization');
      return res.sendStatus(204);
    }
    next();
  });
  app.use(express.json({ limit: '16kb' }));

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
