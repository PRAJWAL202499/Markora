import { existsSync } from 'node:fs';
import { readFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';

const directory = fileURLToPath(new URL('../reference/', import.meta.url));
const baselinePath = new URL('../docs/reference-integrity.json', import.meta.url);
async function inventory(path) {
  const files = [];
  for (const entry of await readdir(path, { withFileTypes: true })) {
    const full = join(path, entry.name);
    if (entry.isDirectory()) files.push(...await inventory(full));
    else files.push(relative(directory, full).replaceAll('\\', '/'));
  }
  return files.sort();
}
if (process.argv.includes('--if-present') && !existsSync(directory) && !existsSync(baselinePath)) {
  console.log('SKIP private reference integrity: reference files and baseline are absent');
} else {
  const baseline = JSON.parse(await readFile(baselinePath, 'utf8'));
  const actual = await inventory(directory);
  const expected = Object.keys(baseline.files).sort();
  if (JSON.stringify(actual) !== JSON.stringify(expected)) throw new Error('Immutable reference inventory changed');
  for (const name of actual) {
    const bytes = await readFile(join(directory, name));
    const expectedFile = baseline.files[name];
    if (bytes.length !== expectedFile.bytes || createHash('sha256').update(bytes).digest('hex') !== expectedFile.sha256) {
      throw new Error('Immutable reference file changed: ' + name);
    }
  }
  console.log('PASS reference integrity: ' + actual.length + '/' + expected.length + ' original files byte-for-byte unchanged');
}
