import { useState } from 'react';
import { Link } from 'react-router-dom';
import { dayReportSchema } from '@markora/contracts';
import { useResource } from '../lib/useResource.js';
import { OutletPicker } from '../components/OutletPicker.js';
import { Feedback, Loading, ResourceError } from '../components/Feedback.js';
import { Timeline } from '../components/Timeline.js';
import { localToday, hours, downloadCsv } from '../lib/attendance.js';
import { useAuth } from '../lib/auth.js';
export function AttendanceDashboard() {
  const [outlet,setOutlet]=useState(''),[date,setDate]=useState(localToday),[dateChosen,setDateChosen]=useState(false),[cursor,setCursor]=useState<string|null>(null),[search,setSearch]=useState(''),[draft,setDraft]=useState('');
  const [exporting,setExporting]=useState(false),[error,setError]=useState<unknown>();
  const {client}=useAuth();
  const resource=useResource(outlet?'/admin/reports/day?outlet_id='+outlet+'&date='+date+'&limit=25&search='+encodeURIComponent(search)+(cursor?'&cursor='+encodeURIComponent(cursor):''):null,dayReportSchema);
  const data=resource.data;
  return <>
    <div className="page-heading"><div><div className="eyebrow">ATTENDANCE WORKSPACE</div><h1>Attendance overview</h1><p>Accepted sessions, open attendance and observations that need a decision.</p></div><Link className="button button-quiet" to="/admin/reviews">Review queue →</Link></div>
    <div className="filter-bar"><OutletPicker value={outlet} onChange={id=>{setOutlet(id);setCursor(null);}} onMetadata={o=>{if(!dateChosen)setDate(localToday(o.timezone));}}/><label>Local date<input type="date" required value={date} onChange={e=>{setDate(e.target.value);setDateChosen(true);setCursor(null);}}/></label><button className="button button-quiet" onClick={resource.refresh} disabled={resource.loading || !outlet}>Refresh attendance</button><button className="button button-solid" disabled={exporting || !data} onClick={async()=>{setExporting(true);setError(undefined);try{await downloadCsv(client,outlet,date,date);}catch(e){setError(e);}finally{setExporting(false);}}}>{exporting?'Preparing CSV…':'Download day CSV'}</button></div>
    <Feedback error={error}/>
    {resource.loading?<Loading text="Loading attendance…"/>:resource.error?<ResourceError message={resource.error} denied={resource.denied} retry={resource.refresh}/>:data?<>
      <div className="metric-grid">{[{label:'Currently IN',value:data.metrics.currently_in,note:'Current state · all dates'},{label:'Completed sessions',value:data.metrics.completed_session_count,note:'Overlap with selected local day'},{label:'Incomplete sessions',value:data.metrics.incomplete_session_count,note:'Departure time remains unknown'},{label:'Review needed',value:data.metrics.review_count,note:'Open reviews for selected day'}].map(m=><article className="metric-card" key={m.label}><span>{m.label}</span><strong>{m.value}</strong><small>{m.note}</small></article>)}</div>
      <section className="data-panel"><div className="panel-header"><div><h2>Daily timeline</h2><p>{date} · {data.timezone} · {hours(data.metrics.accepted_seconds)} h accepted</p></div></div>
        <form className="search-form" onSubmit={e=>{e.preventDefault();setSearch(draft.trim());setCursor(null);}}><label>Search attendance<input value={draft} onChange={e=>setDraft(e.target.value)} placeholder="Employee name or login"/></label><button className="button button-quiet">Search</button></form>
        {!data.employees.length?<div className="empty-state"><h3>No matching attendance</h3><p>Missing attendance records do not establish absence.</p></div>:data.employees.map(item=><article className="employee-timeline" key={item.employee.id}><div className="panel-header"><h3><Link className="text-link" to={'/admin/employees/'+item.employee.id}>{item.employee.name}</Link></h3><Link className="text-link" to={'/admin/employees/'+item.employee.id+'/corrections'}>Correct timeline</Link></div><Timeline events={item.events} sessions={item.sessions} timezone={data.timezone}/></article>)}
        {data.next_cursor && <button className="button button-quiet" onClick={()=>setCursor(data.next_cursor)}>Next attendance page</button>}{cursor && <button className="button button-quiet" onClick={()=>setCursor(null)}>First attendance page</button>}
      </section></>:!outlet?<p className="field-help">Choose an outlet to view attendance.</p>:null}
  </>;
}
