import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { activeOpenApi, archiveJobRequestSchema, retentionJobRequestSchema } from '@markora/contracts';
import { createApp } from '../../apps/api/src/app.js';
import { loadConfig } from '../../apps/api/src/config/env.js';
import { unconfiguredDatabase } from '../../apps/api/src/db/database.js';
import { createLogger } from '../../apps/api/src/logging/logger.js';
import { wireType } from '../../scripts/openapi-types.js';

const spec = activeOpenApi();
const schemas = spec.components.schemas as Record<string, Record<string, unknown>>;
describe('P08 coordinated contracts', () => {
  it('matches actual registered Express method/path pairs, without undocumented routes', () => {
    const app = createApp(loadConfig({}), unconfiguredDatabase, createLogger({ environment: 'test', logLevel: 'silent' }));
    type Layer = { route?: { path: string; methods: Record<string, boolean> }; handle?: { stack?: Layer[] } };
    const registered: string[] = [];
    function walk(stack: Layer[]) {
      for (const layer of stack) {
        if (layer.route) for (const method of Object.keys(layer.route.methods)) registered.push(method + ' ' + layer.route.path.replace(/:([A-Za-z]+)/g, '{$1}'));
        else if (layer.handle?.stack) walk(layer.handle.stack);
      }
    }
    walk(app.router.stack as unknown as Layer[]);
    const documented = Object.entries(spec.paths).flatMap(([path, methods]) => Object.keys(methods).map(method => method + ' ' + path));
    expect(registered.sort()).toEqual(documented.sort());
    expect(new Set(registered).size).toBe(89);
  });
  it('validates OpenAPI references, unique operations, security schemes and success/error structures', async () => {
    const disk = JSON.parse(await readFile(new URL('../../packages/contracts/openapi.json', import.meta.url), 'utf8'));
    expect(disk).toEqual(spec);
    const ids = new Set<string>();
    for (const methods of Object.values(disk.paths)) for (const operation of Object.values(methods as Record<string, { operationId: string; security: Record<string, string[]>[]; responses: Record<string, unknown> }>)) {
      expect(ids.has(operation.operationId)).toBe(false); ids.add(operation.operationId);
      for (const security of operation.security) for (const name of Object.keys(security)) expect(disk.components.securitySchemes[name]).toBeDefined();
      expect(Object.keys(operation.responses).some(code => /^2\d\d$/.test(code))).toBe(true);
      expect(operation.responses['400']).toBeDefined();
    }
    function refs(node: unknown): void {
      if (!node || typeof node !== 'object') return;
      const object = node as Record<string, unknown>;
      if (object.$ref) {
        const parts = String(object.$ref).split('/');
        expect(parts.slice(0, 3)).toEqual(['#', 'components', 'schemas']);
        expect(disk.components.schemas[parts[3]!]).toBeDefined();
      }
      for (const value of Object.values(object)) refs(value);
    }
    refs(disk);
    expect(JSON.stringify(disk)).not.toMatch(/gps|geofenc|latitude|longitude|photo|selfie|evidence_id|liveness_ok/i);
  });
  it('documents omitted defaults as optional input while requiring them in response types', () => {
    const id = '11111111-1111-4111-8111-111111111111';
    expect(archiveJobRequestSchema.parse({ run_id: id }).max_dates).toBe(10);
    expect(retentionJobRequestSchema.parse({ run_id: id }).dry_run).toBe(true);
    expect(schemas['POST_jobs_archive-attendance_Request']!.required).toEqual(['run_id']);
    expect(schemas['POST_jobs_apply-retention_Request']!.required).toEqual(['run_id']);
    expect(wireType(schemas['POST_jobs_apply-retention_Request'])).toContain('"dry_run"?: boolean');
    expect(schemas.POST_auth_login_Request).toHaveProperty('not.required', ['totp_code', 'recovery_code']);
    expect(schemas.POST_auth_mfa_remove_Request).toHaveProperty('oneOf');
  });
  it('permits Vite internal mode configuration while blocking arbitrary browser secrets', async () => {
    const config = (await import('../../apps/web/vite.config.js')).default;
    if (typeof config !== 'function') throw new Error('Expected the Vite configuration factory');
    const settings = await config({ mode: 'production', command: 'build' });
    expect(settings.envPrefix).toBe('VITE_API_BASE_URL');
    const previous = process.env.VITE_PRIVATE_SIGNING_CANARY;
    process.env.VITE_PRIVATE_SIGNING_CANARY = 'PUBLIC_TEST_ONLY_CANARY';
    try { await expect(async () => config({ mode: 'production', command: 'build' })).rejects.toThrow('Only VITE_API_BASE_URL'); }
    finally { if (previous === undefined) delete process.env.VITE_PRIVATE_SIGNING_CANARY; else process.env.VITE_PRIVATE_SIGNING_CANARY = previous; }
  });
});
