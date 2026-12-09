import React, { useEffect, useRef, useState } from 'react';
import QRCode from 'qrcode';

const iconPaths = {
  overview: 'M3 3h7v7H3z M14 3h7v7h-7z M3 14h7v7H3z M14 14h7v7h-7z',
  people: 'M16 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2 M20 21v-2a4 4 0 0 0-3-3.9 M14 7a4 4 0 1 1-8 0 4 4 0 0 1 8 0z M17 3.2a4 4 0 0 1 0 7.6',
  calendar: 'M4 5h16v16H4z M4 10h16 M8 3v4 M16 3v4 M8 15l2 2 5-4',
  sheet: 'M5 3h10l4 4v14H5z M14 3v5h5 M8 12h8 M8 16h8',
  chart: 'M4 3v17h17 M8 16v-4 M13 16V8 M18 16V5',
  check: 'm5 12 4 4L19 6',
  clock: 'M22 12a10 10 0 1 1-20 0 10 10 0 1 1 20 0z M12 6v6l4 2',
  download: 'M12 3v12 M7 11l5 5 5-5 M4 16v5h16v-5',
  down: 'M12 4v15 M6 13l6 6 6-6',
  outlet: 'M3 9l2-6h14l2 6 M3 9h18v1a3 3 0 0 1-5 2 3 3 0 0 1-4 0 3 3 0 0 1-4 0 3 3 0 0 1-5-2z M5 13v8h14v-8 M9 21v-6h6v6',
  scan: 'M8 3H3v5 M16 3h5v5 M21 16v5h-5 M3 16v5h5 M7 12h10',
};

export function IllustrationIcon({ name }) {
  return <svg className="home-icon" aria-hidden="true" width="24" height="24" viewBox="0 0 24 24"
    fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round">
    <path d={iconPaths[name]} />
  </svg>;
}

export function Wordmark() {
  return <span className="home-wordmark"><span className="mark" aria-hidden="true" />Markora</span>;
}

function Artwork({ kind, caption, id, visualOnly = true, children }) {
  return <figure className={`home-figure home-figure--${kind}`} id={id}>
    <div className={`home-art home-art--${kind}`} aria-hidden={visualOnly || undefined}>{children}</div>
    <figcaption>{caption}</figcaption>
  </figure>;
}

function PreviewTable({ headings, rows }) {
  return <table className="preview-table">
    <thead><tr>{headings.map(heading => <th scope="col" key={heading}>{heading}</th>)}</tr></thead>
    <tbody>{rows.map(([name, ...cells]) => <tr key={name}>
      <th scope="row">{name}</th>
      {cells.map((cell, index) => <td key={headings[index + 1]}>{cell}</td>)}
    </tr>)}</tbody>
  </table>;
}

function PreviewStatus({ tone = 'green', children }) {
  return <span className={`preview-status preview-status--${tone}`}>{children}</span>;
}

const workspaceNav = [
  ['overview', 'Overview'], ['people', 'Employees'], ['calendar', 'Attendance'],
  ['sheet', 'Reviews'], ['chart', 'Reports'],
];

function DashboardPreview() {
  return <div className="preview-dashboard">
    <aside className="preview-dashboard-rail">
      <Wordmark />
      <span className="preview-workspace-name">Fern &amp; Kettle</span>
      {workspaceNav.map(([icon, label]) => <span key={label} className="preview-nav-item" data-current={icon === 'overview'}>
        <IllustrationIcon name={icon} /> {label}
      </span>)}
    </aside>
    <div className="preview-dashboard-main">
      <div className="preview-toolbar"><span>Indiranagar outlet</span><span>Thu, 8 Oct</span></div>
      <div className="preview-dashboard-body">
        <strong className="preview-dashboard-title">Attendance overview</strong>
        <div className="preview-metrics">
          <div><span>Checked in</span><strong>18</strong></div>
          <div><span>Expected</span><strong>20</strong></div>
          <div><span>Open reviews</span><strong>1</strong></div>
        </div>
        <strong className="preview-table-title">Recent check-ins</strong>
        <PreviewTable headings={['Employee', 'Shift', 'Check-in', 'Status']} rows={[
          ['Asha Rao', 'Morning', '08:00', <PreviewStatus>Checked in</PreviewStatus>],
          ['Kabir Das', 'Morning', '07:58', <PreviewStatus>Checked in</PreviewStatus>],
          ['Ravi Menon', 'Morning', '07:55', <PreviewStatus>Checked in</PreviewStatus>],
        ]} />
      </div>
    </div>
  </div>;
}

