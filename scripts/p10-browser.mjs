import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { access, mkdir, readFile, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { resolve, sep } from 'node:path';
import { pathToFileURL } from 'node:url';
import { createApp } from '../apps/api/src/app.ts';
import { provisionFirstSuperAdmin } from '../apps/api/src/modules/auth/provision.ts';
import { totp } from '../apps/api/src/security/crypto.ts';
import { fixture, TEST_PASSWORD, TEST_REASON } from '../tests/integration/p02-fixture.ts';
import { p07Fixture } from '../tests/integration/p07-fixture.ts';
import { localDate } from '../apps/api/src/modules/archives/csv.ts';

/* global HTMLInputElement, window, document */

// Real Chromium, Express and PostgreSQL acceptance. Only the disposable harness can run this.
assert.equal(process.env.INTEGRATION_TEST_ONLY, 'true');
assert.equal(process.env.DATABASE_MODE, 'test');
assert.ok(process.env.P10_PLAYWRIGHT_MODULE);
const stopFile = resolve(process.env.P10_BROWSER_STOP_FILE ?? '');
assert.ok(stopFile.startsWith(resolve('.test-postgres') + sep));
const { chromium } = await import(pathToFileURL(process.env.P10_PLAYWRIGHT_MODULE).href);
const f = await fixture();
const build = resolve('apps/web/dist');
const output = resolve('test-results/p10-continuation');
await mkdir(output, { recursive: true });
let app, origin, browser, context, page;
let step = 'start';
const evidence = { browser: 'Chromium', environment: 'disposable local PostgreSQL', workflows: [], screens: [], issues: [], requests: [] };
const sizes = [[1920,1080],[1366,768],[1280,720],[390,844]];
const server = createServer(async (request, response) => {
  try {
    const pathname = new URL(request.url ?? '/', origin).pathname;
    if (pathname.startsWith('/api/v1/')) { app(request, response); return; }
    const file = pathname.startsWith('/assets/') ? resolve(build, '.' + pathname) : resolve(build, 'index.html');
    assert.ok(file.startsWith(build + sep));
    response.setHeader('Content-Type', file.endsWith('.js') ? 'text/javascript' : file.endsWith('.css') ? 'text/css' : 'text/html');
    response.setHeader('Cache-Control', 'no-store');
    response.end(await readFile(file));
  } catch { response.writeHead(404).end(); }
});

async function visibleHeading(name) {
  await page.getByRole('heading', { name, exact: true }).waitFor();
}

async function autofill(label, value) {
  await page.getByLabel(label, { exact: true }).evaluate((element, text) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(element, text);
  }, value);
}

async function signIn(login, factor, recovery = false) {
  if (new URL(page.url()).pathname !== '/admin/login') await page.goto(origin + '/admin/login');
  await visibleHeading('Sign in to Markora');
  await autofill('Login', login);
  await autofill('Password', TEST_PASSWORD);
  await page.getByRole('button', { name: 'Continue', exact: true }).click();
  await visibleHeading('Verify your sign-in');
  if (recovery) await page.getByRole('button', { name: 'Use a recovery code', exact: true }).click();
  if (factor) await autofill(recovery ? 'Recovery code' : 'Verification code', factor);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
}

async function signOut() {
  await page.getByRole('button', { name: 'Sign out', exact: true }).click();
  await visibleHeading('Sign in to Markora');
}

async function openOverview() {
  await page.getByRole('link', { name: 'Overview', exact: true }).click();
  await visibleHeading('Attendance overview');
}

async function api(path, session, method = 'get', body) {
  const result = await f.call(method, path, session, body);
  assert.ok(result.status >= 200 && result.status < 300, 'Synthetic API fixture failed');
  return result.body.data;
}

