import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { describe, expect, it, vi } from 'vitest';
import { AuthProvider } from '../components/AuthProvider.js';
import { BrowserApi } from '../lib/api.js';
import { Login } from './Login.js';
import { Activate } from './Activate.js';
import { Security } from './Security.js';

const password = 'Synthetic autofill passphrase 2026!';

function autofill(label: string, value: string) {
  const input = screen.getByLabelText(label) as HTMLInputElement;
  // Password managers can populate the DOM without dispatching React change events.
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(input, value);
}

function mount(page: 'login' | 'activate' | 'security' = 'login') {
  const client = new BrowserApi(async () => new Response(JSON.stringify({ error: {
    code: 'AUTH_REQUIRED', message: 'Sign in again.', retryable: false, details: {}
  }, request_id: '11111111-1111-4111-8111-111111111111' }), { status: 401 }));
  vi.spyOn(client, 'restore').mockResolvedValue();
  const login = vi.spyOn(client, 'login').mockResolvedValue();
  const setPassword = vi.spyOn(client, 'setPassword').mockResolvedValue({ status: 'PASSWORD_SET' });
  const request = vi.spyOn(client, 'request').mockImplementation(async (_path, method) => method === 'POST'
    ? { recovery_codes: Array.from({ length: 8 }, () => 'ABCDEF01-ABCDEF01-ABCDEF01-ABCDEF01') }
    : { items: [], next_cursor: null });
  render(<MemoryRouter initialEntries={[page === 'login' ? '/admin/login' : '/admin/activate#token=' + 't'.repeat(43)]}>
    <AuthProvider client={client}>{page === 'login' ? <Login /> : page === 'security' ? <Security /> : <Activate />}</AuthProvider>
  </MemoryRouter>);
  return { client, login, setPassword, request };
}

describe('Administrator credential autofill', () => {
  it('retains DOM-autofilled credentials through the MFA step and reads an autofilled TOTP', async () => {
    const { client, login } = mount();
    autofill('Login', 'synthetic.autofill');
    autofill('Password', password);
    act(() => client.clear());
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    autofill('Verification code', '123456');
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(login).toHaveBeenCalledWith('synthetic.autofill', password, { totp_code: '123456' }));
  });

  it('submits a recovery code after an invalid TOTP without losing credentials', async () => {
    const { login } = mount();
    login.mockRejectedValueOnce(new Error('The credentials or verification code are invalid.'));
    fireEvent.change(screen.getByLabelText('Login'), { target: { value: 'synthetic.autofill' } });
    fireEvent.change(screen.getByLabelText('Password'), { target: { value: password } });
    fireEvent.click(screen.getByRole('button', { name: 'Continue' }));
    fireEvent.change(screen.getByLabelText('Verification code'), { target: { value: '000000' } });
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await screen.findByRole('alert');
    expect(screen.getByLabelText('Verification code')).toHaveValue('');
    fireEvent.click(screen.getByRole('button', { name: 'Use a recovery code' }));
    const recoveryCode = 'ABCDEF01-ABCDEF01-ABCDEF01-ABCDEF01';
    autofill('Recovery code', recoveryCode);
    fireEvent.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(login).toHaveBeenLastCalledWith('synthetic.autofill', password, { recovery_code: recoveryCode }));
  });

  it('sets the password supplied by browser autofill on the activation form', async () => {
    const { client, setPassword } = mount('activate');
    autofill('New password', password);
    autofill('Confirm password', password);
    act(() => client.clear());
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    await waitFor(() => expect(setPassword).toHaveBeenCalledWith('t'.repeat(43), password, false));
    expect(await screen.findByText('Your password has been set.')).toBeInTheDocument();
  });

  it('rejects mismatched autofilled confirmation without sending a password change', async () => {
    const { setPassword } = mount('activate');
    autofill('New password', password);
    autofill('Confirm password', password + ' changed');
    fireEvent.click(screen.getByRole('button', { name: 'Set password' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('matching passwords');
    expect(setPassword).not.toHaveBeenCalled();
  });

  it('reads autofilled password and TOTP when changing recovery codes', async () => {
    const { request } = mount('security');
    fireEvent.click(screen.getByRole('button', { name: 'Regenerate recovery codes' }));
    fireEvent.change(screen.getByLabelText('Reason'), { target: { value: 'Synthetic recovery verification' } });
    autofill('Current password', password);
    autofill('Fresh verification code', '123456');
    fireEvent.click(screen.getByRole('button', { name: 'Confirm' }));
    await waitFor(() => expect(request).toHaveBeenCalledWith('/auth/mfa/recovery-codes/regenerate', 'POST', {
      password, reason: 'Synthetic recovery verification', totp_code: '123456'
    }));
  });
});
