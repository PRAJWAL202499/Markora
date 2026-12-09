import React, { useEffect, useState } from 'react';
import { apiRequest } from './auth.js';
import { EmployeeDirectory } from './Workspace.jsx';
import { ActionForm, DataTable, Field, Options, Result, saveDownload, useData, useRequestId } from './ManagementUi.jsx';
import { KioskAdmin, KioskDisplay } from './Kiosk.jsx';
import { OutletAdmins } from './OutletAdmins.jsx';
import { AttendanceRecords, BulkAttendance, queryPath } from './AttendanceAdmin.jsx';
import { AttendanceReports, Notifications } from './AttendanceReports.jsx';
import { DropboxSettings, ExportHistory } from './DropboxExports.jsx';
import { RecoveryEmailSettings } from './Recovery.jsx';

import { AdminIcon, StatusBadge } from './AdminVisuals.jsx';

const organizationTabs = ['Employees', 'Outlets', 'Shifts', 'Devices'];
const attendanceTabs = ['Attendance', 'Reviews', 'Bulk attendance', 'Reports'];
const days = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

export function Management({ user, sessionError, renderHeader }) {
  const owner = user.role === 'SUPER_ADMIN';
  const [dropboxCallback, setDropboxCallback] = useState(() => owner ? new URLSearchParams(location.search).get('dropbox') : null);
  const [tab, setTab] = useState(() => owner && (dropboxCallback || location.pathname === '/settings') ? 'Settings' : 'Employees');
  const [relatedExport, setRelatedExport] = useState(null);
  const [version, setVersion] = useState(0);
  const [outletVersion, setOutletVersion] = useState(0);
  const [notice, setNotice] = useState('');
  const [notificationPage, setNotificationPage] = useState(1);
  const outlets = useData('outlets', outletVersion, true);
  const notifications = useData(queryPath('notifications', {}, notificationPage), version);
  useEffect(() => {
    if (!dropboxCallback) return;
    const url = new URL(location.href);
    url.searchParams.delete('dropbox');
    history.replaceState(history.state, '', url);
  }, [dropboxCallback]);
  function navigate(name) {
    setTab(name);
    setNotice('');
  }
  function changed(text, outletChanged = false) {
    setNotice(text);
    setVersion(value => value + 1);
    if (outletChanged) setOutletVersion(value => value + 1);
  }

  const groups = [
    ['Organization', organizationTabs],
    ['Attendance', attendanceTabs],
    ['Administration', owner ? ['Outlet admins', 'Settings', 'Exports'] : ['Kiosk']],
  ];
  const unread = notifications.data?.unreadCount ?? 0;
  return <>
    {renderHeader(<button className="secondary notification-bell" type="button" title="Notifications"
      aria-label={unread ? `Notifications, ${unread} unread` : 'Notifications'}
      aria-current={tab === 'Notifications' ? 'page' : undefined}
      onClick={() => { notifications.retry(); navigate('Notifications'); }}>
      <AdminIcon name="Notifications" />
      {unread > 0 && <span className="notification-count" aria-hidden="true">{unread}</span>}
    </button>)}
    <div className="dashboard-layout">
    <nav className="manage-nav" aria-label="Workspace sections">
      {groups.map(([label, items]) => <div className="nav-group" key={label} role="group" aria-label={label}>
        <span className="nav-label" aria-hidden="true">{label}</span>
        {items.map(name => <button type="button" key={name} aria-current={tab === name ? 'page' : undefined}
          onClick={() => { setRelatedExport(null); if (name !== 'Settings') setDropboxCallback(null); navigate(name); }}>
          <AdminIcon name={name} />{name}
        </button>)}
      </div>)}
    </nav>
    <main className="dashboard-content" aria-labelledby="page-title">
    {sessionError && <p className="error" role="alert">{sessionError}</p>}
    {notice && <p className="notice" role="status">{notice}</p>}
    {tab === 'Notifications' ? <Notifications state={notifications} setPage={setNotificationPage} changed={changed} navigate={navigate}
      openExport={owner ? id => { setRelatedExport(id); navigate('Exports'); } : undefined} />
    : tab === 'Settings' && owner ? <AttendanceSettings dropboxCallback={dropboxCallback} />
    : tab === 'Exports' && owner ? <ExportHistory key={relatedExport ?? 'all'} relatedId={relatedExport} clearRelated={() => setRelatedExport(null)} />
    : <Result state={outlets}>{items => {
      const settings = { outlets: items, owner, version, changed };
      switch (tab) {
        case 'Outlets': return <OutletManagement {...settings} />;
        case 'Shifts': return <ShiftManagement {...settings} />;
        case 'Devices': return <DeviceManagement {...settings} />;
        case 'Attendance': return <AttendanceRecords key="attendance" {...settings} />;
        case 'Reviews': return <AttendanceRecords key="reviews" {...settings} reviews />;
        case 'Bulk attendance': return <BulkAttendance {...settings} />;
        case 'Reports': return <AttendanceReports {...settings} />;
        case 'Outlet admins': return owner ? <OutletAdmins outlets={items} organizationCode={user.organizationCode} changed={changed} /> : null;
        case 'Kiosk': return !owner ? <KioskDisplay embedded outletId={user.outletId} outletName={items.find(item => item.id === user.outletId)?.name} /> : null;
        default: return <EmployeeManagement {...settings} />;
      }
    }}</Result>}
    </main>
    </div>
  </>;
}

