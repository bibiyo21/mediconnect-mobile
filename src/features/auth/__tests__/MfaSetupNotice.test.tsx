import { act, fireEvent, render, screen } from '@testing-library/react-native';
import * as WebBrowser from 'expo-web-browser';
import { MfaSetupNotice } from '../MfaSetupNotice';

jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn(() => Promise.resolve({ type: 'dismiss' })) }));

const OPEN = 'Open the administration console';

it('names the setup address and opens it', async () => {
  await render(<MfaSetupNotice leftOpen={false} setupUrl="https://console.example.test/mfa/setup" />);
  expect(screen.getByText(/administration console: https:\/\/console\.example\.test\/mfa\/setup/)).toBeTruthy();
  await act(async () => {
    fireEvent.press(screen.getByRole('link', { name: OPEN }));
  });
  expect(WebBrowser.openBrowserAsync).toHaveBeenCalledWith('https://console.example.test/mfa/setup', { windowFeatures: 'noopener=yes,noreferrer=yes' });
});

it.each([null, 'javascript:alert(1)', 'mediconnect://setup', 'not an address'])('offers no link for %s', async (url) => {
  await render(<MfaSetupNotice leftOpen={false} setupUrl={url} />);
  expect(screen.getByText(/the administration console; ask your administrator\./)).toBeTruthy();
  expect(screen.queryByRole('link', { name: OPEN })).toBeNull();
  expect(screen.queryByRole('button', { name: OPEN })).toBeNull();
});
