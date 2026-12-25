/** The four calls of the licence documents screen. Synthetic data only. */
import { api, prepareWrites, session } from '@/lib/api';
import * as config from '@/lib/config';
import { fetchDownloadUrl, removeCredential, submitForReview, uploadCredential } from '../api';
import { answered } from '../../../../testing/contract';
import type { Data } from '../../../../testing/contract';

jest.mock('expo-file-system', () => ({ Paths: { cache: 'file:///cache' }, File: class { bytes() { return Promise.resolve(new Uint8Array()); } }, Directory: class {} }));
jest.mock('expo-document-picker', () => ({}));
jest.mock('expo-image-picker', () => ({}));
jest.mock('@/lib/api', () => ({ api: { GET: jest.fn(), POST: jest.fn(), DELETE: jest.fn() }, prepareWrites: jest.fn(), session: { epoch: 1 } }));

const file = { uri: 'file:///cache/DocumentPicker/1.pdf', name: 'a.pdf', type: 'application/pdf' as const, size: 3 };

// What React Native's FormData keeps (Node's would turn a phone's file part into a string).
const real = globalThis.FormData;
beforeAll(() => {
  globalThis.FormData = class {
    _parts: [string, unknown][] = [];
    append(k: string, v: unknown) { this._parts.push([k, v]); }
  } as unknown as typeof FormData;
});
afterAll(() => { globalThis.FormData = real; });

beforeEach(() => {
  jest.clearAllMocks();
  (session as { epoch: number }).epoch = 1;
  jest.mocked(api.POST).mockResolvedValue(answered<Data<'/doctors/me/credentials', 'post'>>({ id: 'c1', credential_type: 'PRC_ID', status: 'SUBMITTED', uploaded_at: '2026-12-22T01:00:00Z', expires_on: null, original_filename: 'a.pdf', review_note: null, mime_type: 'application/pdf', size_bytes: 3, scan_status: 'PENDING_SCAN', downloadable: false }));
});

it('sends the type, the file and the expiry as multipart form data', async () => {
  await uploadCredential('PRC_ID', file, '2030-01-31', 1);
  const [path, options] = jest.mocked(api.POST).mock.calls[0] as unknown as [string, { bodySerializer: () => FormData }];
  expect(path).toBe('/doctors/me/credentials');
  expect(prepareWrites).toHaveBeenCalled();
  const form = options.bodySerializer() as unknown as { _parts: [string, unknown][] };
  expect(form._parts.map(([k]) => k)).toEqual(['credential_type', 'file', 'expires_on']);
  expect(form._parts[0][1]).toBe('PRC_ID');
  expect(form._parts[1][1]).toMatchObject({ name: 'a.pdf', type: 'application/pdf' });
});

it('gives a large file more time, so a slow line is not cut every time (verify-phone20 V-4)', async () => {
  const limit = jest.spyOn(config, 'timeoutSignal');
  await uploadCredential('PRC_ID', { ...file, size: 10 * 1024 * 1024 }, '', 1);
  await uploadCredential('PRC_ID', file, '', 1);
  expect(limit.mock.calls).toEqual([[419_431], [120_000]]);
  limit.mockRestore();
});

it('leaves the expiry out when there is none', async () => {
  await uploadCredential('DIPLOMA', file, '', 1);
  const options = jest.mocked(api.POST).mock.calls[0][1] as unknown as { bodySerializer: () => { _parts: [string, unknown][] } };
  expect(options.bodySerializer()._parts.map(([k]) => k)).toEqual(['credential_type', 'file']);
});

it('sends nothing once somebody else is signed in', async () => {
  jest.mocked(prepareWrites).mockImplementationOnce(async () => { (session as { epoch: number }).epoch = 2; });
  await expect(uploadCredential('PRC_ID', file, '', 1)).rejects.toMatchObject({ code: 'SIGN_IN_CHANGED' });
  expect(api.POST).not.toHaveBeenCalled();
});

it('removes, submits and asks for a download link', async () => {
  jest.mocked(api.DELETE).mockResolvedValue(answered<Data<'/doctors/me/credentials/{credentialId}', 'delete'>>({}));
  jest.mocked(api.GET).mockResolvedValue(answered<Data<'/doctors/me/credentials/{credentialId}/download-url'>>({ url: 'https://api.example.test/f', expires_at: 'x' }));
  await removeCredential('c1');
  await submitForReview();
  expect(await fetchDownloadUrl('c1')).toMatchObject({ url: 'https://api.example.test/f' });
  expect(api.DELETE).toHaveBeenCalledWith('/doctors/me/credentials/{credentialId}', { params: { path: { credentialId: 'c1' } } });
  expect(api.POST).toHaveBeenCalledWith('/doctors/me/submit-for-review');
});
