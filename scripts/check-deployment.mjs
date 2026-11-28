// Local configuration/artifact validation; never claims an actual provider deployment.
import assert from 'node:assert/strict';
import { readFile, access } from 'node:fs/promises';
const config = JSON.parse(await readFile(new URL('../vercel.json', import.meta.url),'utf8'));
assert.equal(config.outputDirectory,'apps/web/dist'); assert.equal(config.framework,null);
assert.equal(config.fluid,true); assert.deepEqual(config.regions,['bom1']);
assert.equal(config.functions['api/index.mjs'].maxDuration,60);
assert.equal(typeof config.functions['api/index.mjs'].includeFiles,'string');
assert.equal(config.crons,undefined); assert.equal(config.alias,undefined);
for (const source of ['/api/:path*','/admin/:path*','/display/:path*','/']) {
  const rewrite = config.rewrites.find(r=>r.source===source); assert.ok(rewrite);
  assert.equal(rewrite.destination,source.startsWith('/api/')?'/api/index':'/index.html');
}
await access(new URL('../apps/api/dist/vercel.js', import.meta.url));
await access(new URL('../packages/contracts/dist/index.js', import.meta.url));
assert.match(await readFile(new URL('../apps/web/dist/index.html', import.meta.url),'utf8'), /<title>Markora<\/title>/);
const excluded=await readFile(new URL('../.vercelignore',import.meta.url),'utf8');
for(const pattern of ['.env','.private/','.test-postgres/','reference/'])assert.ok(excluded.split(/\r?\n/).includes(pattern));
console.log('PASS local Vercel/static/Function/region/private-upload configuration; actual packaging/routing/hosted database remain UNVERIFIED');
