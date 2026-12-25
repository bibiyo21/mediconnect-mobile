/** Choosing a licence document on a phone: type and size checks, and no copy left behind. Synthetic data only. */
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { clearPickedFiles, discardPicked, formPart, MAX_BYTES, pickDocument, pickPhoto, type PickedFile } from '../files';

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn(), UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' } }));
const mockDisk = new Map<string, number>();
jest.mock('expo-file-system', () => ({
  Paths: { cache: 'file:///cache' },
  File: class {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    get exists() { return mockDisk.has(this.uri); }
    get size() { return mockDisk.get(this.uri) ?? 0; }
    delete() { mockDisk.delete(this.uri); }
    bytes() { return Promise.resolve(new Uint8Array(mockDisk.get(this.uri) ?? 0)); }
  },
  Directory: class {
    uri: string;
    constructor(base: string, name: string) { this.uri = `${base}/${name}`; }
    get exists() { return [...mockDisk.keys()].some((k) => k.startsWith(`${this.uri}/`)); }
    delete() { for (const k of [...mockDisk.keys()]) if (k.startsWith(`${this.uri}/`)) mockDisk.delete(k); }
  },
}));

const document = (uri: string, name: string, mimeType: string | undefined, size: number) => {
  mockDisk.set(uri, size);
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValue({ canceled: false, assets: [{ uri, name, mimeType, size, lastModified: 0 }] });
};
const photo = (uri: string, mimeType: string, size: number) => {
  mockDisk.set(uri, size);
  jest.mocked(ImagePicker.launchImageLibraryAsync).mockResolvedValue({ canceled: false, assets: [{ uri, mimeType, width: 1, height: 1, fileName: 'Juan Dela Cruz ID.HEIC', fileSize: 999_999_999 }] });
};
const picked = async (result: ReturnType<typeof pickDocument>) => (await result) as { file: PickedFile };

beforeEach(() => {
  clearPickedFiles();
  mockDisk.clear();
  jest.clearAllMocks();
});

it('takes a PDF, with a name the upload can carry unchanged', async () => {
  document('file:///cache/DocumentPicker/1.pdf', 'PRC ID (scan) ñ.PDF', 'application/pdf', 1000);
  const { file } = await picked(pickDocument());
  expect(file).toMatchObject({ name: 'PRC_ID_scan_.pdf', type: 'application/pdf', size: 1000 });
});

it('knows the type by name when the phone does not say, and by type when the name does not', async () => {
  document('file:///cache/DocumentPicker/2.jpg', 'board.JPEG', undefined, 10);
  expect((await picked(pickDocument())).file).toMatchObject({ name: 'board.jpg', type: 'image/jpeg' });
  document('file:///cache/DocumentPicker/3', 'diploma', 'image/png', 10);
  expect((await picked(pickDocument())).file).toMatchObject({ name: 'diploma.png', type: 'image/png' });
});

it.each([
  ['wrong type', 'notes.docx', 'application/msword', 10, 'Choose a PDF, JPEG or PNG file.'],
  ['too large', 'scan.pdf', 'application/pdf', MAX_BYTES + 1, 'This file is too large. The limit is 10 MB.'],
  ['empty', 'scan.pdf', 'application/pdf', 0, 'This file is empty. Choose another one.'],
])('refuses a %s file and deletes its copy', async (_, name, mime, size, problem) => {
  document('file:///cache/DocumentPicker/4', name, mime, size);
  expect(await pickDocument()).toEqual({ problem });
  expect(mockDisk.size).toBe(0);
});

it('accepts a file of exactly the limit', async () => {
  document('file:///cache/DocumentPicker/5.pdf', 'a.pdf', 'application/pdf', MAX_BYTES);
  expect((await picked(pickDocument())).file.size).toBe(MAX_BYTES);
});

it('answers null when the picker is closed, and says so when it cannot open', async () => {
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValue({ canceled: true, assets: null });
  expect(await pickDocument()).toBeNull();
  jest.mocked(DocumentPicker.getDocumentAsync).mockRejectedValue(new Error('boom /Users/secret.pdf'));
  expect(await pickDocument()).toEqual({ problem: 'We could not open that file. Try again, or choose another one.' });
});

it('a photo is re-encoded, goes by the converted file and never by its library name', async () => {
  photo('file:///cache/ImagePicker/6.jpeg', 'image/heic', 500);
  const { file } = await picked(pickPhoto());
  expect(file).toMatchObject({ name: 'photo.jpg', type: 'image/jpeg', size: 500 });
  expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ['images'], quality: 0.8, preferredAssetRepresentationMode: 'compatible', exif: false }));
});

it('refuses a photo that stays in another format', async () => {
  photo('file:///cache/ImagePicker/7.webp', 'image/webp', 500);
  expect(await pickPhoto()).toEqual({ problem: 'Choose a PDF, JPEG or PNG file.' });
  expect(mockDisk.size).toBe(0);
});

it('the upload part carries the name, the type and the bytes of the file', async () => {
  document('file:///cache/DocumentPicker/8.pdf', 'a.pdf', 'application/pdf', 3);
  const part = formPart((await picked(pickDocument())).file) as unknown as { name: string; type: string; bytes: () => Promise<Uint8Array> };
  expect(part).toMatchObject({ name: 'a.pdf', type: 'application/pdf' });
  expect((await part.bytes()).length).toBe(3);
});

it('discarding deletes the copy; clearing removes every copy, the ones of an earlier run too', async () => {
  // iOS keeps the picked file outside the two cache folders.
  document('file:///tmp/app-Inbox/Ana Santos.pdf', 'Ana Santos.pdf', 'application/pdf', 3);
  await pickDocument();
  mockDisk.set('file:///cache/DocumentPicker/left-over.pdf', 1);
  mockDisk.set('file:///cache/ImagePicker/left-over.jpeg', 1);
  clearPickedFiles();
  expect(mockDisk.size).toBe(0);

  document('file:///cache/DocumentPicker/9.pdf', 'a.pdf', 'application/pdf', 3);
  const { file } = await picked(pickDocument());
  discardPicked(file);
  expect(mockDisk.size).toBe(0);
});
