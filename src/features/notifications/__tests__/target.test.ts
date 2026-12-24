import { notificationTarget } from '../target';

const at = (type: string, data: Record<string, string>) => notificationTarget({ type, data });

it('opens the screen the identifiers name', () => {
  expect(at('appointments.cancelled', { appointment_id: 'ap1' })).toEqual({ screen: 'visit', id: 'ap1' });
  expect(at('payments.failed', { appointment_id: 'ap1', payment_id: 'p1' })).toEqual({ screen: 'visit', id: 'ap1' });
  expect(at('payments.check_completed', { appointment_id: 'ap1', payment_id: 'p1' })).toEqual({ screen: 'visit', id: 'ap1' });
  expect(at('walkins.called', { entry_id: 'e1' })).toEqual({ screen: 'walkin', id: 'e1' });
  expect(at('appointments.needs_attention', { walkin_entry_id: 'e2' })).toEqual({ screen: 'walkin', id: 'e2' });
  expect(at('payouts.account_changed', { payout_account_id: 'pa1' })).toEqual({ screen: 'earnings' });
  expect(at('presence.auto_checked_out', { clinic_location_id: 'loc1' })).toEqual({ screen: 'presence' });
  expect(at('clinics.member_invited', { invitation_id: 'i1' })).toEqual({ screen: 'invitations' });
});

it('opens nothing for an unknown type or an identifier that is not one', () => {
  expect(at('rbac.role_grant_approved', { role_grant_request_id: 'r1' })).toBeNull();
  expect(at('rbac.mfa_reset_requested', {})).toBeNull();
  expect(at('appointments.cancelled', { appointment_id: '../account' })).toBeNull();
  expect(at('walkins.called', {})).toBeNull();
});
