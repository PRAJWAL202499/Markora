import { useEffect, useState, useSyncExternalStore } from 'react';
import { Link } from 'react-router-dom';
import { PRODUCT_NAME } from '@markora/contracts';
import { AttendanceQr } from '../components/AttendanceQr.js';
import { DisplayController } from '../lib/display.js';

export function Display({ controller: supplied }: { controller?: DisplayController }) {
  const [controller] = useState(() => supplied ?? new DisplayController());
  const state = useSyncExternalStore(controller.subscribe, controller.snapshot, controller.snapshot);
  const [token, setToken] = useState(''), [fullscreenError, setFullscreenError] = useState(false), [fullscreen, setFullscreen] = useState(!!document.fullscreenElement);
  useEffect(() => { controller.start(); return () => controller.stop(); }, [controller]);
  useEffect(() => {
    const changed = () => setFullscreen(!!document.fullscreenElement);
    document.addEventListener('fullscreenchange', changed); return () => document.removeEventListener('fullscreenchange', changed);
  }, []);
  const clock = state.now === null ? 'Synchronizing…' : new Intl.DateTimeFormat('en-IN', { timeZone: state.outlet?.timezone ?? 'UTC', hour: '2-digit', minute: '2-digit', second: '2-digit', hour12: false }).format(new Date(state.now));
  return <div className={'display-page' + (state.paired ? ' display-paired' : '')}>
    <header className="display-header"><span className="wordmark">{PRODUCT_NAME}</span><span>Outlet attendance</span></header>
    <main className="display-main">
      {!state.paired ? <section className="display-setup">
        <div className="eyebrow">DISPLAY SETUP</div><h1>Pair this display</h1>
        <p>Use a PC, laptop or mini PC with Chrome or Edge and an internet connection. A monitor or TV connected to the computer works too.</p>
        <ol><li>A super administrator registers this display for its outlet.</li><li>Ask for a new one-time pairing token. It expires in ten minutes.</li><li>Enter the token below to authorize this browser.</li></ol>
        <form className="form-stack" onSubmit={event => { event.preventDefault(); const value = token.trim(); setToken(''); void controller.pair(value); }}>
          <label>One-time pairing token<input type="password" required minLength={20} maxLength={200} value={token} onChange={event => setToken(event.target.value)} autoComplete="off" spellCheck={false} autoCapitalize="none" /></label>
          {state.message && <p className="display-message" role="alert">{state.message}</p>}
          <button className="button button-solid" disabled={state.pairing || !token.trim()}>{state.pairing ? 'Pairing…' : 'Pair display'}</button>
        </form><Link className="text-link" to="/admin/displays">Display administration →</Link>
      </section> : <>
        <div className="display-outlet"><div className="eyebrow">SHARED ATTENDANCE QR</div><h1>{state.outlet?.name ?? 'Loading outlet…'}</h1><span>{state.outlet?.code}</span></div>
        <div className="display-live">
          <div className="display-qr-frame">
            {state.qr ? <div key={state.qr.qr_token} className="display-qr-deadline" style={{ animationDuration: state.lifetimeMs + 'ms' }}><AttendanceQr token={state.qr.qr_token} /></div> :
              <div className="display-qr-empty" role="status"><span className="display-state-icon" aria-hidden="true">{state.status === 'connecting' ? '↻' : '—'}</span><h2>{state.status === 'connecting' ? 'Refreshing QR' : state.status === 'offline' ? 'Offline' : 'QR expired'}</h2><p>{state.status === 'connecting' ? 'Waiting for a fresh outlet QR…' : 'The QR is hidden until a fresh one is available.'}</p></div>}
          </div>
          <div className="display-timing"><div><span>Outlet time</span><time aria-label="Server-synchronized clock">{clock}</time></div><div><span>Next QR in</span><strong aria-label="Refresh countdown">{state.qr ? Math.ceil(state.remainingMs / 1000) + 's' : '—'}</strong></div></div>
        </div>
        <p className="display-scan-help">Scan with the employee app to record IN or OUT. Everyone at this outlet scans the same QR.</p>
        {state.message && <p className="display-message" role={state.status === 'online' ? 'status' : 'alert'}>{state.message}</p>}
        {!state.storageAvailable && <p className="display-message" role="status">This browser cannot save pairing. Keep this page open or enable site storage before reloading.</p>}
        {!['online', 'connecting'].includes(state.status) && <button className="button button-quiet" onClick={() => { void controller.refresh(); }}>Retry connection</button>}
      </>}
    </main>
    <footer className="display-footer">
      <span className={'display-connection connection-' + state.status}><span className="connection-dot" aria-hidden="true" />{state.status === 'online' ? 'Online' : state.status === 'connecting' ? 'Connecting' : state.status === 'offline' ? 'Offline' : state.status === 'expired' ? 'Expired' : 'Not paired'}</span>
      <div className="display-controls"><button className="text-link" onClick={async () => {
        try {
          if (document.fullscreenElement) await document.exitFullscreen(); else await document.documentElement.requestFullscreen();
          setFullscreen(!!document.fullscreenElement); setFullscreenError(false);
        } catch { setFullscreenError(true); }
      }}>{fullscreen ? 'Exit fullscreen' : 'Enter fullscreen'} <span aria-hidden="true">⤢</span></button>
      <details className="display-help"><summary>Screen setup</summary><div>
        <p>Press F11 in Chrome or Edge for browser fullscreen. For kiosk mode, create a dedicated shortcut with <code>--kiosk</code> followed by this display page’s URL.</p>
        <p>Set the PC to keep its screen on while plugged in. {state.wake === 'active' ? 'This browser is keeping the screen awake.' : 'Screen Wake Lock is unavailable; use the PC’s power settings.'}</p>
        <p>Keep the display credential private. An administrator can revoke it and issue a new pairing token.</p>
      </div></details></div>
      {fullscreenError && <p role="alert">Fullscreen could not open. Use F11 or the browser’s fullscreen control.</p>}
    </footer>
  </div>;
}
