import React, { useState } from 'react';
import { apiRequest } from './auth.js';
import { ActionForm, DataTable, Field, Options, Result, useData, useRequestId } from './ManagementUi.jsx';

const outcomes = {
  PRESENT: 'Present',
  HALF_DAY: 'Half day',
  ABSENT: 'Absent',
  HOLIDAY_WORKED: 'Worked on a holiday',
};

const statusLabels = {
  NOT_STARTED: 'Not started', CHECKED_IN: 'Checked in', INCOMPLETE: 'Incomplete',
  EARLY_OUT: 'Early checkout', EARLY_OUT_PENDING: 'Early checkout pending review',
  MISSING_OUT: 'Missing checkout', HOLIDAY: 'Holiday', HOLIDAY_WORK: 'Holiday attendance review',
  HOLIDAY_WORK_PENDING: 'Holiday attendance pending review', DEVICE_APPROVAL: 'Device approval',
  EXPORT_FAILURE: 'Export failed', WEEKLY: 'Weekly', MONTHLY: 'Monthly',
  QUEUED: 'Queued', FAILED: 'Failed', SUCCEEDED: 'Succeeded',
};

export const readable = value => outcomes[value] ?? statusLabels[value] ?? '—';
export const indiaDate = () => new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Kolkata' }).format(new Date());
const punchTime = (value, timezone) => value ? new Date(value).toLocaleString('en-IN', {
  dateStyle: 'medium', timeStyle: 'short', timeZone: timezone,
}) : '—';

const attendanceData = ['attendance', 'attendance/audit', 'reviews', 'notifications', 'reports/monthly', 'exports', 'dropbox/status'];

export function queryPath(path, filters, page) {
  const entries = Object.entries(filters).filter(([, value]) => value !== '');
  if (page) entries.push(['page', page], ['pageSize', 25]);
  return path + '?' + new URLSearchParams(entries);
}

export function PageResults({ state, empty, setPage, children }) {
  return <Result state={state}>{data => <>
    {data.items.length ? children(data.items) : <p className="attendance-empty" role="status">{empty}</p>}
    {data.total > 0 && <div className="pagination">
      <p role="status">Page {data.page} · {data.total} {data.total === 1 ? 'result' : 'results'}</p>
      <div>
        <button className="secondary" disabled={data.page <= 1} onClick={() => setPage(data.page - 1)}>Previous</button>
        <button className="secondary" disabled={data.page * data.pageSize >= data.total} onClick={() => setPage(data.page + 1)}>Next</button>
      </div>
    </div>}
  </>}</Result>;
}

function OutcomeFields({ holiday }) {
  return <>
    <Field label="Attendance status"><select name="status" required defaultValue="">
      <option value="">Choose a status</option>
      {Object.entries(outcomes).filter(([status]) => holiday === undefined || (status === 'HOLIDAY_WORKED') === holiday)
        .map(([status, label]) => <option value={status} key={status}>{label}</option>)}
    </select></Field>
    <Field label="Reason" name="reason" maxLength={500} />
  </>;
}

function Correction({ target, employees, close, changed }) {
  const requestId = useRequestId();
  const review = target.kind === 'review';
  const record = target.record;
  const employee = employees.find(item => item.id === target.employeeId);
  return <ActionForm title={review ? 'Resolve attendance review' : 'Correct attendance'} submit="Save correction"
    onCancel={close} onSubmit={async form => {
      const { status, reason, employeeId, workDate } = Object.fromEntries(form);
      const body = { status, reason };
      for (const [key, label] of [['checkIn', 'check-in'], ['checkOut', 'check-out']]) {
        const mode = form.get(key + 'Mode');
        const timestamp = form.get(key);
        if (mode === 'clear') body[key] = null;
        if (mode === 'replace') {
          if (!timestamp) throw { status: 400, message: 'Enter a new ' + label + ' time in UTC.' };
          body[key] = new Date(timestamp + 'Z').toISOString();
        }
      }
      const path = review ? 'reviews/' + target.id + '/resolve'
        : 'attendance/' + (target.employeeId || employeeId) + '/' + (target.workDate || workDate);
      await apiRequest(path, { method: review ? 'POST' : 'PATCH', body: { ...body, requestId: requestId(body) } });
      close();
      changed(review ? 'Attendance review resolved.' : 'Attendance correction saved.', ...attendanceData);
    }}>
    {target.employeeId ? <p>{employee?.fullName ?? 'Employee'} · {target.workDate}</p>
      : <>
        <Field label="Employee"><Options items={employees.map(item => ({ id: item.id, name: item.fullName + ' · ' + item.employeeCode }))} name="employeeId" /></Field>
        <Field label="Work date" name="workDate" type="date" defaultValue={indiaDate()} />
      </>}
    <OutcomeFields holiday={target.type === 'HOLIDAY_WORK' || ['HOLIDAY', 'HOLIDAY_WORK_PENDING', 'HOLIDAY_WORKED'].includes(record?.status) ? true : undefined} />
    <div className="attendance-time-fields">
      {[['checkIn', 'Check-in'], ['checkOut', 'Check-out']].map(([key, label]) => <PunchField key={key} name={key} label={label} value={record?.[key]} />)}
    </div>
  </ActionForm>;
}

