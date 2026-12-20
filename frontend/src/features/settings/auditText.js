// Human-readable labels for audit actions. Unknown actions fall back to the raw code.
const LABELS = {
  'user.invited': 'User invited',
  'user.invitation.accepted': 'Invitation accepted',
  'user.invitation.resent': 'Invitation re-sent',
  'user.roles.changed': 'User roles changed',
  'user.suspended': 'User suspended',
  'user.reactivated': 'User reactivated',
  'users.exported': 'User list exported',
  'role.created': 'Role created',
  'role.updated': 'Role updated',
  'role.deleted': 'Role deleted',
  'auth.login.succeeded': 'Signed in',
  'auth.login.failed': 'Failed sign-in',
  'auth.account.locked': 'Account locked',
  'auth.logout': 'Signed out',
  'auth.refresh.reuse_detected': 'Refresh token reuse detected',
  'auth.password.reset_requested': 'Password reset requested',
  'auth.password.reset': 'Password reset',
  'auth.password.changed': 'Password changed',
  'auth.school.switched': 'School switched',
  'auth.session.revoked': 'Session revoked',
  'school.registered': 'School registered',
  'school.activated': 'School activated',
  'school.suspended': 'School suspended',
  'school.administrator.assigned': 'Administrator assigned',
};

export const describeAction = (action) => LABELS[action] ?? action;
export const AUDIT_ACTIONS = Object.keys(LABELS);
