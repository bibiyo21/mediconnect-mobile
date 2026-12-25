/** Licence documents and submit for review. Synthetic data only. */
import { ApiError } from '@mediconnect/api-client';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react-native';
import { AccessibilityInfo, Platform, View } from 'react-native';
import { fetchCredentials, fetchDownloadUrl, removeCredential, submitForReview, uploadCredential, type Credential } from '@/features/credentials/api';
import { clearPickedFiles, discardPicked, pickDocument, pickPhoto } from '@/features/credentials/files';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import { session } from '@/lib/api';
import Documents from '../documents';

jest.mock('@/features/realtime/useScreenInterval', () => ({ useScreenInterval: (interval: unknown) => interval }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V, Text: T } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title?: string; children: React.ReactNode }) => <V><T>{title}</T>{children}</V> };
});
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
const mockOffline = { current: false };
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => mockOffline.current }));
jest.mock('@/lib/api', () => ({ session: { epoch: 1 }, api: {}, prepareWrites: jest.fn() }));
jest.mock('@/features/doctors/api', () => ({ fetchMyDoctorProfile: jest.fn() }));
jest.mock('@/features/credentials/api', () => ({ credentialsKey: ['doctor-credentials'], fetchCredentials: jest.fn(), uploadCredential: jest.fn(), removeCredential: jest.fn(), fetchDownloadUrl: jest.fn(), submitForReview: jest.fn() }));
jest.mock('@/features/credentials/files', () => ({ MAX_BYTES: 10485760, pickDocument: jest.fn(), pickPhoto: jest.fn(), discardPicked: jest.fn(), clearPickedFiles: jest.fn(), fileStillThere: jest.fn(() => true) }));

const profile = (extra: Record<string, unknown> = {}) => ({ id: 'd1', onboarding_status: 'REGISTERED', prc_license_number_masked: '•••567', verification_history: [], ...extra }) as never;
const doc = (id: string, extra: Partial<Credential> = {}): Credential => ({
  id, credential_type: 'PRC_ID', original_filename: `${id}.pdf`, mime_type: 'application/pdf', size_bytes: 3, scan_status: 'CLEAN', status: 'SUBMITTED',
  review_note: null, expires_on: null, downloadable: true, uploaded_at: '2026-12-20T02:00:00Z', ...extra,
});
const file = { uri: 'file:///cache/DocumentPicker/1.pdf', name: 'prc.pdf', type: 'application/pdf' as const, size: 3 };
const noAnswer = () => new TypeError('Network request failed');
const refusal = (status: number, code: string, message: string, errors: Record<string, string[]> = {}) => new ApiError(status, { code, message, errors });

const tap = async (name: string | RegExp) => act(async () => { fireEvent.press(screen.getByRole('button', { name })); });
const choose = async () => {
  await act(async () => { fireEvent.press(screen.getByRole('radio', { name: 'PRC ID' })); });
  await tap('Choose a file');
};
let client: QueryClient;
const renderScreen = async () => {
  client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: Infinity }, mutations: { retry: false, gcTime: Infinity, networkMode: 'always' } } });
  await render(<QueryClientProvider client={client}><View><Documents /></View></QueryClientProvider>);
};

beforeEach(() => {
  jest.clearAllMocks();
  (session as { epoch: number }).epoch = 1;
  mockOffline.current = false;
  jest.mocked(fetchMyDoctorProfile).mockResolvedValue(profile());
  jest.mocked(fetchCredentials).mockResolvedValue([]);
  jest.mocked(pickDocument).mockResolvedValue({ file });
});
afterEach(async () => { await cleanup(); client.clear(); });

it('shows loading, then what is needed and the empty list', async () => {
  jest.mocked(fetchCredentials).mockReturnValueOnce(new Promise(() => undefined));
  await renderScreen();
  expect(screen.getByText('Loading your documents')).toBeTruthy();
  await cleanup();
  await renderScreen();
  expect(await screen.findByText('You have not sent any document yet.')).toBeTruthy();
  expect(screen.getByLabelText('PRC licence number saved: done')).toBeTruthy();
  expect(screen.getByLabelText('PRC ID that passed the security check: not yet')).toBeTruthy();
  expect(screen.getByLabelText('No document still being checked: done')).toBeTruthy();
});

