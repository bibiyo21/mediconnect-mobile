/** Choosing a licence document on a phone: type and size checks, and no copy left behind. Synthetic data only. */
import * as DocumentPicker from 'expo-document-picker';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';
import { clearPickedFiles, discardPicked, formPart, MAX_BYTES, pickDocument, pickPhoto, type PickedFile } from '../files';

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn(), UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' } }));
const mockDisk = new Map<string, number>();
// The app's own container, laid out as iOS does it; the path arithmetic is expo-file-system's own.
jest.mock('expo-file-system', () => {
  const { PathUtilities } = jest.requireActual('../../../../node_modules/expo-file-system/src/pathUtilities');
  const slash = (uri: string) => (uri.endsWith('/') ? uri : `${uri}/`);
  class File {
    uri: string;
    constructor(uri: string) { this.uri = uri; }
    get exists() { return mockDisk.has(this.uri); }
    get size() { return mockDisk.get(this.uri) ?? 0; }
    delete() { mockDisk.delete(this.uri); }
    bytes() { return Promise.resolve(new Uint8Array(mockDisk.get(this.uri) ?? 0)); }
  }
  class Directory {
    uri: string;
    constructor(...parts: (string | { uri: string })[]) { this.uri = slash(PathUtilities.join(...parts)); }
    get name() { return PathUtilities.basename(this.uri); }
    get parentDirectory() { return new Directory(this.uri, '..'); }
    get exists() { return [...mockDisk.keys()].some((k) => k.startsWith(this.uri)); }
    list() {
      if (!this.exists) throw new Error('no such folder');
      const children = new Map<string, File | Directory>();
      for (const k of mockDisk.keys()) {
        if (!k.startsWith(this.uri)) continue;
        const [name, ...below] = k.slice(this.uri.length).split('/');
        children.set(name, below.length ? new Directory(this.uri + name) : new File(this.uri + name));
      }
      return [...children.values()];
    }
    delete() { for (const k of [...mockDisk.keys()]) if (k.startsWith(this.uri)) mockDisk.delete(k); }
  }
  return { File, Directory, Paths: { get cache() { return new Directory('file:///app/Library/Caches'); } } };
});

const CACHE = 'file:///app/Library/Caches';
const INBOX = 'file:///app/tmp/ph.mediconnect.app-Inbox';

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
  document(`${CACHE}/DocumentPicker/1.pdf`, 'PRC ID (scan) ñ.PDF', 'application/pdf', 1000);
  const { file } = await picked(pickDocument());
  expect(file).toMatchObject({ name: 'PRC_ID_scan_.pdf', type: 'application/pdf', size: 1000 });
});

it('knows the type by name when the phone does not say, and by type when the name does not', async () => {
  document(`${CACHE}/DocumentPicker/2.jpg`, 'board.JPEG', undefined, 10);
  expect((await picked(pickDocument())).file).toMatchObject({ name: 'board.jpg', type: 'image/jpeg' });
  document(`${CACHE}/DocumentPicker/3`, 'diploma', 'image/png', 10);
  expect((await picked(pickDocument())).file).toMatchObject({ name: 'diploma.png', type: 'image/png' });
});

it.each([
  ['wrong type', 'notes.docx', 'application/msword', 10, 'Choose a PDF, JPEG or PNG file.'],
  ['too large', 'scan.pdf', 'application/pdf', MAX_BYTES + 1, 'This file is too large. The limit is 10 MB.'],
  ['empty', 'scan.pdf', 'application/pdf', 0, 'This file is empty. Choose another one.'],
])('refuses a %s file and deletes its copy', async (_, name, mime, size, problem) => {
  document(`${CACHE}/DocumentPicker/4`, name, mime, size);
  expect(await pickDocument()).toEqual({ problem });
  expect(mockDisk.size).toBe(0);
});

it('accepts a file of exactly the limit', async () => {
  document(`${CACHE}/DocumentPicker/5.pdf`, 'a.pdf', 'application/pdf', MAX_BYTES);
  expect((await picked(pickDocument())).file.size).toBe(MAX_BYTES);
});

it('answers null when the picker is closed, and says so when it cannot open', async () => {
  jest.mocked(DocumentPicker.getDocumentAsync).mockResolvedValue({ canceled: true, assets: null });
  expect(await pickDocument()).toBeNull();
  jest.mocked(DocumentPicker.getDocumentAsync).mockRejectedValue(new Error('boom /Users/secret.pdf'));
  expect(await pickDocument()).toEqual({ problem: 'We could not open that file. Try again, or choose another one.' });
});

