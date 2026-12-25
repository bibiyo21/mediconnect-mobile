/** HAG-173: the answer about "who is still signed in" is read after the screen it was for may be gone. */
import { checkOpenSession } from '@/features/auth/api';
import { session } from '@/lib/api';

afterEach(() => jest.restoreAllMocks());

it('a sign-in while the body is arriving: nothing of the old answer is kept', async () => {
  let release!: () => void;
  const held = new Promise<void>((resolve) => (release = resolve));
  const response = new Response('{}', { status: 200 });
  response.json = () => held.then(() => ({ data: { id: 'ana', email: 'ana@example.test', profile: null } }));
  jest.spyOn(session, 'whoAmI').mockResolvedValue(response);

  const asked = checkOpenSession();
  await new Promise((resolve) => setTimeout(resolve, 0));
  await session.signIn(null);
  release();

  await expect(asked).resolves.toBe('unanswered');
  expect(session.openAccount).toBeNull();
});
