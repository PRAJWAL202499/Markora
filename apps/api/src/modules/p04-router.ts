import express from 'express';
import { p04Operations, emptyQuerySchema, pairSchema, displayHeartbeatSchema } from '@markora/contracts';
import { HttpError } from '../http/errors.js';
import { authenticationIp } from '../http/middleware.js';
import { AuthService } from './auth/service.js';
import { DisplayService } from './displays/service.js';

export function p04Router(auth: AuthService | undefined) {
  const router = express.Router({ caseSensitive: true, strict: true }), displays = auth ? new DisplayService(auth) : undefined;
  for (const operation of p04Operations) {
    router[operation.method](operation.path, async (request, response, next) => {
      try {
        if (!auth || !displays) throw new HttpError(503, 'DEPENDENCY_UNAVAILABLE', 'Markora display service is not configured.', true);
        if (!emptyQuerySchema.safeParse(request.query).success || (operation.method === 'get' && (request.rawBody?.length ?? 0) > 0)) {
          throw new HttpError(400, 'VALIDATION_ERROR', 'Display requests do not accept query parameters or GET bodies.');
        }
        const ip = authenticationIp(request, auth.config.onVercel);
        let result: unknown;
        if (operation.path === '/display/pair') {
          const input = pairSchema.safeParse(request.body);
          if (!input.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Enter the one-time pairing token only.');
          await auth.rateLimit(ip, input.data.pairing_token, 'display-pair', { ip: 30, identity: 5 });
          result = await displays.pair(input.data.pairing_token, response.locals.requestId);
        } else {
          const match = /^Display ([A-Za-z0-9_-]{43})$/.exec(request.get('Authorization') ?? '');
          if (!match) throw new HttpError(401, 'DISPLAY_AUTH_REQUIRED', 'Pair this display to continue.');
          const credential = match[1]!, qr = operation.path === '/display/qr';
          const heartbeat = qr ? undefined : displayHeartbeatSchema.safeParse(request.body);
          if (heartbeat && !heartbeat.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Check the heartbeat fields.');
          try { await auth.rateLimit(ip, credential, qr ? 'display-qr' : 'display-heartbeat', qr ? { ip: 240, identity: 12 } : { ip: 60, identity: 6 }); }
          catch (error) {
            if (error instanceof HttpError && error.status === 429) await displays.recordRateLimit(credential, qr ? 'QR' : 'HEARTBEAT', response.locals.requestId);
            throw error;
          }
          result = qr ? await displays.qr(credential) : await displays.heartbeat(credential, heartbeat!.data!, response.locals.requestId);
        }
        const checked = operation.response!.safeParse(result);
        if (!checked.success) throw new Error('Invalid server display response');
        response.status(operation.status ?? 200).json({ data: checked.data, request_id: response.locals.requestId });
      } catch (error) { next(error); }
    });
  }
  return router;
}
