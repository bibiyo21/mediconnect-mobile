/**
 * Choosing a licence document. The pickers leave a copy in the app's own storage: every copy is deleted
 * after the upload, when the screen is left, at sign-out and, if the app was closed or crashed first, at
 * the next start. The files are personal data: nothing here is logged, and no error carries a name or a path.
 */
import * as DocumentPicker from 'expo-document-picker';
import { Directory, File, Paths } from 'expo-file-system';
import * as ImagePicker from 'expo-image-picker';
import { Platform } from 'react-native';

/** The server's default limit (config mediconnect.credentials.max_kilobytes); the server still decides. */
export const MAX_BYTES = 10 * 1024 * 1024;

type Mime = 'application/pdf' | 'image/jpeg' | 'image/png';

export interface PickedFile {
  uri: string;
  /** Plain ASCII with the right extension: what the server receives. */
  name: string;
  type: Mime;
  size: number;
  /** Web build: the browser's own file. */
  web?: Blob;
}

export type Picked = { file: PickedFile } | { problem: string } | null;

const EXTENSIONS: Record<Mime, string> = { 'application/pdf': 'pdf', 'image/jpeg': 'jpg', 'image/png': 'png' };
const BY_EXTENSION: Record<string, Mime> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };

const WRONG_TYPE = 'Choose a PDF, JPEG or PNG file.';
const TOO_LARGE = 'This file is too large. The limit is 10 MB.';
const EMPTY = 'This file is empty. Choose another one.';
const NOT_OPENED = 'We could not open that file. Try again, or choose another one.';

/** Where the two pickers put their copies on a phone. */
const CACHE_FOLDERS = ['DocumentPicker', 'ImagePicker'];
/** Copies handed out in this run: iOS keeps a picked file outside the cache folders (see `inboxFolders`). */
const copies = new Set<string>();

const extensionOf = (name: string) => (name.includes('.') ? name.slice(name.lastIndexOf('.') + 1).toLowerCase() : '');

/** The multipart upload encodes anything else (spaces, accents), and the server would keep it that way. */
function safeName(name: string, type: Mime): string {
  const dot = name.lastIndexOf('.');
  const base = (dot > 0 ? name.slice(0, dot) : name).replace(/[^A-Za-z0-9-]+/g, '_').slice(0, 80);
  return `${/[A-Za-z0-9]/.test(base) ? base : 'document'}.${EXTENSIONS[type]}`;
}

function remove(uri: string): void {
  if (Platform.OS === 'web') return URL.revokeObjectURL(uri);
  try {
    const file = new File(uri);
    if (file.exists) file.delete();
  } catch {
    // The system clears its cache itself; nothing about the file is reported.
  }
}

/** Checks what was picked. A refused file's copy is deleted at once. */
function accept(uri: string, name: string, type: Mime | undefined, webFile?: Blob): Picked {
  copies.add(uri);
  const size = webFile ? webFile.size : new File(uri).size;
  const problem = !type ? WRONG_TYPE : !size ? EMPTY : size > MAX_BYTES ? TOO_LARGE : null;
  if (problem || !type) {
    discardPicked({ uri });
    return { problem: problem ?? WRONG_TYPE };
  }
  return { file: { uri, name: safeName(name, type), type, size, ...(webFile ? { web: webFile } : {}) } };
}

export async function pickDocument(): Promise<Picked> {
  try {
    // iOS already hands over its own copy (asCopy); a second one would only be one more to delete.
    const result = await DocumentPicker.getDocumentAsync({ type: Object.keys(EXTENSIONS), copyToCacheDirectory: Platform.OS !== 'ios', base64: false });
    if (result.canceled) return null;
    const asset = result.assets[0];
    const known = asset.mimeType && asset.mimeType in EXTENSIONS ? (asset.mimeType as Mime) : undefined;
    return accept(asset.uri, asset.name, known ?? BY_EXTENSION[extensionOf(asset.name)], asset.file);
  } catch {
    return { problem: NOT_OPENED };
  }
}

/** Phones only: the file picker cannot reach the iPhone photo library. The photo is converted to JPEG. */
export async function pickPhoto(): Promise<Picked> {
  try {
    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ['images'],
      quality: 0.8,
      preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      exif: false,
    });
    if (result.canceled) return null;
    const { uri } = result.assets[0];
    // By the converted file: the reported type and name are those of the original in the library.
    const type = BY_EXTENSION[extensionOf(uri)];
    return accept(uri, 'photo', type);
  } catch {
    return { problem: NOT_OPENED };
  }
}

export function fileStillThere(file: PickedFile): boolean {
  return Platform.OS === 'web' || new File(file.uri).exists;
}

export function discardPicked(file: { uri: string }): void {
  copies.delete(file.uri);
  remove(file.uri);
}

/**
 * iOS puts the file picker's copy in `tmp/<bundle id>-Inbox/` of the app's own container, under its real
 * name, and keeps it across runs. Found by listing that folder, never from a picked file's path.
 */
function inboxFolders(): Directory[] {
  if (Platform.OS !== 'ios') return [];
  try {
    // The cache folder is <container>/Library/Caches.
    const tmp = new Directory(Paths.cache.parentDirectory.parentDirectory, 'tmp');
    return tmp.list().filter((entry): entry is Directory => entry instanceof Directory && entry.name.endsWith('-Inbox'));
  } catch {
    return [];
  }
}

/** Every copy, also those an earlier run left behind. */
export function clearPickedFiles(): void {
  [...copies].forEach((uri) => discardPicked({ uri }));
  if (Platform.OS === 'web') return;
  CACHE_FOLDERS.forEach((name) => removeFolder(() => new Directory(Paths.cache, name)));
  inboxFolders().forEach((folder) => removeFolder(() => folder));
}

/** One folder's failure does not keep the others, and nothing is thrown: this also runs at start-up. */
function removeFolder(at: () => Directory): void {
  try {
    const folder = at();
    if (folder.exists) folder.delete();
  } catch {
    // As above.
  }
}

/** The file as a multipart part. A phone's upload reads `bytes()`; it cannot send a bare file path. */
export function formPart(file: PickedFile): Blob {
  if (file.web) return file.web;
  return { name: file.name, type: file.type, bytes: () => new File(file.uri).bytes() } as unknown as Blob;
}
