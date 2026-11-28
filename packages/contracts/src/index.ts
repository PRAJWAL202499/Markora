import { z } from 'zod';
import { p02Operations } from './operations.js';
import { p03Operations } from './attendance.js';
import { p0506Operations } from './admin-attendance.js';
import { p07Operations } from './archives.js';
import { p04Operations, pairSchema, pairResultSchema, pairingResultSchema, qrResultSchema, displayHeartbeatSchema, qrRotationResultSchema, outletSummarySchema } from './display.js';
import { userSchema, deviceSchema, tokenResultSchema } from './auth.js';
import { outletSchema, hardwareSchema, displaySchema } from './management.js';

export const API_BASE_PATH = '/api/v1';
export const CONTRACT_VERSION = '0.8.0';
export const PRODUCT_NAME = 'Markora';
export * from './auth.js';
export * from './management.js';
export * from './operations.js';
export * from './attendance.js';
export * from './display.js';
export * from './admin-attendance.js';
export * from './archives.js';
export type { WireSchemas, WireOperations } from './generated-wire.js';

export const requestIdSchema = z.uuid().regex(/^[0-9a-f-]+$/);
export const emptyQuerySchema = z.strictObject({});
export const healthSchema = z.strictObject({ status: z.enum(['OK', 'UNAVAILABLE']) });
export const healthResponseSchema = z.strictObject({
  data: healthSchema,
  request_id: requestIdSchema
});
export const errorResponseSchema = z.strictObject({
  error: z.strictObject({
    code: z.string().min(1),
    message: z.string().min(1),
    retryable: z.boolean(),
    details: z.record(z.string(), z.unknown())
  }),
  request_id: requestIdSchema
});

export type HealthResponse = z.infer<typeof healthResponseSchema>;
export type ErrorResponse = z.infer<typeof errorResponseSchema>;

export const healthOperations = [
  { method: 'get', path: '/health/live', operationId: 'GET_health_live', summary: 'Check liveness without private metadata' },
  { method: 'get', path: '/health/ready', operationId: 'GET_health_ready', summary: 'Check bounded private database readiness' }
] as const;

function jsonSchema(schema: z.ZodType, io: 'input' | 'output' = 'output') {
  const { $schema: _dialect, ...result } = z.toJSONSchema(schema, { target: 'draft-2020-12', io });
  void _dialect;
  return result;
}

export function foundationOpenApi() {
  const errorResponse = {
    description: 'Structured error; no private dependency metadata',
    headers: { 'X-Request-Id': { schema: { type: 'string', format: 'uuid' } } },
    content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } }
  };
  return {
    openapi: '3.1.0',
    info: {
      title: PRODUCT_NAME,
      version: CONTRACT_VERSION,
      description: 'P01 foundation only. Preserves Version 2.0 health/error wire shapes. Authentication and attendance are not implemented.'
    },
    servers: [{ url: API_BASE_PATH }],
    paths: Object.fromEntries(healthOperations.map(operation => [
      operation.path,
      {
        [operation.method]: {
          operationId: operation.operationId,
          summary: operation.summary,
          tags: ['Health'],
          security: [],
          responses: {
            '200': {
              description: 'Available',
              headers: { 'X-Request-Id': { schema: { type: 'string', format: 'uuid' } } },
              content: { 'application/json': { schema: { $ref: '#/components/schemas/HealthResponse' } } }
            },
            '400': errorResponse,
            '403': errorResponse,
            '413': errorResponse,
            '415': errorResponse,
            '500': errorResponse,
            ...(operation.path === '/health/ready' ? { '503': errorResponse } : {})
          }
        }
      }
    ])),
    components: { schemas: { Health: jsonSchema(healthSchema), HealthResponse: jsonSchema(healthResponseSchema), Error: jsonSchema(errorResponseSchema) } }
  };
}

