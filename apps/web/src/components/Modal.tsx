import { useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { Feedback } from './Feedback.js';

export function Modal({ title, onClose, children, busy = false }: { title: string; onClose: () => void; children: ReactNode; busy?: boolean }) {
  const titleId = useId(), panel = useRef<HTMLElement>(null);
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    panel.current?.querySelector<HTMLElement>('input,select,button,textarea')?.focus();
    return () => { previous?.focus(); };
  }, []);
  return <div className="modal-backdrop"><section className="modal" role="dialog" aria-modal="true" aria-labelledby={titleId} ref={panel}
    onKeyDown={event => {
      if (event.key === 'Escape' && !busy) onClose();
      if (event.key === 'Tab') {
        const elements = Array.from(panel.current?.querySelectorAll<HTMLElement>('input:not(:disabled),select:not(:disabled),button:not(:disabled),textarea:not(:disabled),a[href]') ?? []);
        const first = elements[0], last = elements[elements.length - 1];
        if (event.shiftKey && document.activeElement === first) { event.preventDefault(); last?.focus(); }
        else if (!event.shiftKey && document.activeElement === last) { event.preventDefault(); first?.focus(); }
      }
    }}>
    <div className="section-heading"><h2 id={titleId}>{title}</h2><button className="button button-quiet" type="button" disabled={busy} onClick={onClose} aria-label="Close dialog">×</button></div>
    {children}
  </section></div>;
}
export function ConfirmDialog({ title, description, onClose, onConfirm, children }: {
  title: string; description: string; onClose: () => void; onConfirm: (reason: string, fields: FormData) => Promise<void>; children?: ReactNode
}) {
  const [reason, setReason] = useState(''), [busy, setBusy] = useState(false), [error, setError] = useState<unknown>();
  return <Modal title={title} onClose={onClose} busy={busy}>
    <p className="form-intro">{description}</p><form className="form-stack" onSubmit={async event => {
      event.preventDefault(); setBusy(true); setError(undefined);
      const fields = new FormData(event.currentTarget);
      try { await onConfirm(String(fields.get('reason') ?? '').trim(), fields); onClose(); } catch (failure) { setError(failure); } finally { setBusy(false); }
    }}>
      {children}
      <label>Reason<textarea name="reason" required minLength={10} maxLength={1000} value={reason} onChange={event => setReason(event.target.value)} /></label>
      <Feedback error={error} />
      <div className="form-actions"><button className="button button-quiet" type="button" onClick={onClose} disabled={busy}>Cancel</button>
        <button className="button button-solid" disabled={busy}>{busy ? 'Saving…' : 'Confirm'}</button></div>
    </form>
  </Modal>;
}