function AttendanceSettings({ dropboxCallback }) {
  const settings = useData('settings');
  const [savedAllowance, setSavedAllowance] = useState(null);
  const [savedInterval, setSavedInterval] = useState(null);

  return <section aria-labelledby="settings-title">
    <div className="manage-heading"><h2 id="settings-title">Settings</h2></div>
    <Result state={settings}>{data => {
      const allowance = savedAllowance ?? data.lateAllowanceMinutes;
      return <>
        {savedAllowance !== null && <p className="notice" role="status">Late check-in allowance saved.</p>}
        <ActionForm key={allowance} title="Attendance" onSubmit={async form => {
          const updated = await apiRequest('settings', {
            method: 'PATCH',
            body: { lateAllowanceMinutes: Number(form.get('lateAllowanceMinutes')) },
          });
          setSavedAllowance(updated.lateAllowanceMinutes);
        }}>
          <Field name="lateAllowanceMinutes" label="Late check-in allowance (minutes)"
            type="number" min="0" max="2147483647" step="1" defaultValue={allowance} />
          <p className="help">Applies across all outlets. Check-in closes at the end of the allowance or the scheduled shift end, whichever comes first.</p>
        </ActionForm>
        {savedInterval !== null && <p className="notice" role="status">QR refresh timing saved.</p>}
        <ActionForm key={'qr-' + (savedInterval ?? data.qrIntervalSeconds)} title="Kiosk QR" submit="Save QR timing" onSubmit={async form => {
          const updated = await apiRequest('settings', {
            method: 'PATCH',
            body: { qrIntervalSeconds: Number(form.get('qrIntervalSeconds')) },
          });
          setSavedInterval(updated.qrIntervalSeconds);
        }}>
          <Field name="qrIntervalSeconds" label="QR refresh interval (seconds)"
            type="number" min="5" max="30" step="1" defaultValue={savedInterval ?? data.qrIntervalSeconds} />
          <p className="help">Choose 5 to 30 seconds. All kiosks in this organization use the new interval the next time they fetch a QR.</p>
        </ActionForm>
        <DropboxSettings settings={data} callback={dropboxCallback} />
        <RecoveryEmailSettings />
      </>;
    }}</Result>
  </section>;
}

