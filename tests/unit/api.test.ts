import { PassThrough } from 'node:stream';
import express from 'express';
import request from 'supertest';
import { describe, expect, it, vi } from 'vitest';
import { errorResponseSchema, healthResponseSchema } from '@markora/contracts';
import { createApp } from '../../apps/api/src/app.js';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { unconfiguredDatabase } from '../../apps/api/src/db/database.js';
import { errorHandler } from '../../apps/api/src/http/errors.js';
import { requestContext } from '../../apps/api/src/http/middleware.js';
import { createLogger } from '../../apps/api/src/logging/logger.js';

function fixture() {
  const output: string[] = [];
  const destination = new PassThrough();
  destination.on('data', bytes => output.push(String(bytes)));
  const config = loadConfig({ NODE_ENV: 'test', ALLOWED_WEB_ORIGINS: 'http://localhost:5173' });
  const logger = createLogger(config, destination);
  const database = { checkReady: vi.fn(async () => undefined) };
  return { app: createApp(config, database, logger), database, config, logger, output };
}

describe('foundation HTTP boundary', () => {
  it('serves liveness without touching the database and generates a fresh request identity', async () => {
    const { app, database } = fixture();
    const incoming = '11111111-1111-4111-8111-111111111111';
    const response = await request(app).get('/api/v1/health/live').set('X-Request-Id', incoming).expect(200);
    const body = healthResponseSchema.parse(response.body);
    expect(body.data.status).toBe('OK');
    expect(body.request_id).toBe(response.headers['x-request-id']);
    expect(body.request_id).not.toBe(incoming);
    expect(database.checkReady).not.toHaveBeenCalled();
    expect(response.headers['x-powered-by']).toBeUndefined();
    expect(response.headers['cache-control']).toBe('no-store');
    expect(response.headers['x-content-type-options']).toBe('nosniff');
    expect(response.headers['x-frame-options']).toBe('SAMEORIGIN');
    expect(response.headers['content-security-policy']).toContain("default-src 'self'");
  });

  it('checks the readiness port and preserves the agreed health envelope', async () => {
    const { app, database } = fixture();
    const response = await request(app).get('/api/v1/health/ready').expect(200);
    expect(healthResponseSchema.parse(response.body).data.status).toBe('OK');
    expect(database.checkReady).toHaveBeenCalledOnce();
  });

  it('returns a controlled, retryable 503 without leaking a database error', async () => {
    const { app, database, output } = fixture();
    const secret = 'P01_TEST_ONLY_PRIVATE_VALUE';
    database.checkReady.mockRejectedValue(new Error('postgresql://operator:' + secret + '@localhost/private?sql=secret'));
    const response = await request(app).get('/api/v1/health/ready').expect(503);
    const body = errorResponseSchema.parse(response.body);
    expect(body.error).toEqual({ code: 'DEPENDENCY_UNAVAILABLE', message: 'The service is temporarily unavailable.', retryable: true, details: {} });
    expect(body.request_id).toBe(response.headers['x-request-id']);
    expect(JSON.stringify(response.body)).not.toContain(secret);
    expect(output.join('')).not.toContain(secret);
    expect(output.join('')).not.toContain('postgresql://');
  });

  it('supports local liveness with unavailable readiness when credentials are absent', async () => {
    const { config, logger } = fixture();
    const app = createApp(config, unconfiguredDatabase, logger);
    await request(app).get('/api/v1/health/live').expect(200);
    await request(app).get('/api/v1/health/ready').expect(503);
  });

  it('allows only an exact configured credentialed origin', async () => {
    const { app } = fixture();
    const accepted = await request(app).get('/api/v1/health/live').set('Origin', 'http://localhost:5173').expect(200);
    expect(accepted.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(accepted.headers['access-control-allow-credentials']).toBe('true');
    expect(accepted.headers['access-control-expose-headers']).toBe('X-Request-Id');
    for (const origin of ['http://localhost:5173.evil.invalid', 'https://localhost:5173', 'null']) {
      const rejected = await request(app).get('/api/v1/health/live').set('Origin', origin).expect(403);
      expect(errorResponseSchema.parse(rejected.body).error.code).toBe('ORIGIN_FORBIDDEN');
      expect(rejected.headers['access-control-allow-origin']).toBeUndefined();
    }
  });

  it('uses a bounded CORS preflight allowlist without visiting readiness', async () => {
    const { app, database } = fixture();
    const response = await request(app).options('/api/v1/health/ready')
      .set('Origin', 'http://localhost:5173').set('Access-Control-Request-Method', 'GET')
      .set('Access-Control-Request-Headers', 'authorization').expect(204);
    expect(response.headers['access-control-allow-methods']).toBe('GET,POST,PATCH,PUT,DELETE,OPTIONS');
    expect(response.headers['access-control-allow-headers']).toBe('Content-Type,Authorization,X-CSRF-Token,X-Device-Id,X-Device-Signature,X-HW-Device-Id,X-HW-Key-Id,X-HW-Timestamp,X-HW-Nonce,X-HW-Signature');
    expect(database.checkReady).not.toHaveBeenCalled();
  });

  it('rejects malformed JSON, primitive JSON and unsupported content/encoding', async () => {
    const { app } = fixture();
    for (const body of ['{', '"primitive"']) {
      const response = await request(app).post('/missing').set('Content-Type', 'application/json').send(body).expect(400);
      expect(errorResponseSchema.parse(response.body).error.code).toBe('VALIDATION_ERROR');
    }
    await request(app).post('/missing').set('Content-Type', 'text/plain').send('text').expect(415);
    await request(app).post('/missing').set('Content-Type', 'application/json').set('Content-Encoding', 'gzip').send('{}').expect(415);
  });

  it('enforces the 64 KiB limit by UTF-8 bytes before route dispatch', async () => {
    const { app } = fixture();
    await request(app).post('/missing').send({ text: 'x'.repeat(64000) }).expect(404);
    for (const text of ['x'.repeat(65536), '₹'.repeat(24000)]) {
      const response = await request(app).post('/missing').send({ text }).expect(413);
      expect(errorResponseSchema.parse(response.body).error.code).toBe('PAYLOAD_TOO_LARGE');
    }
  });

  it('rejects undeclared health input and unknown routes while configured display routes fail closed', async () => {
    const { app } = fixture();
    await request(app).get('/api/v1/health/live?private=value').expect(400);
    await request(app).get('/api/v1/health/live').send({ unexpected: 'value' }).expect(400);
    for (const path of ['/api/v1/auth/login', '/api/v1/attendance/punch', '/api/v1/jobs/archive', '/api/v1/health/LIVE']) {
      const response = await request(app).get(path).expect(404);
      expect(errorResponseSchema.parse(response.body).error.code).toBe('RESOURCE_NOT_FOUND');
    }
    await request(app).get('/api/v1/display/qr').expect(503);
  });

  it('logs request metadata without incoming credentials, query strings or body values', async () => {
    const { app, output } = fixture();
    await request(app).post('/missing?token=P01_QUERY_SECRET')
      .set('Authorization', 'Bearer P01_AUTH_SECRET').set('Cookie', 'refresh=P01_COOKIE_SECRET')
      .send({ password: 'P01_BODY_SECRET' }).expect(404);
    const text = output.join('');
    for (const secret of ['P01_QUERY_SECRET', 'P01_AUTH_SECRET', 'P01_COOKIE_SECRET', 'P01_BODY_SECRET']) expect(text).not.toContain(secret);
    expect(JSON.parse(output[0] ?? '{}')).toMatchObject({ method: 'POST', route: 'unmatched', status_code: 404 });
  });

  it('sanitizes unexpected errors through shared handling', async () => {
    const { logger, output } = fixture();
    const app = express();
    app.use(requestContext(logger));
    app.get('/synthetic-test-only', () => { throw new Error('P01_INTERNAL_SECRET'); });
    app.use(errorHandler(logger));
    const response = await request(app).get('/synthetic-test-only').expect(500);
    expect(errorResponseSchema.parse(response.body).error.code).toBe('INTERNAL_ERROR');
    expect(output.join('')).not.toContain('P01_INTERNAL_SECRET');
  });
});
