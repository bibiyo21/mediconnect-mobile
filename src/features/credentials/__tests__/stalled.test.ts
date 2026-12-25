/** A stalled upload is given up: the signal reaches fetch through the real client and session. Synthetic data only. */
import { uploadCredential } from '../api';
import { session } from '@/lib/api';

jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-image-picker', () => ({}));

it('gives up after two minutes without an answer, not before', async () => {
  jest.useFakeTimers();
  const real = globalThis.fetch;
  const fetch = jest.fn(
    (request: Request) => new Promise<Response>((_, reject) => request.signal.addEventListener('abort', () => reject(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' })))),
  );
  globalThis.fetch = fetch as unknown as typeof globalThis.fetch;
  try {
    let outcome = 'waiting';
    const file = { uri: 'file:///cache/1.pdf', name: 'a.pdf', type: 'application/pdf' as const, size: 3 };
    void uploadCredential('PRC_ID', file, '', session.epoch).then(() => (outcome = 'answered'), (e: Error) => (outcome = e.name));
    await jest.advanceTimersByTimeAsync(119_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(outcome).toBe('waiting');
    await jest.advanceTimersByTimeAsync(1_000);
    expect(outcome).toBe('AbortError');
  } finally {
    globalThis.fetch = real;
    jest.useRealTimers();
  }
});
