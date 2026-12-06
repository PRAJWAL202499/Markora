const baseUrl = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');

export async function authRequest(path, { body, signal } = {}) {
  return apiRequest(`auth/${path}`, { body, signal });
}

export async function apiRequest(path, { body, signal = AbortSignal.timeout(15000) } = {}) {
  const response = await fetch(`${baseUrl}/${path}`, {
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
    error.code = payload?.error?.code;
    error.fields = payload?.error?.fields;
    throw error;
  }

  return payload.data;
}
