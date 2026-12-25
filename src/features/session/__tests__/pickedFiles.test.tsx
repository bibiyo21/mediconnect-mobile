/** A picked licence document on a phone, against the real session, provider, screen and files module (verify-phone20 V-1, V-2). */
import { QueryClientProvider } from '@tanstack/react-query';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react-native';
import * as DocumentPicker from 'expo-document-picker';
import { Component, useState, type ReactNode } from 'react';
import { Platform, Text } from 'react-native';
import Documents from '@/app/(app)/doctor/documents';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { session } from '@/lib/api';
import { queryClient } from '@/lib/queryClient';
import { tokenStore } from '@/lib/tokenStore';
import { SessionProvider, useSession } from '../SessionProvider';

jest.mock('expo-document-picker', () => ({ getDocumentAsync: jest.fn() }));
jest.mock('expo-image-picker', () => ({ launchImageLibraryAsync: jest.fn(), UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'compatible' } }));
jest.mock('expo-web-browser', () => ({ openBrowserAsync: jest.fn() }));
jest.mock('expo-network', () => ({ addNetworkStateListener: () => ({ remove: () => {} }) }));
jest.mock('expo-router', () => ({ router: { push: jest.fn() }, useFocusEffect: () => undefined, SplashScreen: { hideAsync: jest.fn(async () => undefined) } }));
jest.mock('@/features/realtime/useRefetchOnFocus', () => ({ useRefetchOnFocus: () => undefined }));
jest.mock('@/features/presence/hooks', () => ({ useOffline: () => false }));
jest.mock('@/lib/errorReporting', () => ({ reportError: jest.fn() }));
jest.mock('@/components/ui/Screen', () => {
  const { View: V, Text: T } = jest.requireActual('react-native');
  return { Screen: ({ title, children }: { title?: string; children: React.ReactNode }) => <V><T>{title}</T>{children}</V> };
});
const mockDisk = new Map<string, number>();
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

