import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { authRequest } from './auth.js';
import { IllustrationIcon, Wordmark } from './home/AttendanceIllustrations.jsx';
import './account.css';

export function AccountHeader({ showAccess = true }) {
  useLayoutEffect(() => {
    window.scrollTo(0, 0);
  }, []);

  return <header className="account-header">
    <div className="account-wrap account-header-inner">
      <Link className="account-mark" to="/" aria-label="Markora home"><Wordmark /></Link>
      <nav aria-label="Account navigation">
        {showAccess && <Link to="/access">Dashboard access</Link>}
        <Link className="account-home" to="/">Home</Link>
      </nav>
    </div>
  </header>;
}

export function OutletMap() {
  return <figure className="account-map">
    <div className="account-map-content">
      <div className="account-map-organization">
        <span className="mark" aria-hidden="true" />
        <div><strong>Fern &amp; Kettle</strong><span>Organization</span></div>
      </div>
      <ul className="account-map-outlets" aria-label="Outlets">
        {['Indiranagar', 'Koramangala', 'Whitefield'].map(outlet => <li key={outlet}>
          <IllustrationIcon name="outlet" /><span>{outlet}</span>
        </li>)}
      </ul>
    </div>
    <figcaption>Sample organization and outlets</figcaption>
  </figure>;
}

export function AuthLayout({ children }) {
  return <div className="account-site">
    <AccountHeader />
    <main className="account-wrap account-split">
      <OutletMap />
      <div className="account-panel">{children}</div>
    </main>
  </div>;
}

export function AuthField({ name, id = name, label, hint, error, type = 'text', ...props }) {
  const [visible, setVisible] = useState(false);
  const describedBy = [hint && `${id}-hint`, error && `${id}-error`].filter(Boolean).join(' ');
  const input = <input {...props} id={id} name={name} type={visible ? 'text' : type} required
    aria-invalid={error ? true : undefined} aria-describedby={describedBy || undefined} />;
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    {type === 'password' ? <div className="password-field">
      {input}
      <button type="button" className="visibility" aria-controls={id} aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        onClick={() => setVisible(!visible)}>{visible ? 'Hide' : 'Show'}</button>
    </div> : input}
    {hint && <span className="auth-hint" id={`${id}-hint`}>{hint}</span>}
    {error && <span className="auth-field-error" id={`${id}-error`} role="alert">{error}</span>}
  </div>;
}

export function organizationCodeError(value) {
  if (!value) return 'Enter your organization code.';
  if (!/^[a-z0-9-]{1,64}$/i.test(value)) return 'Use the code your organization gave you. Older codes can include letters and hyphens.';
}

export function passwordLengthError(value, minimum) {
  const length = [...value].length;
  if (length < minimum || length > 128) return `Use ${minimum}–128 characters.`;
}

const noProblems = { fields: {}, message: '' };

export function useAuthForm(action, { prepare, validate, onSuccess, onFailure }) {
  const [busy, setBusy] = useState(false);
  const [problems, setProblems] = useState(noProblems);
  const pending = useRef(false);
  const mounted = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);

  async function submit(event) {
    event.preventDefault();
    if (pending.current) return;
    const form = event.currentTarget;
    const values = Object.fromEntries(new FormData(form));
    const body = prepare ? prepare(values) : values;
    const fields = validate?.(body) ?? {};
    if (Object.values(fields).some(Boolean)) {
      setProblems({ fields, message: '' });
      return;
    }

    pending.current = true;
    setBusy(true);
    setProblems(noProblems);
    try {
      const data = await authRequest(action, { body });
      if (mounted.current) onSuccess?.(data);
    } catch (error) {
      if (!mounted.current || onFailure?.(error)) return;
      const fieldErrors = {};
      const otherErrors = [];
      for (const [name, text] of Object.entries(error.fields ?? {})) {
        if (form.elements.namedItem(name)) fieldErrors[name] = text;
        else otherErrors.push(text);
      }
      const message = otherErrors.join(' ') || (Object.keys(fieldErrors).length ? '' :
        error.status ? error.message : 'Could not reach Markora. Check your connection and try again.');
      setProblems({ fields: fieldErrors, message });
    } finally {
      pending.current = false;
      if (mounted.current) setBusy(false);
    }
  }

  return { busy, submit, ...problems };
}