async function capture(name, width, height) {
  await page.setViewportSize({ width, height });
  await page.screenshot({ path: resolve(output, name + '-' + width + 'x' + height + '.png'), fullPage: !(await page.getByRole('dialog').count()), maskColor: '#e3e5de',
    mask: [page.locator('.secret-value'), page.locator('.recovery-grid'), page.locator('.secret-panel textarea'), page.locator('input[type=password],input[name=verification]')] });
  const layout = await page.evaluate(() => ({
    viewport: document.documentElement.clientWidth,
    document: document.documentElement.scrollWidth,
    filterOutletWidth: document.querySelector('.filter-bar .outlet-picker select')?.clientWidth ?? null,
    previewOverflow: [...document.querySelectorAll('.projection-comparison .table-scroll')].some(table => table.scrollWidth > table.clientWidth + 1),
    heading: document.querySelector('h1')?.textContent,
    clipped: [...document.querySelectorAll('button,input,select,textarea')].filter(element => {
      const box = element.getBoundingClientRect();
      return box.width > 0 && box.height > 0 && (box.left < -1 || box.right > document.documentElement.clientWidth + 1) && !element.closest('.table-scroll,.admin-nav');
    }).map(element => element.getAttribute('aria-label') || element.textContent || element.tagName)
  }));
  evidence.screens.push({ name, width, height, ...layout });
  if (layout.document > layout.viewport + 1 || layout.clipped.length || (width >= 1280 && layout.previewOverflow) ||
      (width <= 640 && layout.filterOutletWidth !== null && layout.filterOutletWidth < 160)) {
    evidence.issues.push({ name, width, height, layout });
  }
}

async function captureSizes(name) {
  for (const [width, height] of sizes) await capture(name, width, height);
}

async function measureContrast() {
  const checks = [];
  for (const [name, selector] of [
    ['empty-state help', '.empty-state p'], ['request reference', '.status-row .request-reference'], ['page help', '.page-heading p']
  ]) {
    const element = page.locator(selector).first();
    if (!await element.isVisible()) continue;
    const measured = await element.evaluate(node => {
      const fg = window.getComputedStyle(node).color;
      let ancestor = node;
      let bg = window.getComputedStyle(ancestor).backgroundColor;
      while (bg === 'rgba(0, 0, 0, 0)' && ancestor.parentElement) {
        ancestor = ancestor.parentElement;
        bg = window.getComputedStyle(ancestor).backgroundColor;
      }
      return { fg, bg };
    });
    const luminance = value => {
      const [r, g, b] = value.match(/\d+/g).slice(0, 3).map(Number).map(value => {
        const s = value / 255;
        return s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
      });
      return 0.2126 * r + 0.7152 * g + 0.0722 * b;
    };
    const colors = [luminance(measured.fg), luminance(measured.bg)].sort((a, b) => b - a);
    const ratio = (colors[0] + 0.05) / (colors[1] + 0.05);
    assert.ok(ratio >= 4.5, name + ' must reach 4.5:1');
    checks.push({ name, ...measured, ratio: Number(ratio.toFixed(2)) });
  }
  return checks;
}

async function download(button) {
  const [file] = await Promise.all([page.waitForEvent('download'), button.click()]);
  assert.match(file.suggestedFilename(), /\.csv$/);
  return readFile(await file.path());
}

function pass() {
  evidence.workflows.push({ name: step, status: 'PASS' });
}

