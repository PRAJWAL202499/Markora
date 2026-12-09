import React from 'react';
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

function Artwork({ kind, caption, children }) {
  return <figure className={`home-figure home-figure--${kind}`}>
    <div className={`home-art home-art--${kind}`} aria-hidden="true">{children}</div>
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

const qrModules = QRCode.create('Markora illustrative kiosk preview', { errorCorrectionLevel: 'M' }).modules;
const qrCells = [];
qrModules.data.forEach((dark, index) => {
  if (dark) qrCells.push(`M${index % qrModules.size} ${Math.floor(index / qrModules.size)}h1v1h-1z`);
});

function SampleQr() {
  return <svg className="preview-qr" viewBox={`-2 -2 ${qrModules.size + 4} ${qrModules.size + 4}`}
    aria-hidden="true" shapeRendering="crispEdges">
    <path fill="currentColor" d={qrCells.join(' ')} />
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

function ScannerScreen() {
  return <div className="preview-scanner">
    <strong>Scan to check in</strong>
    <span>Point at your outlet kiosk</span>
    <div className="preview-viewfinder"><SampleQr /></div>
  </div>;
}

function PhonePreview({ screen }) {
  return <div className={`preview-phone preview-phone--${screen}`}>
    <div className="preview-phone-screen">
      <div className="preview-phone-system"><span>08:00</span><span className="preview-camera" /><span className="preview-battery" /></div>
      {screen === 'scan' ? <ScannerScreen /> : <>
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

export function OrganizationPreview() {
  return <Artwork kind="organization" caption="Sample organization and outlets">
    <div className="preview-organization">
      <span className="mark" />
      <div><strong>Fern &amp; Kettle</strong><span>Organization</span></div>
    </div>
    <svg className="preview-network" viewBox="0 0 300 124" preserveAspectRatio="none" aria-hidden="true">
      <path d="M150 0v113 M50 113V66q0-8 8-8h184q8 0 8 8v47" fill="none" stroke="currentColor" strokeWidth="1.15" vectorEffect="non-scaling-stroke" />
      <circle cx="150" cy="58" r="3.5" fill="currentColor" />
    </svg>
    <div className="preview-outlets">
      {outlets.map(name => <div className="preview-outlet" key={name}>
        <IllustrationIcon name="outlet" /><strong>{name}</strong><span>Kiosk paired</span>
      </div>)}
    </div>
  </Artwork>;
}

export function ScanPreview() {
  return <Artwork kind="scan" caption="Illustrative kiosk and Android scanner">
    <div className="preview-kiosk">
      <div className="preview-kiosk-screen">
        <div className="preview-kiosk-bar"><Wordmark /><small>Indiranagar outlet</small></div>
        <strong>Scan this code</strong>
        <SampleQr />
        <span className="preview-refresh"><i /> Refreshes in 18s</span>
      </div>
    </div>
    <PhonePreview screen="scan" />
  </Artwork>;
}

export function ReviewPreview() {
  return <Artwork kind="reviews" caption="Sample review queue and attendance correction">
    <div className="preview-reviews">
      <div className="preview-reviews-queue">
        <div className="preview-reviews-heading"><strong>Attendance reviews</strong><PreviewStatus tone="amber">2 open</PreviewStatus></div>
        <div className="preview-review-row" data-selected="true">
          <span className="preview-avatar">RM</span>
          <div><strong>Ravi Menon</strong><small>8 Oct, Indiranagar</small></div>
          <PreviewStatus tone="amber">Early checkout</PreviewStatus>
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
          <div><small>Admin decision</small><strong>Full day</strong></div>
          <div><small>Reason</small><strong>Approved early departure</strong></div>
        </div>
        <span className="preview-audit"><IllustrationIcon name="sheet" /> Changes recorded in the attendance history</span>
      </div>
    </div>
  </Artwork>;
}

export function ReportPreview() {
  return <Artwork kind="report" caption="Illustrative monthly attendance report">
    <div className="preview-report">
      <div className="preview-report-top">
        <div><span>October 2026</span><strong>Monthly attendance</strong></div>
        <span className="preview-report-format"><IllustrationIcon name="download" /> Excel / CSV</span>
      </div>
      <PreviewTable headings={['Employee', 'Full days', 'Half days', 'Absent', 'Holiday work']} rows={[
        ['Asha Rao', 21, 1, 0, 1], ['Ravi Menon', 19, 2, 1, 0],
        ['Meera Shah', 20, 0, 2, 0], ['Kabir Das', 18, 1, 3, 1],
      ]} />
      <div className="preview-export">
        <svg aria-hidden="true" width="24" height="24" viewBox="0 0 24 24" fill="currentColor">
          <path d="m6 2 6 4-6 4-6-4zm12 0 6 4-6 4-6-4zM6 10l6 4-6 4-6-4zm12 0 6 4-6 4-6-4zm-6 6 6 4-6 4-6-4z" />
        </svg>
        <div><strong>Dropbox exports</strong><span>Weekly detail and monthly summaries</span></div>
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
