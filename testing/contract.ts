/**
 * The generated API contract (shared/, never hand-written), for made-up answers in Jest and browser tests
 * (technical debt row 12, T3). Every `ok` helper takes its type as `ok<Data<'/path'>>(...)`; with none it
 * accepts nothing. A fixture kept in a variable is annotated too, so that an extra field is refused as well.
 * Checked by `pnpm typecheck` only: the tests themselves do not read the types.
 */
import type { components, paths } from '@mediconnect/api-client';

export type Schema<N extends keyof components['schemas']> = components['schemas'][N];

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';

/** The envelope inside a documented response. Some are listed as "envelope or string": only the envelope counts. */
type Envelope<R> = R extends { content: { 'application/json': infer B } } ? Extract<B, { data: unknown }> : never;

/** The envelope's `data` on success. */
export type Data<P extends keyof paths, M extends Method = 'get'> = paths[P][M] extends { responses: infer R }
  ? NothingIfString<Envelope<R[keyof R & (200 | 201 | 202)]>['data']>
  : never;

/**
 * An answer with no data is sent as `data: {}` (backend ApiResponse::success), which the contract calls a string.
 * No endpoint answers with a bare string, so a plain `string` here means "no data".
 */
type NothingIfString<D> = string extends D ? Record<string, never> : D;

/**
 * A sign-in answer as a browser gets it. The contract lists `tokens` as always there, but the backend only adds
 * them for clients without a cookie session (IssuedSession::toArray), so the web build never receives them.
 */
export type Cookie<T> = T extends { tokens: unknown } ? Omit<T, 'tokens'> : T;

/**
 * A card as the API really sends it. The contract calls these two plain strings, but the columns are nullable
 * and MembershipResource passes them through (backend/, 2026-12-25). Drop this once the contract says so.
 */
export type Card = Omit<Schema<'MembershipResource'>, 'relationship_to_principal' | 'principal_member_id'> & {
  relationship_to_principal: string | null;
  principal_member_id: string | null;
};

/** `GET /clinics/{id}/doctors` as the API sends it; the contract calls it a string (contract gap). */
export type ClinicDoctor = { id: string; display_name: string; professional_title: string | null; primary_specialty: string | null; location_ids: string[] };

/** A queue entry as staff and the doctor see it (backend WalkInEntryResource, ViewLevel full). */
export type StaffEntry = Extract<Schema<'WalkInEntryResource'>, { recall_count: number }>;

/** A queue entry as its own patient sees it. */
type ContractPatientEntry = Extract<Schema<'WalkInEntryResource'>, { estimate: unknown; coverage: unknown }> & Partial<Record<'recall_count', never>>;
/** Contract gap: `coverage.status` and `estimate.wait_status` are typed as text; the backend sends these values. */
export type PatientEntry = Omit<ContractPatientEntry, 'coverage' | 'estimate'> & {
  coverage: { status: 'NOT_CHECKED' | 'PENDING' | 'VERIFIED' | 'REJECTED' | 'EXPIRED' | 'UNAVAILABLE'; hmo_name: string | null } | null;
  estimate: (Omit<NonNullable<ContractPatientEntry['estimate']>, 'wait_status'> & { wait_status: 'NOT_AVAILABLE_YET' | 'ESTIMATED' | 'UNKNOWN' }) | null;
};

export type BoardQueue = Schema<'QueueResource'> & { doctor_name: string | null; live_count: number; entries: StaffEntry[] };

/** `GET /walk-ins/queue` for the doctor. The contract calls `restricted` a string and `queues` unknown (contract gap; QueueBoardResource). */
export type Board = Omit<Schema<'QueueBoardResource'>, 'restricted' | 'queues'> & { restricted: boolean; queues: BoardQueue[] };

export type Consultation = Extract<Schema<'ConsultationResource'>, { participant_roles: unknown }>;

/** A sign-in that went straight in, as a browser gets it. */
export type SignedIn = Cookie<Data<'/auth/mfa/verify', 'post'>>;

