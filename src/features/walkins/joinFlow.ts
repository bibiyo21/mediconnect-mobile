import { keepsKey } from '@/features/booking/flow';
import type { IntentKeys } from './idempotency';
import type { JoinBody, MyEntry } from './patientApi';

/**
 * The Idempotency-Key intent for one join attempt. A retry of the same body reuses the key (the server replays or
 * resumes it). A changed body is a new intent: any 4xx answer is replayed for 48 hours, so a second try with a
 * different body (for example after ticking the late-risk box) must not reuse the first key.
 */
export function joinIntent(body: JoinBody): string {
  const hmo = body.payerType !== 'HMO' ? '' : body.hmoMembershipId ? `card:${body.hmoMembershipId}` : body.hmoCardName.trim();
  return ['join', body.doctorServiceId, body.patientProfileId, body.payerType, hmo, body.acknowledgeLateRisk ? 'ack' : 'noack'].join('|');
}

export type JoinResult = { ok: true; entry: MyEntry } | { ok: false; error: unknown };

/** Sends one join with the key for this body, then settles the key by the answer. Never throws. */
export async function submitJoin(keys: IntentKeys, body: JoinBody, send: (body: JoinBody, key: string) => Promise<MyEntry>): Promise<JoinResult> {
  const intent = joinIntent(body);
  const key = keys.keyFor(intent);
  try {
    const entry = await send(body, key);
    keys.settle(intent, false);
    return { ok: true, entry };
  } catch (error) {
    keys.settle(intent, keepsKey(error));
    return { ok: false, error };
  }
}
