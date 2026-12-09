const baseUrl = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');

export async function authRequest(path, { body, signal } = {}) {
  return apiRequest(`auth/${path}`, { body, signal });
}

export async function apiRequest(path, {
  body, method = body === undefined ? 'GET' : 'POST', file = false,
  signal = AbortSignal.timeout(15000),
} = {}) {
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
    throw error;
  }

  return payload.data;
}