const qrCadence = 8;
const demoCodes = [1, 2, 3].map(number => {
  const { size, data } = QRCode.create(`Markora homepage demo QR ${number}`, { errorCorrectionLevel: 'M' }).modules;
  const cells = [];
  data.forEach((dark, index) => {
    if (dark) cells.push(`M${index % size} ${Math.floor(index / size)}h1v1h-1z`);
  });
  return { size, path: cells.join(' ') };
});

function SampleQr({ code }) {
  const { size, path } = demoCodes[code];
  return <svg className="preview-qr" viewBox={`-2 -2 ${size + 4} ${size + 4}`} aria-hidden="true" shapeRendering="crispEdges">
    <path fill="currentColor" d={path} />
  </svg>;
}

function TodayScreen() {
  return <>
    <div className="preview-phone-title"><small>Thu, 8 October</small><strong>Hi, Asha</strong></div>
    <div className="preview-today">
      <strong>Today’s attendance</strong>
      <PreviewStatus><IllustrationIcon name="check" /> Checked in</PreviewStatus>
      <div className="preview-punches">
        <div><span>Check-in</span><strong>08:00 AM</strong></div>
        <div><span>Check-out</span><strong>—</strong></div>
      </div>
    </div>
    <span className="preview-scan-action"><IllustrationIcon name="scan" /> Scan to check out</span>
    <div className="preview-phone-recent">
      <strong>Recent attendance</strong>
      <div><span>Wed, 7 October</span><PreviewStatus>Full day</PreviewStatus></div>
    </div>
    <div className="preview-phone-tabs"><strong>Home</strong><span>History</span><span>Profile</span></div>
  </>;
}

function HistoryScreen() {
  return <>
    <div className="preview-phone-title"><small>October 2026</small><strong>Attendance history</strong></div>
    <ul className="preview-history">
      <li><strong>Wed, 7 October</strong><span>08:01 AM to 05:04 PM</span><PreviewStatus>Full day</PreviewStatus></li>
      <li><strong>Tue, 6 October</strong><span>07:58 AM to 05:02 PM</span><PreviewStatus>Full day</PreviewStatus></li>
      <li><strong>Mon, 5 October</strong><span>08:00 AM to 01:15 PM</span><PreviewStatus tone="amber">Half day</PreviewStatus></li>
    </ul>
    <div className="preview-phone-tabs"><span>Home</span><strong>History</strong><span>Profile</span></div>
  </>;
}

function ScannerScreen({ code, step }) {
  return <div className="preview-scanner">
    <strong>{['Scan to check in', 'Scan to check out', 'Attendance complete'][step]}</strong>
    {step < 2 && <>
      <span>Point at your outlet kiosk</span>
      <div className="preview-viewfinder"><SampleQr code={code} /></div>
    </>}
    {step > 0 && <span className="preview-scan-result" key={step}>
      <IllustrationIcon name="check" /> {step === 1 ? 'In at 08:00 AM' : 'Out at 05:00 PM'}
    </span>}
  </div>;
}

function PhonePreview({ screen, code, scanStep }) {
  return <div className={`preview-phone preview-phone--${screen}`}>
    <div className="preview-phone-screen">
      <div className="preview-phone-system"><span>{scanStep === 2 ? '17:00' : '08:00'}</span><span className="preview-camera" /><span className="preview-battery" /></div>
      {screen === 'scan' ? <ScannerScreen code={code} step={scanStep} /> : <>
        <div className="preview-phone-brand"><Wordmark /></div>
        {screen === 'history' ? <HistoryScreen /> : <TodayScreen />}
      </>}
    </div>
  </div>;
}

export function HeroPreview() {
  return <Artwork kind="hero" caption="Product preview with illustrative data">
    <DashboardPreview />
    <PhonePreview screen="today" />
  </Artwork>;
}

export function BeforePreview() {
  return <Artwork kind="before" caption="Sample register and spreadsheet from Fern & Kettle">
    <div className="preview-register">
      <small>Fern &amp; Kettle / Indiranagar</small>
      <strong>Attendance register</strong>
      <span>Wednesday, 30 September</span>
      <PreviewTable headings={['Name', 'In', 'Out']} rows={[
        ['A. Rao', '08:04', '17:05'], ['R. Menon', '08:02', '17:01'], ['M. Shah', '08:06', ''],
      ]} />
    </div>
    <div className="preview-spreadsheet">
      <div className="preview-file-name"><IllustrationIcon name="sheet" /> September attendance.xlsx</div>
      <div className="preview-sheet-columns"><span>A</span><span>B</span><span>C</span></div>
      <PreviewTable headings={['Employee', 'Outlet', 'Checkout']} rows={[
        ['Asha Rao', 'Indiranagar', '17:05'], ['Ravi Menon', 'Indiranagar', '17:01'], ['Meera Shah', 'Indiranagar', '—'],
      ]} />
    </div>
    <div className="preview-missing-note">
      <IllustrationIcon name="clock" />
      <div><strong>Missing checkout</strong><span>Meera Shah, Indiranagar</span></div>
    </div>
  </Artwork>;
}

