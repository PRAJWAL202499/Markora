import { readdir, readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const build = fileURLToPath(new URL('../apps/web/dist/', import.meta.url));
const forbidden = ['DATABASE_URL', 'MIGRATION_DATABASE_URL', 'RETENTION_DATABASE_URL', 'SUPABASE_SERVICE_ROLE_KEY', 'DROPBOX_REFRESH_TOKEN', 'DROPBOX_APP_SECRET', 'DROPBOX_APP_KEY', 'DROPBOX_ROOT_PATH', 'JOB_TOKEN',
  'JWT_SIGNING_KEY_BASE64', 'APP_ENCRYPTION_KEY_BASE64', 'HW_HMAC_SECRET', 'QR_SIGNING_SECRET',
  'P01_SERVER_ONLY_CANARY_', 'P02_SERVER_ONLY_CANARY_', 'P04_SERVER_ONLY_CANARY_', 'P07_SERVER_ONLY_CANARY_', 'postgresql://', 'BEGIN PRIVATE KEY', 'BEGIN EC PRIVATE KEY'];
async function inspect(directory) {
  let count = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const path = join(directory, entry.name);
    if (entry.isDirectory()) { count += await inspect(path); continue; }
    const text = await readFile(path, 'utf8');
    if (forbidden.some(value => text.includes(value))) throw new Error('Server-only marker found in browser output: ' + entry.name);
    if (entry.name.endsWith('.map')) throw new Error('Unexpected browser source map');
    count++;
  }
  return count;
}
const files = await inspect(build);
if (!(await readFile(join(build, 'index.html'), 'utf8')).includes('<title>Markora</title>')) throw new Error('Product title changed');
const apiSource = await readFile(new URL('../apps/web/src/lib/api.ts', import.meta.url), 'utf8');
if (/localStorage|sessionStorage/.test(apiSource)) throw new Error('Browser authentication must not use Web Storage');
console.log('PASS browser bundle: ' + files + ' files; Markora title; no server secret/config markers or source maps');