it('shows an error with a retry', async () => {
  jest.mocked(fetchCredentials).mockRejectedValueOnce(refusal(500, 'SERVER_ERROR', 'x')).mockResolvedValue([]);
  await renderScreen();
  expect(await screen.findByText('Something went wrong on our side. Please try again.')).toBeTruthy();
  await tap('Try again');
  expect(await screen.findByText('You have not sent any document yet.')).toBeTruthy();
});

it('shows scan and review state, expiry and the reviewer note; only a clean file can be opened', async () => {
  jest.mocked(fetchCredentials).mockResolvedValue([
    doc('a', { status: 'REJECTED', review_note: 'The photo is blurred.', expires_on: '2025-01-31' }),
    doc('b', { credential_type: 'DIPLOMA', scan_status: 'PENDING_SCAN', downloadable: false }),
    doc('c', { credential_type: 'OTHER', scan_status: 'QUARANTINED', downloadable: false }),
    doc('d', { credential_type: 'SPECIALTY_BOARD', scan_status: 'SCAN_FAILED', downloadable: false, status: 'ACCEPTED' }),
  ]);
  await renderScreen();
  expect(await screen.findByText('Reviewer: The photo is blurred.')).toBeTruthy();
  expect(screen.getByText('Review: rejected')).toBeTruthy();
  expect(screen.getByText(/Expired on/)).toBeTruthy();
  expect(screen.getByText('Security check: waiting. This usually takes a few minutes.')).toBeTruthy();
  expect(screen.getByText('Security check: refused, malware was found. The file was deleted. Remove this entry and send a clean copy.')).toBeTruthy();
  // Accepted, so there is no Remove button to point at.
  expect(screen.getByText('Security check: could not be completed. Send the file again.')).toBeTruthy();
  expect(screen.getAllByRole('button', { name: /^Open / })).toHaveLength(1);
  // An accepted document stays.
  expect(screen.getAllByRole('button', { name: /^Remove / })).toHaveLength(3);
  expect(screen.getByLabelText('No document still being checked: not yet')).toBeTruthy();
});

it('uploads once, says it is being checked and drops the copy', async () => {
  jest.mocked(uploadCredential).mockResolvedValue(doc('n', { scan_status: 'PENDING_SCAN' }));
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  expect(screen.getByText('Chosen: prc.pdf')).toBeTruthy();
  await tap('Upload document');
  expect(await screen.findByText('Uploaded. It is now being checked for malware.')).toBeTruthy();
  expect(uploadCredential).toHaveBeenCalledWith('PRC_ID', file, '', 1);
  expect(uploadCredential).toHaveBeenCalledTimes(1);
  expect(discardPicked).toHaveBeenCalledWith(file);
  expect(screen.queryByText('Chosen: prc.pdf')).toBeNull();
});

it('asks for the type and the file, and checks the expiry date', async () => {
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await tap('Upload document');
  expect(screen.getByText('Choose what the document is.')).toBeTruthy();
  expect(screen.getByText('Choose a file or a photo first.')).toBeTruthy();
  await choose();
  await act(async () => { fireEvent.changeText(screen.getByLabelText('Expiry date (optional)'), '2020-01-01'); });
  await tap('Upload document');
  expect(screen.getByText('This document has already expired.')).toBeTruthy();
  expect(uploadCredential).not.toHaveBeenCalled();
});

it('shows why the phone refused a file, and offers a photo too', async () => {
  jest.mocked(pickPhoto).mockResolvedValue({ problem: 'This file is too large. The limit is 10 MB.' });
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await tap('Choose a photo');
  expect(screen.getByText('This file is too large. The limit is 10 MB.')).toBeTruthy();
});

it('shows the server’s reason when it refuses a file', async () => {
  jest.mocked(uploadCredential).mockRejectedValue(refusal(422, 'VALIDATION_FAILED', 'x', { file: ['Upload a PDF, JPEG or PNG file.'] }));
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  await tap('Upload document');
  expect(await screen.findByText('Upload a PDF, JPEG or PNG file.')).toBeTruthy();
});

it('with no answer, asks the server again and does not send a file twice that arrived', async () => {
  jest.mocked(uploadCredential).mockRejectedValue(noAnswer());
  jest.mocked(fetchCredentials).mockResolvedValueOnce([]).mockRejectedValueOnce(noAnswer()).mockResolvedValue([doc('n')]);
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  await tap('Upload document');
  expect(await screen.findByText(/We got no answer/)).toBeTruthy();
  await tap('Upload document');
  expect(await screen.findByText('Your earlier try arrived. The document is in the list.')).toBeTruthy();
  expect(uploadCredential).toHaveBeenCalledTimes(1);
});

