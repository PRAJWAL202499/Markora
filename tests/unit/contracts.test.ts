import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { errorResponseSchema, foundationOpenApi, healthResponseSchema, healthSchema, healthOperations } from '@markora/contracts';

describe('active foundation contracts', () => {
  it('preserves the supplied Version 2.0 health wire schema', async () => {
    const original = JSON.parse(await readFile(new URL('../../reference/openapi.json', import.meta.url), 'utf8'));
    expect(foundationOpenApi().components.schemas.Health).toEqual(original.components.schemas.Health);
    expect(healthOperations.map(route => route.operationId)).toEqual(Object.values(original.paths)
      .flatMap((path: unknown) => Object.values(path as Record<string, { operationId?: string }>))
      .filter(operation => operation.operationId?.startsWith('GET_health_')).map(operation => operation.operationId));
  });

  it('strictly rejects extra response fields and invalid request identities', () => {
    const requestId = '11111111-1111-4111-8111-111111111111';
    expect(healthResponseSchema.safeParse({ data: { status: 'OK' }, request_id: requestId }).success).toBe(true);
    expect(healthSchema.safeParse({ status: 'OK', private_host: 'hidden' }).success).toBe(false);
    expect(healthResponseSchema.safeParse({ data: { status: 'OK' }, request_id: 'client-input' }).success).toBe(false);
    expect(errorResponseSchema.safeParse({ error: { code: 'FAIL', message: 'Unavailable', retryable: true, details: {} }, request_id: requestId, stack: 'hidden' }).success).toBe(false);
  });

  it('publishes only implemented health routes with private-free responses', () => {
    const openapi = foundationOpenApi();
    expect(openapi.openapi).toBe('3.1.0');
    expect(openapi.info.title).toBe('Markora');
    expect(Object.keys(openapi.paths).sort()).toEqual(['/health/live', '/health/ready']);
    expect(Object.values(openapi.paths).every(path => path.get.security.length === 0)).toBe(true);
    expect(JSON.stringify(openapi)).not.toMatch(/DATABASE_URL|password|DROPBOX_REFRESH_TOKEN/);
  });
});
