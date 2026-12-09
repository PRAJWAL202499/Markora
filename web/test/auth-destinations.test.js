import assert from 'node:assert/strict';
import test from 'node:test';
import { dashboardAccessDestination, dashboardDestination } from '../src/authDestinations.js';

test('dashboard access uses the role returned by the session', () => {
  assert.equal(dashboardAccessDestination(null), '/access');
  assert.equal(dashboardAccessDestination({ role: 'EMPLOYEE' }), '/access');
  assert.equal(dashboardAccessDestination({ role: 'SUPER_ADMIN' }), '/dashboard/overview');
  assert.equal(dashboardAccessDestination({ role: 'OUTLET_ADMIN' }), '/dashboard/overview');
});

test('a session pending password change cannot open the dashboard', () => {
  assert.equal(dashboardAccessDestination({ role: 'OUTLET_ADMIN', mustChangePassword: true }), '/change-password');
  assert.equal(dashboardAccessDestination({ mustChangePassword: true }), '/change-password');
});

test('sign-in preserves dashboard deep links and keeps employees in their account', () => {
  const destination = '/dashboard/reports?month=2026-12#results';
  assert.equal(dashboardDestination({ role: 'SUPER_ADMIN' }, destination), destination);
  assert.equal(dashboardDestination({ role: 'OUTLET_ADMIN' }, destination), destination);
  assert.equal(dashboardDestination({ role: 'EMPLOYEE' }, destination), '/employee');
});

test('sign-in ignores return paths outside dashboard routes', () => {
  for (const path of [undefined, '/access', '//example.com', '/dashboard-other', 'https://example.com/dashboard']) {
    assert.equal(dashboardDestination({ role: 'SUPER_ADMIN' }, path), '/dashboard/overview');
  }
});