function OutletManagement({ outlets, owner, changed }) {
  const [editor, setEditor] = useState(null);
  const [showKioskSetup, setShowKioskSetup] = useState(false);
  const close = () => setEditor(null);
  const existing = editor?.id;
  return <section aria-label="Outlet management">
    <div className="manage-heading">
      <h2>Outlets</h2>
      {owner && <div className="actions">
        <button className="secondary" type="button" aria-expanded={showKioskSetup} onClick={() => setShowKioskSetup(value => !value)}>
          {showKioskSetup ? 'Hide pairing setup' : 'Kiosk pairing setup'}
        </button>
        <button className="secondary" onClick={() => setEditor({})}>Add outlet</button>
      </div>}
    </div>
    {owner && showKioskSetup && <div className="manage-panel"><KioskAdmin outlets={outlets} changed={changed} /></div>}
    {editor && <ActionForm key={existing ?? 'new'} title={existing ? 'Edit outlet' : 'Add outlet'} onCancel={close} onSubmit={async form => {
      const body = Object.fromEntries(form);
      delete body.workingDays;
      body.workingDays = form.getAll('workingDays').map(Number);
      if (!body.workingDays.length) throw { status: 400, message: 'Select at least one working day.' };
      if (!body.effectiveFrom) delete body.effectiveFrom;
      await apiRequest(existing ? `outlets/${existing}` : 'outlets', { body, method: existing ? 'PATCH' : 'POST' });
      close();
      changed(existing ? 'Outlet updated.' : 'Outlet added.', true);
    }}>
      <Field name="name" label="Outlet name" defaultValue={editor.name} maxLength={120} />
      <Field name="timezone" label="Time zone (IANA)" defaultValue={editor.timezone ?? 'Asia/Kolkata'} />
      <Field name="openingTime" label="Opening time" type="time" defaultValue={editor.openingTime ?? ''} />
      <Field name="closingTime" label="Closing time" type="time" defaultValue={editor.closingTime ?? ''} />
      {existing && <Field name="effectiveFrom" label="Schedule effective from (optional)" type="date" required={false} />}
      <fieldset className="weekday-fields"><legend>Working days</legend>
        {days.map((day, index) => <label key={day}><input type="checkbox" name="workingDays" value={index + 1}
          defaultChecked={editor.workingDays ? editor.workingDays.includes(index + 1) : index < 6} /> {day}</label>)}
      </fieldset>
    </ActionForm>}
    {outlets.length ? <DataTable label="Outlets" columns={owner ? ['Outlet', 'Hours', 'Working days', 'Time zone', 'Action'] : ['Outlet', 'Hours', 'Working days', 'Time zone']}
      rows={outlets} row={outlet => <tr key={outlet.id}><td>{outlet.name}</td>
        <td>{outlet.openingTime ? `${outlet.openingTime}–${outlet.closingTime}` : 'Unscheduled'}</td>
        <td>{outlet.workingDays?.map(day => days[day - 1]).join(', ') || '—'}</td><td>{outlet.timezone}</td>
        {owner && <td><button className="secondary" onClick={() => setEditor(outlet)}>Edit</button></td>}</tr>} />
      : <p>No outlets yet. {owner && 'Add an outlet before creating shifts.'}</p>}
  </section>;
}

function ShiftManagement({ outlets, version, changed }) {
  const [selected, setSelected] = useState('');
  const [editor, setEditor] = useState(null);
  const outletId = selected || outlets[0]?.id;
  const shifts = useData(outletId ? `shifts?outletId=${encodeURIComponent(outletId)}` : null, version, true);
  const close = () => setEditor(null);
  return <section aria-label="Shift management">
    <div className="manage-heading"><h2>Shifts</h2>{outletId && <button className="secondary" onClick={() => setEditor({})}>Add shift</button>}</div>
    {!outletId ? <p>Add an outlet before creating shifts.</p> : <>
      <Field label="Outlet"><Options items={outlets} value={outletId} onChange={event => { setSelected(event.target.value); close(); }} /></Field>
      {editor && <ActionForm key={editor.id ?? 'new'} title={editor.id ? 'Edit shift' : 'Add shift'} onCancel={close} onSubmit={async form => {
        const body = Object.fromEntries(form);
        if (!editor.id) body.outletId = outletId;
        if (!body.effectiveFrom) delete body.effectiveFrom;
        await apiRequest(editor.id ? `shifts/${editor.id}` : 'shifts', { body, method: editor.id ? 'PATCH' : 'POST' });
        close();
        changed(editor.id ? 'Shift updated.' : 'Shift added.');
      }}>
        <Field name="name" label="Shift name" maxLength={120} defaultValue={editor.name} />
        <Field name="startTime" label="Start time" type="time" defaultValue={editor.startTime ?? ''} />
        <Field name="endTime" label="End time" type="time" defaultValue={editor.endTime ?? ''} />
        {editor.id && <Field name="effectiveFrom" label="Effective from (optional)" type="date" required={false} />}
      </ActionForm>}
      <Result state={shifts} empty="No shifts in this outlet yet.">{items => <DataTable label="Shifts"
        columns={['Shift', 'Start', 'End', 'Action']} rows={items} row={shift => <tr key={shift.id}><td>{shift.name}</td><td>{shift.startTime ?? '—'}</td>
          <td>{shift.endTime ?? '—'}</td><td><button className="secondary" onClick={() => setEditor(shift)}>Edit</button></td></tr>} />}</Result>
    </>}
  </section>;
}

