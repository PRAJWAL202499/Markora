import { useRef, useState } from 'react';
export function SecretPanel({ title, value, onDismiss }: { title: string; value: string; onDismiss: () => void }) {
  const field = useRef<HTMLTextAreaElement>(null), [copied, setCopied] = useState(false);
  return <section className="secret-panel" aria-label={title}>
    <h2>{title}</h2><p>Shown once. Share privately with the intended person and keep it out of messages or logs others can access.</p>
    <textarea ref={field} aria-label={title} readOnly value={value} autoComplete="off" spellCheck={false} />
    <div className="form-actions"><button className="button button-quiet" onClick={async () => {
      try {
        if (navigator.clipboard) { await navigator.clipboard.writeText(value); setCopied(true); }
        else { field.current?.focus(); field.current?.select(); }
      } catch { field.current?.focus(); field.current?.select(); }
    }}>{copied ? 'Copied' : 'Copy'}</button><button className="button button-solid" onClick={onDismiss}>Done</button></div>
  </section>;
}
