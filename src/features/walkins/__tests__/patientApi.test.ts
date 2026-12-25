/** Request shape of the patient's walk-in calls: what is sent, and what is never sent. */
import { cancelMyEntry, fetchMyEntries, fetchJoinPreview, joinQueue } from '../patientApi';
import { aPatientEntry, answered, aPreview } from '../../../../testing/contract';
import type { Data } from '../../../../testing/contract';

const mockPost = jest.fn();
const mockGet = jest.fn();
jest.mock('@/lib/api', () => ({
  api: { GET: (...a: unknown[]) => mockGet(...a), POST: (...a: unknown[]) => mockPost(...a) },
  prepareWrites: async () => undefined,
}));

const ok = () => answered<Data<'/walk-ins', 'post'>>(aPatientEntry());
const base = { doctorServiceId: 's1', patientProfileId: 'p1', hmoCardName: '', acknowledgeLateRisk: false } as const;

beforeEach(() => {
  mockPost.mockReset();
  mockGet.mockReset();
});

describe('joinQueue', () => {
  it('SELF_PAY sends the service, the profile and the payer only, with the key in the header', async () => {
    mockPost.mockResolvedValue(ok());
    await joinQueue({ ...base, payerType: 'SELF_PAY', hmoCardName: 'stale text' }, 'key-1');
    const [path, init] = mockPost.mock.calls[0];
    expect(path).toBe('/walk-ins');
    expect(init.params).toEqual({ header: { 'Idempotency-Key': 'key-1' } });
    expect(init.body).toEqual({ doctor_service_id: 's1', patient_profile_id: 'p1', payer_type: 'SELF_PAY' });
  });

  it('HMO sends the typed card name, trimmed, and nothing about membership', async () => {
    mockPost.mockResolvedValue(ok());
    await joinQueue({ ...base, payerType: 'HMO', hmoCardName: '  Acme Health  ' }, 'key-2');
    expect(mockPost.mock.calls[0][1].body).toEqual({ doctor_service_id: 's1', patient_profile_id: 'p1', payer_type: 'HMO', hmo_card_name_text: 'Acme Health' });
  });

  it('sends acknowledge_late_risk only when ticked, and never a price, channel, priority or privacy version', async () => {
    mockPost.mockResolvedValue(ok());
    await joinQueue({ ...base, payerType: 'SELF_PAY', acknowledgeLateRisk: true }, 'key-3');
    const body = mockPost.mock.calls[0][1].body;
    expect(body.acknowledge_late_risk).toBe(true);
    expect(Object.keys(body).join()).not.toMatch(/fee|price|channel|priority|privacy|guest|capacity/);
  });

  it('a 409 keeps its code, reason_code and errors for the screen', async () => {
    mockPost.mockResolvedValue({
      error: { code: 'ENTRY_ALREADY_LIVE', message: 'x', reason_code: null, errors: { entry_id: ['en7'] } },
      response: new Response(null, { status: 409 }),
    });
    await expect(joinQueue({ ...base, payerType: 'SELF_PAY' }, 'key-4')).rejects.toMatchObject({ status: 409, code: 'ENTRY_ALREADY_LIVE', errors: { entry_id: ['en7'] } });
  });
});

describe('reads and cancel', () => {
  it('the preview asks by service; the own list sends no location', async () => {
    mockGet.mockResolvedValue(answered<Data<'/walk-ins/join-preview'>>(aPreview()));
    await fetchJoinPreview('s1');
    expect(mockGet.mock.calls[0]).toEqual(['/walk-ins/join-preview', { params: { query: { doctor_service_id: 's1' } } }]);
    mockGet.mockResolvedValue(answered<Data<'/walk-ins/queue'>>([]));
    await fetchMyEntries();
    expect(mockGet.mock.calls[1]).toEqual(['/walk-ins/queue', {}]);
  });

  it('cancel sends a fixed reason code and the key', async () => {
    mockPost.mockResolvedValue(ok());
    await cancelMyEntry('en1', 'key-5');
    const [path, init] = mockPost.mock.calls[0];
    expect(path).toBe('/walk-ins/{id}/cancel');
    expect(init.params).toEqual({ path: { id: 'en1' }, header: { 'Idempotency-Key': 'key-5' } });
    expect(init.body).toEqual({ reason_code: 'PATIENT_REQUEST' });
  });
});