it('with no answer and nothing arrived, sends again after asking', async () => {
  jest.mocked(uploadCredential).mockRejectedValueOnce(noAnswer()).mockResolvedValue(doc('n'));
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  await tap('Upload document');
  await screen.findByText(/We got no answer/);
  await tap('Upload document');
  expect(await screen.findByText('Uploaded. It is now being checked for malware.')).toBeTruthy();
  expect(uploadCredential).toHaveBeenCalledTimes(2);
});

it('sends nothing while the list cannot be read after a lost answer', async () => {
  jest.mocked(uploadCredential).mockRejectedValue(noAnswer());
  jest.mocked(fetchCredentials).mockResolvedValueOnce([]).mockRejectedValue(noAnswer());
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  await tap('Upload document');
  await screen.findByText(/We got no answer/);
  await tap('Upload document');
  expect(await screen.findByText('We could not read your list, so nothing was sent. Try again.')).toBeTruthy();
  expect(uploadCredential).toHaveBeenCalledTimes(1);
});

it('a quick second press sends one upload', async () => {
  jest.mocked(uploadCredential).mockReturnValue(new Promise(() => undefined));
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  await tap('Upload document');
  await tap('Upload document').catch(() => undefined);
  expect(uploadCredential).toHaveBeenCalledTimes(1);
});

it('removes after a second press; a removal without an answer is read back', async () => {
  jest.mocked(fetchCredentials).mockResolvedValueOnce([doc('a')]).mockResolvedValue([]);
  jest.mocked(removeCredential).mockRejectedValue(noAnswer());
  await renderScreen();
  await screen.findByText('a.pdf');
  await tap('Remove PRC ID, a.pdf');
  expect(removeCredential).not.toHaveBeenCalled();
  await tap('Yes, remove it');
  expect(await screen.findByText('The document was removed.')).toBeTruthy();
});

it('opens a clean document through a fresh link', async () => {
  const { openBrowserAsync } = jest.requireMock('expo-web-browser') as { openBrowserAsync: jest.Mock };
  jest.mocked(fetchCredentials).mockResolvedValue([doc('a')]);
  jest.mocked(fetchDownloadUrl).mockResolvedValue({ url: 'https://api.example.test/f?signature=1', expires_at: 'x' });
  await renderScreen();
  await screen.findByText('a.pdf');
  await tap('Open PRC ID, a.pdf');
  await waitFor(() => expect(openBrowserAsync).toHaveBeenCalledWith('https://api.example.test/f?signature=1', expect.anything()));
});

