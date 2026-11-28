import { API_BASE_PATH, errorResponseSchema, healthResponseSchema } from '@markora/contracts';

export type ServiceStatus = 'loading' | 'available' | 'unavailable' | 'unreachable';
export type HealthResult = { status: ServiceStatus; requestId?: string };

export async function readHealth(path: '/health/live' | '/health/ready', signal: AbortSignal): Promise<HealthResult> {
  try {
    const response = await fetch((import.meta.env.VITE_API_BASE_URL || API_BASE_PATH) + path, {
      method: 'GET',
      credentials: 'include',
      headers: { Accept: 'application/json' },
      cache: 'no-store',
      signal
    });
    const body: unknown = await response.json();
    if (response.ok) {
      const parsed = healthResponseSchema.safeParse(body);
      if (!parsed.success) return { status: 'unreachable' };
      return { status: parsed.data.data.status === 'OK' ? 'available' : 'unavailable', requestId: parsed.data.request_id };
    }
    const parsed = errorResponseSchema.safeParse(body);
    if (response.status === 503 && parsed.success) return { status: 'unavailable', requestId: parsed.data.request_id };
    return { status: 'unreachable' };
  } catch { return { status: 'unreachable' }; }
}
