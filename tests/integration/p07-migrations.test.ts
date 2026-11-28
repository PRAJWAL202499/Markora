import { afterAll,beforeAll,describe,expect,it } from 'vitest';
import { p07Fixture,type P07Fixture } from './p07-fixture.js';
let f:P07Fixture;beforeAll(async()=>{f=await p07Fixture();await f.setup();});afterAll(async()=>{await f.close();});
describe('P07 real PostgreSQL migrations, privileges and exact elapsed deadlines',()=>{
  it('enforces isolated retention/runtime/owner privileges and immutable source/audit grants',async()=>{
    await f.f.db.checkReady();await f.retentionDb.checkReady();for(const table of ['attendance_events','hw_events','event_decisions','hw_event_decisions','review_notes','correction_history','audit_log'])await expect(f.f.db.withClient(c=>c.query('DELETE FROM attendance_private.'+table+' WHERE false'))).rejects.toMatchObject({code:'42501'});
    await expect(f.f.db.withClient(c=>c.query('SELECT * FROM attendance_private.retention_owner_approvals'))).rejects.toMatchObject({code:'42501'});await expect(f.f.db.withClient(c=>c.query('SET ROLE markora_retention'))).rejects.toMatchObject({code:'42501'});await expect(f.retentionDb.withClient(c=>c.query('DELETE FROM attendance_private.users WHERE false'))).rejects.toMatchObject({code:'42501'});await expect(f.retentionDb.withClient(c=>c.query('DELETE FROM attendance_private.audit_log WHERE false'))).rejects.toMatchObject({code:'42501'});
  });
  it.each([['Asia/Kolkata','2026-11-01','2026-11-01T18:30:00.000Z','2026-11-08T18:30:00.000Z',24],['America/New_York','2026-03-08','2026-03-09T04:00:00.000Z','2026-03-16T04:00:00.000Z',23],['America/New_York','2026-11-01','2026-11-02T05:00:00.000Z','2026-11-09T05:00:00.000Z',25]])('uses %s next local midnight for %s and exactly 168 elapsed hours',async(timezone,date,end,cutoff,hours)=>{
    const row=(await f.f.migrator.query<{end:Date;cutoff:Date;day_hours:string;elapsed:string}>("SELECT attendance_private.archive_day_end($1::date,$2) AS end,attendance_private.archive_purge_deadline($1::date,$2) AS cutoff,extract(epoch FROM attendance_private.archive_day_end($1::date,$2)-($1::date::timestamp AT TIME ZONE $2))/3600 AS day_hours,extract(epoch FROM attendance_private.archive_purge_deadline($1::date,$2)-attendance_private.archive_day_end($1::date,$2))/3600 AS elapsed",[date,timezone])).rows[0]!;expect(row.end.toISOString()).toBe(end);expect(row.cutoff.toISOString()).toBe(cutoff);expect(Number(row.day_hours)).toBe(hours);expect(Number(row.elapsed)).toBe(168);
    const boundaries=(await f.f.migrator.query<{before:boolean;at:boolean;after:boolean}>("SELECT $3::timestamptz-INTERVAL '1 microsecond'>=attendance_private.archive_purge_deadline($1::date,$2) AS before,$3::timestamptz>=attendance_private.archive_purge_deadline($1::date,$2) AS at,$3::timestamptz+INTERVAL '1 microsecond'>=attendance_private.archive_purge_deadline($1::date,$2) AS after",[date,timezone,cutoff])).rows[0];expect(boundaries).toEqual({before:false,at:true,after:true});
  });
  it('crosses a DST change with elapsed hours rather than seven local calendar days',async()=>{
    for(const date of ['2026-03-07','2026-10-31']){
      const row=(await f.f.migrator.query<{elapsed:Date;calendar:Date}>("SELECT attendance_private.archive_purge_deadline($1::date,'America/New_York') AS elapsed,(($1::date+8)::timestamp AT TIME ZONE 'America/New_York') AS calendar",[date])).rows[0]!;expect(Math.abs(row.elapsed.getTime()-row.calendar.getTime())).toBe(3600000);
    }
  });
});
