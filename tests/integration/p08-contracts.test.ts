import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { z } from 'zod';
import { p02Operations, p03Operations, p04Operations, p0506Operations, p07Operations, errorResponseSchema, activeOpenApi } from '@markora/contracts';
import { fixture } from './p02-fixture.js';

const operations = [...p02Operations, ...p03Operations, ...p04Operations, ...p0506Operations, ...p07Operations];
const publicPaths = new Set(['/auth/login', '/auth/activate', '/auth/password-reset', '/auth/csrf', '/auth/refresh', '/auth/logout', '/display/pair']);
function query(operation: typeof operations[number]): string {
  if (!operation.query) return '';
  const schema = z.toJSONSchema(operation.query, { io: 'input' });
  const params = new URLSearchParams();
  for (const name of schema.required ?? []) params.set(name, name === 'month' ? '2026-11' : name.includes('date') ? '2026-11-01' : '11111111-1111-4111-8111-111111111111');
  return params.size ? '?' + params.toString() : '';
}
describe('P08 all protected documented routes', () => {
  let f: Awaited<ReturnType<typeof fixture>>;
  beforeAll(async () => { f = await fixture(); });
  afterAll(async () => { await f?.close(); });
  for (const operation of operations.filter(o => !publicPaths.has(o.path))) it(operation.method.toUpperCase() + ' ' + operation.path + ' denies direct anonymous access', async () => {
    const path = operation.path.replace(/\{([A-Za-z]+)\}/g, (_, name: string) => name === 'slot' ? '1' : '11111111-1111-4111-8111-111111111111');
    const result = await f.call(operation.method, path + query(operation), undefined, operation.method === 'get' ? undefined : {}).expect(401);
    expect(errorResponseSchema.safeParse(result.body).success).toBe(true);
    expect(activeOpenApi().paths[operation.path]![operation.method]).toHaveProperty('responses.401');
  });
});
