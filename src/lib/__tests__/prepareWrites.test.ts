/** review-6m7 m-1, web build: a write that waited for the CSRF cookie is not sent as the next person. Synthetic data only. */
import { Platform } from 'react-native';

it('stops when someone else signed in while the CSRF cookie was on its way', async () => {
  jest.replaceProperty(Platform, 'OS', 'web');
  let cookie!: (r: Response) => void;
  const real = globalThis.fetch;
  globalThis.fetch = jest.fn(() => new Promise<Response>((resolve) => (cookie = resolve)));
  try {
    const { prepareWrites, session } = jest.requireActual<typeof import('../api')>('../api');
    await session.signIn(null);
    const waiting = expect(prepareWrites()).rejects.toMatchObject({ code: 'SIGN_IN_CHANGED' });
    await session.signOut('user');
    await session.signIn(null);
    cookie(new Response(null, { status: 204 }));
    await waiting;
  } finally {
    globalThis.fetch = real;
    jest.restoreAllMocks();
  }
});
