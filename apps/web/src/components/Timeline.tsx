import type { Projection } from '@markora/contracts';
import { localTime, hours } from '../lib/attendance.js';
export function Timeline({events,sessions,timezone}:{events:Projection['events'];sessions:Projection['sessions'];timezone:string}) {
  return <>
    {!events.length && !sessions.length ? <div className="empty-state"><h3>No attendance records</h3><p>No retained observations or sessions match this selection.</p></div>:<>
      {!!events.length && <div className="table-scroll"><table><caption className="sr-only">Attendance observations in {timezone}</caption><thead><tr><th>Local time</th><th>Intent</th><th>Source</th><th>Status</th></tr></thead><tbody>{events.map(e=><tr key={e.id}><td>{localTime(e.effective_at ?? e.captured_at ?? e.received_at,timezone)}<span className="cell-detail">{e.effective_at?'Effective time':e.captured_at?'Capture time':'Receipt time · capture unknown'}</span></td><td>{e.intent}</td><td>{e.source}</td><td><span className={'attendance-pill '+e.disposition.toLowerCase()}>{e.disposition.replaceAll('_',' ')}</span></td></tr>)}</tbody></table></div>}
      {sessions.map(s=><div className="session-strip" key={s.id}><span>{localTime(s.starts_at,timezone)} → {s.ends_at?localTime(s.ends_at,timezone):'Still open'}</span><strong>{s.review_status==='REVIEWED'?hours(s.duration_seconds ?? 0)+' h accepted':s.review_status==='FLAGGED'?'Incomplete · needs review':'Incomplete · open'}</strong></div>)}
    </>}
  </>;
}
