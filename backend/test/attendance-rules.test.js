import assert from 'node:assert/strict';
import test from 'node:test';
import { attendanceStateAt, ordinaryCheckInDecision, ordinaryCheckoutOutcome } from '../src/attendance-rules.js';

const schedule = {
  workDate: '2026-12-07', workingDay: true,
  scheduledStart: new Date('2026-12-07T02:30:00.000Z'),
  scheduledEnd: new Date('2026-12-07T11:30:00.000Z'),
  checkInDeadline: new Date('2026-12-07T04:30:00.000Z'),
};

test('check-in is on time at scheduled start, late through the cutoff, and absent immediately after it', () => {
  const opensAt = new Date('2026-12-07T02:00:00.000Z');
  assert.deepEqual(ordinaryCheckInDecision(schedule, [], new Date(+opensAt - 1)),
    { blockedReason: 'CHECKIN_TOO_EARLY' });
  for (const at of [opensAt, new Date(+schedule.scheduledStart - 1), schedule.scheduledStart]) {
    assert.deepEqual(ordinaryCheckInDecision(schedule, [], at), { late: false, blockedReason: null });
  }
  for (const at of [new Date(+schedule.scheduledStart + 1), schedule.checkInDeadline]) {
    assert.deepEqual(ordinaryCheckInDecision(schedule, [], at), { late: true, blockedReason: null });
    assert.deepEqual(attendanceStateAt(schedule, null, at), { status: 'NOT_STARTED', credit: null });
  }
  const after = new Date(+schedule.checkInDeadline + 1);
  assert.deepEqual(ordinaryCheckInDecision(schedule, [], after), { blockedReason: 'CHECKIN_DEADLINE_PASSED' });
  assert.deepEqual(attendanceStateAt(schedule, null, after), { status: 'ABSENT', credit: 0 });
  assert.deepEqual(attendanceStateAt({ ...schedule, workingDay: false }, null, after), { status: 'HOLIDAY', credit: 0 });
  const zeroAllowance = { ...schedule, checkInDeadline: schedule.scheduledStart };
  assert.deepEqual(ordinaryCheckInDecision(zeroAllowance, [], schedule.scheduledStart), { late: false, blockedReason: null });
  assert.deepEqual(ordinaryCheckInDecision(zeroAllowance, [], new Date(+schedule.scheduledStart + 1)),
    { blockedReason: 'CHECKIN_DEADLINE_PASSED' });
});

test('an overnight checkout uses its stored end and late arrival never reduces the credit', () => {
  const record = {
    workDate: '2026-12-07', late: true, scheduledEnd: new Date('2026-12-08T00:30:00Z'),
    checkOut: null, status: 'CHECKED_IN', credit: null,
  };
  assert.deepEqual(ordinaryCheckoutOutcome(record, new Date(+record.scheduledEnd - 1)), {
    status: 'EARLY_OUT_PENDING', credit: null,
  });
  const closesAt = new Date('2026-12-08T04:30:00.000Z');
  for (const at of [record.scheduledEnd, new Date(+record.scheduledEnd + 1), closesAt]) {
    assert.deepEqual(ordinaryCheckoutOutcome(record, at), { status: 'PRESENT', credit: 1 });
    assert.deepEqual(attendanceStateAt(schedule, record, at), { status: 'CHECKED_IN', credit: null });
  }
  const after = new Date(+closesAt + 1);
  assert.equal(ordinaryCheckoutOutcome(record, after), null);
  assert.deepEqual(attendanceStateAt(schedule, record, after), { status: 'INCOMPLETE', credit: null });
  assert.equal(record.checkOut, null);
});

test('a prior missing checkout takes priority over cutoff until an admin finalizes the record', () => {
  const previous = {
    workDate: '2026-12-05', checkOut: null, credit: null, status: 'CHECKED_IN',
    scheduledEnd: new Date('2026-12-06T00:30:00Z'),
  };
  assert.deepEqual(attendanceStateAt(schedule, previous, new Date(+previous.scheduledEnd - 1)),
    { status: 'CHECKED_IN', credit: null });
  assert.deepEqual(attendanceStateAt(schedule, previous, schedule.scheduledStart), { status: 'INCOMPLETE', credit: null });
  const withinGrace = { ...previous, scheduledEnd: new Date('2026-12-07T00:30:00Z') };
  assert.deepEqual(ordinaryCheckInDecision(schedule, [withinGrace], schedule.scheduledStart),
    { late: false, blockedReason: null });
  const afterCutoff = new Date(+schedule.checkInDeadline + 1);
  for (const record of [previous, { ...previous, status: 'INCOMPLETE' }]) {
    assert.deepEqual(ordinaryCheckInDecision(schedule, [record], schedule.scheduledStart),
      { blockedReason: 'PREVIOUS_CHECKOUT_UNRESOLVED' });
    assert.deepEqual(ordinaryCheckInDecision(schedule, [record], afterCutoff),
      { blockedReason: 'PREVIOUS_CHECKOUT_UNRESOLVED' });
  }
  const reviewed = { ...previous, status: 'HALF_DAY', credit: 0.5 };
  assert.deepEqual(attendanceStateAt(schedule, reviewed, afterCutoff), { status: 'HALF_DAY', credit: 0.5 });
  const early = { ...previous, status: 'EARLY_OUT_PENDING', checkOut: new Date(+previous.scheduledEnd - 1) };
  assert.deepEqual(ordinaryCheckInDecision(schedule, [reviewed, early], schedule.scheduledStart),
    { late: false, blockedReason: null });
  assert.deepEqual(ordinaryCheckInDecision(schedule, [reviewed, early], afterCutoff),
    { blockedReason: 'CHECKIN_DEADLINE_PASSED' });
  assert.equal(previous.checkOut, null);
});
