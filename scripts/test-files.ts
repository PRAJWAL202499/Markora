import { realpath, rm } from 'node:fs/promises';
import { resolve, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

export async function removeTestDirectory(directory: string): Promise<void> {
  const root = resolve(fileURLToPath(new URL('../.test-postgres/', import.meta.url)));
  const target = resolve(directory);
  const physicalRoot = await realpath(root);
  const physicalTarget = await realpath(target);
  if (physicalRoot !== root || !target.startsWith(root + sep) || !physicalTarget.startsWith(physicalRoot + sep)) {
    throw new Error('Refusing test cleanup outside the dedicated workspace directory');
  }
  await rm(target, { recursive: true, force: true });
}
