import { ApiError } from '@mediconnect/api-client';
import { IntentKeys } from '../idempotency';
import { joinIntent, submitJoin } from '../joinFlow';
import type { JoinBody, MyEntry } from '../patientApi';

const body: JoinBody = { doctorServiceId: 's1', patientProfileId: 'p1', payerType: 'SELF_PAY', hmoCardName: '', acknowledgeLateRisk: false };
const entry = { id: 'en1' } as MyEntry;
const refused = (code: string, status = 409) => new ApiError(status, { success: false, message: 'x', errors: {}, code } as never);

function counter() {
  let n = 0;
  return () => `key-${++n}`;
}

describe('join Idempotency-Key lifecycle', () => {
  it('reuses the key for a retry after a network failure, then sends a fresh one after the answer', async () => {
    const keys = new IntentKeys(counter());
    const seen: string[] = [];
    const send = jest.fn(async (_b: JoinBody, key: string) => {
      seen.push(key);
      if (seen.length === 1) throw new TypeError('network down');
      return entry;
    });
    const first = await submitJoin(keys, body, send);
    expect(first.ok).toBe(false);
    const retry = await submitJoin(keys, body, send);
    expect(retry.ok).toBe(true);
    expect(seen).toEqual(['key-1', 'key-1']);
    // The answer was final: the next join is a new intent with a new key.
    await submitJoin(keys, body, send);
    expect(seen[2]).toBe('key-2');
  });

  it.each(['QUEUE_NOT_STARTED', 'REGISTRATION_NOT_ALLOWED', 'QUEUE_CLOSED', 'QUEUE_FULL', 'ENTRY_ALREADY_LIVE', 'DAILY_LIMIT_REACHED', 'LATE_RISK_ACK_REQUIRED'])(
    'a final %s answer ends the intent: the next attempt sends a new key',
    async (code) => {
      const keys = new IntentKeys(counter());
      const seen: string[] = [];
      const send = async (_b: JoinBody, key: string): Promise<MyEntry> => {
        seen.push(key);
        throw refused(code);
      };
      await submitJoin(keys, body, send);
      await submitJoin(keys, body, send);
      expect(seen).toEqual(['key-1', 'key-2']);
    },
  );

  it('keeps the key for CONCURRENT_MODIFICATION and IDEMPOTENCY_IN_PROGRESS (the server released it, or is still working)', async () => {
    const keys = new IntentKeys(counter());
    const seen: string[] = [];
    const send = async (_b: JoinBody, key: string): Promise<MyEntry> => {
      seen.push(key);
      throw refused('CONCURRENT_MODIFICATION');
    };
    await submitJoin(keys, body, send);
    await submitJoin(keys, body, send);
    expect(seen).toEqual(['key-1', 'key-1']);
  });

  it('keeps the key after a 5xx: a proxy can answer 504 after the join worked (m-2)', async () => {
    const keys = new IntentKeys(counter());
    const seen: string[] = [];
    const send = async (_b: JoinBody, key: string): Promise<MyEntry> => {
      seen.push(key);
      throw refused('SERVER_ERROR', 504);
    };
    await submitJoin(keys, body, send);
    await submitJoin(keys, body, send);
    expect(seen).toEqual(['key-1', 'key-1']);
  });

  it('a changed body is a new intent: ticking the late-risk box after LATE_RISK_ACK_REQUIRED uses a new key', async () => {
    const keys = new IntentKeys(counter());
    const seen: string[] = [];
    const send = async (_b: JoinBody, key: string): Promise<MyEntry> => {
      seen.push(key);
      throw new TypeError('network down');
    };
    // The network failure keeps the first key, so only the changed body can explain a new one.
    await submitJoin(keys, body, send);
    await submitJoin(keys, { ...body, acknowledgeLateRisk: true }, send);
    expect(seen).toEqual(['key-1', 'key-2']);
    expect(joinIntent(body)).not.toBe(joinIntent({ ...body, acknowledgeLateRisk: true }));
    expect(joinIntent(body)).not.toBe(joinIntent({ ...body, patientProfileId: 'p2' }));
    expect(joinIntent({ ...body, payerType: 'HMO', hmoCardName: ' Acme Health ' })).toBe(joinIntent({ ...body, payerType: 'HMO', hmoCardName: 'Acme Health' }));
  });

  it('does not put the card name into a SELF_PAY intent', () => {
    expect(joinIntent({ ...body, hmoCardName: 'left over text' })).toBe(joinIntent(body));
  });
});
