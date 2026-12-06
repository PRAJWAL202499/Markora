const baseUrl = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');

export async function authRequest(path, { body, signal } = {}) {
  const response = await fetch(`${baseUrl}/auth/${path}`, {
    method: body === undefined ? 'GET' : 'POST',
    credentials: 'include',
    headers: body === undefined ? undefined : { 'Content-Type': 'application/json' },
    body: body === undefined ? undefined : JSON.stringify(body),
    signal,
  });
  const payload = await response.json().catch(() => null);

  if (!response.ok || payload?.data == null) {
    const error = new Error(payload?.error?.message || 'The sign-in service is unavailable. Try again.');
    error.status = response.status;
    throw error;
  }

  return payload.data;
}
