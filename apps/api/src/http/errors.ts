import { errorResponseSchema } from '@markora/contracts';
import type { ErrorRequestHandler } from 'express';
import type { Logger } from 'pino';

export class HttpError extends Error {
  constructor(readonly status: number, readonly code: string, message: string, readonly retryable = false, readonly details: Record<string, unknown> = {}) {
    super(message);
    this.name = 'HttpError';
  }
}

export function errorHandler(logger: Logger): ErrorRequestHandler {
  return (error: unknown, _request, response, next) => {
    if (response.headersSent) { next(error); return; }
    let failure = error instanceof HttpError ? error : undefined;
    const type = typeof error === 'object' && error !== null && 'type' in error ? error.type : undefined;
    if (type === 'entity.too.large') failure = new HttpError(413, 'PAYLOAD_TOO_LARGE', 'The request body exceeds the allowed size.');
    if (type === 'entity.parse.failed') failure = new HttpError(400, 'VALIDATION_ERROR', 'A valid JSON object is required.');
    if (type === 'encoding.unsupported' || type === 'charset.unsupported') failure = new HttpError(415, 'UNSUPPORTED_MEDIA_TYPE', 'Use uncompressed UTF-8 JSON.');
    const code = typeof error === 'object' && error !== null && 'code' in error ? error.code : undefined;
    if (!failure && typeof code === 'string' && ['23505', '23503', '23514', '22003'].includes(code)) {
      failure = new HttpError(409, 'DATA_CONFLICT', 'The record conflicts with the current account or device state.');
    }
    if (!failure && typeof code === 'string' && (code.startsWith('08') || ['55P03', '57014', '57P01', 'ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT'].includes(code))) {
      failure = new HttpError(503, 'DEPENDENCY_UNAVAILABLE', 'The service is temporarily unavailable.', true);
    }
    if (!failure) {
      logger.error({ err: error, request_id: response.locals.requestId }, 'request_failed');
      failure = new HttpError(500, 'INTERNAL_ERROR', 'The request could not be completed.', true);
    }
    if (failure.status === 429) response.setHeader('Retry-After', '60');
    response.status(failure.status).json(errorResponseSchema.parse({
      error: { code: failure.code, message: failure.message, retryable: failure.retryable, details: failure.details },
      request_id: response.locals.requestId
    }));
  };
}