function PunchField({ name, label, value }) {
  const [mode, setMode] = useState('keep');
  return <div>
    <Field label={label}><select name={name + 'Mode'} value={mode} onChange={event => setMode(event.target.value)}>
      <option value="keep">Keep existing time</option><option value="replace">Enter a new time</option><option value="clear">Clear time</option>
    </select></Field>
    {value && <p className="help">Recorded at {punchTime(value, 'UTC')} UTC</p>}
    {mode === 'replace' && <Field label={label + ' (UTC)'} name={name} type="datetime-local" />}
  </div>;
}

function DeviceReview({ review, close, changed }) {
  return <ActionForm title="Review device enrollment" submit="Save device decision" onCancel={close} onSubmit={async form => {
    const { decision, reason } = Object.fromEntries(form);
    if (decision === 'revoke' && !reason?.trim()) throw { status: 400, message: 'Enter a reason for revocation.' };
    await apiRequest('devices/' + review.deviceId + '/' + decision, { body: decision === 'revoke' ? { reason } : {} });
    close();
    changed(decision === 'approve' ? 'Device approved.' : 'Device revoked.', 'devices', 'employees', 'reviews', 'notifications');
  }}>
    <p>Approving this device replaces any previously approved device for the employee.</p>
    <Field label="Device decision"><select name="decision" required defaultValue="">
      <option value="">Choose decision</option><option value="approve">Approve</option><option value="revoke">Revoke</option>
    </select></Field>
    <Field label="Reason (required for revocation)" name="reason" required={false} maxLength={500} />
  </ActionForm>;
}

function AuditSnapshot({ record }) {
  return <>
    <span className="attendance-state">{readable(record?.status)}</span>
    <small className="report-code">In: {punchTime(record?.checkIn, 'UTC')}</small>
    <small className="report-code">Out: {punchTime(record?.checkOut, 'UTC')}</small>
  </>;
}

