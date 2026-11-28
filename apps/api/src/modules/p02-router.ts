import express, { type Request, type RequestHandler } from 'express';
import { z } from 'zod';
import {
  p02Operations, emptyQuerySchema, uuidSchema, safeIntegerSchema, pageQuerySchema, searchQuerySchema,
  auditQuerySchema, loginSchema, refreshSchema, browserRequestSchema, setPasswordSchema, reasonSchema,
  mfaConfirmSchema, mfaVerificationSchema, deviceRegisterSchema, deviceReplacementSchema, deviceApprovalSchema, deviceChangeSchema,
  employeeCreateSchema, employeeUpdateSchema, outletCreateSchema, outletUpdateSchema, adminCreateSchema,
  adminUpdateSchema, transferSchema, displayCreateSchema, hardwareCreateSchema, sensorResetSchema,
  bindingCreateSchema, bindingRevokeSchema, type Operation
} from '@markora/contracts';
import { HttpError } from '../http/errors.js';
import { authenticationIp } from '../http/middleware.js';
import { AuthService, type SessionResult } from './auth/service.js';
import { SelfService } from './auth/self.js';
import { DeviceService } from './devices/service.js';
import { AccountService } from './accounts/service.js';
import { HardwareService } from './hardware/service.js';
import { requireAdmin, type Principal } from './auth/identity.js';