let populated;
try {
  const first = await provisionFirstSuperAdmin(f.migrator, { id: randomUUID(), login: 'p10.browser.super', name: 'Synthetic P10 super administrator' });
  await new Promise(accept => server.listen(0, '127.0.0.1', accept));
  origin = 'http://127.0.0.1:' + server.address().port;
  app = createApp({ ...f.config, allowedWebOrigins: [...f.config.allowedWebOrigins, origin] }, f.db, f.logger);
  const headed = process.env.P10_BROWSER_HEADED === 'true';
  browser = await chromium.launch({ headless: !headed, executablePath: process.env.P10_BROWSER_EXECUTABLE });
  evidence.browserVersion = browser.version();
  evidence.headed = headed;
  context = await browser.newContext({ viewport: { width: 1366, height: 768 }, acceptDownloads: true });
  page = await context.newPage();
  page.setDefaultTimeout(10000);
  page.on('pageerror', () => evidence.issues.push({ step, type: 'browser JavaScript error' }));
  page.on('response', response => {
    const path = new URL(response.url()).pathname;
    if (path.startsWith('/api/v1/')) evidence.requests.push({ step, path, status: response.status() });
  });
  step = 'first super-admin activation and autofill';
  await page.goto(origin + '/admin/activate#token=' + first.activation_token);
  await visibleHeading('Activate your account');
  await autofill('New password', TEST_PASSWORD);
  await autofill('Confirm password', TEST_PASSWORD);
  await page.getByRole('button', { name: 'Set password', exact: true }).click();
  await page.getByText('Your password has been set.', { exact: true }).waitFor();
  evidence.workflows.push({ name: step, status: 'PASS' });

  step = 'MFA enrollment with autofilled verification';
  await signIn('p10.browser.super');
  await visibleHeading('Set up multi-factor verification');
  await page.getByRole('button', { name: 'Set up authenticator', exact: true }).click();
  await visibleHeading('2. Save your recovery codes privately');
  const seed = await page.locator('.secret-value').innerText();
  const codes = await page.locator('.recovery-grid code').allTextContents();
  assert.equal(codes.length, 8);
  await page.getByLabel('I saved my recovery codes privately').check();
  await autofill('Verification code', totp(seed, Math.floor(Date.now() / 30000)));
  await page.getByRole('button', { name: 'Confirm MFA', exact: true }).click();
  await visibleHeading('Attendance overview');
  evidence.workflows.push({ name: step, status: 'PASS' });

  step = 'cookie persistence and reload';
  const cookies = await context.cookies();
  const refreshCookie = cookies.find(cookie => cookie.name === '__Secure-markora_refresh');
  assert.ok(refreshCookie?.secure && refreshCookie.httpOnly && refreshCookie.sameSite === 'Strict');
  assert.equal(refreshCookie.path, '/api/v1/auth');
  await page.reload();
  await visibleHeading('Attendance overview');
  evidence.workflows.push({ name: step, status: 'PASS' });

  const admin = await f.loginBrowser('p10.browser.super', { recovery_code: codes[0] });
  const outletId = await f.outlet(admin, 'P10_BROWSER');
  await api('/super/outlets/' + outletId, admin, 'patch', { policy_version: 0, name: 'Synthetic P10 outlet', reason: TEST_REASON });
  const employee = await f.employee(admin, outletId);
  const pendingDevice = await f.device(employee.session);
  const hardwareId = randomUUID();
  await api('/super/hardware', admin, 'post', { id: hardwareId, outlet_id: outletId, label: 'Synthetic P10 terminal' });
  await api('/admin/hardware/' + hardwareId + '/bindings/12', admin, 'put', { employee_id: employee.id, sensor_epoch: 0, reason: TEST_REASON });
  const displayId = randomUUID();
  await api('/super/displays', admin, 'post', { id: displayId, outlet_id: outletId, label: 'Synthetic P10 kiosk' });

  const screens = [
    ['overview','/admin','Attendance overview'], ['outlets','/admin/outlets','Outlets'],
    ['administrators','/admin/admins','Administrators'], ['employees','/admin/employees','Employees'],
    ['employee-devices','/admin/employees/' + employee.id,"Synthetic employee ' parameter"],
    ['terminals','/admin/hardware','Fingerprint terminals'], ['sensor-bindings','/admin/hardware/' + hardwareId,'Synthetic P10 terminal'],
    ['displays','/admin/displays','Displays'], ['reviews','/admin/reviews','Review queue'],
    ['corrections','/admin/employees/' + employee.id + '/corrections','Correct attendance'],
    ['reports','/admin/reports','Attendance reports'], ['archives','/admin/archives','Historical archives'],
    ['status','/admin/status','System status'], ['audit','/admin/audit','Audit trail'],
    ['security','/admin/security','Account security']
  ];
  for (const [name, path, heading] of screens) {
    step = 'screen ' + name;
    await page.goto(origin + path);
    await visibleHeading(heading);
    await page.getByText(/^Loading.*…$/).first().waitFor({ state: 'hidden' });
    if (name === 'overview') await visibleHeading('No matching attendance');
    if (name === 'status') await page.locator('.status-row .request-reference').first().waitFor();
    for (const [width,height] of sizes) {
      await capture(name,width,height);
      if (name === 'overview' || name === 'status') {
        evidence.contrast ??= [];
        evidence.contrast.push({ screen: name, width, height, text: await measureContrast() });
      }
    }
  }

  step = 'device approval through UI';
  await page.goto(origin + '/admin/employees/' + employee.id);
  await page.getByRole('button', { name: 'Approve', exact: true }).click();
  await page.getByRole('dialog').getByLabel('Reason', { exact: true }).fill(TEST_REASON);
  await page.getByRole('dialog').getByRole('button', { name: 'Confirm', exact: true }).click();
  await page.getByText('Device approved.', { exact: true }).waitFor();
  assert.equal((await api('/me/devices', employee.session)).items.find(device => device.id === pendingDevice.id).status, 'ACTIVE');
  evidence.workflows.push({ name: step, status: 'PASS' });

  step = 'display pairing and revocation';
  const pairing = await api('/super/displays/' + displayId + '/pairing', admin, 'post', { reason: TEST_REASON });
  await page.goto(origin + '/display');
  await visibleHeading('Pair this display');
  await page.getByLabel('One-time pairing token', { exact: true }).fill(pairing.pairing_token);
  await page.getByRole('button', { name: 'Pair display', exact: true }).click();
  await page.getByRole('img', { name: /attendance QR/i }).waitFor();
  await captureSizes('kiosk');
  await page.getByRole('button', { name: /Enter fullscreen/ }).press('Enter');
  await page.getByRole('button', { name: /Exit fullscreen/ }).waitFor();
  assert.ok(await page.evaluate(() => !!document.fullscreenElement));
  await page.getByRole('button', { name: /Exit fullscreen/ }).press('Enter');
  await page.getByRole('button', { name: /Enter fullscreen/ }).waitFor();
  assert.ok(await page.evaluate(() => !document.fullscreenElement));
  await page.getByText('Screen setup', { exact: true }).press('Enter');
  const wake = page.getByText(/This browser is keeping the screen awake|Screen Wake Lock is unavailable/);
  await wake.waitFor();
  evidence.kiosk = { fullscreen: 'entered and exited using Enter', wake: (await wake.innerText()).includes('unavailable') ? 'unavailable, fallback displayed' : 'active' };
  await api('/super/displays/' + displayId + '/revoke', admin, 'post', { reason: TEST_REASON });
  await page.reload();
  await visibleHeading('Pair this display');
  assert.equal(await page.getByRole('img').count(), 0);
  evidence.workflows.push({ name: step, status: 'PASS' });

  step = 'invalid MFA and recovery sign-in';
  await page.goto(origin + '/admin/security');
  await signOut();
  const totpStep = Math.floor(Date.now() / 30000);
  const nearbyCodes = [-2, -1, 0, 1, 2].map(offset => totp(seed, totpStep + offset));
  const invalidCode = Array.from({ length: 6 }, (_, i) => String(i).repeat(6)).find(code => !nearbyCodes.includes(code));
  await signIn('p10.browser.super', invalidCode);
  await page.getByRole('alert').waitFor();
  assert.equal(await page.getByLabel('Verification code', { exact: true }).inputValue(), '');
  await page.getByRole('button', { name: 'Use a recovery code', exact: true }).click();
  await page.getByLabel('Recovery code', { exact: true }).fill(codes[1]);
  await page.getByRole('button', { name: 'Sign in', exact: true }).click();
  await visibleHeading('Account security');
  evidence.workflows.push({ name: step, status: 'PASS' });

  step = 'outlet-admin boundaries';
  const outletAdmin = await f.outletAdmin(admin, outletId);
  const otherOutlet = await f.outlet(admin, 'P10_OTHER');
  const otherEmployee = await f.employee(admin, otherOutlet);
  await signOut();
  await signIn(outletAdmin.login, outletAdmin.codes[0], true);
  await openOverview();
  assert.equal(await page.getByRole('link', { name: 'Outlets', exact: true }).count(), 0);
  await page.goto(origin + '/admin/employees/' + otherEmployee.id);
  await visibleHeading('Access unavailable');
  await capture('foreign-employee-denial', 390, 844);
  await page.goto(origin + '/admin/admins');
  await visibleHeading('Permission denied');
  await capture('role-denial', 390, 844);
  evidence.workflows.push({ name: step, status: 'PASS' });

  step = 'account security rendering, modal keyboard and autofilled confirmation';
  await signOut();
  await signIn('p10.browser.super', codes[2], true);
  await page.getByRole('button', { name: 'Sign out', exact: true }).waitFor();
  await page.goto(origin + '/admin/security');
  await visibleHeading('Your sessions');
  await page.getByText('This session', { exact: true }).waitFor();
  await captureSizes('security-current');
  const regenerate = page.getByRole('button', { name: 'Regenerate recovery codes', exact: true });
  await regenerate.press('Enter');
  let dialog = page.getByRole('dialog', { name: 'Regenerate recovery codes' });
  const close = dialog.getByRole('button', { name: 'Close dialog' });
  const confirm = dialog.getByRole('button', { name: 'Confirm', exact: true });
  await close.waitFor();
  assert.ok(await close.evaluate(node => document.activeElement === node));
  await page.keyboard.press('Shift+Tab');
  assert.ok(await confirm.evaluate(node => document.activeElement === node));
  await page.keyboard.press('Tab');
  assert.ok(await close.evaluate(node => document.activeElement === node));
  await page.keyboard.press('Tab');
  assert.ok(await dialog.getByLabel('Current password').evaluate(node => document.activeElement === node));
  await page.keyboard.press('Escape');
  await dialog.waitFor({ state: 'hidden' });
  assert.ok(await regenerate.evaluate(node => document.activeElement === node));
  await page.keyboard.press('Enter');
  await dialog.getByRole('checkbox', { name: 'Use a recovery code' }).check();
  await captureSizes('security-confirmation');
  await autofill('Current password', TEST_PASSWORD);
  await autofill('Recovery code', codes[3]);
  await dialog.getByLabel('Reason', { exact: true }).fill(TEST_REASON);
  await confirm.press('Enter');
  await visibleHeading('New recovery codes');
  await page.getByText('Recovery codes regenerated.').waitFor();
  assert.equal((await page.getByRole('textbox', { name: 'New recovery codes' }).inputValue()).split('\n').length, 8);
  await captureSizes('security-regenerated');
  await page.getByRole('button', { name: 'Done', exact: true }).press('Enter');
  await signOut();
  pass();

  step = 'populated fixture setup';
  populated = await p07Fixture();
  await populated.setup();
  app = createApp({ ...populated.f.config, allowedWebOrigins: [...populated.f.config.allowedWebOrigins, origin] }, populated.f.db, populated.f.logger, { archiveStore: populated.mock.client() });
  step = 'populated archive fixture';
  const archived = await populated.expired();
  await populated.archive();
  const manifest = await populated.manifest(archived.date);
  assert.equal(manifest.status, 'VERIFIED');
  const { t } = populated;
  step = 'signed APP fixture';
  const projection = await populated.f.migrator.query('SELECT version FROM attendance_private.attendance_state WHERE employee_id=$1', [t.employee.id]);
  await t.sendPunch(await t.punch('IN', Number(projection.rows[0].version))).expect(201);
  step = 'offline HW fixture';
  const observation = { ...t.hwEvent(), intent: 'OUT' };
  const batch = await t.hardware('post', '/hardware/events', { events: [observation] }).expect(200);
  assert.match(JSON.stringify(batch.body.data), /REQUIRES_REVIEW/);
  const populatedAdmin = await populated.f.superAdmin();
  step = 'populated browser fixture and sign-in';
  await signIn('fixture.super', populatedAdmin.codes[0], true);
  await openOverview();
  pass();

  step = 'populated daily timeline and actual daily CSV download';
  const day = localDate(new Date(observation.captured_at), 'Asia/Kolkata');
  await page.getByLabel('Local date').fill(day);
  await page.getByRole('link', { name: "Synthetic employee ' parameter", exact: true }).waitFor();
  await page.getByText('APP', { exact: true }).first().waitFor();
  await captureSizes('populated-daily');
  const dayCsv = (await download(page.getByRole('button', { name: 'Download day CSV' }))).toString();
  assert.match(dayCsv, /"APP"/);
  assert.match(dayCsv, /"REQUIRES_REVIEW"/);
  pass();

  step = 'populated review details and correction preview and commit';
  await page.goto(origin + '/admin/reviews');
  const details = page.getByRole('link', { name: 'Review details', exact: true });
  await details.waitFor();
  await captureSizes('populated-reviews');
  await details.press('Enter');
  await visibleHeading('Original observation');
  await page.getByText('Original captured event data', { exact: true }).press('Enter');
  await page.getByText(t.terminalId, { exact: true }).waitFor();
  await captureSizes('populated-review-detail');
  await page.getByRole('link', { name: 'Reconcile employee timeline' }).press('Enter');
  await visibleHeading('Correct attendance');
  await page.getByRole('button', { name: 'Add proposed change', exact: true }).press('Enter');
  await page.getByLabel('Correction reason').fill(TEST_REASON);
  await page.getByRole('button', { name: 'Preview correction', exact: true }).press('Enter');
  await visibleHeading('Before · IN');
  await visibleHeading('After · OUT');
  const commit = page.getByRole('button', { name: 'Confirm and commit correction' });
  assert.equal(await commit.isEnabled(), false);
  await captureSizes('populated-correction-preview');
  await page.getByRole('checkbox').press('Space');
  assert.equal(await commit.isEnabled(), true);
  await commit.press('Enter');
  await page.getByText(/Correction committed\. Current state: OUT\./).waitFor();
  await visibleHeading('Current timeline · OUT');
  await captureSizes('populated-correction-committed');
  const review = await populated.f.migrator.query('SELECT r.status FROM attendance_private.review_items r JOIN attendance_private.hw_events h ON h.id=r.hw_event_id WHERE h.device_id=$1 AND h.event_id=$2', [t.terminalId, observation.event_id]);
  assert.equal(review.rows[0]?.status, 'RESOLVED');
  pass();

  step = 'populated monthly report and actual monthly CSV download';
  await page.goto(origin + '/admin/reports');
  const month = day.slice(0, 7);
  await page.getByLabel('Month').fill(month);
  await visibleHeading(month + ' · Asia/Kolkata');
  assert.ok(await page.getByRole('row').filter({ has: page.getByRole('cell', { name: day, exact: true }) }).isVisible());
  await captureSizes('populated-monthly');
  const monthCsv = (await download(page.getByRole('button', { name: 'Download month CSV' }))).toString();
  assert.match(monthCsv, /"APP"/);
  assert.match(monthCsv, /"HW"/);
  pass();

  step = 'populated archive and actual verified historical CSV download';
  await page.goto(origin + '/admin/archives');
  await visibleHeading('Daily archive files');
  const archiveRow = page.getByRole('row').filter({ has: page.getByRole('cell', { name: new RegExp(archived.date) }) });
  await archiveRow.getByText(/^Dirty/).waitFor();
  assert.equal(await archiveRow.getByRole('button', { name: 'Download CSV' }).isEnabled(), false);
  await captureSizes('populated-archive-dirty');
  await populated.archive();
  const updated = await populated.manifest(archived.date);
  assert.equal(updated.status, 'VERIFIED');
  assert.notEqual(updated.dropbox_revision, manifest.dropbox_revision);
  await page.getByRole('button', { name: 'Refresh archives' }).press('Enter');
  await archiveRow.getByText('VERIFIED', { exact: true }).waitFor();
  await captureSizes('populated-archive');
  const history = await download(archiveRow.getByRole('button', { name: 'Download CSV' }));
  assert.ok(history.equals(populated.mock.files.get(updated.dropbox_path).bytes));
  await page.getByText('Daily archive downloaded.').waitFor();
  const audit = await populated.f.migrator.query("SELECT 1 FROM attendance_private.audit_log WHERE action='ARCHIVE_DOWNLOADED' AND target_id=$1", [updated.id]);
  assert.equal(audit.rowCount, 1);
  pass();

  step = 'measured status loading, failed read and successful keyboard retry';
  const statusUrl = '**/api/v1/super/system-status';
  let release;
  const gate = new Promise(resolve => { release = resolve; });
  await page.route(statusUrl, async route => {
    await gate;
    await route.abort('failed');
  });
  try {
    await page.goto(origin + '/admin/status');
    await page.getByText('Loading operations status…').waitFor();
    await capture('status-loading', 390, 844);
  } finally { release(); }
  await visibleHeading('Unable to load');
  await captureSizes('status-retry');
  await page.unroute(statusUrl);
  await page.getByRole('button', { name: 'Try again', exact: true }).press('Enter');
  await page.getByText('Database storage', { exact: true }).waitFor();
  assert.equal(await page.getByText('Unverified', { exact: true }).count(), 2);
  pass();

  step = 'expired session and credential recovery';
  await populated.f.migrator.query('UPDATE attendance_private.auth_sessions SET revoked_at=now() WHERE user_id=$1 AND revoked_at IS NULL', [populatedAdmin.session.userId]);
  await page.getByRole('button', { name: 'Refresh operations' }).press('Enter');
  await visibleHeading('Sign in to Markora');
  await page.getByText('Your session expired. Sign in again.').waitFor();
  await capture('session-expired', 390, 844);
  await signIn('fixture.super', populatedAdmin.codes[1], true);
  await page.getByText('Database storage', { exact: true }).waitFor();
  await openOverview();
  await page.setViewportSize({ width: 1366, height: 768 });
  pass();

  step = 'keyboard skip link and main-content focus order';
  await page.goto(origin + '/admin');
  await visibleHeading('Attendance overview');
  await page.keyboard.press('Tab');
  const skipLink = page.getByRole('link', { name: 'Skip to content' });
  assert.ok(await skipLink.evaluate(node => document.activeElement === node && node.getBoundingClientRect().top >= 0));
  await page.keyboard.press('Enter');
  assert.equal(new URL(page.url()).hash, '#main-content');
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.querySelector('main')?.contains(document.activeElement)));
  pass();
  assert.equal(evidence.issues.length, 0, 'Browser geometry or uncaught JavaScript failures');
  console.log('P10 BROWSER RESULT ' + JSON.stringify({ workflows: evidence.workflows, screenCount: evidence.screens.length, issues: evidence.issues }));
  if (process.env.P10_BROWSER_HOLD === 'true') {
    await page.getByRole('link', { name: 'Account security', exact: true }).click();
    await visibleHeading('Account security');
    await page.getByText('This session', { exact: true }).waitFor();
    console.log('P10 BROWSER INSPECTION ' + JSON.stringify({ origin, stop_file: stopFile }));
    const deadline = Date.now() + 15 * 60 * 1000;
    while (Date.now() < deadline) {
      try { await access(stopFile); break; } catch { await new Promise(accept => setTimeout(accept, 1000)); }
    }
  }
} catch (error) {
  evidence.workflows.push({ name: step, status: 'FAIL' });
  if (page) {
    evidence.failure = { path: new URL(page.url()).pathname, headings: await page.locator('h1').allTextContents(),
      alerts: await page.getByRole('alert').allTextContents() };
    if (typeof error?.code === 'string' && /^[A-Z0-9_]{2,40}$/.test(error.code)) evidence.failure.code = error.code;
    const httpMismatch = typeof error?.message === 'string' && error.message.match(/^expected (\d{3}) "[A-Za-z ]+", got (\d{3}) /);
    if (httpMismatch) evidence.failure.http = { expected: Number(httpMismatch[1]), observed: Number(httpMismatch[2]) };
    await page.screenshot({ path: resolve(output, 'failure.png'), mask: [page.locator('input'), page.locator('textarea'), page.locator('.secret-value'), page.locator('.recovery-grid')] }).catch(() => undefined);
  }
  console.error('FAIL P10 browser acceptance at ' + step + '; sensitive browser content omitted');
  process.exitCode = 1;
} finally {
  await writeFile(resolve(output, 'browser-evidence.json'), JSON.stringify(evidence, null, 2));
  await context?.close();
  await browser?.close();
  server.closeAllConnections();
  if (server.listening) await new Promise(accept => server.close(accept));
  await populated?.close();
  await f.close();
}
