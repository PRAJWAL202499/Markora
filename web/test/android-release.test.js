import assert from 'node:assert/strict';
import test from 'node:test';
import { resolveAndroidRelease } from '../android-release.js';

const releases = 'https://github.com/PRAJWAL202499/Markora/releases';
const latest = `${releases}/latest/download/Markora.apk`;
const url = `${releases}/download/v1.2.0/Markora.apk`;
const asset = { name: 'Markora.apk', state: 'uploaded', size: 120, browser_download_url: url };
const release = { tag_name: 'v1.2.0', assets: [asset] };
const metadata = 'https://api.github.com/repos/prajwal202499/markora/releases';

test('a verified latest APK resolves to its direct tagged download and version', async () => {
  const result = await resolveAndroidRelease(latest, async requestUrl => {
    assert.equal(requestUrl, `${metadata}/latest`);
    return Response.json(release);
  });
  assert.deepEqual(result, { url, version: 'v1.2.0' });
});

test('a configured tag uses the matching release metadata', async () => {
  const result = await resolveAndroidRelease(url, async requestUrl => {
    assert.equal(requestUrl, `${metadata}/tags/v1.2.0`);
    return Response.json(release);
  });
  assert.deepEqual(result, { url, version: 'v1.2.0' });
});

test('an empty value or a link other than a direct HTTPS GitHub APK skips lookup', async () => {
  for (const candidate of ['', releases, 'https://example.com/Markora.apk', latest.replace('https:', 'http:')]) {
    let attempted = false;
    assert.equal(await resolveAndroidRelease(candidate, async () => { attempted = true; }), null);
    assert.equal(attempted, false);
  }
});

test('missing, draft, mismatched or unverified assets produce no public download', async () => {
  const unavailable = [
    new Response(null, { status: 404 }),
    ...[
      { ...release, assets: [] },
      { ...release, draft: true },
      { ...release, assets: [{ ...asset, state: 'new' }] },
      { ...release, assets: [{ ...asset, size: 0 }] },
      { ...release, assets: [{ ...asset, browser_download_url: url.replace('/Markora/', '/other/') }] },
      { ...release, assets: [{ ...asset, browser_download_url: url.replace('v1.2.0', 'v1.1.0') }] },
    ].map(data => Response.json(data)),
  ];
  for (const response of unavailable) assert.equal(await resolveAndroidRelease(latest, async () => response), null);
  assert.equal(await resolveAndroidRelease(latest, async () => { throw new Error('offline'); }), null);
});