const FILE = { ios: 'file:///app/tmp/ph.mediconnect.app-Inbox/Juan PRC.pdf', android: 'file:///app/Library/Caches/DocumentPicker/1.pdf' };
const profile = { id: 'd1', onboarding_status: 'REGISTERED', prc_license_number_masked: '•••567', verification_history: [] };
const uploads: Request[] = [];
let credentials: unknown = [];
const realFetch = globalThis.fetch;
const json = (data: unknown) => new Response(JSON.stringify({ success: true, data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
let holdUpload: Promise<void> | null = null;

class Boundary extends Component<{ children: ReactNode }, { error: Error | null }> {
  state = { error: null as Error | null };
  static getDerivedStateFromError(error: Error) { return { error }; }
  render() {
    return this.state.error ? <AppErrorBoundary error={this.state.error} retry={async () => this.setState({ error: null })} /> : this.props.children;
  }
}
let breakScreen: () => void;
/** The screen stays mounted whatever the session says, so only the session's own listener can be what clears. */
let sticky = false;
function Page() {
  const [broken, setBroken] = useState(false);
  const { status } = useSession();
  // eslint-disable-next-line react-hooks/globals -- probe
  breakScreen = () => setBroken(true);
  if (broken) throw new Error('the screen broke');
  return sticky || status === 'signedIn' ? <Documents /> : <Text>signed out</Text>;
}
const settle = () => act(async () => { for (let i = 0; i < 15; i += 1) await new Promise((r) => setTimeout(r, 0)); });
const tokens = (who: string) => ({ access_token: `${who}-access`, refresh_token: `${who}-refresh`, device_id: `${who}-device` });
const tap = async (role: 'button' | 'radio', name: string) => { await act(async () => { fireEvent.press(screen.getByRole(role, { name })); }); await settle(); };
const start = async () => {
  await session.signIn(tokens('ana'));
  await render(<Boundary><QueryClientProvider client={queryClient}><SessionProvider><Page /></SessionProvider></QueryClientProvider></Boundary>);
  await settle();
};
const pickNow = (os: 'ios' | 'android') => jest.mocked(DocumentPicker.getDocumentAsync).mockImplementation(async () => {
  mockDisk.set(FILE[os], 100);
  return { canceled: false, assets: [{ uri: FILE[os], name: 'Juan PRC.pdf', mimeType: 'application/pdf', size: 100, lastModified: 0 }] };
});

beforeEach(() => {
  sticky = false; credentials = []; uploads.length = 0; holdUpload = null; mockDisk.clear();
  globalThis.fetch = (async (input: Request) => {
    const path = new URL(input.url).pathname;
    if (path.endsWith('/credentials') && input.method === 'POST') { uploads.push(input); await holdUpload; return json({ id: 'n' }); }
    if (path.endsWith('/credentials')) return json(credentials);
    return json(profile);
  }) as typeof fetch;
});
afterEach(async () => { await cleanup(); await act(async () => { await session.signOut('user'); }); queryClient.clear(); globalThis.fetch = realFetch; Platform.OS = 'ios'; });

describe.each(['ios', 'android'] as const)('%s', (os) => {
  beforeEach(() => { Platform.OS = os; pickNow(os); });
  const pick = async () => { await tap('button', 'Choose a file'); expect(mockDisk.size).toBe(1); expect(screen.getByText(/^Chosen: /)).toBeTruthy(); };

  it('sign-out deletes it', async () => { await start(); await pick(); await act(async () => { await session.signOut('user'); }); expect(mockDisk.size).toBe(0); });
  it('sign-out deletes it through the session listener alone (screen still mounted)', async () => {
    sticky = true; await start(); await pick(); await act(async () => { await session.signOut('expired'); }); expect(mockDisk.size).toBe(0);
  });
  it('the error screen deletes it, and a copy that appears while it shows goes when the session ends', async () => {
    await start(); await pick(); await act(async () => breakScreen()); expect(mockDisk.size).toBe(0);
    mockDisk.set(FILE[os], 100);
    await act(async () => { await session.signOut('expired'); });
    expect(mockDisk.size).toBe(0);
  });
  it('the screen itself breaking on a bad answer deletes it', async () => {
    await start(); await pick();
    await act(async () => { queryClient.setQueryData(['doctor-credentials'], [{ id: 'x', credential_type: 'PRC_ID', original_filename: { not: 'text' }, scan_status: 'CLEAN', status: 'SUBMITTED', expires_on: null, uploaded_at: 'not a date' }]); });
    await settle();
    expect(screen.getByRole('header', { name: 'Something went wrong' })).toBeTruthy();
    expect(mockDisk.size).toBe(0);
  });
  it('"Try again" after a switch of account that said nothing deletes what is left', async () => {
    await start(); await act(async () => breakScreen()); mockDisk.set(FILE[os], 100);
    await act(async () => { await session.signIn(tokens('ben')); });
    await tap('button', 'Try again');
    expect(mockDisk.size).toBe(0); expect(screen.queryByText(/^Chosen: /)).toBeNull();
  });
  it.each(['sign-out', 'switch without signedOut', 'error screen'])('a picker that answers late, after: %s', async (what) => {
    sticky = what !== 'error screen';
    let answer!: () => void;
    jest.mocked(DocumentPicker.getDocumentAsync).mockImplementation(() => new Promise((resolve) => { answer = () => { mockDisk.set(FILE[os], 100); resolve({ canceled: false, assets: [{ uri: FILE[os], name: 'a.pdf', mimeType: 'application/pdf', size: 100, lastModified: 0 }] }); }; }));
    await start(); await tap('button', 'Choose a file');
    await act(async () => { if (what === 'sign-out') await session.signOut('user'); else if (what === 'error screen') breakScreen(); else await session.signIn(tokens('ben')); });
    await act(async () => answer()); await settle();
    expect(mockDisk.size).toBe(0); expect(screen.queryByText(/^Chosen: /)).toBeNull();
  });
  it('a second sign-in while the screen stays up: the file is deleted and never sent as the next person', async () => {
    sticky = true; await start(); await pick(); await tap('radio', 'PRC ID');
    await act(async () => { await session.signIn(tokens('ben')); });
    await settle();
    expect(mockDisk.size).toBe(0); expect(screen.queryByText(/^Chosen: /)).toBeNull();
    expect(screen.queryByRole('button', { name: 'Upload document' })).toBeNull(); expect(uploads).toHaveLength(0);
  });
  it('a copy left by a run that ended is deleted at the next start', async () => {
    mockDisk.set(FILE[os], 100);
    await start();
    expect(mockDisk.size).toBe(0);
  });
  it('an upload held on the wire: signed out, the copy and its record are gone', async () => {
    let free!: () => void; holdUpload = new Promise((r) => (free = r));
    await start(); await pick(); await tap('radio', 'PRC ID'); await tap('button', 'Upload document');
    expect(uploads).toHaveLength(1);
    await act(async () => { await session.signOut('user'); });
    expect(mockDisk.size).toBe(0); expect(queryClient.getMutationCache().getAll()).toHaveLength(0);
    await act(async () => { await session.signIn(tokens('ben')); }); free(); await settle();
    expect(uploads).toHaveLength(1); expect(queryClient.getQueryData(['doctor-credentials'])).toEqual([]);
  });
});
it.each(['before', 'after'])('two sign-ins on their way at once, through the app’s own signIn(): the older answer arriving %s the newer one changes nothing', async (order) => {
  const { signIn } = jest.requireActual('@/features/auth/api');
  await session.signOut('user');
  const before = globalThis.fetch; const free: Record<string, () => void> = {}; const ended: (string | null)[] = [];
  globalThis.fetch = (async (input: Request) => {
    const path = new URL(input.url).pathname;
    if (path.endsWith('/auth/logout')) ended.push(input.headers.get('Authorization'));
    if (!path.endsWith('/auth/login')) return before(input);
    const who = (await input.clone().json()).identifier; await new Promise<void>((r) => (free[who] = r));
    return json({ user: { id: who }, tokens: tokens(who), device_id: 'd', mfa: { setup_required: false, setup_url: null } });
  }) as typeof fetch;
  const saved = jest.spyOn(tokenStore, 'save');
  await render(<Boundary><QueryClientProvider client={queryClient}><SessionProvider><Page /></SessionProvider></QueryClientProvider></Boundary>); await settle();
  const late = signIn('late', 'x'); await settle(); const first = signIn('first', 'x'); await settle();
  if (order === 'before') { await act(async () => { free.late(); await late; }); await settle(); expect(screen.getByText('signed out')).toBeTruthy(); }
  await act(async () => { free.first(); await first; }); await settle();
  pickNow('ios'); await tap('button', 'Choose a file'); expect(mockDisk.size).toBe(1);
  if (order === 'after') { await act(async () => { free.late(); await late; }); await settle(); }
  // First stays, with their file; nothing of the older answer is stored, and its session is ended with its own token.
  expect(await session.currentAccessToken()).toBe('first-access');
  expect(saved.mock.calls.map(([t]) => t.refreshToken)).toEqual(['first-refresh']);
  expect(ended).toEqual(['Bearer late-access']);
  expect(mockDisk.size).toBe(1); expect(screen.getByText(/^Chosen: /)).toBeTruthy(); expect(uploads).toHaveLength(0);
  saved.mockRestore();
});
