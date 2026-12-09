import React, { cloneElement, createContext, useContext, useEffect, useId, useRef, useState, useSyncExternalStore } from 'react';
import { apiRequest } from './auth.js';
import { createDataCache, emptyQuery } from './dataCache.js';

const DashboardDataContext = createContext(null);

export function message(error) {
  return Object.values(error.fields ?? {}).join(' ') ||
    (error.status ? error.message : 'Could not reach the service. Try again.');
}

async function readData(path, allPages, signal) {
  const options = { signal: AbortSignal.any([signal, AbortSignal.timeout(15000)]) };
  if (!allPages) return apiRequest(path, options);
  const separator = path.includes('?') ? '&' : '?';
  const items = [];
  for (let page = 1; ; page++) {
    const data = await apiRequest(`${path}${separator}page=${page}&pageSize=100`, options);
    items.push(...data.items);
    if (!data.items.length || items.length >= data.total) return items;
  }
}

export function DashboardDataProvider({ children }) {
  const [cache] = useState(() => createDataCache(readData));
  useEffect(() => () => cache.clear(), [cache]);
  return <DashboardDataContext.Provider value={cache}>{children}</DashboardDataContext.Provider>;
}

export function useDashboardData() {
  return useContext(DashboardDataContext);
}

export function useData(path, allPages = false) {
  const cache = useDashboardData();
  const query = path ? cache.query(path, allPages) : emptyQuery;
  const { data, error } = useSyncExternalStore(query.subscribe, query.getSnapshot);
  return { data, error: error && message(error), retry: query.retry };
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
