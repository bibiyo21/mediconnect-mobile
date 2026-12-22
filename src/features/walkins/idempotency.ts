import { newIdempotencyKey } from '@mediconnect/api-client';

/**
 * Idempotency-Key lifecycle for queue and consultation writes.
 * - One key per intent (for example `call:<entry id>`). A double tap reuses it, so the server answers once.
 * - No answer, or a 5xx, keeps the key: the request may have done its work, so the retry must replay it.
 * - A final server answer ends the intent. The next tap is a new intent with a new key, because call-next and
 *   the other 4xx answers are replayed for 48 hours. `keepsKey` in booking/flow decides which answers are final.
 */
export class IntentKeys {
  private readonly keys = new Map<string, string>();

  constructor(private readonly make: () => string = newIdempotencyKey) {}

  keyFor(intent: string): string {
    let key = this.keys.get(intent);
    if (key === undefined) {
      key = this.make();
      this.keys.set(intent, key);
    }
    return key;
  }

  /** Call after the request settles. `retryWithSameKey` is true while the answer is not final (see keepsKey in booking/flow). */
  settle(intent: string, retryWithSameKey: boolean): void {
    if (!retryWithSameKey) this.keys.delete(intent);
  }

  /** Number of intents with a live key (for tests). */
  get size(): number {
    return this.keys.size;
  }
}
