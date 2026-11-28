import { Router } from 'express';
import type { Logger } from 'pino';
import { healthOperations, healthResponseSchema } from '@markora/contracts';
import type { Readiness } from '../../db/database.js';
import { HttpError } from '../../http/errors.js';
import { validateEmptyRequest } from '../../http/middleware.js';

export function healthRouter(database: Readiness, logger: Logger): Router {
  const router = Router({ caseSensitive: true, strict: true });
  for (const operation of healthOperations) {
    router.get(operation.path, validateEmptyRequest, async (_request, response) => {
      if (operation.path === '/health/ready') {
        try { await database.checkReady(); } catch (error) {
          logger.warn({ err: error, request_id: response.locals.requestId }, 'database_readiness_failed');
          throw new HttpError(503, 'DEPENDENCY_UNAVAILABLE', 'The service is temporarily unavailable.', true);
        }
      }
      response.json(healthResponseSchema.parse({ data: { status: 'OK' }, request_id: response.locals.requestId }));
    });
  }
  return router;
}
