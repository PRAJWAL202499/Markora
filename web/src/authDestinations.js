export function dashboardDestination(user, from) {
  if (user.role === 'EMPLOYEE') return '/employee';
  return typeof from === 'string' && /^\/dashboard(?:[/?#]|$)/i.test(from) ? from : '/dashboard/overview';
}

export function dashboardAccessDestination(user) {
  if (user?.mustChangePassword) return '/change-password';
  if (user?.role === 'SUPER_ADMIN' || user?.role === 'OUTLET_ADMIN') return dashboardDestination(user);
  return '/access';
}
