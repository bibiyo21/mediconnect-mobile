/** review-sentry L3: a build without a DSN gets nothing of Sentry's. */
const mockWrap = jest.fn((config: object) => ({ ...config, sentry: true }));
jest.mock('expo/metro-config', () => ({ getDefaultConfig: () => ({ resolver: {} }) }));
jest.mock('@sentry/react-native/metro', () => ({ withSentryConfig: mockWrap }));

function metroConfig(): { sentry?: boolean } {
  let config!: { sentry?: boolean };
  jest.isolateModules(() => {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    config = require('../../../../metro.config');
  });
  return config;
}

afterEach(() => {
  delete process.env.EXPO_PUBLIC_SENTRY_DSN;
  mockWrap.mockClear();
});

it('leaves the Metro config alone without a DSN', () => {
  expect(metroConfig().sentry).toBeUndefined();
  expect(mockWrap).not.toHaveBeenCalled();
});

it('adds Sentry’s Metro steps with a DSN', () => {
  process.env.EXPO_PUBLIC_SENTRY_DSN = 'https://public@sentry.invalid/1';
  expect(metroConfig().sentry).toBe(true);
});

// The app runs the JavaScript SDK only (`enableNative: false`), so its native code has no place in any build.
it('links none of Sentry’s native code', () => {
  // eslint-disable-next-line @typescript-eslint/no-require-imports
  expect(require('../../../../package.json').expo?.autolinking?.exclude).toContain('@sentry/react-native');
});
