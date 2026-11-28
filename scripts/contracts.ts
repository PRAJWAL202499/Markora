import { existsSync } from 'node:fs';
import { readFile, writeFile } from 'node:fs/promises';
import { API_BASE_PATH, CONTRACT_VERSION, activeOpenApi } from '@markora/contracts';
import { wireType } from './openapi-types.js';

const spec = activeOpenApi();
const routes = Object.entries(spec.paths).flatMap(([path, item]) => Object.entries(item).map(([method, value]) => ({ path, method, operation: value as Record<string, unknown> })));
const schemas = spec.components.schemas;
const docsDirectory = new URL('../docs/contracts/', import.meta.url);
const artifacts = [
  { path: new URL('../packages/contracts/openapi.json', import.meta.url), content: JSON.stringify(spec, null, 2) + '\n' },
  { path: new URL('../packages/contracts/src/generated-wire.ts', import.meta.url), content:
    '// Generated from OpenAPI ' + CONTRACT_VERSION + '; do not edit. Types describe JSON wire values; runtime validation remains authoritative.\n' +
    'export interface WireSchemas {\n' + Object.entries(schemas).map(([name, schema]) => '  ' + JSON.stringify(name) + ': ' + wireType(schema) + ';').join('\n') + '\n}\n' +
    'export interface WireOperations {\n' + routes.map(({ path, method, operation }) => {
      const body = operation.requestBody as { content: Record<string, { schema: unknown }> } | undefined;
      const responses = operation.responses as Record<string, { content?: Record<string, { schema: unknown }> }>;
      return '  ' + JSON.stringify(method.toUpperCase() + ' ' + API_BASE_PATH + path) + ': { request: ' +
        (body ? wireType(body.content['application/json']!.schema) : 'undefined') + '; responses: { ' + Object.entries(responses).map(([status, response]) =>
          JSON.stringify(status) + ': ' + (response.content ? wireType(Object.values(response.content)[0]!.schema) : 'undefined')).join('; ') + ' } };';
    }).join('\n') + '\n}\n' }
];
if (existsSync(docsDirectory)) {
  artifacts.push({ path: new URL('routes.md', docsDirectory), content:
    '# Markora — active routes\n\nGenerated from OpenAPI. Contract ' + CONTRACT_VERSION +
    '; Express implements identity, administration, attendance, terminal, display, reporting and archive APIs. Do not edit directly. Historical Version 2.0 remains immutable in reference/.\n\n' +
    '| Method | Path | Operation | Access |\n|---|---|---|---|\n' + routes.map(({ path, method, operation }) =>
      '| ' + method.toUpperCase() + ' | ' + API_BASE_PATH + path + ' | ' + operation.operationId + ' | ' + (operation['x-authority'] ?? 'Public health, no private metadata') + ' |').join('\n') + '\n' });
}
for (const artifact of artifacts) {
  if (process.argv.includes('--check')) {
    if (await readFile(artifact.path, 'utf8') !== artifact.content) throw new Error('Generated contract is stale');
  } else { await writeFile(artifact.path, artifact.content); }
}
console.log('PASS ' + artifacts.length + ' OpenAPI/route/wire artifacts ' + (process.argv.includes('--check') ? 'match' : 'generated'));
