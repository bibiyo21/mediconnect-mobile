import { keepsKey, type IntentKeys } from './idempotency';
import type { JoinBody, MyEntry } from './patientApi';
import { ApiError } from '@mediconnect/api-client';

/**
 * The Idempotency-Key intent for one join attempt. A retry of the same body reuses the key (the server replays or
 * resumes it). A changed body is a new intent: any 4xx answer is replayed for 48 hours, so a second try with a
 * different body (for example after ticking the late-risk box) must not reuse the first key.
 */
export function joinIntent(body: JoinBody): string {
  const hmo = body.payerType === 'HMO' ? body.hmoCardName.trim() : '';
  return ['join', body.doctorServiceId, body.patientProfileId, body.payerType, hmo, body.acknowledgeLateRisk ? 'ack' : 'noack'].join('|');
}

/** CONCURRENT_MODIFICATION releases the key: the contract says to retry with the same one. */
export function keepsJoinKey(error: unknown): boolean {
  return keepsKey(error) || (error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION');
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
    keys.settle(intent, keepsJoinKey(error));
    return { ok: false, error };
  }
}