function AssignmentFields({ outlets, outletId, setOutlet, shiftId, existing }) {
  const shifts = useData(outletId ? `shifts?outletId=${encodeURIComponent(outletId)}` : null, 0, true);
  return <>
    {!existing && <Field label="Outlet"><Options items={outlets} value={outletId} onChange={event => setOutlet(event.target.value)} /></Field>}
    {outletId && <Result state={shifts} empty="Add a shift in this outlet first.">{items =>
      <Field label="Shift"><Options key={outletId} name="shiftId" items={items} defaultValue={shiftId ?? ''} /></Field>
    }</Result>}
  </>;
}

function EmployeeManagement({ outlets, owner, version, changed }) {
  const [editor, setEditor] = useState(null);
  const [outletId, setOutlet] = useState('');
  const [credentials, setCredentials] = useState(null);
  const requestId = useRequestId();
  const close = () => setEditor(null);
  function open(next) {
    setCredentials(null);
    requestId.reset();
    setOutlet(next.item?.outletId ?? (outlets.length === 1 ? outlets[0].id : ''));
    setEditor(next);
  }
  const item = editor?.item;
  const employee = item && `employees/${item.id}`;

  return <>
    <div className="manage-heading">
      <div><h2 id="employees-title">Employees</h2>
        <p>Manage employee accounts, outlet assignments and device access.</p></div>
      <div className="actions">
        <button className="secondary" disabled={!outlets.length} onClick={() => open({ mode: 'import' })}><AdminIcon name="upload" />Import employees</button>
        <button className="secondary accent-action" disabled={!outlets.length} onClick={() => open({ mode: 'create' })}><AdminIcon name="plus" />Add employee</button>
      </div>
    </div>
    {!outlets.length && <p>Add an outlet and a shift before creating employees.</p>}
    {credentials && <section className="manage-panel" aria-label="Temporary credentials">
      <h3>Temporary credentials</h3>
      <p>Share these privately with the employee. They’ll change this password at sign-in.</p>
      <dl><dt>Username</dt><dd>{credentials.username}</dd><dt>Temporary password</dt><dd><code>{credentials.password}</code></dd></dl>
      <button className="secondary" onClick={() => setCredentials(null)}>Dismiss credentials</button>
    </section>}
    {editor && (editor.mode === 'import' ? <ImportEmployees key="import" outlets={outlets} outletId={outletId} setOutlet={setOutlet} changed={changed} close={close} />
      : <ActionForm key={`${editor.mode}/${item?.id ?? ''}`} title={editor.mode === 'create' ? 'Add employee' : `${editor.mode} · ${item.fullName}`}
        submit={editor.mode === 'create' ? 'Create employee' : editor.mode} onCancel={close} onSubmit={async form => {
          const body = Object.fromEntries(form);
          if (editor.mode === 'create') {
            if (!outletId || !body.shiftId) throw { status: 400, message: 'Select an outlet and a shift.' };
            body.outletId = outletId;
            const data = await apiRequest('employees', { body: { ...body, requestId: requestId(body) } });
            setCredentials({ username: data.employee.username, password: data.temporaryPassword });
            changed('Employee created.');
          } else if (editor.mode === 'Edit employee') {
            if (!body.shiftId || body.shiftId === item.shiftId) delete body.shiftId;
            for (const name of ['startTimeOverride', 'endTimeOverride']) {
              const value = body[name] || null;
              if (value === (item[name] || null)) delete body[name];
              else body[name] = value;
            }
            if (!body.effectiveFrom || !['shiftId', 'startTimeOverride', 'endTimeOverride'].some(key => key in body)) delete body.effectiveFrom;
            await apiRequest(employee, { body, method: 'PATCH' });
            changed('Employee updated.');
          } else if (editor.mode === 'Delete employee') {
            await apiRequest(employee, { method: 'DELETE' });
            changed('Employee deleted.');
          } else {
            const action = { Deactivate: 'deactivate', Reactivate: 'reactivate', 'Reset password': 'reset-password' }[editor.mode];
            const data = await apiRequest(`${employee}/${action}`, { body });
            if (action === 'reset-password') setCredentials({ username: item.username, password: data.temporaryPassword });
            changed('Employee account updated.');
          }
          close();
        }}>
        {['create', 'Edit employee'].includes(editor.mode) && <>
          <Field name="fullName" label="Full name" defaultValue={item?.fullName} maxLength={120} />
          <AssignmentFields outlets={outlets} outletId={outletId} setOutlet={setOutlet} shiftId={item?.shiftId} existing={Boolean(item)} />
        </>}
        {editor.mode === 'Edit employee' && <>
          <Field name="startTimeOverride" label="Start override (optional)" type="time" required={false} defaultValue={item.startTimeOverride ?? ''} />
          <Field name="endTimeOverride" label="End override (optional)" type="time" required={false} defaultValue={item.endTimeOverride ?? ''} />
          <Field name="effectiveFrom" label="Assignment effective from (optional)" type="date" required={false} />
        </>}
        {editor.mode === 'Deactivate' && <Field name="reason" label="Reason for deactivation" maxLength={500} />}
        {editor.mode === 'Reset password' && <p>This replaces the employee’s current password and ends their sessions.</p>}
        {editor.mode === 'Reactivate' && <p>Restore access for this employee?</p>}
        {editor.mode === 'Delete employee' && <p>This ends the employee’s sessions and revokes device access. Their past attendance remains in reports and audit history.</p>}
      </ActionForm>)}
    <EmployeeDirectory version={version} canDelete={owner} outlets={outlets} onManage={(mode, item) => open({ mode, item })} />
  </>;
}

