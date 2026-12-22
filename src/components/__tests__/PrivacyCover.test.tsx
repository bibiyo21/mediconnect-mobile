import { act, render, screen } from '@testing-library/react-native';
import { AppState, type AppStateStatus } from 'react-native';
import { PrivacyCover } from '../PrivacyCover';

it('covers the screen whenever the app is not active', async () => {
  let change: (state: AppStateStatus) => void = () => undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_type, listener) => {
    change = listener as typeof change;
    return { remove: jest.fn() } as unknown as ReturnType<typeof AppState.addEventListener>;
  });
  AppState.currentState = 'active';
  await render(<PrivacyCover />);
  expect(screen.queryByTestId('privacy-cover')).toBeNull();
  for (const state of ['inactive', 'background'] as const) {
    await act(async () => change(state));
    expect(screen.getByTestId('privacy-cover')).toBeTruthy();
  }
  await act(async () => change('active'));
  expect(screen.queryByTestId('privacy-cover')).toBeNull();
});
