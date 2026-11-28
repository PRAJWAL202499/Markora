import express, { type Express } from 'express';
import cors from 'cors';
import helmet from 'helmet';
import type { Logger } from 'pino';
import { API_BASE_PATH } from '@markora/contracts';
import type { AppConfig } from './config/env.js';
import { Database, type Readiness } from './db/database.js';
import { HttpError, errorHandler } from './http/errors.js';
import { JSON_BODY_LIMIT, requestContext, requireJsonBody } from './http/middleware.js';
import { healthRouter } from './modules/health/router.js';
import { AuthService } from './modules/auth/service.js';
import { p02Router } from './modules/p02-router.js';
import { p03Router } from './modules/p03-router.js';
import { p04Router } from './modules/p04-router.js';
import { p0506Router } from './modules/p0506-router.js';
import { p07Router,type P07Dependencies } from './modules/p07-router.js';

export function createApp(config: AppConfig, database: Readiness, logger: Logger,dependencies:P07Dependencies={}): Express {
  const app = express();
  app.disable('x-powered-by');
  app.set('query parser', 'simple');
  app.set('case sensitive routing', true);
  app.set('strict routing', true);
  app.use(requestContext(logger));
  app.use(helmet({ crossOriginResourcePolicy: { policy: 'same-site' } }));
  app.use(cors({
    origin(origin, callback) {
      if (origin && !config.allowedWebOrigins.includes(origin)) {
        callback(new HttpError(403, 'ORIGIN_FORBIDDEN', 'This origin is not allowed.'));
      } else { callback(null, true); }
    },
    credentials: true,
    methods: ['GET', 'POST', 'PATCH', 'PUT', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization', 'X-CSRF-Token', 'X-Device-Id', 'X-Device-Signature', 'X-HW-Device-Id', 'X-HW-Key-Id', 'X-HW-Timestamp', 'X-HW-Nonce', 'X-HW-Signature'],
    exposedHeaders: ['X-Request-Id'],
    maxAge: 600
  }));
  app.use(requireJsonBody);
  const parser = (limit: number) => express.json({
    limit,
    strict: true,
    inflate: false,
    verify(request, _response, bytes) {
      try { new TextDecoder('utf-8', { fatal: true }).decode(bytes); } catch { throw new HttpError(400, 'VALIDATION_ERROR', 'Use valid UTF-8 JSON bytes.'); }
      (request as express.Request).rawBody = Buffer.from(bytes);
    }
  });
  const regularJson = parser(JSON_BODY_LIMIT), hardwareJson = parser(256 * 1024);
  app.use((request, response, next) => (request.path === '/api/v1/hardware/events' ? hardwareJson : regularJson)(request, response, next));
  app.use(API_BASE_PATH, healthRouter(database, logger));
  const auth = database instanceof Database && config.auth ? new AuthService(database, config) : undefined;
  app.use(API_BASE_PATH, p02Router(auth));
  app.use(API_BASE_PATH, p03Router(auth, logger));
  app.use(API_BASE_PATH, p04Router(auth));
  app.use(API_BASE_PATH, p0506Router(auth, logger, Boolean(dependencies.archiveStore || config.dropbox)));
  app.use(API_BASE_PATH, p07Router(auth,dependencies));
  app.use((_request, _response, next) => next(new HttpError(404, 'RESOURCE_NOT_FOUND', 'The requested resource was not found.')));
  app.use(errorHandler(logger));
  return app;
}
