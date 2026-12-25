import { fireEvent, render, screen } from '@testing-library/react-native';
import { reportError } from '@/lib/errorReporting';
import { AppErrorBoundary } from '../AppErrorBoundary';

jest.mock('expo-router', () => ({ SplashScreen: { hideAsync: jest.fn(async () => undefined) } }));
jest.mock('@/lib/errorReporting', () => ({ reportError: jest.fn() }));

it('says what is true, never the error text, reports it and retries', async () => {
  const error = new Error('ZZTYPED');
  const retry = jest.fn(async () => undefined);
  await render(<AppErrorBoundary error={error} retry={retry} />);
  expect(screen.getByRole('header', { name: 'Something went wrong' })).toBeOnTheScreen();
  expect(screen.getByText(/check whether it went through/)).toBeOnTheScreen();
  expect(screen.queryByText(/ZZTYPED/)).toBeNull();
  expect(reportError).toHaveBeenCalledWith(error);
  await fireEvent.press(screen.getByRole('button', { name: 'Try again' }));
  expect(retry).toHaveBeenCalled();
});