/** A synthetic account. */
export const anAccount = (over: Partial<Schema<'AccountResource'>> = {}): Schema<'AccountResource'> => ({
  id: 'u1', email: 'patient@example.test', mobile_masked: null, email_verified: true, mobile_verified: false, status: 'ACTIVE',
  locale: 'en', roles: ['PATIENT'], profile: { first_name: 'Ana', middle_name: null, last_name: 'Reyes' }, ...over,
});

/** One appointment as `GET /appointments/{id}` answers it. Synthetic. */
export const anAppointment = (over: Partial<Data<'/appointments/{id}'>> = {}): Data<'/appointments/{id}'> => ({
  id: 'ap1', reference_code: 'MC-TEST', status: 'CONFIRMED', consultation_type: 'IN_PERSON', starts_at: '2030-01-15T01:00:00Z', ends_at: '2030-01-15T01:20:00Z', timezone: 'Asia/Manila',
  patient: { id: 'p1', first_name: 'Ana', last_name: 'Reyes' }, doctor: { id: 'd1', display_name: 'Dr. Test' }, location: { id: 'loc1', name: 'Makati branch', clinic_id: 'c1', clinic_name: 'Santos Family Clinic' },
  service: { id: 's1', name: 'Consultation' }, payer_type: 'SELF_PAY', fee: { amount: 65000, currency: 'PHP' }, hold_expires_at: null, cancelled_by_party: null, cancellation_reason: null,
  refund_eligibility: null, needs_rescheduling: false, checked_in_at: null, has_open_reschedule_proposal: false, reservation_fee_waived_by_clinic: false, history: [], allowed_actions: [], reschedule_proposal: null,
  cancellation_preview: null, coverage: null, clinic_payment: null, doctor_service_mode_id: 'm1', ...over,
});

export const aPayment = (over: Partial<Schema<'PaymentResource'>> = {}): Schema<'PaymentResource'> => ({
  id: 'p1', payable_type: 'APPOINTMENT', payable_id: 'ap1', method: 'GCASH', amount: { amount: 65000, currency: 'PHP' }, status: 'PENDING', appointment_status: 'PENDING_PAYMENT',
  expires_at: '2030-01-15T00:00:00Z', paid_at: null, under_review: false, can_start_payment: false, cancel_requested: false, next_action: null, refund: null, ...over,
});

export const aDoctorProfile = (over: Partial<Schema<'MyDoctorProfileResource'>> = {}): Schema<'MyDoctorProfileResource'> => ({
  id: 'd1', display_name: 'Dr. Test', professional_title: 'MD', biography: null, prc_license_number_masked: '•••567', license_verification_status: 'NOT_VERIFIED', onboarding_status: 'REGISTERED',
  licence_locked: false, medical_school: null, years_experience: null, gender: null, languages: ['en'], specialties: [], specialty_review_pending: false, education: [], experience: [],
  profile_completeness: 35, verification_history: [], ...over,
});

export const aMyProfile = (over: Partial<Schema<'MyPatientProfileResource'>> = {}): Schema<'MyPatientProfileResource'> => ({
  id: 'p1', first_name: 'Ana', middle_name: null, last_name: 'Reyes', date_of_birth: '1990-05-17', sex: null, preferred_language: 'en', emergency_contact: null, address: null, ...over,
});

export const aDependent = (over: Partial<Schema<'DependentResource'>> = {}): Schema<'DependentResource'> => ({
  id: 'dep1', first_name: 'Lia', middle_name: null, last_name: 'Reyes', date_of_birth: '2018-03-10', sex: 'FEMALE', relationship: 'CHILD', authorized_at: '2026-11-18T00:00:00Z', ...over,
});

export const aCard = (over: Partial<Schema<'MembershipResource'>> = {}): Schema<'MembershipResource'> => ({
  id: 'c1', patient_profile_id: 'p1', hmo: { id: 'h1', name: 'Sample HMO', listed: true, regulator_not_listed: false }, submission: null, plan: null, membership_number_masked: '••••4321',
  member_name: 'Ana Reyes', // Contract gap: typed as text, sent as null.
  relationship_to_principal: null as unknown as string, principal_member_id: null as unknown as string, valid_from: null, valid_until: null, expired: false, verification_status: 'UNVERIFIED',
  coverage_requires_manual_confirmation: true, ...over,
});

