/**
 * Plain wording for a clinic team invitation. What a role allows follows the permission matrix in
 * docs/rbac-permissions.md (CLINIC_MANAGER, CLINIC_STAFF, scope: the assigned clinic or location).
 */
import { ApiError } from '@mediconnect/api-client';
import { noAnswer } from '@/features/auth/api';
import { userMessage } from '@/lib/errors';

const ROLES: Record<string, { name: string; as: string; can: string }> = {
  CLINIC_MANAGER: {
    name: 'Clinic manager',
    as: 'a clinic manager',
    can: 'You can manage the clinic’s team, opening hours, doctors and schedules, its HMO accreditation and appointments, and see its reports and payments.',
  },
  CLINIC_STAFF: {
    name: 'Clinic staff (front desk)',
    as: 'clinic staff',
    can: 'You can see the clinic’s appointments, check patients in, propose a new time, mark visits completed or missed, check HMO coverage and record HMO payments.',
  },
};

export const roleOf = (role: string) => ROLES[role] ?? { name: 'Clinic team member', as: 'a team member', can: '' };

export const WORK_PLACE = 'This role’s work is done in the clinic console (MediConnect’s web console for clinics), not in this app.';

/** Only managers must use two-step sign-in (rbac-permissions.md §2). Without it the server limits the whole account. */
export const TWO_STEP =
  'Managers must use two-step sign-in. If this account does not have it yet, soon after you accept, MediConnect will refuse this account, in this app too, until you set it up in the clinic console.';

/** Said again after a manager accepts: the card with the warning above is gone by then. */
export const TWO_STEP_NOW = 'If this account does not have two-step sign-in yet, set it up there now. Until you do, MediConnect will soon refuse this account.';

export const needsTwoStep = (error: unknown) => error instanceof ApiError && error.code === 'MFA_REQUIRED';

/** What to say when an answer was refused or got no reply. `gone`: the server says it can no longer be answered. */
export function failure(error: unknown, clinic: string, accept: boolean): { message: string; gone: boolean } {
  if (error instanceof ApiError && error.code === 'INVALID_STATE_TRANSITION') return { message: `The invitation from ${clinic} is no longer open. If you accepted it earlier, you are already on the team.`, gone: true };
  if (error instanceof ApiError && error.status === 404) return { message: `We could not find the invitation from ${clinic}. It may have been withdrawn.`, gone: true };
  if (noAnswer(error)) {
    return { message: `We did not get an answer, so we do not know whether the invitation from ${clinic} was ${accept ? 'accepted' : 'declined'}. If it is still listed after the reload, you can try again.`, gone: false };
  }
  return { message: userMessage(error), gone: false };
}
