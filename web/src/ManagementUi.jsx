import React, { cloneElement, useEffect, useId, useRef, useState } from 'react';
import { apiRequest } from './auth.js';

export function message(error) {
  return Object.values(error.fields ?? {}).join(' ') ||
    (error.status ? error.message : 'Could not reach the service. Try again.');
}

export function useData(path, version = 0, allPages = false) {
  const [state, setState] = useState({});
  const [retry, setRetry] = useState(0);
  useEffect(() => {
    if (!path) return undefined;
    const controller = new AbortController();
    setState({});
    async function load() {
      const options = { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(15000)]) };
      if (!allPages) return apiRequest(path, options);
      const separator = path.includes('?') ? '&' : '?';
      const items = [];
      for (let page = 1; ; page++) {
        const data = await apiRequest(`${path}${separator}page=${page}&pageSize=100`, options);
        items.push(...data.items);
        if (!data.items.length || items.length >= data.total) return items;
      }
    }
    load().then(data => {
      if (!controller.signal.aborted) setState({ data, path });
    }).catch(error => {
      if (!controller.signal.aborted) setState({ error: message(error), path });
    });
    return () => controller.abort();
  }, [path, version, retry, allPages]);
  const result = state.path === path ? state : {};
  return { ...result, retry: () => setRetry(value => value + 1) };
}

export function Result({ state, empty, children }) {
  if (state.error) return <><p className="error" role="alert">{state.error}</p><button className="secondary" onClick={state.retry}>Retry</button></>;
  if (!state.data) return <p role="status">Loading…</p>;
  if (!state.data.length && empty) return <p>{empty}</p>;
  return children(state.data);
}

export function Field({ label, children, ...props }) {
  const id = useId();
  return <div className="field">
    <label htmlFor={id}>{label}</label>
    {children ? cloneElement(children, { id }) : <input required {...props} id={id} />}
  </div>;
}

export function Options({ items, label = 'Choose one', ...props }) {
  return <select required {...props}><option value="">{label}</option>{items.map(item => <option value={item.id} key={item.id}>{item.name}</option>)}</select>;
}

export function ActionForm({ title, submit = 'Save', onSubmit, onCancel, children }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function save(event) {
    event.preventDefault();
    if (busy) return;
    const fields = new FormData(event.currentTarget);
    setBusy(true);
    setError('');
    try { await onSubmit(fields); } catch (failure) { setError(message(failure)); }
    finally { setBusy(false); }
  }
  return <section className="manage-panel" aria-label={title}>
    <h3>{title}</h3>
    <form onSubmit={save} aria-busy={busy}>
      <fieldset disabled={busy} className="form-fields">{children}</fieldset>
      {error && <p className="error" role="alert">{error}</p>}
      <div className="actions">
        <button className="secondary" disabled={busy}>{busy ? 'Working…' : submit}</button>
        {onCancel && <button className="secondary" type="button" onClick={onCancel} disabled={busy}>Cancel</button>}
      </div>
    </form>
  </section>;
}

export function useRequestId() {
  const request = useRef(null);
  function idFor(body) {
    const key = JSON.stringify(body);
    if (request.current?.key !== key) request.current = { key, id: crypto.randomUUID() };
    return request.current.id;
  }
  idFor.reset = () => { request.current = null; };
  return idFor;
}

export function saveDownload(blob, filename) {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function DataTable({ label, columns, rows, row }) {
  return <div className="table-scroll" tabIndex={0} role="region" aria-label={label}>
    <table><thead><tr>{columns.map(column => <th scope="col" key={column}>{column}</th>)}</tr></thead>
      <tbody>{rows.map(row)}</tbody></table>
  </div>;
}