function ImportEmployees({ outlets, outletId, setOutlet, changed, close }) {
  const [preview, setPreview] = useState(null);
  const requestId = useRequestId();
  return !preview ? <ActionForm title="Import employees" submit="Preview file" onCancel={close} onSubmit={async form => {
    if (!outletId || !form.get('shiftId')) throw { status: 400, message: 'Select an outlet and a shift.' };
    if (form.get('file').size > 2 * 1024 * 1024) throw { status: 400, message: 'Choose a file no larger than 2 MB.' };
    form.set('outletId', outletId);
    setPreview(await apiRequest('employees/import/preview', { body: form }));
  }}>
    <AssignmentFields outlets={outlets} outletId={outletId} setOutlet={setOutlet} />
    <Field name="file" label="Employee names file (CSV or Excel)" type="file" accept=".csv,.xlsx" />
    <p className="help">Use a file with one column named Full Name. Download a template below to get started.</p>
    <div className="actions">
      <a href={templateUrl('csv')} download>CSV template</a>
      <a href={templateUrl('xlsx')} download>Excel template</a>
    </div>
  </ActionForm> : <ActionForm title="Review import" submit="Create employees and download credentials" onCancel={close} onSubmit={async () => {
    if (!preview.validCount) throw { status: 400, message: 'Upload a file with at least one valid name.' };
    const body = { previewId: preview.previewId };
    const file = await apiRequest('employees/import/confirm', {
      body: { ...body, requestId: requestId(body) }, file: true, signal: AbortSignal.timeout(180000),
    });
    saveDownload(file, 'Employee_Credentials.xlsx');
    changed(`${preview.validCount === 1 ? '1 employee was' : preview.validCount + ' employees were'} added. Store the credentials file securely.`);
    close();
  }}>
    <p>{preview.validCount} valid · {preview.invalidCount} invalid. Markora will create accounts from the valid rows only.</p>
    <DataTable label="Employee import preview" columns={['Row', 'Name', 'Result']} rows={preview.rows} row={row =>
      <tr key={row.rowNumber}><td>{row.rowNumber}</td><td>{row.fullName || '—'}</td><td>{row.error || row.warning || 'Ready'}</td></tr>} />
    {preview.validCount > 0 && <label><input type="checkbox" name="acknowledged" required /> I’ve reviewed the preview and will save the credentials securely.</label>}
  </ActionForm>;
}

