import express, { type Request } from 'express';
import { z } from 'zod';
import type { Logger } from 'pino';
import {
  p03Operations, emptyQuerySchema, uuidSchema, attendanceQuerySchema, appChallengeSchema, attendancePunchSchema,
  hwChallengeSchema, hwBatchSchema, hwHeartbeatSchema
} from '@markora/contracts';
import { HttpError } from '../http/errors.js';
import { authenticationIp } from '../http/middleware.js';
import { AuthService } from './auth/service.js';
import { AttendanceService } from './attendance/service.js';
import { requireUniqueJsonKeys } from './attendance/signing.js';
import { TerminalService, type TerminalAuth } from './hardware/terminal.js';

function parse<T extends z.ZodType>(schema: T, value: unknown): z.infer<T> {
  const parsed = schema.safeParse(value);
  if (!parsed.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Check the request fields and try again.');
  return parsed.data;
}
export function p03Router(auth: AuthService | undefined, logger?: Logger) {
  const router = express.Router({ caseSensitive: true, strict: true });
  const attendance = auth ? new AttendanceService(auth) : undefined;
  const terminal = auth ? new TerminalService(auth, logger) : undefined;
  const handlers: Record<string, (r: Request, hw?: TerminalAuth) => Promise<unknown>> = {
    'get /me/state': r => attendance!.state(r.principal!),
    'get /me/attendance': r => attendance!.history(r.principal!, parse(attendanceQuerySchema, r.query)),
    'post /attendance/challenges': r => attendance!.challenge(r.principal!, parse(uuidSchema, r.get('X-Device-Id')), parse(appChallengeSchema, r.body)),
    'get /hardware/config': (_r, hw) => terminal!.config(hw!),
    'get /hardware/bindings': (_r, hw) => terminal!.bindings(hw!),
    'post /hardware/challenges': (r, hw) => terminal!.challenge(hw!, parse(hwChallengeSchema, r.body)),
    'post /hardware/events': (r, hw) => terminal!.batch(hw!, parse(hwBatchSchema, r.body).events, r.res!.locals.requestId),
    'get /hardware/events/{eventId}': (r, hw) => terminal!.status(hw!, parse(uuidSchema, r.params.eventId)),
    'post /hardware/heartbeat': (r, hw) => terminal!.heartbeat(hw!, parse(hwHeartbeatSchema, r.body))
  };
  for (const operation of p03Operations) {
    router[operation.method](operation.path.replace(/\{([A-Za-z]+)\}/g, ':$1'), async (request, response, next) => {
      try {
        if (!auth) throw new HttpError(503, 'DEPENDENCY_UNAVAILABLE', 'Markora attendance is not configured.', true);
        if (!operation.query) parse(emptyQuerySchema, request.query);
        const bytes = request.rawBody ?? Buffer.alloc(0);
        if (request.method === 'GET' && bytes.length) throw new HttpError(400, 'VALIDATION_ERROR', 'This endpoint requires an empty request body.');
        let hw: TerminalAuth | undefined;
        if (operation.path.startsWith('/hardware/')) {
          const exact = '/api/v1' + operation.path.replace('{eventId}', parsePathId(request, operation.path));
          if (request.originalUrl !== exact) throw new HttpError(400, 'VALIDATION_ERROR', 'Use the exact signed path without a query or trailing slash.');
          hw = await terminal!.authenticate({ deviceId: request.get('X-HW-Device-Id'), keyId: request.get('X-HW-Key-Id'), timestamp: request.get('X-HW-Timestamp'), nonce: request.get('X-HW-Nonce'), signature: request.get('X-HW-Signature') }, request.method, exact, bytes);
          if (operation.path === '/hardware/events') requireUniqueJsonKeys(bytes);
          await auth.rateLimit(authenticationIp(request, auth.config.onVercel), hw.deviceId, 'hardware');
        } else {
          const bearer = request.get('Authorization');
          if (!bearer?.startsWith('Bearer ') || bearer.length > 3000) throw new HttpError(401, 'AUTH_REQUIRED', 'Sign in to continue.');
          request.principal = await auth.authorize(bearer.slice(7));
          await auth.rateLimit(authenticationIp(request, auth.config.onVercel), request.principal.user.id, operation.path);
          if (operation.path === '/attendance/punches') {
            if (request.originalUrl !== '/api/v1/attendance/punches') throw new HttpError(400, 'VALIDATION_ERROR', 'Use the exact attendance signing path.');
            const result = await attendance!.punch(request.principal, parse(uuidSchema, request.get('X-Device-Id')), request.get('X-Device-Signature'), parse(attendancePunchSchema, request.body), bytes, response.locals.requestId);
            response.status(result.status).json(result.body); return;
          }
        }
        const handler = handlers[operation.method + ' ' + operation.path];
        if (!handler) throw new Error('Missing P03 contract handler');
        const result = await handler(request, hw);
        response.status(operation.status ?? 200).json({ data: operation.response!.parse(result), request_id: response.locals.requestId });
      } catch (error) { next(error); }
    });
  }
  return router;
}
function parsePathId(request: Request, path: string): string {
  return path.includes('{eventId}') ? parse(uuidSchema, request.params.eventId) : '';
}
