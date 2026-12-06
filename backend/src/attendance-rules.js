function needsCheckoutReview(record, at) {
  return record.status === 'INCOMPLETE'
    || (record.status === 'CHECKED_IN' && record.checkOut === null && at > record.scheduledEnd);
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

// The caller establishes an eligible ordinary work date and scan window before using this decision.
export function ordinaryCheckInDecision(schedule, previousRecords, at) {
  if (previousRecords.some((record) => record.workDate < schedule.workDate && needsCheckoutReview(record, at))) {
    return { blockedReason: 'PREVIOUS_CHECKOUT_UNRESOLVED' };
  }
  if (at > schedule.checkInDeadline) return { blockedReason: 'CHECKIN_DEADLINE_PASSED' };
  return { late: at > schedule.scheduledStart, blockedReason: null };
}

// Applies to an otherwise valid checkout, using the schedule stored at check-in.
export function ordinaryCheckoutOutcome(record, at) {
  if (at < record.scheduledEnd) return { status: 'EARLY_OUT_PENDING', credit: null };
  return { status: 'PRESENT', credit: 1 };
}