function templateUrl(format) {
  const base = (import.meta.env.VITE_API_BASE_URL || '/api/v1').replace(/\/$/, '');
  return `${base}/employees/import-template?format=${format}`;
}

function DeviceManagement({ outlets, version, changed }) {
  const [outlet, setOutlet] = useState('');
  const [status, setStatus] = useState('PENDING');
  const [selection, setSelection] = useState(null);
  const query = new URLSearchParams();
  if (outlet) query.set('outletId', outlet);
  if (status) query.set('status', status);
  const devices = useData(`devices?${query}`, version, true);
  const employees = useData(outlet ? `employees?outletId=${encodeURIComponent(outlet)}` : 'employees', version, true);
  const names = new Map((employees.data ?? []).map(item => [item.id, item.fullName]));
  return <section aria-label="Device management">
    <h2>Devices</h2>
    <div className="actions manage-tools">
      <Field label="Outlet"><Options items={outlets} value={outlet} required={false} label="All visible outlets"
        onChange={event => { setOutlet(event.target.value); setSelection(null); }} /></Field>
      <Field label="Approval status"><select value={status} onChange={event => { setStatus(event.target.value); setSelection(null); }}>
        <option value="">All</option><option value="PENDING">Pending</option><option value="APPROVED">Approved</option><option value="REVOKED">Revoked</option>
      </select></Field>
    </div>
    {selection && <ActionForm key={`${selection.device.deviceId}/${selection.action}`} title={selection.action === 'approve' ? 'Approve device' : 'Revoke device'}
      submit={selection.action === 'approve' ? 'Approve' : 'Revoke'} onCancel={() => setSelection(null)} onSubmit={async form => {
        await apiRequest(`devices/${selection.device.deviceId}/${selection.action}`, { body: Object.fromEntries(form) });
        changed(selection.action === 'approve' ? 'Device approved.' : 'Device revoked.');
        setSelection(null);
      }}>
      <p>{selection.device.deviceLabel} · {names.get(selection.device.employeeId) || 'Employee'}</p>
      {selection.action === 'approve' ? <p>Approving this device replaces any previously approved device for this employee.</p>
        : <Field name="reason" label="Reason for revocation" maxLength={500} />}
    </ActionForm>}
    <Result state={devices} empty="No devices match these filters.">{items => <DataTable label="Devices"
      columns={['Device', 'Employee', 'Status', 'Actions']} rows={items} row={item => <tr key={item.deviceId}>
        <td>{item.deviceLabel}</td><td>{names.get(item.employeeId) || '—'}</td><td><StatusBadge status={item.status}>{item.status}</StatusBadge></td><td><div className="actions">
          {item.status === 'PENDING' && <button className="secondary" onClick={() => setSelection({ device: item, action: 'approve' })}>Approve</button>}
          {item.status !== 'REVOKED' && <button className="secondary" onClick={() => setSelection({ device: item, action: 'revoke' })}>Revoke</button>}
        </div></td></tr>} />}</Result>
  </section>;
}