export function activeOpenApi() {
  const foundation = foundationOpenApi();
  const paths: Record<string, Record<string, unknown>> = { ...foundation.paths };
  const operationSchemas: Record<string, unknown> = {};
  const publicPaths = new Set(['/auth/login', '/auth/activate', '/auth/password-reset', '/auth/csrf', '/auth/refresh', '/auth/logout', '/display/pair']);
  for (const operation of [...p02Operations, ...p03Operations, ...p04Operations, ...p0506Operations, ...p07Operations]) {
    const operationId = operation.method.toUpperCase() + operation.path.replace(/[{}]/g, '').replaceAll('/', '_');
    const requestName = operationId + '_Request', responseName = operationId + '_Response';
    if (operation.body) {
      const schema = jsonSchema(operation.body, 'input');
      operationSchemas[requestName] = {
        ...schema,
        ...(operation.path === '/auth/login' ? { not: { required: ['totp_code', 'recovery_code'] } } : {}),
        ...(operation.path.startsWith('/auth/mfa/') && operation.path !== '/auth/mfa/confirm' && operation.body ? {
          oneOf: [{ required: ['totp_code'], not: { required: ['recovery_code'] } }, { required: ['recovery_code'], not: { required: ['totp_code'] } }]
        } : {})
      };
    }
    const hardware = operation.path.startsWith('/hardware/');
    const attendance = operation.path.startsWith('/attendance/');
    const display = operation.path.startsWith('/display/');
    const parameters: Record<string, unknown>[] = Array.from(operation.path.matchAll(/\{([A-Za-z]+)\}/g), match => ({
      name: match[1], in: 'path', required: true,
      schema: match[1] === 'slot' ? { type: 'integer', minimum: 0, maximum: Number.MAX_SAFE_INTEGER } : { type: 'string', format: 'uuid', pattern: '^[0-9a-f-]+$' }
    }));
    if (operation.query) {
      const query = z.toJSONSchema(operation.query, { io: 'input', target: 'draft-2020-12' });
      for (const [name, schema] of Object.entries(query.properties ?? {})) parameters.push({
        name, in: 'query', required: (query.required ?? []).includes(name), schema
      });
    }
    if (hardware) {
      for (const name of ['X-HW-Device-Id', 'X-HW-Key-Id', 'X-HW-Timestamp', 'X-HW-Nonce', 'X-HW-Signature']) {
        const schema = name === 'X-HW-Device-Id' ? { type: 'string', format: 'uuid', pattern: '^[0-9a-f-]+$' } :
          name === 'X-HW-Key-Id' ? { type: 'string', pattern: '^[a-z0-9_-]{1,64}$' } :
          name === 'X-HW-Timestamp' ? { type: 'string', pattern: '^(0|[1-9][0-9]{0,12})$' } :
          name === 'X-HW-Nonce' ? { type: 'string', pattern: '^[0-9a-f]{32}$' } : { type: 'string', pattern: '^[A-Za-z0-9_-]{43}$' };
        parameters.push({ name, in: 'header', required: true, schema });
      }
    }
    if (attendance) {
      parameters.push({ name: 'X-Device-Id', in: 'header', required: true, schema: { type: 'string', format: 'uuid' } });
      if (operation.path.endsWith('/punches')) parameters.push({ name: 'X-Device-Signature', in: 'header', required: true, schema: { type: 'string' }, description: 'Unpadded base64url ECDSA P-256 SHA-256 ASN.1 DER; exact ATT2-APP message in api.md.' });
    }
    if (operation.method !== 'get' && !hardware && !attendance && !display) {
      parameters.push({ name: 'Origin', in: 'header', required: false, schema: { type: 'string' }, description: 'Required and exactly allowlisted for browser sessions/login/refresh/logout.' });
      if (operation.path !== '/auth/login' && !['/auth/activate', '/auth/password-reset', '/auth/csrf'].includes(operation.path)) {
        parameters.push({ name: 'X-CSRF-Token', in: 'header', required: false, schema: { type: 'string' }, description: 'Required for browser protected writes and refresh/logout; session-bound.' });
      }
    }
    const status = String(operation.status ?? 200);
    const error = { description: 'Structured error', content: { 'application/json': { schema: { $ref: '#/components/schemas/Error' } } } };
    const response: { description: string; headers?: Record<string, unknown>; content?: Record<string, { schema: unknown }> } = operation.responseType === 'csv' ? { description: 'Retained attendance CSV', headers: { 'Content-Disposition': {schema:{type:'string'}}, 'Cache-Control':{schema:{type:'string',const:'no-store'}} }, content:{'text/csv':{schema:{type:'string'}}} } : operation.response ? {
      description: 'Success',
      headers: { 'X-Request-Id': { schema: { type: 'string', format: 'uuid' } }, 'Cache-Control': { schema: { type: 'string', const: 'no-store' } } },
      content: { 'application/json': { schema: {
        type: 'object', additionalProperties: false, required: ['data', 'request_id'],
        properties: { data: jsonSchema(operation.response), request_id: { type: 'string', format: 'uuid' } }
      } } }
    } : { description: 'Success, no response body' };
    if ('content' in response && response.content && 'application/json' in response.content) {
      operationSchemas[responseName] = response.content['application/json'].schema;
      response.content['application/json'].schema = { $ref: '#/components/schemas/' + responseName };
    }
    paths[operation.path] ??= {};
    paths[operation.path]![operation.method] = {
      operationId,
      summary: operation.summary, tags: [operation.path.split('/')[1]],
      security: operation.path.startsWith('/jobs/') ? [{ JobBearer: [] },{ UserBearer: [] }] : hardware ? [{ HardwareHmac: [] }] : display && operation.path !== '/display/pair' ? [{ DisplayCredential: [] }] : operation.path === '/auth/csrf' ? [{ BrowserRefreshCookie: [] }] :
        ['/auth/refresh', '/auth/logout'].includes(operation.path) ? [{ BrowserRefreshCookie: [] }, {}] :
          publicPaths.has(operation.path) ? [] : [{ UserBearer: [] }],
      description: operation.access, 'x-authority': operation.access,
      ...(['/auth/refresh', '/auth/logout'].includes(operation.path) ? {
        'x-channel-security': { BROWSER: 'BrowserRefreshCookie, allowed Origin, session-bound X-CSRF-Token', NATIVE: 'Body refresh_token in OS secure storage' }
      } : {}),
      ...(parameters.length ? { parameters } : {}),
      ...(operation.body ? { requestBody: { required: true, content: { 'application/json': { schema: { $ref: '#/components/schemas/' + requestName } } } } } : {}),
      ...(['/attendance/punches', '/hardware/events'].includes(operation.path) ? {
        'x-signing': operation.path === '/attendance/punches' ? {
          protocol: 'ATT2-APP', encoding: 'UTF-8, LF separators, no trailing LF', body_hash: 'SHA-256 exact received bytes, lowercase hex', signature: 'ECDSA P-256 SHA-256 ASN.1 DER, canonical unpadded base64url',
          receipt: 'Current identity/signature before replay; identical bytes/key retain original status and JSON request_id. Changed bytes conflict.'
        } : { protocol: 'ATT2-HW', encoding: 'UTF-8, LF separators, no trailing LF', body_hash: 'SHA-256 exact received bytes, lowercase hex', signature: 'HMAC-SHA256, canonical unpadded base64url', item_identity: 'Constrained RFC8785; safe integers, well-formed Unicode, unique object keys' }
      } : {}),
      responses: { [status]: response, ...Object.fromEntries(['400', '401', '403', '404', '409', '410', '413', '415', '429', '500', '503'].map(code => [code, error])) }
    };
  }
  return {
    ...foundation, info: { title: PRODUCT_NAME, version: CONTRACT_VERSION,
      description: 'P08 coordinated contract for implemented P01-P07. Express is authoritative. Exact-byte ATT2 signing, private daily archives and elapsed 168-hour retention. Current integration handoff: docs/contracts/api.md, app.md and hardware.md. Physical interoperability remains UNVERIFIED.' },
    paths,
    components: {
      securitySchemes: {
        JobBearer: {type:'apiKey',in:'header',name:'Authorization',description:'Job <configured 256-bit JOB_TOKEN>; protected stale scan, archival and retention. Production purge also requires separate owner approval.'},
        UserBearer: { type: 'http', scheme: 'bearer', bearerFormat: 'JWT' },
        HardwareHmac: { type: 'apiKey', in: 'header', name: 'X-HW-Signature', description: 'All five X-HW headers required. ATT2-HW raw-byte HMAC; timestamp +/-120 seconds and fresh nonce.' },
        DisplayCredential: { type: 'apiKey', in: 'header', name: 'Authorization', description: 'Display <opaque credential>; QR/heartbeat only, live display/outlet and revocation checks.' },
        BrowserRefreshCookie: { type: 'apiKey', in: 'cookie', name: '__Secure-markora_refresh' }
      },
      schemas: { ...foundation.components.schemas, User: jsonSchema(userSchema), Device: jsonSchema(deviceSchema),
        TokenResult: jsonSchema(tokenResultSchema), Outlet: jsonSchema(outletSchema), Hardware: jsonSchema(hardwareSchema), Display: jsonSchema(displaySchema),
        OutletSummary: jsonSchema(outletSummarySchema), Pair: jsonSchema(pairSchema), PairResult: jsonSchema(pairResultSchema), PairingResult: jsonSchema(pairingResultSchema),
        QrResult: jsonSchema(qrResultSchema), DisplayHeartbeat: jsonSchema(displayHeartbeatSchema), QrRotationResult: jsonSchema(qrRotationResultSchema), ...operationSchemas }
    }
  };
}
