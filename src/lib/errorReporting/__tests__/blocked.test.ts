/** The real SDK with a host that cannot be reached: capturing neither throws nor hangs. */
import { createTransport } from '@sentry/core';
import * as Sentry from '@sentry/react-native';
import { options } from '../sdk';

it('carries on when the Sentry host is blocked', async () => {
  const attempts = jest.fn();
  Sentry.init({
    ...options('https://public@sentry.invalid/1'),
    transport: (transportOptions) =>
      createTransport(transportOptions, async () => {
        attempts();
        throw new TypeError('Network request failed');
      }),
  });
  expect(() => Sentry.captureException(new Error('x'))).not.toThrow();
  await expect(Sentry.flush()).resolves.toBeDefined();
  expect(attempts).toHaveBeenCalled();
});
