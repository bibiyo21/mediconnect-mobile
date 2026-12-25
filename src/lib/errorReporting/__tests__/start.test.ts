const DSN = 'https://public@sentry.invalid/1';

function load(sdk: () => unknown): typeof import('..') {
  let module!: typeof import('..');
  jest.isolateModules(() => {
    jest.doMock('../sdk', sdk);
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    module = require('..');
  });
  return module;
}

afterEach(() => {
  delete process.env.EXPO_PUBLIC_SENTRY_DSN;
});

it('without a DSN loads no SDK and reports nothing', () => {
  const sdk = jest.fn(() => ({ start: jest.fn(), report: jest.fn() }));
  const reporting = load(sdk);
  reporting.startErrorReporting();
  reporting.reportError(new Error('x'));
  expect(sdk).not.toHaveBeenCalled();
});

it('with a DSN starts once and passes caught errors on', () => {
  process.env.EXPO_PUBLIC_SENTRY_DSN = DSN;
  const start = jest.fn();
  const report = jest.fn();
  const reporting = load(() => ({ start, report }));
  reporting.startErrorReporting();
  reporting.startErrorReporting();
  const error = new Error('x');
  reporting.reportError(error);
  expect(start.mock.calls).toEqual([[DSN]]);
  expect(report).toHaveBeenCalledWith(error);
});

it.each([
  ['cannot be loaded', () => { throw new Error('no native module'); }],
  ['fails to start', () => ({ start: () => { throw new Error('bad'); }, report: jest.fn() })],
  ['fails to report', () => ({ start: jest.fn(), report: () => { throw new Error('bad'); } })],
])('carries on when the SDK %s', (_case, sdk) => {
  process.env.EXPO_PUBLIC_SENTRY_DSN = DSN;
  const reporting = load(sdk);
  expect(() => {
    reporting.startErrorReporting();
    reporting.reportError(new Error('x'));
  }).not.toThrow();
});