export function AttendanceRecords({ outlets, changed, reviews }) {
  const [outletId, setOutlet] = useState('');
  const [page, setPage] = useState(1);
  const [editor, setEditor] = useState(null);
  const [audit, setAudit] = useState(null);
  const [auditPage, setAuditPage] = useState(1);
  const [workDate, setWorkDate] = useState('');
  const [reviewState, setReviewState] = useState('OPEN');
  const scoped = outletId ? 'employees?outletId=' + outletId : 'employees';
  const people = useData(scoped, true);
  const filters = reviews ? { outletId, status: reviewState } : { outletId, from: workDate, to: workDate };
  const records = useData(queryPath(reviews ? 'reviews' : 'attendance', filters, page));
  const auditData = useData(audit ? queryPath('attendance/audit', {
    employeeId: audit.employeeId, from: audit.workDate, to: audit.workDate,
  }, auditPage) : null);
  const reviewRecord = useData(editor?.attendanceId ? queryPath('attendance', {
    employeeId: editor.employeeId, from: editor.workDate, to: editor.workDate,
  }, 1) : null);
  const employees = people.data ?? [];
  const names = new Map(employees.map(employee => [employee.id, employee.fullName]));
  const outletNames = new Map(outlets.map(outlet => [outlet.id, outlet.name]));
  const close = () => setEditor(null);
  function clearSelection() {
    setPage(1);
    setEditor(null);
    setAudit(null);
  }
  return <section aria-label={reviews ? 'Attendance reviews' : 'Attendance records'}>
    <div className="manage-heading">
      <h2>{reviews ? 'Reviews' : 'Attendance'}</h2>
      {!reviews && <button className="secondary accent-action" disabled={!employees.length} onClick={() => {
        setAudit(null);
        setEditor({ kind: 'correction' });
      }}>Correct attendance</button>}
    </div>
    <div className="actions manage-tools">
      <Field label="Outlet"><Options items={outlets} value={outletId} required={false} label="All visible outlets"
        onChange={event => { setOutlet(event.target.value); clearSelection(); }} /></Field>
      {reviews ? <Field label="Review status"><select value={reviewState} onChange={event => { setReviewState(event.target.value); clearSelection(); }}>
        <option value="OPEN">Open</option><option value="RESOLVED">Resolved</option>
      </select></Field> : <Field label="Work date" type="date" required={false} value={workDate}
        onChange={event => { setWorkDate(event.target.value); clearSelection(); }} />}
    </div>
    <Result state={people}>{() => null}</Result>
    {editor?.type === 'DEVICE_APPROVAL' ? <DeviceReview key={editor.id} review={editor} close={close} changed={changed} />
      : editor && (editor.attendanceId ? <Result state={reviewRecord}>{data =>
        <Correction key={editor.id} target={{ ...editor, record: data.items[0] }} employees={employees} close={close} changed={changed} />
      }</Result> : <Correction key={editor.id ?? 'new'} target={editor} employees={employees} close={close} changed={changed} />)}
    {audit && <section className="manage-panel" aria-label="Correction history">
      <div className="manage-heading"><h3>Correction history · {audit.workDate}</h3><button className="secondary" onClick={() => setAudit(null)}>Close history</button></div>
      <PageResults state={auditData} empty="No corrections have been recorded for this date." setPage={setAuditPage}>{items =>
        <DataTable label="Correction history entries" columns={['Changed at (IST)', 'Before (UTC)', 'After (UTC)', 'Reason']} rows={items}
          row={item => <tr key={item.id}><td>{punchTime(item.createdAt, 'Asia/Kolkata')}</td><td><AuditSnapshot record={item.before} /></td>
            <td><AuditSnapshot record={item.after} /></td><td>{item.reason}</td></tr>} />
      }</PageResults>
    </section>}
    <PageResults state={records} empty={reviews ? 'No reviews match these filters.' : 'No attendance records match these filters.'} setPage={setPage}>{items =>
      <DataTable label={reviews ? 'Attendance reviews' : 'Attendance records'}
        columns={reviews ? ['Employee', 'Outlet', 'Work date', 'Review', 'Actions']
          : ['Employee', 'Outlet', 'Work date', 'Check-in', 'Check-out', 'Status', 'Actions']}
        rows={items} row={item => {
          const zone = outlets.find(outlet => outlet.id === item.outletId)?.timezone ?? 'Asia/Kolkata';
          return <tr key={item.id}>
            <td>{names.get(item.employeeId) ?? 'Employee'}</td><td>{outletNames.get(item.outletId) ?? '—'}</td><td>{item.workDate ?? '—'}</td>
            {!reviews && <><td>{punchTime(item.checkIn, zone)}</td><td>{punchTime(item.checkOut, zone)}</td></>}
            <td className="attendance-state">{readable(reviews ? item.type : item.status)}</td>
            <td><div className="actions">
              {(!reviews || item.status === 'OPEN') && <button className="secondary" onClick={() => {
                setAudit(null);
                setEditor(reviews ? { ...item, kind: 'review' } : { ...item, kind: 'correction', record: item });
              }}>{reviews ? 'Review' : 'Correct'}</button>}
              {!reviews && <button className="secondary" onClick={() => {
                close();
                setAuditPage(1);
                setAudit(item);
              }}>View history</button>}
            </div></td>
          </tr>;
        }} />
    }</PageResults>
  </section>;
}