const outlets = ['Indiranagar', 'Whitefield', 'Koramangala'];
const setupStates = ['Organization created', 'Employees added', 'Kiosks paired'];

export function OrganizationPreview({ step }) {
  return <Artwork kind="organization" id="setup-preview" caption={<>
    Sample organization and outlets <span className="home-visually-hidden">{setupStates[step]}</span>
  </>}>
    <div className="preview-setup" data-step={step}>
      <div className="preview-organization">
        <span className="mark" />
        <div><strong>Fern &amp; Kettle</strong><span>Organization</span></div>
      </div>
      <svg className="preview-network" viewBox="0 0 300 124" preserveAspectRatio="none" aria-hidden="true">
        <path d="M150 0v113 M50 113V66q0-8 8-8h184q8 0 8 8v47" pathLength="1"
          fill="none" stroke="currentColor" strokeWidth="1" />
        <circle cx="150" cy="58" r="3.5" fill="currentColor" />
      </svg>
      <div className="preview-outlets">
        {outlets.map(name => <div className="preview-outlet" key={name}>
          <IllustrationIcon name="outlet" /><strong>{name}</strong><span>{['Planned outlet', 'Employees added', 'Kiosk paired'][step]}</span>
        </div>)}
      </div>
    </div>
  </Artwork>;
}

const scanActions = ['Scan QR', 'Scan QR to check out', 'Reset scan demo'];
const scanMessages = ['Try a sample check-in.', 'Demo check-in at 08:00 AM.', 'Demo checkout at 05:00 PM.'];

export function ScanPreview() {
  const kiosk = useRef(null);
  const [step, setStep] = useState(0);
  const [elapsed, setElapsed] = useState(0);
  const [paused, setPaused] = useState(false);
  const [motionAllowed, setMotionAllowed] = useState(() => window.matchMedia('(prefers-reduced-motion: no-preference)').matches);

  useEffect(() => {
    const motion = window.matchMedia('(prefers-reduced-motion: no-preference)');
    let visible = false;
    let timer;
    function syncRotation() {
      setMotionAllowed(motion.matches);
      window.clearInterval(timer);
      if (motion.matches && !paused && visible && !document.hidden) {
        timer = window.setInterval(() => setElapsed(seconds => (seconds + 1) % (qrCadence * demoCodes.length)), 1000);
      }
    }

    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      syncRotation();
    });
    observer.observe(kiosk.current);
    motion.addEventListener('change', syncRotation);
    document.addEventListener('visibilitychange', syncRotation);

    return () => {
      observer.disconnect();
      window.clearInterval(timer);
      motion.removeEventListener('change', syncRotation);
      document.removeEventListener('visibilitychange', syncRotation);
    };
  }, [paused]);

  const code = Math.floor(elapsed / qrCadence);
  const remaining = qrCadence - elapsed % qrCadence;
  let rotationLabel = 'Static demo code';
  if (motionAllowed) rotationLabel = paused ? 'Rotation paused' : `Refreshes in ${remaining}s`;

  return <Artwork kind="scan" id="scan-preview" caption={<>
    Illustrative kiosk and Android scanner
    <div className="home-scan-controls">
      <div className="home-demo-actions">
        <button type="button" className="home-button home-button-primary" aria-controls="scan-preview"
          onClick={() => setStep(value => (value + 1) % scanActions.length)}><IllustrationIcon name="scan" /> {scanActions[step]}</button>
        {motionAllowed && <button type="button" className="home-button home-button-outline" aria-controls="scan-kiosk"
          onClick={() => setPaused(value => !value)}>{paused ? 'Resume QR' : 'Pause QR'}</button>}
      </div>
      <p role="status">{scanMessages[step]}</p>
    </div>
  </>}>
    <div className="preview-kiosk" id="scan-kiosk" ref={kiosk}>
      <div className="preview-kiosk-screen">
        <div className="preview-kiosk-bar"><Wordmark /><small>Indiranagar outlet</small></div>
        <strong>Scan this demo QR</strong>
        <SampleQr code={code} />
        <span className="preview-refresh"><i /> {rotationLabel}</span>
      </div>
    </div>
    <PhonePreview screen="scan" code={code} scanStep={step} />
  </Artwork>;
}

