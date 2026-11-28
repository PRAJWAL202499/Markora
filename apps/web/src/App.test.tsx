import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from './App.js';
import { BrowserApi } from './lib/api.js';

const requestId = '11111111-1111-4111-8111-111111111111';
function mockHealth(ready = true) {
  const fetcher = vi.fn(async (input: RequestInfo | URL) => new Response(JSON.stringify(
    String(input).endsWith('/health/ready') && !ready
      ? { error: { code: 'DEPENDENCY_UNAVAILABLE', message: 'Unavailable', retryable: true, details: {} }, request_id: requestId }
      : { data: { status: 'OK' }, request_id: requestId }
  ), { status: String(input).endsWith('/health/ready') && !ready ? 503 : 200, headers: { 'Content-Type': 'application/json' } }));
  vi.stubGlobal('fetch', fetcher);
  return fetcher;
}
// Explicit unit transport mock. Real React/Express/PostgreSQL journeys are integration tests.
async function signedIn(role = 'SUPER_ADMIN') {
  const client = new BrowserApi(async () => new Response(JSON.stringify({ data: {
    access_token: 'unit-opaque-access', csrf_token: 'c'.repeat(43), expires_in: 900, scope: 'FULL',
    user: { id: requestId, name: 'Synthetic unit administrator', login: 'unit.admin', role,
      active: true, outlet_id: null, mfa_enrolled: true, password_set: true }
  }, request_id: requestId }), { status: 200 }));
  await client.login('unit.admin', 'Synthetic unit credentials');
  return client;
}
function page(path: string, client?: BrowserApi) { return render(<MemoryRouter initialEntries={[path]}><App client={client} /></MemoryRouter>); }

beforeEach(() => { mockHealth(); });

describe('Markora route foundation', () => {
  it('shows an honest admin shell with only observed service status', async () => {
    page('/admin', await signedIn());
    expect(screen.getByRole('link', { name: 'Markora home' })).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Attendance overview' })).toBeInTheDocument();
    expect(screen.queryByText('No attendance to show')).not.toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Try again' })).toBeEnabled();
    expect(screen.getByRole('button', { name: 'Sign out' })).toBeEnabled();
  });

  it('shows unready database state and can retry the real health requests', async () => {
    const fetcher = mockHealth(false);
    page('/admin/status', await signedIn());
    expect(await screen.findByText('Unavailable')).toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'Connection needs attention' })).toBeInTheDocument();
    expect(screen.getAllByText('Request reference: ' + requestId)).toHaveLength(2);
    fireEvent.click(screen.getByRole('button', { name: 'Check connection' }));
    await waitFor(() => expect(fetcher).toHaveBeenCalledTimes(4));
  });

  it('separates display from admin navigation and never renders a fake QR', async () => {
    page('/display');
    expect(screen.getByRole('heading', { name: 'Pair this display' })).toBeInTheDocument();
    expect(screen.queryByRole('navigation', { name: 'Administration' })).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.getByText('Not paired')).toBeInTheDocument();
  });

  it('keeps the interface usable during a network outage', async () => {
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new TypeError('network unavailable')));
    page('/admin/status', await signedIn());
    expect(await screen.findAllByText('Cannot connect')).toHaveLength(2);
    expect(screen.getByRole('button', { name: 'Check connection' })).toBeEnabled();
  });

  it('rejects non-contract responses instead of presenting false availability', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('<html>wrong route</html>', { status: 200 })));
    page('/admin/status', await signedIn());
    expect(await screen.findAllByText('Cannot connect')).toHaveLength(2);
  });

  it('routes missing pages to a working return link', () => {
    page('/missing');
    expect(screen.getByRole('heading', { name: 'Page not found' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: /Return to your workspace/ })).toHaveAttribute('href', '/admin');
  });

  it('sends unauthenticated navigation to the functional sign-in screen', async () => {
    const client = new BrowserApi(async () => new Response(JSON.stringify({ error: {
      code: 'AUTH_REQUIRED', message: 'Sign in again.', retryable: false, details: {}
    }, request_id: requestId }), { status: 401 }));
    page('/admin/employees', client);
    expect(await screen.findByRole('heading', { name: 'Sign in to Markora' })).toBeInTheDocument();
    expect(screen.getByLabelText('Password')).toHaveAttribute('type', 'password');
    expect(screen.getByRole('link', { name: 'Reset your password' })).toHaveAttribute('href', '/admin/password-reset');
  });

  it('presents a retryable connection state when authentication is not configured', async () => {
    const client = new BrowserApi(async () => new Response(JSON.stringify({ error: {
      code: 'DEPENDENCY_UNAVAILABLE', message: 'Markora authentication is not configured.', retryable: true, details: {}
    }, request_id: requestId }), { status: 503 }));
    page('/admin', client);
    expect(await screen.findByRole('heading', { name: 'Connection unavailable' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled();
  });

  it('shows permission denied for an outlet administrator on a super-admin page', async () => {
    page('/admin/admins', await signedIn('OUTLET_ADMIN'));
    expect(screen.getByRole('heading', { name: 'Permission denied' })).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Return to your workspace' })).toHaveAttribute('href', '/admin');
  });

  it('provides private reset-link instructions when no token is supplied', () => {
    page('/admin/password-reset', new BrowserApi(async () => new Response('{}', { status: 401 })));
    expect(screen.getByRole('heading', { name: 'Reset your password' })).toBeInTheDocument();
    expect(screen.getByText(/Request a private reset link/)).toBeInTheDocument();
  });
});
