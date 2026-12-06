const earliestCheckInOffset = 30 * 60_000;
const checkoutGracePeriod = 4 * 60 * 60_000;

function checkoutWindowExpired(record, at) {
  return at.getTime() > record.scheduledEnd.getTime() + checkoutGracePeriod;
}

function needsCheckoutReview(record, at) {
  return record.status === 'INCOMPLETE'
    || (record.status === 'CHECKED_IN' && record.checkOut === null && checkoutWindowExpired(record, at));
}

export function attendanceStateAt(schedule, record, at) {
  if (record) {
    if (needsCheckoutReview(record, at)) return { status: 'INCOMPLETE', credit: null };
    return { status: record.status, credit: record.credit };
  }
  if (!schedule.workingDay) return { status: 'HOLIDAY', credit: 0 };
  if (at > schedule.checkInDeadline) return { status: 'ABSENT', credit: 0 };
  return { status: 'NOT_STARTED', credit: null };
}

// The caller resolves an eligible ordinary work date before using this decision.
export function ordinaryCheckInDecision(schedule, previousRecords, at) {
  if (previousRecords.some((record) => record.workDate < schedule.workDate && needsCheckoutReview(record, at))) {
    return { blockedReason: 'PREVIOUS_CHECKOUT_UNRESOLVED' };
  }
  if (at.getTime() < schedule.scheduledStart.getTime() - earliestCheckInOffset) {
    return { blockedReason: 'CHECKIN_TOO_EARLY' };
  }
  if (at > schedule.checkInDeadline) return { blockedReason: 'CHECKIN_DEADLINE_PASSED' };
  return { late: at > schedule.scheduledStart, blockedReason: null };
}

// Applies to an existing check-in, using the schedule stored with it.
export function ordinaryCheckoutOutcome(record, at) {
  if (checkoutWindowExpired(record, at)) return null;
  if (at < record.scheduledEnd) return { status: 'EARLY_OUT_PENDING', credit: null };
  return { status: 'PRESENT', credit: 1 };
}
