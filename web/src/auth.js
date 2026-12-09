const baseUrl = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');

export const sessionEvents = new EventTarget();
let cookieRevision = 0;

export async function authRequest(path, { body, signal } = {}) {
  const data = await apiRequest(`auth/${path}`, { body, signal });
  if (['login', 'logout', 'change-password', 'reset-password'].includes(path)) cookieRevision++;
  return data;
}

export async function apiRequest(path, {
  body, method = body === undefined ? 'GET' : 'POST', file = false,
  signal = AbortSignal.timeout(15000),
} = {}) {
  const revision = cookieRevision;
  const jsonBody = body !== undefined && !(body instanceof FormData);
  const response = await fetch(`${baseUrl}/${path}`, {
    method,
    credentials: 'include',
    headers: jsonBody ? { 'Content-Type': 'application/json' } : undefined,
    body: jsonBody ? JSON.stringify(body) : body,
    signal,
  });
  const fileType = file === 'csv' ? 'text/csv' : 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
  if (file && response.ok && response.headers.get('Content-Type')?.startsWith(fileType)) {
    return response.blob();
  }
  const payload = await response.json().catch(() => null);

  if (!response.ok || file || payload?.data == null) {
    const error = new Error(payload?.error?.message || 'The sign-in service is unavailable. Try again.');
    error.status = response.status;
    error.code = payload?.error?.code;
    error.fields = payload?.error?.fields;
    const sessionEnded = (response.status === 401 && error.code === 'UNAUTHENTICATED') ||
      (response.status === 403 && error.code === 'ACCOUNT_DISABLED');
    // The kiosk uses a separate cookie, and auth entry points handle their own responses.
    if (sessionEnded && revision === cookieRevision && !signal.aborted &&
      !['kiosks/qr', 'auth/me', 'auth/login', 'auth/logout'].includes(path)) {
      const detail = error.code === 'ACCOUNT_DISABLED' ? error.message : 'Your session ended. Sign in again to continue.';
      sessionEvents.dispatchEvent(new CustomEvent('ended', { detail }));
    }
    throw error;
  }

  return payload.data;
}
