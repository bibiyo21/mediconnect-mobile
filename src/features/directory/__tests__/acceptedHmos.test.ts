import { groupAcceptedHmos } from '../api';

const places = [{ clinic_location_id: 'loc1', clinic_name: 'Sample Clinic', location_name: 'Makati' }];
const row = { hmo: { id: 'h1', name: 'Sample HMO', regulator_not_listed: false }, plan: null, clinic_location_id: 'loc1', consultation_type: 'IN_PERSON', loa_required: false };

it('groups by HMO, names plan and LOA limits, and never invents a place', () => {
  expect(groupAcceptedHmos([row, row, { ...row, clinic_location_id: 'gone', plan: { id: 'p', name: 'Gold' }, loa_required: true }, { ...row, consultation_type: 'ONLINE', clinic_location_id: null, loa_required: null }], places)).toEqual([
    { id: 'h1', name: 'Sample HMO', unlisted: false, places: ['Sample Clinic, Makati', 'A clinic not listed here, Gold plan only, approval letter (LOA) needed', 'Online'] },
  ]);
});

it('is empty for no rows', () => expect(groupAcceptedHmos([], places)).toEqual([]));
