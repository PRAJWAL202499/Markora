import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createDataCache } from '../src/dataCache.js';

const tick = () => new Promise(resolve => setImmediate(resolve));

test('navigation reuses pending and completed reads within the workspace', async () => {
  const requests = [];
  const cache = createDataCache(async (path, allPages) => {
    requests.push([path, allPages]);
    return ['one'];
  });
  const query = cache.query('outlets', true);
  query.subscribe(() => {})();
  const nextPage = cache.query('outlets', true);
  const stop = nextPage.subscribe(() => {});
  await tick();
  stop();
  nextPage.subscribe(() => {})();
  await tick();

  assert.equal(query, nextPage);
  assert.deepEqual(query.getSnapshot(), { data: ['one'] });
  assert.deepEqual(requests, [['outlets', true]]);
  assert.notEqual(cache.query('outlets', false), query);
});

test('invalidation refreshes matching queries and marks inactive filters stale', async () => {
  const requests = [];
  const cache = createDataCache(async path => {
    requests.push(path);
    return requests.length;
  });
  const employees = cache.query('employees?page=1', false);
  const filtered = cache.query('employees?search=alice', false);
  const outlets = cache.query('outlets', true);
  employees.subscribe(() => {});
  filtered.subscribe(() => {})();
  outlets.subscribe(() => {});
  await tick();

  cache.invalidate('employees');
  await tick();
  assert.deepEqual(employees.getSnapshot(), { data: 4 });
  assert.deepEqual(filtered.getSnapshot(), {});
  assert.deepEqual(outlets.getSnapshot(), { data: 3 });
  filtered.subscribe(() => {});
  await tick();
  assert.deepEqual(requests, ['employees?page=1', 'employees?search=alice', 'outlets', 'employees?page=1', 'employees?search=alice']);
});

test('an older response cannot repopulate an invalidated query or a cleared workspace', async () => {
  const pending = [];
  const cache = createDataCache((_path, _allPages, signal) => new Promise(resolve => {
    pending.push({ resolve, signal });
  }));
  const query = cache.query('settings', false);
  query.subscribe(() => {});
  cache.invalidate('settings');
  assert.equal(pending[0].signal.aborted, true);

  pending[1].resolve('updated');
  pending[0].resolve('old');
  await tick();
  assert.deepEqual(query.getSnapshot(), { data: 'updated' });

  query.retry();
  cache.clear();
  assert.equal(pending[2].signal.aborted, true);
  pending[2].resolve('cleared');
  await tick();
  assert.deepEqual(query.getSnapshot(), {});
});

test('a failed GET can be retried', async () => {
  const failure = new Error('connection failed');
  let calls = 0;
  const cache = createDataCache(async () => {
    if (++calls === 1) throw failure;
    return { total: 0 };
  });
  const query = cache.query('reviews', false);
  query.subscribe(() => {});
  await tick();
  assert.deepEqual(query.getSnapshot(), { error: failure });

  await query.retry();
  assert.deepEqual(query.getSnapshot(), { data: { total: 0 } });
});
