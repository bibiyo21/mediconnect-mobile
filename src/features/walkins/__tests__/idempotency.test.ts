import { IntentKeys } from '../idempotency';

describe('IntentKeys', () => {
  function sequence() {
    let n = 0;
    return () => `key-${++n}`;
  }

  it('reuses one key for the same intent until it settles (a double tap or a retry)', () => {
    const keys = new IntentKeys(sequence());
    expect(keys.keyFor('call:e1')).toBe('key-1');
    expect(keys.keyFor('call:e1')).toBe('key-1');
  });

  it('keeps the key after a network failure, so the retry replays it', () => {
    const keys = new IntentKeys(sequence());
    keys.keyFor('call:e1');
    keys.settle('call:e1', true);
    expect(keys.keyFor('call:e1')).toBe('key-1');
  });

  it('sends a fresh key after a final server answer (the 4xx replay window is 48 hours)', () => {
    const keys = new IntentKeys(sequence());
    keys.keyFor('call:e1');
    keys.settle('call:e1', false);
    expect(keys.keyFor('call:e1')).toBe('key-2');
  });

  it('gives different intents different keys and clears settled ones', () => {
    const keys = new IntentKeys(sequence());
    expect(keys.keyFor('call:e1')).not.toBe(keys.keyFor('skip:e1'));
    keys.settle('call:e1', false);
    keys.settle('skip:e1', false);
    expect(keys.size).toBe(0);
  });
});
