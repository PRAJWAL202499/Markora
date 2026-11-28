import { ApiError } from '../lib/api.js';
export function Loading({ text = 'Loading…' }: { text?: string }) {
  return <div className="loading-state" role="status"><span className="status-dot" aria-hidden="true" />{text}</div>;
}
export function Feedback({ error, success }: { error?: unknown; success?: string | undefined }) {
  if (error) return <div className="notice notice-error" role="alert">{error instanceof Error ? error.message : 'Markora could not complete this request.'}
    {error instanceof ApiError && error.requestId && <span className="request-reference">Request reference: {error.requestId}</span>}</div>;
  if (success) return <div className="notice notice-success" role="status">{success}</div>;
  return null;
}
export function ResourceError({ message, denied, retry }: { message: string; denied?: boolean; retry: () => void }) {
  return <section className="empty-state"><h2>{denied ? 'Access unavailable' : 'Unable to load'}</h2><p role="alert">{message}</p>
    <button className="button button-quiet" onClick={retry}>Try again</button></section>;
}