it('a photo is re-encoded, goes by the converted file and never by its library name', async () => {
  photo(`${CACHE}/ImagePicker/6.jpeg`, 'image/heic', 500);
  const { file } = await picked(pickPhoto());
  expect(file).toMatchObject({ name: 'photo.jpg', type: 'image/jpeg', size: 500 });
  expect(ImagePicker.launchImageLibraryAsync).toHaveBeenCalledWith(expect.objectContaining({ mediaTypes: ['images'], quality: 0.8, preferredAssetRepresentationMode: 'compatible', exif: false }));
});

it('refuses a photo that stays in another format', async () => {
  photo(`${CACHE}/ImagePicker/7.webp`, 'image/webp', 500);
  expect(await pickPhoto()).toEqual({ problem: 'Choose a PDF, JPEG or PNG file.' });
  expect(mockDisk.size).toBe(0);
});

it('the upload part carries the name, the type and the bytes of the file', async () => {
  document(`${CACHE}/DocumentPicker/8.pdf`, 'a.pdf', 'application/pdf', 3);
  const part = formPart((await picked(pickDocument())).file) as unknown as { name: string; type: string; bytes: () => Promise<Uint8Array> };
  expect(part).toMatchObject({ name: 'a.pdf', type: 'application/pdf' });
  expect((await part.bytes()).length).toBe(3);
});

it('discarding deletes the copy; clearing removes every copy, the ones an earlier run left in the cache too', async () => {
  // iOS keeps the picked file outside the two cache folders.
  document(`${INBOX}/Ana Santos.pdf`, 'Ana Santos.pdf', 'application/pdf', 3);
  await pickDocument();
  mockDisk.set(`${CACHE}/DocumentPicker/left-over.pdf`, 1);
  mockDisk.set(`${CACHE}/ImagePicker/left-over.jpeg`, 1);
  clearPickedFiles();
  expect(mockDisk.size).toBe(0);

  document(`${CACHE}/DocumentPicker/9.pdf`, 'a.pdf', 'application/pdf', 3);
  const { file } = await picked(pickDocument());
  discardPicked(file);
  expect(mockDisk.size).toBe(0);
});

/** A new run: the module is read again, so it remembers none of the copies handed out before. */
const nextRun = () => {
  let fresh!: typeof import('../files');
  jest.isolateModules(() => { fresh = jest.requireActual<typeof import('../files')>('../files'); });
  return fresh;
};

it('iPhone: a copy left in the Inbox folder by a run that was closed or crashed goes at the next start', async () => {
  document(`${INBOX}/Juan PRC.pdf`, 'Juan PRC.pdf', 'application/pdf', 3);
  await pickDocument();
  nextRun().clearPickedFiles();
  expect([...mockDisk.keys()]).toEqual([]);
});

const NOT_OURS = [
  'file:///app/tmp/upload.tmp',
  'file:///app/tmp/other/keep.bin',
  'file:///app/tmp/Inbox-notes/keep.txt',
  'file:///app/tmp/a-file-Inbox',
  'file:///app/tmp/deeper/x-Inbox/keep.pdf',
  'file:///app/Documents/x-Inbox/keep.pdf',
  'file:///app/Library/x-Inbox/keep.pdf',
  'file:///other-app/tmp/x-Inbox/keep.pdf',
  `${CACHE}/images/keep.png`,
];

it('deletes only the Inbox folders directly in the app’s own tmp, and nothing else', () => {
  NOT_OURS.forEach((uri) => mockDisk.set(uri, 1));
  mockDisk.set(`${INBOX}/Juan PRC.pdf`, 1);
  mockDisk.set('file:///app/tmp/second-Inbox/nested/b.pdf', 1);
  nextRun().clearPickedFiles();
  expect([...mockDisk.keys()].sort()).toEqual([...NOT_OURS].sort());
});

it('Android: the temporary folder is not touched', () => {
  const os = Platform.OS;
  Platform.OS = 'android';
  try {
    mockDisk.set(`${INBOX}/x.pdf`, 1);
    clearPickedFiles();
    expect(mockDisk.size).toBe(1);
  } finally {
    Platform.OS = os;
  }
});

it('clearing never throws, whatever the file system answers', () => {
  const { Directory } = jest.requireMock('expo-file-system') as { Directory: { prototype: { list: () => unknown; delete: () => void } } };
  // No tmp folder at all.
  expect(() => clearPickedFiles()).not.toThrow();
  mockDisk.set(`${INBOX}/a.pdf`, 1);
  mockDisk.set('file:///app/tmp/two-Inbox/b.pdf', 1);
  const list = jest.spyOn(Directory.prototype, 'list').mockImplementation(() => { throw new Error('denied'); });
  expect(() => clearPickedFiles()).not.toThrow();
  list.mockRestore();
  // One folder that cannot be deleted does not keep the others.
  const remove = jest.spyOn(Directory.prototype, 'delete').mockImplementationOnce(() => { throw new Error('busy'); });
  expect(() => clearPickedFiles()).not.toThrow();
  expect(mockDisk.size).toBe(1);
  remove.mockRestore();
});
