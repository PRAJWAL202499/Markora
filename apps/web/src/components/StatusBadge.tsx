import type { ServiceStatus } from '../lib/health.js';

const labels: Record<ServiceStatus, string> = { loading: 'Checking', available: 'Available', unavailable: 'Unavailable', unreachable: 'Cannot connect' };

export function StatusBadge({ status }: { status: ServiceStatus }) {
  return <span className={'status-badge status-' + status}><span className="status-dot" aria-hidden="true" />{labels[status]}</span>;
}
