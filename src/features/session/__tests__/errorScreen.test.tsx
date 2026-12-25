/**
 * The error screen stands in for the whole root layout, the session provider with it (review-sentry H1), so nothing
 * listens while it shows. Phones: "Try again" draws the app again in place, over the same query cache. Synthetic data only.
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import { Component, useState, type ReactNode } from 'react';
import { Text } from 'react-native';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { session } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { SessionProvider } from '../SessionProvider';

jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => {} }) }));
jest.mock('expo-router', () => ({ router: {}, SplashScreen: { hideAsync: jest.fn(async () => undefined) } }));
jest.mock('@/lib/errorReporting', () => ({ reportError: jest.fn() }));
jest.mock('@/components/ui/Screen', () => ({ Screen: ({ children }: { children: React.ReactNode }) => children }));

/** As expo-router does: the fallback in place of the whole tree, and `retry` draws the tree again. */
class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) {
    return { error };
  }
  retry = async () => this.setState({ error: null });
  render() {
    return this.state.error ? <AppErrorBoundary error={this.state.error} retry={this.retry} /> : this.props.children;
  }
}

let breakScreen: () => void;
let stayBroken = false;

function Page() {
  const [broken, setBroken] = useState(false);
  // eslint-disable-next-line react-hooks/globals -- the test drives the page from outside
  breakScreen = () => setBroken(true);
  if (broken || stayBroken) throw new Error('the screen broke');
  return <Text>page</Text>;
}

const settle = () => act(async () => { for (let i = 0; i < 10; i += 1) await new Promise((r) => setTimeout(r, 0)); });
const tokens = (who: string) => ({ access_token: `${who}-access`, refresh_token: `${who}-refresh`, device_id: `${who}-device` });
const PROFILE = ['patient-profile'];
const tryAgain = async () => {
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  await settle();
};

beforeEach(async () => {
  stayBroken = false;
  queryClient.clear();
  await session.signIn(tokens('ana'));
  await render(<Boundary><SessionProvider><Page /></SessionProvider></Boundary>);
  await settle();
  queryClient.setQueryData(PROFILE, { first_name: 'Ana' });
  await act(async () => breakScreen());
  expect(screen.getByRole('header', { name: 'Something went wrong' })).toBeOnTheScreen();
});
afterEach(async () => {
  await cleanup();
  queryClient.clear();
});

it('a session that ends while the error screen shows takes its data with it', async () => {
  // What a refused token renewal does.
  await act(async () => { await session.signOut('expired'); });
  expect(queryClient.getQueryData(PROFILE)).toBeUndefined();
});

it('retry() cannot bring an earlier account’s data back under another account', async () => {
  await act(async () => { await session.signOut('expired'); await session.signIn(tokens('ben')); });
  await tryAgain();
  expect(screen.getByText('page')).toBeOnTheScreen();
  expect(queryClient.getQueryData(PROFILE)).toBeUndefined();
});

it('nor can it when the first retry fails again', async () => {
  stayBroken = true;
  await tryAgain();
  await act(async () => { await session.signOut('expired'); await session.signIn(tokens('ben')); });
  stayBroken = false;
  await tryAgain();
  expect(queryClient.getQueryData(PROFILE)).toBeUndefined();
});