it('submits and says it is sent', async () => {
  jest.mocked(fetchCredentials).mockResolvedValue([doc('a')]);
  jest.mocked(submitForReview).mockResolvedValue(profile({ onboarding_status: 'DOCUMENTS_SUBMITTED' }));
  await renderScreen();
  await screen.findByText('a.pdf');
  await tap('Submit for review');
  expect(await screen.findByText('Sent for review. You will be notified of the result.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
  // Documents may still be added while waiting, but not removed.
  expect(screen.getByRole('button', { name: 'Upload document' })).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
});

it.each([
  [{ prc_license_number: ['Add your PRC licence number first.'] }, 'Add your PRC licence number first.'],
  [{ credentials: ['Upload your PRC ID. It must finish its security check before you submit.'] }, 'Upload your PRC ID. It must finish its security check before you submit.'],
  [{ credentials: ['Wait until every document has finished its security check.'] }, 'Wait until every document has finished its security check.'],
])('explains a refused submit', async (errors, text) => {
  jest.mocked(submitForReview).mockRejectedValue(refusal(422, 'VALIDATION_FAILED', 'x', errors));
  await renderScreen();
  await tap(await screen.findByRole('button', { name: 'Submit for review' }).then(() => 'Submit for review'));
  expect(await screen.findByText(text)).toBeTruthy();
});

it('a submit without an answer asks the server before anything else', async () => {
  jest.mocked(submitForReview).mockRejectedValue(noAnswer());
  jest.mocked(fetchMyDoctorProfile).mockResolvedValueOnce(profile()).mockRejectedValueOnce(noAnswer()).mockResolvedValue(profile({ onboarding_status: 'DOCUMENTS_SUBMITTED' }));
  await renderScreen();
  await screen.findByRole('button', { name: 'Submit for review' });
  await tap('Submit for review');
  expect(await screen.findByText(/We got no answer/)).toBeTruthy();
  await tap('Submit for review');
  expect(await screen.findByText('Sent for review. You will be notified of the result.')).toBeTruthy();
  expect(submitForReview).toHaveBeenCalledTimes(1);
});

it('a 409 on submit that finds it already submitted is a success', async () => {
  jest.mocked(submitForReview).mockRejectedValue(refusal(409, 'INVALID_STATE_TRANSITION', 'A doctor profile cannot move from X to Y.'));
  jest.mocked(fetchMyDoctorProfile).mockResolvedValueOnce(profile()).mockResolvedValue(profile({ onboarding_status: 'UNDER_REVIEW' }));
  await renderScreen();
  await screen.findByRole('button', { name: 'Submit for review' });
  await tap('Submit for review');
  expect(await screen.findByText('Sent for review. You will be notified of the result.')).toBeTruthy();
});

it('a rejected profile shows the reason and can submit again', async () => {
  jest.mocked(fetchMyDoctorProfile).mockResolvedValue(profile({ onboarding_status: 'REJECTED', verification_history: [{ from_status: 'UNDER_REVIEW', to_status: 'REJECTED', reason: 'Photo unreadable.', occurred_at: '2026-12-20T00:00:00Z' }] }));
  await renderScreen();
  expect(await screen.findByText('Changes needed: Photo unreadable.')).toBeTruthy();
  expect(screen.getByRole('button', { name: 'Submit for review' })).toBeTruthy();
});

it.each(['UNDER_REVIEW', 'VERIFIED', 'ACTIVE'])('%s: the list is read only', async (status) => {
  jest.mocked(fetchMyDoctorProfile).mockResolvedValue(profile({ onboarding_status: status }));
  jest.mocked(fetchCredentials).mockResolvedValue([doc('a')]);
  await renderScreen();
  await screen.findByText('a.pdf');
  expect(screen.queryByRole('button', { name: 'Upload document' })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
  expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
});

it('offline: says so and takes no action', async () => {
  mockOffline.current = true;
  jest.mocked(fetchCredentials).mockResolvedValue([doc('a')]);
  await renderScreen();
  expect(await screen.findByText('You are offline. Connect to make changes.')).toBeTruthy();
  for (const name of ['Upload document', 'Submit for review', 'Choose a file', 'Choose a photo']) expect(screen.getByRole('button', { name })).toBeDisabled();
});

it('leaving the screen deletes the chosen copy', async () => {
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  await cleanup();
  expect(clearPickedFiles).toHaveBeenCalled();
});

it.each([
  ['the screen is gone', async () => { await cleanup(); }],
  ['somebody else is signed in', async () => { (session as { epoch: number }).epoch = 2; }],
])('a file that arrives from the picker after %s is deleted, not kept', async (_, happens) => {
  let arrive!: (v: { file: typeof file }) => void;
  jest.mocked(pickDocument).mockReturnValue(new Promise((resolve) => (arrive = resolve)));
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await tap('Choose a file');
  await happens();
  await act(async () => arrive({ file }));
  expect(discardPicked).toHaveBeenCalledWith(file);
  (session as { epoch: number }).epoch = 1;
});

const browser = () => (jest.requireMock('expo-web-browser') as { openBrowserAsync: jest.Mock }).openBrowserAsync;
const openA = async () => {
  jest.mocked(fetchCredentials).mockResolvedValue([doc('a')]);
  jest.mocked(fetchDownloadUrl).mockResolvedValue({ url: 'https://api.example.test/f', expires_at: 'x' });
  await renderScreen();
  await screen.findByText('a.pdf');
  await tap('Open PRC ID, a.pdf');
};
const on = async (os: 'ios' | 'android' | 'web', run: () => Promise<void>) => {
  const real = Platform.OS;
  Platform.OS = os;
  try {
    await run();
  } finally {
    await cleanup();
    Platform.OS = real;
  }
};

it('a file the phone cannot open says so, without talking about the connection or the browser’s tabs', async () => {
  browser().mockRejectedValueOnce(new Error('no browser'));
  await openA();
  expect(await screen.findByText('We could not open the file. Try again.')).toBeTruthy();
});

it('web: a blocked pop-up cannot be noticed, so the way out is always said', async () => {
  await on('web', async () => {
    browser().mockResolvedValueOnce({ type: 'opened' });
    await openA();
    expect(await screen.findByText('If nothing opened, allow pop-ups for this site and press “Open” again.')).toBeTruthy();
  });
});

it('says by the button that the browser may keep a copy', async () => {
  jest.mocked(fetchCredentials).mockResolvedValue([doc('a'), doc('b', { downloadable: false })]);
  await renderScreen();
  await screen.findByText('a.pdf');
  expect(screen.getAllByText('Opens in your browser, which may save a copy on this device.')).toHaveLength(1);
});

/* What can be done about a bad or a tenth document depends on the profile state. */
const troubled = [
  doc('bad', { scan_status: 'QUARANTINED', downloadable: false }),
  doc('failed', { scan_status: 'SCAN_FAILED', downloadable: false }),
  ...Array.from({ length: 8 }, (_, i) => doc(`d${i}`)),
];

it('waiting for a reviewer: no text asks to remove anything', async () => {
  jest.mocked(fetchMyDoctorProfile).mockResolvedValue(profile({ onboarding_status: 'DOCUMENTS_SUBMITTED' }));
  jest.mocked(fetchCredentials).mockResolvedValue(troubled);
  await renderScreen();
  await screen.findByText('bad.pdf');
  expect(screen.queryByText(/Remove/)).toBeNull();
  expect(screen.getByText('Security check: refused, malware was found. The file was deleted. Send a clean copy. This entry stays until the review is finished.')).toBeTruthy();
  expect(screen.getByText('Security check: could not be completed. Send the file again. This entry stays until the review is finished.')).toBeTruthy();
  expect(screen.getByText('You can keep up to 10 documents. You cannot add more until the review is finished.')).toBeTruthy();
});

it('while changes are open, a full list says to remove one', async () => {
  jest.mocked(fetchCredentials).mockResolvedValue(troubled);
  await renderScreen();
  expect(await screen.findByText('You can keep up to 10 documents. Remove one first.')).toBeTruthy();
  expect(screen.getByText('Security check: refused, malware was found. The file was deleted. Remove this entry and send a clean copy.')).toBeTruthy();
});

it('read only: the security result is given without advice that cannot be followed', async () => {
  jest.mocked(fetchMyDoctorProfile).mockResolvedValue(profile({ onboarding_status: 'UNDER_REVIEW' }));
  jest.mocked(fetchCredentials).mockResolvedValue(troubled.slice(0, 2));
  await renderScreen();
  expect(await screen.findByText('Security check: refused, malware was found. The file was deleted.')).toBeTruthy();
  expect(screen.getByText('Security check: could not be completed.')).toBeTruthy();
});

/* iOS has no live region: results are spoken, and shown by the document they are about. */
const spoken = () => jest.spyOn(AccessibilityInfo, 'announceForAccessibility').mockImplementation(() => undefined);

it('iPhone: speaks the chosen file, an upload that worked and one that was refused', async () => {
  const say = spoken();
  jest.mocked(uploadCredential).mockRejectedValueOnce(refusal(422, 'VALIDATION_FAILED', 'x', { file: ['Upload a PDF, JPEG or PNG file.'] })).mockResolvedValue(doc('n'));
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  expect(say).toHaveBeenCalledWith('Chosen: prc.pdf');
  await tap('Upload document');
  await screen.findByText('Upload a PDF, JPEG or PNG file.');
  expect(say).toHaveBeenCalledWith('Upload a PDF, JPEG or PNG file.');
  await tap('Upload document');
  await screen.findByText('Uploaded. It is now being checked for malware.');
  expect(say).toHaveBeenCalledWith('Uploaded. It is now being checked for malware.');
});

it('iPhone: speaks why a picked file was refused, and the result of a submit', async () => {
  const say = spoken();
  jest.mocked(pickDocument).mockResolvedValue({ problem: 'This file is empty. Choose another one.' });
  jest.mocked(submitForReview).mockResolvedValue(profile({ onboarding_status: 'DOCUMENTS_SUBMITTED' }));
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await tap('Choose a file');
  expect(say).toHaveBeenCalledWith('This file is empty. Choose another one.');
  await tap('Submit for review');
  await screen.findByText('Sent for review. You will be notified of the result.');
  expect(say).toHaveBeenCalledWith('Sent for review. You will be notified of the result.');
});

it('a result about one document is spoken and shown by that document', async () => {
  const say = spoken();
  jest.mocked(fetchCredentials).mockResolvedValue([doc('a'), doc('b')]);
  jest.mocked(fetchDownloadUrl).mockRejectedValue(refusal(404, 'NOT_FOUND', 'x'));
  jest.mocked(removeCredential).mockRejectedValue(noAnswer());
  await renderScreen();
  await screen.findByText('b.pdf');
  await tap('Open PRC ID, b.pdf');
  await waitFor(() => expect(within(screen.getByTestId('document-b')).getByText('That document is no longer in your list.')).toBeTruthy());
  expect(say).toHaveBeenCalledWith('That document is no longer in your list.');
  await tap('Remove PRC ID, a.pdf');
  await tap('Yes, remove it');
  await waitFor(() => expect(within(screen.getByTestId('document-a')).getByText('We got no answer and the document is still in the list. Try again.')).toBeTruthy());
  expect(say).toHaveBeenCalledWith('We got no answer and the document is still in the list. Try again.');
});

it('a removal that worked is said where the document was', async () => {
  const say = spoken();
  jest.mocked(fetchCredentials).mockResolvedValueOnce([doc('a'), doc('b'), doc('c')]).mockResolvedValue([doc('a'), doc('c')]);
  jest.mocked(removeCredential).mockResolvedValue(undefined);
  await renderScreen();
  await screen.findByText('b.pdf');
  await tap('Remove PRC ID, b.pdf');
  await tap('Yes, remove it');
  await screen.findByText('The document was removed.');
  expect(say).toHaveBeenCalledWith('The document was removed.');
  const order = JSON.stringify(screen.toJSON());
  expect(order.indexOf('a.pdf')).toBeLessThan(order.indexOf('The document was removed.'));
  expect(order.indexOf('The document was removed.')).toBeLessThan(order.indexOf('c.pdf'));
});

/* The answer's body arrives after sign-out: nothing of it may be stored (review m-3). */
const held = <T,>() => {
  let release!: (value: T) => void;
  const promise = new Promise<T>((resolve) => (release = resolve));
  return { promise, release };
};
const signOutNow = async () => {
  (session as { epoch: number }).epoch = 2;
  await cleanup();
  client.clear();
};
const nothingStored = () => {
  expect(client.getQueryData(['doctor-credentials'])).toBeUndefined();
  expect(client.getQueryData(['doctor-profile'])).toBeUndefined();
  (session as { epoch: number }).epoch = 1;
};

it('m-3: the list read before a resend is not stored after sign-out', async () => {
  const list = held<Credential[]>();
  jest.mocked(uploadCredential).mockRejectedValue(noAnswer());
  jest.mocked(fetchCredentials).mockResolvedValueOnce([]).mockRejectedValueOnce(noAnswer()).mockReturnValue(list.promise);
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  await tap('Upload document');
  await screen.findByText(/We got no answer/);
  await tap('Upload document');
  await signOutNow();
  await act(async () => list.release([doc('n')]));
  nothingStored();
});

it('m-3: the list read after a removal without an answer is not stored after sign-out', async () => {
  const list = held<Credential[]>();
  jest.mocked(fetchCredentials).mockResolvedValueOnce([doc('a')]).mockReturnValue(list.promise);
  jest.mocked(removeCredential).mockRejectedValue(noAnswer());
  await renderScreen();
  await screen.findByText('a.pdf');
  await tap('Remove PRC ID, a.pdf');
  await tap('Yes, remove it');
  await signOutNow();
  await act(async () => list.release([]));
  nothingStored();
});

it('m-3: the profile read after a refused submit is not stored after sign-out', async () => {
  const read = held<ReturnType<typeof profile>>();
  jest.mocked(submitForReview).mockRejectedValue(refusal(422, 'VALIDATION_FAILED', 'x'));
  jest.mocked(fetchMyDoctorProfile).mockResolvedValueOnce(profile()).mockReturnValue(read.promise);
  await renderScreen();
  await screen.findByRole('button', { name: 'Submit for review' });
  await tap('Submit for review');
  await signOutNow();
  await act(async () => read.release(profile()));
  nothingStored();
});

it('m-3: the submit’s own answer is not stored after sign-out', async () => {
  const answer = held<ReturnType<typeof profile>>();
  jest.mocked(submitForReview).mockReturnValue(answer.promise);
  await renderScreen();
  await screen.findByRole('button', { name: 'Submit for review' });
  await tap('Submit for review');
  await signOutNow();
  await act(async () => answer.release(profile({ onboarding_status: 'DOCUMENTS_SUBMITTED' })));
  nothingStored();
});

/* The profile moved on elsewhere: the old buttons go without leaving the screen. */
it.each(['remove', 'add'])('a 409 on %s reads the profile again', async (what) => {
  const locked = refusal(409, 'INVALID_STATE_TRANSITION', 'Documents cannot be changed while your profile is under review or after it was verified.');
  jest.mocked(fetchMyDoctorProfile).mockResolvedValueOnce(profile()).mockResolvedValue(profile({ onboarding_status: 'UNDER_REVIEW' }));
  jest.mocked(fetchCredentials).mockResolvedValue([doc('a')]);
  jest.mocked(removeCredential).mockRejectedValue(locked);
  jest.mocked(uploadCredential).mockRejectedValue(locked);
  await renderScreen();
  await screen.findByText('a.pdf');
  if (what === 'remove') {
    await tap('Remove PRC ID, a.pdf');
    await tap('Yes, remove it');
  } else {
    await choose();
    await tap('Upload document');
  }
  expect(await screen.findByText('Your profile is under review or already verified, so documents cannot be changed.')).toBeTruthy();
  expect(screen.queryByRole('button', { name: /^Remove / })).toBeNull();
  expect(screen.queryByRole('button', { name: 'Submit for review' })).toBeNull();
});

it('an upload that is given up keeps the file, and the list is read before it is sent again', async () => {
  jest.mocked(uploadCredential).mockRejectedValueOnce(Object.assign(new Error('The operation was aborted.'), { name: 'AbortError' }));
  jest.mocked(fetchCredentials).mockResolvedValueOnce([]).mockResolvedValue([doc('n')]);
  await renderScreen();
  await screen.findByText('You have not sent any document yet.');
  await choose();
  await tap('Upload document');
  expect(await screen.findByText(/We got no answer/)).toBeTruthy();
  expect(discardPicked).not.toHaveBeenCalled();
  expect(screen.getByText('Chosen: prc.pdf')).toBeTruthy();
  await tap('Upload document');
  expect(await screen.findByText('Your earlier try arrived. The document is in the list.')).toBeTruthy();
  expect(uploadCredential).toHaveBeenCalledTimes(1);
});

describe('dates, by the Manila calendar on screen and the server’s (UTC) rule for a new file', () => {
  // 02:00 on 2030-05-11 in Manila, still 2030-05-10 in UTC.
  beforeEach(() => jest.useFakeTimers({ now: new Date('2030-05-10T18:00:00Z'), advanceTimers: true }));
  afterEach(() => jest.useRealTimers());

  it('a document that runs out today does not read as expired', async () => {
    jest.mocked(fetchCredentials).mockResolvedValue([doc('a', { expires_on: '2030-05-11' }), doc('b', { expires_on: '2030-05-10' })]);
    await renderScreen();
    await screen.findByText('a.pdf');
    expect(screen.getByText('Expires today')).toBeTruthy();
    expect(screen.getAllByText(/Expired on/)).toHaveLength(1);
  });

  it('sends the date the server accepts and stops the one it refuses', async () => {
    jest.mocked(uploadCredential).mockResolvedValue(doc('n'));
    await renderScreen();
    await screen.findByText('You have not sent any document yet.');
    await choose();
    await act(async () => { fireEvent.changeText(screen.getByLabelText('Expiry date (optional)'), '2030-05-10'); });
    await tap('Upload document');
    expect(screen.getByText('This document has already expired.')).toBeTruthy();
    await act(async () => { fireEvent.changeText(screen.getByLabelText('Expiry date (optional)'), '2030-05-11'); });
    await tap('Upload document');
    await waitFor(() => expect(uploadCredential).toHaveBeenCalledWith('PRC_ID', file, '2030-05-11', 1));
  });
});
