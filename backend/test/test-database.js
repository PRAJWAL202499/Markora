import { createPool } from '../src/db.js';

export function testPool() {
  const connectionString = process.env.TEST_DATABASE_URL;
  const url = URL.canParse(connectionString) ? new URL(connectionString) : null;
  if (!url || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
      || !/^\/markora_test(?:_[a-z0-9_]+)?$/.test(url.pathname)) {
    throw new Error('Set TEST_DATABASE_URL to a disposable local markora_test database.');
  }
  return createPool(connectionString);
}