export function BulkAttendance({ outlets, changed }) {
  const [outletId, setOutlet] = useState(outlets.length === 1 ? outlets[0].id : '');
  const [shiftId, setShift] = useState('');
  const [selection, setSelection] = useState('all');
  const [preview, setPreview] = useState(null);
  const [result, setResult] = useState(null);
  const requestId = useRequestId();
  const shifts = useData(outletId ? 'shifts?outletId=' + outletId : null, true);
  const employees = useData(outletId && selection === 'selected' ? queryPath('employees', { outletId }) : null, true);
  const names = new Map((preview?.items ?? []).map(item => [item.employeeId, item.fullName]));
  return <section aria-label="Bulk attendance">
    <div className="manage-heading"><h2>Bulk attendance</h2></div>
    <ActionForm title="Prepare attendance changes" submit="Preview changes" onSubmit={async form => {
      setResult(null);
      const { workDate, status, reason } = Object.fromEntries(form);
      const scope = selection === 'all' ? { selectAll: true } : { employeeIds: form.getAll('employeeIds') };
      if (scope.employeeIds?.length === 0) throw { status: 400, message: 'Select at least one employee.' };
      const body = { outletId, workDate, status, reason, ...scope, ...(shiftId ? { shiftId } : {}) };
      const data = await apiRequest('attendance/bulk/preview', { body });
      setPreview({ ...data, workDate, status, reason });
    }}>
      <Field label="Outlet"><Options items={outlets} value={outletId} onChange={event => {
        setOutlet(event.target.value);
        setShift('');
        setPreview(null);
      }} /></Field>
      {outletId && <Result state={shifts}>{items => <Field label="Shift">
        <Options items={items} label="All shifts" required={false} value={shiftId} onChange={event => { setShift(event.target.value); setPreview(null); }} />
      </Field>}</Result>}
      <Field label="Work date" name="workDate" type="date" defaultValue={indiaDate()} onChange={() => setPreview(null)} />
      <Field label="Employees"><select value={selection} onChange={event => { setSelection(event.target.value); setPreview(null); }}>
        <option value="all">All matching employees</option><option value="selected">Choose employees</option>
      </select></Field>
      {outletId && selection === 'selected' && <Result state={employees} empty="No employees at this outlet.">{items =>
        <fieldset className="attendance-employee-list"><legend>Select employees</legend>
          {shiftId && <p>The preview checks each employee’s shift on the selected work date.</p>}
          {items.map(item => <label key={item.id}><input type="checkbox" name="employeeIds" value={item.id}
            onChange={() => setPreview(null)} /> {item.fullName} · {item.employeeCode}</label>)}
        </fieldset>
      }</Result>}
      <div className="attendance-form-group" onChange={() => setPreview(null)}><OutcomeFields /></div>
    </ActionForm>
    {preview && <section className="manage-panel" aria-label="Bulk preview">
      <h3>Preview · {preview.workDate}</h3>
      <p>{preview.eligibleCount} eligible · {preview.conflicts.length} conflicts</p>
      <p>{readable(preview.status)} · {preview.reason}</p>
      {preview.items.length > 0 && <DataTable label="Bulk preview employees" columns={['Employee', 'Current status', 'Preview result']}
        rows={preview.items} row={item => <tr key={item.employeeId}><td>{item.fullName}</td><td>{readable(item.status)}</td>
          <td>{preview.conflicts.find(conflict => conflict.employeeId === item.employeeId)?.message ?? 'Eligible'}</td></tr>} />}
      <Failures items={preview.conflicts.filter(item => !names.has(item.employeeId))} names={names} />
      {preview.eligibleCount > 0 && <ActionForm title="Confirm bulk changes" submit="Apply changes" onCancel={() => setPreview(null)}
        onSubmit={async () => {
          const body = { previewId: preview.previewId };
          const saved = await apiRequest('attendance/bulk/confirm', { body: { ...body, requestId: requestId(body) } });
          setResult({ ...saved, names });
          setPreview(null);
          changed('Bulk attendance processed.', ...attendanceData);
        }}>
        <p>Apply this status to the eligible employees listed above. Existing check-in and check-out times will stay the same.</p>
      </ActionForm>}
    </section>}
    {result && <section className="manage-panel" aria-label="Bulk update results">
      <h3>Bulk update results</h3><p>{result.updatedCount} updated · {result.failed.length} failed</p>
      <Failures items={result.failed} names={result.names} />
    </section>}
  </section>;
}

function Failures({ items, names }) {
  return items.length > 0 && <ul>{items.map(item =>
    <li key={item.employeeId}>{names.get(item.employeeId) ?? item.employeeId} · {item.message}</li>
  )}</ul>;
}
