import { ApiError } from '@mediconnect/api-client';
import { useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { Fragment, useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, Screen, StateView, TextField } from '@/components/ui';
import { inDoubt } from '@/features/booking/flow';
import { credentialsKey, fetchCredentials, fetchDownloadUrl, removeCredential, submitForReview, uploadCredential, type Credential, type CredentialType } from '@/features/credentials/api';
import * as copy from '@/features/credentials/copy';
import { clearPickedFiles, discardPicked, fileStillThere, pickDocument, pickPhoto, type Picked, type PickedFile } from '@/features/credentials/files';
import { fetchMyDoctorProfile, type MyDoctorProfile } from '@/features/doctors/api';
import { useOffline } from '@/features/presence/hooks';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { isDate } from '@/features/scheduling/format';
import { session } from '@/lib/api';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { manilaToday } from '@/lib/validation';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { useScreenInterval } from '@/features/realtime/useScreenInterval';

const TITLE = 'Licence documents';
type Message = { tone: 'success' | 'error' | 'warning' | 'info'; text: string };

const day = (date: string) => formatManilaDate(`${date}T00:00:00Z`);

/** `Notice` relies on a live region, which iOS does not have. */
const announce = (text: string) => {
  if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
};

/** The result of an action: kept to be shown beside it, and spoken when it arrives. */
function useResult<T extends Message = Message>() {
  const [message, setMessage] = useState<T | null>(null);
  const show = (next: T | null) => {
    setMessage(next);
    if (next) announce(next.text);
  };
  return [message, show] as const;
}

/** The profile moved on elsewhere: its buttons are out of date too. */
const rereadIfMovedOn = (queryClient: QueryClient, error: unknown) => {
  if (error instanceof ApiError && error.status === 409) void queryClient.invalidateQueries({ queryKey: ['doctor-profile'] });
};

/** The doctor's licence documents, and sending the profile for review (§5.2). */
export default function DoctorDocuments() {
  const profile = useQuery({ queryKey: ['doctor-profile'], queryFn: fetchMyDoctorProfile });
  const shown = useScreenInterval(true);
  const documents = useQuery({
    queryKey: credentialsKey,
    queryFn: fetchCredentials,
    // The scan answers within minutes; a stuck one is asked about less often.
    refetchInterval: (query) => (shown && query.state.data?.some((d) => d.scan_status === 'PENDING_SCAN') ? (query.state.dataUpdateCount < 24 ? 5_000 : 30_000) : false),
  });
  const offline = useOffline();
  useRefetchOnFocus(() => {
    void profile.refetch();
    void documents.refetch();
  });
  // Nothing chosen outlives the screen.
  useEffect(() => clearPickedFiles, []);

  const failed = !profile.data ? profile : !documents.data ? documents : null;
  if (failed?.isError) return <Screen title={TITLE}><StateView state="error" message={userMessage(failed.error)} onRetry={() => failed.refetch()} /></Screen>;
  if (!profile.data || !documents.data) {
    const paused = (profile.data ? documents : profile).fetchStatus === 'paused';
    return <Screen title={TITLE}>{paused ? <Notice tone="warning" message="You are offline. Connect to see your documents." /> : <StateView state="loading" message="Loading your documents" />}</Screen>;
  }
  return <Content profile={profile.data} documents={documents.data} offline={offline} />;
}

function Content({ profile, documents, offline }: { profile: MyDoctorProfile; documents: Credential[]; offline: boolean }) {
  const styles = useThemedStyles(createStyles);
  const status = profile.onboarding_status;
  const change = copy.canChange(status);
  const rejection = [...profile.verification_history].reverse().find((e) => e.to_status === 'REJECTED');

  return (
    <Screen title={TITLE} subtitle="Only you and MediConnect reviewers can see these files. PDF, JPEG or PNG, up to 10 MB each.">
      {offline ? <Notice tone="warning" message="You are offline. Connect to make changes." /> : null}
      {status === 'REJECTED' ? <Notice tone="warning" message={`Changes needed${rejection?.reason ? `: ${rejection.reason}` : '.'}`} /> : null}
      {status === 'DOCUMENTS_SUBMITTED' ? <Notice message="Your profile is waiting for a reviewer. You can still add a document, but not remove one." /> : null}
      {!copy.canAdd(status) ? <Notice message={copy.LOCKED} /> : null}
      {change ? (
        <Card title="Needed before you submit">
          {copy.requirements(profile, documents).map((r) => (
            <View key={r.label} accessible accessibilityLabel={`${r.label}: ${r.met ? 'done' : 'not yet'}`} style={styles.requirement}>
              <Text style={[styles.body, r.met ? styles.met : styles.unmet]}>{r.met ? '✓' : '○'}</Text>
              <Text style={[styles.body, styles.grow]}>{r.label}</Text>
            </View>
          ))}
          {profile.prc_license_number_masked === null ? <Button label="Add your licence number" variant="secondary" onPress={() => router.push('/doctor/edit')} /> : null}
        </Card>
      ) : null}
      <DocumentList documents={documents} status={status} offline={offline} />
      {copy.canAdd(status) ? <AddDocument documents={documents} status={status} offline={offline} /> : null}
      <Submit status={status} offline={offline} />
    </Screen>
  );
}

function DocumentList({ documents, status, offline }: { documents: Credential[]; status: MyDoctorProfile['onboarding_status']; offline: boolean }) {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const [removing, setRemoving] = useState<string | null>(null);
  /** `id` and `at`: the document it is about, and where that one stood in case it is gone. */
  const [message, setMessage] = useResult<Message & { id: string; at: number }>();
  const today = manilaToday(new Date());
  const about = (id: string) => ({ id, at: documents.findIndex((d) => d.id === id) });

  const remove = useMutation({
    mutationFn: async ({ id }: { id: string; at: number }) => {
      const epoch = session.epoch;
      try {
        await removeCredential(id);
      } catch (error) {
        // Already gone, or no answer: the list says what happened.
        const list = await fetchCredentials().catch(() => null);
        if (!list || list.some((d) => d.id === id)) throw error;
        // Read for the sign-in that asked: never stored under a later one.
        if (session.epoch === epoch) queryClient.setQueryData(credentialsKey, list);
      }
    },
    onSuccess: (_, target) => {
      queryClient.setQueryData<Credential[]>(credentialsKey, (list) => list?.filter((d) => d.id !== target.id));
      setMessage({ tone: 'success', text: copy.REMOVED, ...target });
    },
    onError: (error, target) => {
      rereadIfMovedOn(queryClient, error);
      setMessage({ tone: 'error', text: inDoubt(error) ? copy.UNKNOWN_REMOVE : copy.refusal(error), ...target });
    },
    onSettled: () => {
      setRemoving(null);
      void queryClient.invalidateQueries({ queryKey: credentialsKey });
    },
  });

  const open = useMutation({
    mutationFn: async ({ id }: { id: string; at: number }) => {
      const { url } = await fetchDownloadUrl(id);
      try {
        // noopener: on the web the file's tab gets no handle on this one.
        await WebBrowser.openBrowserAsync(url, { windowFeatures: 'noopener=yes,noreferrer=yes' });
      } catch {
        throw new NotSent(copy.NOT_OPENED);
      }
    },
    onMutate: () => setMessage(null),
    onSuccess: (_, target) => {
      if (Platform.OS === 'web') setMessage({ tone: 'info', text: copy.IF_NOTHING_OPENED, ...target });
    },
    onError: (error, target) => setMessage({ tone: 'error', text: error instanceof NotSent ? error.message : copy.refusal(error), ...target }),
  });

  const result = message ? <Notice tone={message.tone} message={message.text} /> : null;
  const listed = documents.some((d) => d.id === message?.id);

  return (
    <Card title="Your documents">
      {documents.length === 0 ? <StateView state="empty" message="You have not sent any document yet." /> : null}
      {documents.map((d, index) => {
        const what = `${copy.typeLabel(d.credential_type)}, ${d.original_filename}`;
        const expired = d.expires_on !== null && d.expires_on < today;
        const removable = copy.canChange(status) && d.status !== 'ACCEPTED';
        return (
          <Fragment key={d.id}>
          {!listed && message?.at === index ? result : null}
          <View testID={`document-${d.id}`} style={styles.item}>
            <Text style={styles.name}>{copy.typeLabel(d.credential_type)}</Text>
            <Text style={styles.meta}>{d.original_filename}</Text>
            <Text style={styles.meta}>Sent {formatManilaDate(d.uploaded_at)}</Text>
            {d.expires_on ? <Text style={expired ? styles.warning : styles.meta}>{d.expires_on === today ? 'Expires today' : `${expired ? 'Expired on' : 'Expires'} ${day(d.expires_on)}`}</Text> : null}
            <Text style={styles.body}>{copy.scanText(d.scan_status, status, removable)}</Text>
            <Text style={styles.body}>{copy.REVIEW_TEXT[d.status]}</Text>
            {d.review_note ? <Notice tone={d.status === 'REJECTED' ? 'error' : 'info'} message={`Reviewer: ${d.review_note}`} /> : null}
            {d.downloadable ? (
              <>
                <Button label="Open" accessibilityLabel={`Open ${what}`} variant="secondary" loading={open.isPending && open.variables.id === d.id} disabled={offline || open.isPending} onPress={() => open.mutate(about(d.id))} />
                <Text style={styles.meta}>{copy.OPENS_IN_BROWSER}</Text>
              </>
            ) : null}
            {!removable ? null : removing === d.id ? (
              <>
                <Text style={styles.body}>Remove this document? The file is deleted.</Text>
                <Button label="Yes, remove it" variant="danger" loading={remove.isPending} disabled={offline} onPress={() => remove.mutate(about(d.id))} />
                <Button label="Keep it" variant="secondary" disabled={remove.isPending} onPress={() => setRemoving(null)} />
              </>
            ) : (
              <Button label="Remove" accessibilityLabel={`Remove ${what}`} variant="secondary" disabled={offline || remove.isPending} onPress={() => { setMessage(null); setRemoving(d.id); }} />
            )}
            {message?.id === d.id ? result : null}
          </View>
          </Fragment>
        );
      })}
      {!listed && message && message.at >= documents.length ? result : null}
    </Card>
  );
}

function AddDocument({ documents, status, offline }: { documents: Credential[]; status: MyDoctorProfile['onboarding_status']; offline: boolean }) {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const [type, setType] = useState<CredentialType | null>(null);
  const [file, setFile] = useState<PickedFile | null>(null);
  const [expiresOn, setExpiresOn] = useState('');
  const [errors, setErrors] = useState<{ type?: string; file?: string; expiry?: string }>({});
  const [message, setMessage] = useResult();
  /** A try that got no answer: what was in the list before it, to know it again. */
  const unanswered = useRef<{ type: CredentialType; size: number; known: Set<string> } | null>(null);
  /** Set at the press: the button shows it is busy only after the next render. */
  const busy = useRef(false);

  const picking = useRef(false);
  const shown = useRef(true);
  useEffect(() => {
    shown.current = true;
    return () => {
      shown.current = false;
    };
  }, []);
  const choose = async (pick: () => Promise<Picked>) => {
    if (picking.current) return;
    picking.current = true;
    const epoch = session.epoch;
    const picked = await pick().finally(() => (picking.current = false));
    if (!picked) return;
    // The screen or the account that asked for it is gone: the copy goes too.
    if (!shown.current || session.epoch !== epoch) {
      if ('file' in picked) discardPicked(picked.file);
      return;
    }
    if (file) discardPicked(file);
    setMessage(null);
    setFile('file' in picked ? picked.file : null);
    setErrors((e) => ({ ...e, file: 'problem' in picked ? picked.problem : undefined }));
    announce('problem' in picked ? picked.problem : `Chosen: ${picked.file.name}`);
  };

  const upload = useMutation({
    mutationFn: async (send: { type: CredentialType; file: PickedFile; expiresOn: string }) => {
      const epoch = session.epoch;
      const earlier = unanswered.current;
      const same = earlier && earlier.type === send.type && earlier.size === send.file.size ? earlier : null;
      const arrived = (list: Credential[], known: Set<string>) => list.some((d) => !known.has(d.id) && d.credential_type === send.type && d.size_bytes === send.file.size);
      let known = new Set(documents.map((d) => d.id));
      if (same) {
        const list = await fetchCredentials().catch(() => null);
        if (!list) throw new NotSent(copy.NOT_READ);
        if (session.epoch === epoch) queryClient.setQueryData(credentialsKey, list);
        if (arrived(list, same.known)) return 'arrived' as const;
        known = same.known;
      }
      if (!fileStillThere(send.file)) throw new NotSent(copy.FILE_GONE);
      try {
        await uploadCredential(send.type, send.file, send.expiresOn, epoch);
      } catch (error) {
        if (inDoubt(error)) unanswered.current = { type: send.type, size: send.file.size, known };
        throw error;
      }
      return 'sent' as const;
    },
    onSuccess: (outcome, send) => {
      unanswered.current = null;
      discardPicked(send.file);
      setFile(null);
      setType(null);
      setExpiresOn('');
      setMessage({ tone: 'success', text: outcome === 'sent' ? copy.UPLOADED : copy.ARRIVED });
    },
    onError: (error) => {
      if (error instanceof NotSent) return setMessage({ tone: 'error', text: error.message });
      if (inDoubt(error)) return setMessage({ tone: 'warning', text: copy.UNKNOWN_UPLOAD });
      unanswered.current = null;
      rereadIfMovedOn(queryClient, error);
      setMessage({ tone: 'error', text: copy.refusal(error) });
    },
    onSettled: () => {
      busy.current = false;
      void queryClient.invalidateQueries({ queryKey: credentialsKey });
    },
  });

  const submit = () => {
    if (busy.current) return;
    const next: typeof errors = {};
    if (!type) next.type = 'Choose what the document is.';
    if (!file) next.file = 'Choose a file or a photo first.';
    const date = expiresOn.trim();
    if (date && !isDate(date)) next.expiry = 'Use a date like 2030-01-31.';
    // As the server decides it (after:today, in UTC).
    else if (date && date <= new Date().toISOString().slice(0, 10)) next.expiry = 'This document has already expired.';
    setErrors(next);
    setMessage(null);
    if (!type || !file || next.expiry) return;
    busy.current = true;
    upload.mutate({ type, file, expiresOn: date });
  };

  const full = documents.length >= copy.MAX_DOCUMENTS;
  const locked = offline || upload.isPending;

  return (
    <Card title="Add a document">
      {full ? <Notice tone="warning" message={copy.fullText(status)} /> : null}
      <ChoiceGroup<CredentialType> label="What is it?" variant="list" options={copy.TYPES} value={type} disabled={upload.isPending} error={errors.type} onChange={(t) => { setType(t); setErrors((e) => ({ ...e, type: undefined })); }} />
      {/* Live region: Android and the web read the chosen name; iOS is told in `choose`. */}
      <View accessibilityLiveRegion="polite" style={styles.choose}>
        <Button label="Choose a file" variant="secondary" disabled={locked} onPress={() => void choose(pickDocument)} />
        {/* A browser's file chooser already offers photos. */}
        {Platform.OS === 'web' ? null : <Button label="Choose a photo" variant="secondary" disabled={locked} onPress={() => void choose(pickPhoto)} />}
        {file ? <Text style={styles.body}>Chosen: {file.name}</Text> : null}
      </View>
      {errors.file ? <Notice tone="error" message={errors.file} /> : null}
      <TextField label="Expiry date (optional)" hint="YYYY-MM-DD, if the document shows one" autoCapitalize="none" autoCorrect={false} maxLength={10} editable={!upload.isPending} value={expiresOn} onChangeText={(v) => { setExpiresOn(v); setErrors((e) => ({ ...e, expiry: undefined })); }} error={errors.expiry} />
      {message ? <Notice tone={message.tone} message={message.text} /> : null}
      <Button label="Upload document" loading={upload.isPending} disabled={offline || full} onPress={submit} />
    </Card>
  );
}

/** Stopped before anything was sent; the message says why. */
class NotSent extends Error {}

function Submit({ status, offline }: { status: MyDoctorProfile['onboarding_status']; offline: boolean }) {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const [message, setMessage] = useResult();
  const unanswered = useRef(false);
  const busy = useRef(false);
  const sent = (p: MyDoctorProfile) => !copy.canChange(p.onboarding_status);

  const submit = useMutation({
    mutationFn: async () => {
      const epoch = session.epoch;
      if (unanswered.current) {
        const now = await fetchMyDoctorProfile().catch(() => null);
        if (!now) throw new NotSent(copy.PROFILE_NOT_READ);
        if (sent(now)) return now;
        if (session.epoch !== epoch) throw new NotSent(copy.PROFILE_NOT_READ);
      }
      try {
        return await submitForReview();
      } catch (error) {
        // Refused or lost: perhaps an earlier try, or another device, already sent it.
        const now = await fetchMyDoctorProfile().catch(() => null);
        if (now && sent(now)) return now;
        if (now && session.epoch === epoch) queryClient.setQueryData(['doctor-profile'], now);
        unanswered.current = inDoubt(error);
        throw error;
      }
    },
    onMutate: () => ({ epoch: session.epoch }),
    onSuccess: (p, _, pressed) => {
      unanswered.current = false;
      if (session.epoch === pressed.epoch) queryClient.setQueryData(['doctor-profile'], p);
      setMessage({ tone: 'success', text: copy.SUBMITTED });
    },
    onError: (error) => {
      if (error instanceof NotSent) return setMessage({ tone: 'error', text: error.message });
      if (inDoubt(error)) return setMessage({ tone: 'warning', text: copy.UNKNOWN_SUBMIT });
      const locked = (error as { code?: string }).code === 'INVALID_STATE_TRANSITION';
      setMessage({ tone: 'error', text: locked ? copy.CANNOT_SUBMIT : copy.refusal(error) });
    },
    onSettled: () => {
      busy.current = false;
      void queryClient.invalidateQueries({ queryKey: credentialsKey });
    },
  });

  return (
    <>
      {message ? <Notice tone={message.tone} message={message.text} /> : null}
      {copy.canChange(status) ? (
        <>
          <Text style={styles.body}>After you submit, documents cannot be removed until the review is finished.</Text>
          <Button label="Submit for review" loading={submit.isPending} disabled={offline} onPress={() => { if (busy.current) return; busy.current = true; setMessage(null); submit.mutate(); }} />
        </>
      ) : null}
    </>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    requirement: { flexDirection: 'row', gap: space[2] },
    choose: { gap: space[2] },
    grow: { flex: 1 },
    met: { color: c.success },
    unmet: { color: c.textMuted },
    item: { gap: space[2], paddingVertical: space[2], borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
    name: { ...typography.label, color: c.textPrimary },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
    warning: { ...typography.small, color: c.warning },
  });
