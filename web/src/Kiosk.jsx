import React, { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { apiRequest } from './auth.js';
import { ActionForm, DataTable, Field, Options, Result, useData } from './ManagementUi.jsx';

export function KioskAdmin({ outlets, changed }) {
  const [outletId, setOutlet] = useState('');
  const [command, setCommand] = useState(null);
  const [issued, setIssued] = useState(null);
  const [version, setVersion] = useState(0);
  const list = useData(outletId ? `kiosks?outletId=${encodeURIComponent(outletId)}` : 'kiosks', version);

  function finish(notice) {
    setCommand(null);
    setVersion(value => value + 1);
    changed(notice);
  }

  return <section aria-label="Kiosk management">
    <div className="manage-heading">
      <h2>QR kiosks</h2>
      <div className="actions">
        <a className="secondary link-button" href="/kiosk" target="_blank" rel="noreferrer">Open kiosk display</a>
        <button className="secondary accent-action" disabled={!outlets.length} onClick={() => { setIssued(null); setCommand({}); }}>Add kiosk</button>
      </div>
    </div>
    <div className="manage-tools"><Field label="Filter kiosks by outlet">
      <Options items={outlets} label="All outlets" required={false} value={outletId} onChange={event => setOutlet(event.target.value)} />
    </Field></div>
    {issued && <section className="manage-panel" aria-label="Kiosk pairing code">
      <h3>Pairing code</h3>
      <p>Enter this code on the kiosk display. It expires at {new Date(issued.expiresAt).toLocaleTimeString()}.</p>
      <p><code className="pairing-code">{issued.pairingCode}</code></p>
      <button className="secondary" onClick={() => setIssued(null)}>Dismiss</button>
    </section>}
    {command && <ActionForm key={command.kioskId ?? 'new'} title={command.kioskId ? 'Revoke kiosk' : 'Add kiosk'}
      submit={command.kioskId ? 'Revoke kiosk' : 'Generate pairing code'} onCancel={() => setCommand(null)} onSubmit={async form => {
        if (command.kioskId) {
          await apiRequest(`kiosks/${command.kioskId}/revoke`, { body: {} });
          finish('Kiosk revoked.');
        } else {
          setIssued(await apiRequest('kiosks', { body: Object.fromEntries(form) }));
          finish('Kiosk created.');
        }
      }}>
      {command.kioskId ? <p>Revoke {command.name} and invalidate its current QR codes?</p> : <>
        <Field label="Kiosk outlet"><Options items={outlets} name="outletId" defaultValue={outletId} /></Field>
        <Field name="name" label="Kiosk name" maxLength={120} />
      </>}
    </ActionForm>}
    <Result state={list} empty="No kiosks in this scope.">{items => <DataTable label="QR kiosks"
      columns={['Kiosk', 'Outlet', 'Status', 'Action']} rows={items} row={kiosk => <tr key={kiosk.kioskId}>
        <td>{kiosk.name}</td><td>{outlets.find(outlet => outlet.id === kiosk.outletId)?.name ?? '—'}</td>
        <td>{!kiosk.active ? 'Revoked' : kiosk.paired ? 'Paired' : 'Awaiting pairing'}</td>
        <td>{kiosk.active && <button className="secondary" onClick={() => setCommand(kiosk)}>Revoke</button>}</td>
      </tr>} />}</Result>
  </section>;
}

export function KioskDisplay() {
  const [state, setState] = useState({ status: 'loading' });
  const [attempt, setAttempt] = useState(0);
  const [remaining, setRemaining] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    let refresh;
    let ticker;
    async function load() {
      const startedAt = performance.now();
      try {
        const data = await apiRequest('kiosks/qr', {
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(12000)]),
        });
        const deadline = startedAt + Date.parse(data.expiresAt) - Date.parse(data.serverTime);
        const image = await QRCode.toDataURL(data.qrToken, { width: 420, margin: 4, errorCorrectionLevel: 'M' });
        if (controller.signal.aborted) return;
        clearInterval(ticker);
        const update = () => setRemaining(Math.max(0, Math.ceil((deadline - performance.now()) / 1000)));
        update();
        setState({ status: 'paired', image, outlet: data.outletName });
        ticker = setInterval(update, 200);
        refresh = setTimeout(load, Math.max(250, deadline - performance.now()));
      } catch (error) {
        if (controller.signal.aborted) return;
        clearInterval(ticker);
        setRemaining(0);
        if (error.status === 401) {
          setState({ status: 'unpaired' });
        } else {
          setState({ status: 'unavailable' });
          refresh = setTimeout(load, 3000);
        }
      }
    }
    load();
    return () => { controller.abort(); clearInterval(ticker); clearTimeout(refresh); };
  }, [attempt]);

  return <main className="kiosk-display">
    <div className="wordmark kiosk-brand"><span className="mark" aria-hidden="true" />Markora</div>
    <h1>{state.outlet || 'Attendance kiosk'}</h1>
    {state.status === 'unpaired' ? <ActionForm title="Pair this display" submit="Pair kiosk" onSubmit={async form => {
      await apiRequest('kiosks/pair', { body: { pairingCode: form.get('pairingCode').trim() } });
      setState({ status: 'loading' });
      setAttempt(value => value + 1);
    }}>
      <Field name="pairingCode" label="Pairing code" autoComplete="off" spellCheck={false} />
    </ActionForm> : state.status === 'paired' && remaining > 0 ? <>
      <img src={state.image} width="420" height="420" alt="Attendance QR code. Scan using the Markora employee app." />
      <p>Refreshes in {remaining} s</p>
    </> : <p role="status">{state.status === 'unavailable' ? 'Kiosk offline. Reconnecting…' : 'Waiting for a fresh QR code…'}</p>}
  </main>;
}