const reviewDecisions = ['Full day', 'Half day', 'Absence'];

export function ReviewPreview({ outcome, onResolve }) {
  const [decision, setDecision] = useState(reviewDecisions[0]);
  return <Artwork kind="reviews" visualOnly={false} caption="Sample review queue and attendance correction">
    <div className="preview-reviews">
      <div className="preview-reviews-queue">
        <div className="preview-reviews-heading"><strong>Attendance reviews</strong><PreviewStatus tone="amber">{outcome ? '1 open' : '2 open'}</PreviewStatus></div>
        <div className="preview-review-row" data-selected="true">
          <span className="preview-avatar">RM</span>
          <div><strong>Ravi Menon</strong><small>8 Oct, Indiranagar</small></div>
          <PreviewStatus tone={outcome ? 'green' : 'amber'}>{outcome ? `Resolved: ${outcome}` : 'Early checkout'}</PreviewStatus>
        </div>
        <div className="preview-review-row">
          <span className="preview-avatar">MS</span>
          <div><strong>Meera Shah</strong><small>7 Oct, Indiranagar</small></div>
          <PreviewStatus tone="amber">Missing checkout</PreviewStatus>
        </div>
      </div>
      <div className="preview-correction">
        <strong>Attendance correction</strong>
        <div className="preview-correction-details">
          <div><small>Scheduled end</small><strong>05:00 PM</strong></div>
          <div><small>Actual checkout</small><strong>04:32 PM</strong></div>
          <label className="preview-decision">
            <span>Admin decision</span>
            <select value={decision} disabled={Boolean(outcome)} onChange={event => setDecision(event.target.value)}>
              {reviewDecisions.map(option => <option key={option}>{option}</option>)}
            </select>
          </label>
          <div><small>Reason</small><strong>{decision === 'Full day' ? 'Approved early departure' : 'Reviewed early departure'}</strong></div>
        </div>
        <div className="home-demo-actions">
          <button type="button" className="home-button home-button-primary" onClick={() => onResolve(outcome ? null : decision)}>
            {outcome ? 'Reset review demo' : 'Resolve demo review'}
          </button>
          <span className="preview-audit"><IllustrationIcon name="sheet" /> Changes recorded in the attendance history</span>
        </div>
        <p className="preview-review-feedback" role="status">{outcome ? `Demo resolved as ${outcome.toLowerCase()}. 1 review remains open.` : 'Choose an outcome for this sample record.'}</p>
      </div>
    </div>
  </Artwork>;
}

const raviTotals = { 'Full day': [19, 2, 1, 0], 'Half day': [18, 3, 1, 0], Absence: [18, 2, 2, 0] };
const reportStates = ['Generating sample report', 'Sample report ready', 'Dropbox sync illustrated'];

export function ReportPreview({ step, outcome }) {
  return <Artwork kind="report" visualOnly={false} caption="Illustrative monthly attendance report">
    <div className="preview-report" data-step={step}>
      <div className="preview-report-top">
        <div><span>October 2026</span><strong>Monthly attendance</strong></div>
        <span className="preview-report-format"><IllustrationIcon name="download" /> Excel / CSV</span>
        <span className="preview-report-progress" />
      </div>
      <PreviewTable headings={['Employee', 'Full days', 'Half days', 'Absent', 'Holiday work']} rows={[
        ['Asha Rao', 21, 1, 0, 1], ['Ravi Menon', ...raviTotals[outcome ?? 'Full day']],
        ['Meera Shah', 20, 0, 2, 0], ['Kabir Das', 18, 1, 3, 1],
      ]} />
      <div className="preview-export">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
          <path d="m6 2 6 4-6 4-6-4zm12 0 6 4-6 4-6-4zM6 10l6 4-6 4-6-4zm12 0 6 4-6 4-6-4zm-6 6 6 4-6 4-6-4z" />
        </svg>
        <div><strong>Dropbox exports</strong><span>Weekly detail and monthly summaries</span></div>
        <span className="preview-export-state">{reportStates[step]}</span>
      </div>
    </div>
  </Artwork>;
}

export function AndroidPreview() {
  return <Artwork kind="android" caption="Sample Android attendance and history screens">
    <PhonePreview screen="history" />
    <PhonePreview screen="today" />
  </Artwork>;
}
