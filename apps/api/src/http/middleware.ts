import { randomUUID } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { isIP } from 'node:net';
import type { Request, RequestHandler } from 'express';
import type { Logger } from 'pino';
import { emptyQuerySchema } from '@markora/contracts';
import { HttpError } from './errors.js';

export const JSON_BODY_LIMIT = 64 * 1024;

export function authenticationIp(request: Request, onVercel: boolean): string {
  // Vercel supplies x-real-ip. Direct/local requests never trust proxy headers.
  const platformIp = onVercel ? request.get('x-real-ip') : undefined;
  return platformIp && isIP(platformIp) ? platformIp : request.socket.remoteAddress ?? 'unknown';
}

export function requestContext(logger: Logger): RequestHandler {
  return (request, response, next) => {
    const start = performance.now();
    response.locals.requestId = randomUUID();
    response.setHeader('X-Request-Id', response.locals.requestId);
    response.setHeader('Cache-Control', 'no-store');
    response.on('finish', () => {
      logger.info({
        request_id: response.locals.requestId,
        method: request.method,
        route: typeof request.route?.path === 'string' ? request.route.path : 'unmatched',
        status_code: response.statusCode,
        duration_ms: Math.round(performance.now() - start)
      }, 'request_completed');
    });
    next();
  };
}

export const requireJsonBody: RequestHandler = (request, _response, next) => {
  const hasBody = request.headers['transfer-encoding'] !== undefined || Number(request.headers['content-length'] ?? 0) > 0;
  if (hasBody && !request.is('application/json')) {
    next(new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use uncompressed UTF-8 JSON.'));
    return;
  }
  next();
};

export const validateEmptyRequest: RequestHandler = (request, _response, next) => {
  if (!emptyQuerySchema.safeParse(request.query).success || (request.rawBody?.length ?? 0) > 0) {
    next(new HttpError(400, 'VALIDATION_ERROR', 'This endpoint does not accept query parameters or a request body.'));
    return;
  }
  next();
};