export const aStaffEntry = (over: Partial<StaffEntry> = {}): StaffEntry => ({
  id: 'e1', label: 'A-01', queue_number: 1, status: 'WAITING', queue_id: 'q1', local_date: '2026-11-28', timezone: 'Asia/Manila', clinic_location_id: 'loc1', location_name: 'Makati branch',
  doctor_profile_id: 'd1', doctor_name: 'Dr. Test', doctor_service_id: 's1', service_name: 'Consultation', fee: { amount: 65000, currency: 'PHP' }, payer_type: 'SELF_PAY',
  registered_at: '2026-11-28T01:00:00Z', arrived_at: null, priority_level: 'NORMAL', priority_reason_code: null, recall_count: 0, registration_channel: 'PATIENT_APP', is_guest: false,
  name: null, called_at: null, hmo_claim: null, coverage: null, estimate: null, consultation_id: null, guest_phone: null, priority_note: null, ...over,
});

export const aPatientEntry = (over: Partial<PatientEntry> = {}): PatientEntry => ({
  id: 'en1', label: 'A-07', queue_number: 7, status: 'WAITING', queue_id: 'q1', local_date: '2026-11-28', timezone: 'Asia/Manila', clinic_location_id: 'loc1', location_name: 'Makati branch',
  doctor_profile_id: 'd1', doctor_name: 'Dr. Test', doctor_service_id: 's1', service_name: 'Consultation', fee: { amount: 65000, currency: 'PHP' }, payer_type: 'SELF_PAY',
  registered_at: '2026-11-28T01:00:00Z', arrived_at: null, estimate: null, coverage: null, ...over,
});

export const aPreview = (over: Partial<Schema<'JoinPreviewResource'>> = {}): Schema<'JoinPreviewResource'> => ({
  doctor_service_id: 's1', service_name: 'Consultation', doctor_name: 'Dr. Test', clinic_location_id: 'loc1', location_name: 'Makati branch', timezone: 'Asia/Manila', local_date: '2026-11-28',
  state: 'OPEN', state_reason_code: null, accepts_remote_registration: true, remote_refusal_reason_code: null, fee: { amount: 65000, currency: 'PHP' }, estimate: null, requires_late_risk_acknowledgement: false, ...over,
});

/**
 * What `api.GET` and friends hand back for a success. Name the type: `answered<Data<'/patients/me'>>(...)`.
 * The one cast lives here: the client's own result type differs per path.
 */
export const answered = <T = never>(data: NoInfer<T>, status = 200, meta: object = {}) =>
  ({ data: { success: true as const, data, meta, message: null }, response: new Response(null, { status }) }) as never;

/** Booking terms of a held time: a fee of ₱200.00 that is part of ₱650.00, with all three ways to pay. Synthetic. */
export const someTerms = (over: Partial<Schema<'HoldTermsResource'>> = {}): Schema<'HoldTermsResource'> => {
  const php = (amount: number) => ({ amount, currency: 'PHP' });
  return {
    reservation_id: 'r1', payer_type: 'SELF_PAY', terms_hash: 'hash-1', consultation_fee: php(65000), reservation_fee: php(20000), reservation_fee_deductible: true,
    follow_up_reduction: php(0), total_due: php(65000),
    payment_options: [
      { choice: 'RESERVATION_FEE', online_due: php(20000), at_clinic_due: php(45000) },
      { choice: 'FULL_ONLINE', online_due: php(65000), at_clinic_due: php(0) },
    ],
    approval_mode: 'AUTO', cancellation: { rule: 'DEADLINE', free_cancellation_hours: 24, free_cancel_until: '2030-01-14T01:00:00Z', kept_after_deadline: php(20000) },
    no_show: { late_grace_minutes: 15, refund_percent: 0, kept: php(20000) }, hold_expires_at: '2030-01-15T00:00:00Z', ...over,
  };
};