export const REFRESH_COOKIE = '__Secure-markora_refresh';
export const cookieOptions = { secure: true, httpOnly: true, sameSite: 'strict' as const, path: '/api/v1/auth' };
function parse<T extends z.ZodType>(schema: T, input: unknown): z.infer<T> {
  const result = schema.safeParse(input);
  if (!result.success) throw new HttpError(400, 'VALIDATION_ERROR', 'Check the request fields and try again.');
  return result.data;
}
function cookie(request: Request): string {
  const entries = (request.headers.cookie ?? '').split(';').map(value => value.trim()).filter(value => value.startsWith(REFRESH_COOKIE + '='));
  const value = entries[0]?.slice(REFRESH_COOKIE.length + 1);
  if (entries.length !== 1 || !value || !/^[A-Za-z0-9_-]{43}$/.test(value)) throw new HttpError(401, 'AUTH_REQUIRED', 'Your session has expired. Sign in again.');
  return value;
}
function id(request: Request, name: string): string { return parse(uuidSchema, request.params[name]); }
function slot(request: Request): number {
  const value = parse(z.string().regex(/^(0|[1-9][0-9]{0,15})$/), request.params.slot);
  return parse(safeIntegerSchema, Number(value));
}
function principal(request: Request): Principal {
  if (!request.principal) throw new HttpError(401, 'AUTH_REQUIRED', 'Sign in to continue.');
  return request.principal;
}
const publicPaths = new Set(['/auth/login', '/auth/activate', '/auth/password-reset', '/auth/csrf', '/auth/refresh', '/auth/logout']);
export function p02Router(auth: AuthService | undefined) {
  const router = express.Router({ caseSensitive: true, strict: true });
  const self = auth ? new SelfService(auth) : undefined;
  const devices = auth ? new DeviceService(auth) : undefined;
  const accounts = auth ? new AccountService(auth) : undefined;
  const hardware = accounts ? new HardwareService(accounts) : undefined;
  const handlers: Record<string, (request: Request) => Promise<unknown>> = {
    'post /auth/activate': r => auth!.setPassword(parse(setPasswordSchema, r.body), false, r.res!.locals.requestId),
    'post /auth/password-reset': r => auth!.setPassword(parse(setPasswordSchema, r.body), true, r.res!.locals.requestId),
    'post /auth/login': async r => {
      const input = parse(loginSchema, r.body);
      if (input.channel === 'BROWSER') auth!.validateOrigin(r.get('Origin'));
      const result = await auth!.login(input, r.res!.locals.requestId);
      setSession(r, result);
      return result.data;
    },
    'post /auth/csrf': r => {
      parse(browserRequestSchema, r.body); auth!.validateOrigin(r.get('Origin'));
      return auth!.csrf(cookie(r));
    },
    'post /auth/refresh': async r => {
      const input = parse(refreshSchema, r.body);
      if (input.channel === 'BROWSER') auth!.validateOrigin(r.get('Origin'));
      const result = await auth!.refresh(input, input.channel === 'BROWSER' ? cookie(r) : input.refresh_token, r.get('X-CSRF-Token'), r.res!.locals.requestId);
      setSession(r, result);
      return result.data;
    },
    'post /auth/logout': async r => {
      const input = parse(refreshSchema, r.body);
      if (input.channel === 'BROWSER') auth!.validateOrigin(r.get('Origin'));
      await auth!.logout(input, input.channel === 'BROWSER' ? cookie(r) : input.refresh_token, r.get('X-CSRF-Token'), r.res!.locals.requestId);
      if (input.channel === 'BROWSER') r.res!.clearCookie(REFRESH_COOKIE, cookieOptions);
    },
    'post /auth/mfa/setup': r => { parse(emptyQuerySchema, r.body ?? {}); return auth!.setupMfa(principal(r), r.res!.locals.requestId); },
    'post /auth/mfa/confirm': r => auth!.confirmMfa(principal(r), parse(mfaConfirmSchema, r.body).code, r.res!.locals.requestId),
    'post /auth/mfa/recovery-codes/regenerate': r => auth!.changeMfa(principal(r), parse(mfaVerificationSchema, r.body), 'regenerate', r.res!.locals.requestId),
    'post /auth/mfa/recovery-codes/revoke': r => auth!.changeMfa(principal(r), parse(mfaVerificationSchema, r.body), 'revoke', r.res!.locals.requestId),
    'post /auth/mfa/remove': async r => {
      const result = await auth!.changeMfa(principal(r), parse(mfaVerificationSchema, r.body), 'remove', r.res!.locals.requestId);
      r.res!.clearCookie(REFRESH_COOKIE, cookieOptions); return result;
    },
    'get /me': r => self!.account(principal(r)),
    'get /me/memberships': r => self!.memberships(principal(r), parse(pageQuerySchema, r.query)),
    'get /me/sessions': r => self!.sessions(principal(r), parse(pageQuerySchema, r.query)),
    'post /me/sessions/{sessionId}/revoke': r => self!.revoke(principal(r), id(r, 'sessionId'), parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'get /me/devices': r => devices!.list(principal(r), null, parse(pageQuerySchema, r.query)),
    'get /me/devices/{deviceId}': r => devices!.own(principal(r), id(r, 'deviceId')),
    'post /me/devices': r => devices!.register(principal(r), parse(deviceRegisterSchema, r.body), r.res!.locals.requestId),
    'post /me/device-change-requests': r => devices!.changeRequest(principal(r), parse(deviceChangeSchema, r.body), r.res!.locals.requestId),
    'post /me/devices/{deviceId}/replacement': r => devices!.replacement(principal(r), id(r, 'deviceId'), parse(deviceReplacementSchema, r.body), r.res!.locals.requestId),
    'post /me/devices/{deviceId}/revoke': r => devices!.ownRevoke(principal(r), id(r, 'deviceId'), parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'get /admin/outlets': r => accounts!.listOutlets(principal(r), parse(pageQuerySchema, r.query)),
    'get /admin/outlets/{outletId}/employees': r => accounts!.listEmployees(principal(r), id(r, 'outletId'), parse(searchQuerySchema, r.query)),
    'get /admin/employees/{employeeId}': r => accounts!.employee(principal(r), id(r, 'employeeId')),
    'post /admin/employees': r => accounts!.createEmployee(principal(r), parse(employeeCreateSchema, r.body), r.res!.locals.requestId),
    'patch /admin/employees/{employeeId}': r => accounts!.updateEmployee(principal(r), id(r, 'employeeId'), parse(employeeUpdateSchema, r.body), r.res!.locals.requestId),
    'post /admin/employees/{employeeId}/activation': r => accounts!.activation(principal(r), id(r, 'employeeId'), false, parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'get /admin/employees/{employeeId}/devices': r => devices!.list(principal(r), id(r, 'employeeId'), parse(pageQuerySchema, r.query)),
    'post /admin/devices/{deviceId}/approve': r => devices!.administer(principal(r), id(r, 'deviceId'), 'approve', parse(deviceApprovalSchema, r.body), r.res!.locals.requestId),
    'post /admin/devices/{deviceId}/reject': r => devices!.administer(principal(r), id(r, 'deviceId'), 'reject', parse(reasonSchema, r.body), r.res!.locals.requestId),
    'post /admin/devices/{deviceId}/revoke': r => devices!.administer(principal(r), id(r, 'deviceId'), 'revoke', parse(reasonSchema, r.body), r.res!.locals.requestId),
    'get /admin/audit': r => accounts!.audit(principal(r), parse(auditQuerySchema, r.query), false),
    'post /super/outlets': r => accounts!.createOutlet(principal(r), parse(outletCreateSchema, r.body), r.res!.locals.requestId),
    'patch /super/outlets/{outletId}': r => accounts!.updateOutlet(principal(r), id(r, 'outletId'), parse(outletUpdateSchema, r.body), r.res!.locals.requestId),
    'post /super/outlets/{outletId}/rotate-qr-key': r => accounts!.rotateQr(principal(r), id(r, 'outletId'), parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'post /super/employees/{employeeId}/transfer': r => accounts!.transfer(principal(r), id(r, 'employeeId'), parse(transferSchema, r.body), r.res!.locals.requestId),
    'get /super/admins': r => accounts!.listAdmins(principal(r), parse(searchQuerySchema, r.query)),
    'post /super/admins': r => accounts!.createAdmin(principal(r), parse(adminCreateSchema, r.body), r.res!.locals.requestId),
    'patch /super/admins/{adminId}': r => accounts!.updateAdmin(principal(r), id(r, 'adminId'), parse(adminUpdateSchema, r.body), r.res!.locals.requestId),
    'post /super/admins/{adminId}/activation': r => accounts!.activation(principal(r), id(r, 'adminId'), true, parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'get /super/displays': r => hardware!.list(principal(r), 'displays', parse(pageQuerySchema, r.query)),
    'post /super/displays': r => hardware!.createDisplay(principal(r), parse(displayCreateSchema, r.body), r.res!.locals.requestId),
    'post /super/displays/{displayId}/pairing': r => hardware!.pairing(principal(r), id(r, 'displayId'), parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'post /super/displays/{displayId}/revoke': r => hardware!.revokeDisplay(principal(r), id(r, 'displayId'), parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'get /super/hardware': r => hardware!.list(principal(r), 'hardware', parse(pageQuerySchema, r.query)),
    'get /admin/hardware': r => hardware!.list(principal(r), 'hardware', parse(pageQuerySchema, r.query), true),
    'get /admin/hardware/{hwDeviceId}': r => hardware!.read(principal(r), id(r, 'hwDeviceId')),
    'post /super/hardware': r => hardware!.provision(principal(r), parse(hardwareCreateSchema, r.body), r.res!.locals.requestId),
    'get /super/hardware/{hwDeviceId}/keys': r => hardware!.keys(principal(r), id(r, 'hwDeviceId'), parse(pageQuerySchema, r.query)),
    'post /super/hardware/{hwDeviceId}/rotate-key': r => hardware!.rotate(principal(r), id(r, 'hwDeviceId'), parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'post /super/hardware/{hwDeviceId}/revoke': r => hardware!.revoke(principal(r), id(r, 'hwDeviceId'), parse(reasonSchema, r.body).reason, r.res!.locals.requestId),
    'post /super/hardware/{hwDeviceId}/sensor-reset': r => hardware!.sensorReset(principal(r), id(r, 'hwDeviceId'), parse(sensorResetSchema, r.body), r.res!.locals.requestId),
    'get /admin/hardware/{hwDeviceId}/bindings': r => hardware!.bindings(principal(r), id(r, 'hwDeviceId'), parse(pageQuerySchema, r.query)),
    'put /admin/hardware/{hwDeviceId}/bindings/{slot}': r => hardware!.bind(principal(r), id(r, 'hwDeviceId'), slot(r), parse(bindingCreateSchema, r.body), r.res!.locals.requestId),
    'delete /admin/hardware/{hwDeviceId}/bindings/{slot}': r => hardware!.unbind(principal(r), id(r, 'hwDeviceId'), slot(r), parse(bindingRevokeSchema, r.body), r.res!.locals.requestId),
    'get /super/audit': r => accounts!.audit(principal(r), parse(auditQuerySchema, r.query), true)
  };
  for (const operation of p02Operations) {
    const handler = handlers[operation.method + ' ' + operation.path];
    if (!handler) throw new Error('Missing implemented contract handler');
    const middleware: RequestHandler = async (request, response, next) => {
      try {
        if (!auth) throw new HttpError(503, 'DEPENDENCY_UNAVAILABLE', 'Markora authentication is not configured.', true);
        if (!operation.query) parse(emptyQuerySchema, request.query);
        if (operation.method === 'get' && (request.rawBody?.length ?? 0) > 0) throw new HttpError(400, 'VALIDATION_ERROR', 'This request does not accept a body.');
        if (!publicPaths.has(operation.path)) {
          const bearer = request.get('Authorization');
          if (!bearer?.startsWith('Bearer ') || bearer.length > 3000) throw new HttpError(401, 'AUTH_REQUIRED', 'Sign in to continue.');
          request.principal = await auth.authorize(bearer.slice(7));
          if (operation.path.startsWith('/admin/') || operation.path.startsWith('/super/')) {
            requireAdmin(request.principal, operation.path.startsWith('/super/'));
          }
          if (request.method !== 'GET' && request.principal.session.channel === 'BROWSER') {
            auth.validateOrigin(request.get('Origin')); auth.validateCsrf(request.principal.session, request.get('X-CSRF-Token'));
          }
        }
        if (operation.path.startsWith('/auth/') || operation.path.endsWith('/activation') || (operation.method === 'post' && operation.path === '/me/devices')) {
          const body: unknown = request.body;
          const identity = request.principal?.user.id ??
            (typeof body === 'object' && body !== null && 'login' in body && typeof body.login === 'string' ? body.login.toLowerCase() :
              typeof body === 'object' && body !== null && 'token' in body && typeof body.token === 'string' ? body.token :
                request.headers.cookie ?? request.ip ?? 'unknown');
          await auth.rateLimit(authenticationIp(request, auth.config.onVercel), identity, operation.path);
        }
        const result = await handler(request);
        if (operation.response === null) { response.status(operation.status ?? 204).end(); return; }
        const checked = operation.response.safeParse(result);
        if (!checked.success) throw new Error('Invalid server response');
        response.status(operation.status ?? 200).json({ data: checked.data, request_id: response.locals.requestId });
      } catch (error) {
        if (error instanceof HttpError && error.status === 401 && request.body?.channel === 'BROWSER' &&
            ['/auth/refresh', '/auth/logout', '/auth/csrf'].includes(operation.path)) response.clearCookie(REFRESH_COOKIE, cookieOptions);
        next(error);
      }
    };
    router[operation.method](expressPath(operation), middleware);
  }
  return router;
}
function expressPath(operation: Operation): string { return operation.path.replace(/\{([A-Za-z]+)\}/g, ':$1'); }
function setSession(request: Request, result: SessionResult): void {
  if (request.body.channel === 'BROWSER') request.res!.cookie(REFRESH_COOKIE, result.refresh, {
    ...cookieOptions, maxAge: Math.max(0, result.expiresAt.getTime() - Date.now())
  });
}
