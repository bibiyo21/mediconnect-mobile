/**
 * Bookings that wait for the doctor's answer. Approve and decline are offered only when the server's read of that visit
 * offers them, and nothing is claimed until the server answers. Names and times only; nothing is stored on the device.
 */
import { ApiError } from '@mediconnect/api-client';
import { useInfiniteQuery, useQuery, useQueryClient } from '@tanstack/react-query';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice, StateView } from '@/components/ui';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { useScreenInterval } from '@/features/realtime/useScreenInterval';
import { WalkInError } from '@/features/walkins/api';
import { IntentKeys } from '@/features/walkins/idempotency';
import { userMessage } from '@/lib/errors';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { answerBooking, fetchVisit, fetchWaiting, visitKeys, type Appointment } from './api';
import { placeName, STATUS_LABELS, when } from './copy';
import { moneyLines } from './money';
import { Outcome, type Note, type Result } from './Outcome';

type Answer = 'approve' | 'decline';

const DONE: Record<Answer, string> = {
  approve: 'You approved the visit. The patient is told.',
  decline: 'You declined the request. The time is released and the patient is told.',
};
const UNKNOWN: Record<Answer, string> = {
  approve: 'We do not know whether your answer was received. Press "Approve" again; it will not be sent twice.',
  decline: 'We do not know whether your answer was received. Press "Yes, decline it" again; it will not be sent twice.',
};

export function WaitingRequests() {
  const offline = useOffline();
  const { refetchInterval } = useRealtimeStatus();
  const polling = useScreenInterval(refetchInterval || 60_000);
  const list = useInfiniteQuery({
    queryKey: visitKeys.waiting,
    queryFn: ({ pageParam }) => fetchWaiting(pageParam),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (page) => page.next ?? undefined,
    refetchInterval: polling,
  });
  useRefetchOnFocus(list.refetch);
  const [open, setOpen] = useState<string | null>(null);
  const [note, setNote] = useState<Note | null>(null);

  // Refused: the week below says so. Names read earlier are no longer shown.
  const refused = list.error instanceof ApiError && list.error.status === 403;
  const items = refused ? [] : (list.data?.pages.flatMap((p) => p.items) ?? []).filter((a) => a.status === 'PENDING_CONFIRMATION');
  if (refused) return null;
  if (list.isError && !list.data) {
    return (
      <Card title="Booking requests">
        <Notice tone="warning" message="We could not load the booking requests." />
        <Button label="Load requests again" variant="secondary" onPress={() => list.refetch()} />
      </Card>
    );
  }
  // The open request left the list (answered elsewhere, or our unanswered press did arrive): its panel went with it.
  const gone = open !== null && !!list.data && !items.some((a) => a.id === open);
  const left = gone ? <Notice tone="info" message="The request you had open is no longer waiting for an answer. Check your appointments below for what happened." /> : null;
  if (!items.length) {
    return (
      <>
        {left}
        <Outcome note={note} />
      </>
    );
  }
  return (
    <Card title={`Waiting for your answer (${items.length}${list.hasNextPage ? '+' : ''})`}>
      {list.isError ? <Notice tone="warning" message="We could not update these requests. They may be out of date." /> : null}
      {left}
      <Outcome note={note} />
      {items.map((a) => (
        <Request
          key={a.id}
          visit={a}
          offline={offline}
          open={open === a.id}
          onOpen={(next) => {
            setOpen(next ? a.id : null);
            if (next) setNote(null);
          }}
          onResult={(result) => setNote({ at: 'proposal', ...result })}
        />
      ))}
      {list.hasNextPage ? <Button label="Show more requests" variant="secondary" loading={list.isFetchingNextPage} disabled={offline} onPress={() => list.fetchNextPage()} /> : null}
    </Card>
  );
}

interface RequestProps {
  visit: Appointment;
  offline: boolean;
  open: boolean;
  onOpen: (open: boolean) => void;
  onResult: (result: Result) => void;
}

/** Only what the server shows this person: without the right to see payments the amount is null. */
const paidOnline = (visit: Appointment) => (visit.paid_online?.amount ?? 0) > 0;

function Request({ visit: a, offline, open, onOpen, onResult }: RequestProps) {
  const styles = useThemedStyles(createStyles);
  const paid = paidOnline(a);
  return (
    <View style={styles.item}>
      <View accessible style={styles.text}>
        <Text style={styles.time}>{when(a.starts_at)}</Text>
        <Text style={styles.body}>{`${a.patient.first_name} ${a.patient.last_name} · ${a.service.name}`}</Text>
        <Text style={styles.meta}>{`${placeName(a.location)} · Reference ${a.reference_code}`}</Text>
        {a.confirm_by ? <Text style={styles.body}>{`Answer by ${when(a.confirm_by)}`}</Text> : null}
        {moneyLines(a).map((line) => <Text key={line.label} style={styles.meta}>{`${line.label}: ${line.value}`}</Text>)}
        {paid ? <Text style={styles.body}>The patient has paid online. If you decline or do not answer in time, all the money they paid is returned.</Text> : null}
      </View>
      {open ? (
        <Answers visit={a} offline={offline} onClose={() => onOpen(false)} onResult={onResult} />
      ) : (
        <Button label="Answer request" accessibilityLabel={`Answer request ${a.reference_code}`} variant="secondary" onPress={() => onOpen(true)} />
      )}
    </View>
  );
}

function Answers({ visit, offline, onClose, onResult }: { visit: Appointment; offline: boolean; onClose: () => void; onResult: (result: Result) => void }) {
  const queryClient = useQueryClient();
  // What may be done is the single read's answer, never worked out from the list.
  const detail = useQuery({ queryKey: visitKeys.one(visit.id), queryFn: () => fetchVisit(visit.id), staleTime: 0, refetchOnMount: 'always' });
  const keys = useRef(new IntentKeys());
  const sending = useRef(false);
  const [busy, setBusy] = useState<Answer | null>(null);
  const [unknown, setUnknown] = useState<Answer | null>(null);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<Note | null>(null);
  const fail = (text: string) => setError({ at: 'proposal', tone: 'error', text });

  const answer = async (chosen: Answer) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(chosen);
    setError(null);
    const intent = `${chosen}|${visit.id}`;
    const done = async (result: Result) => {
      onResult(result);
      onClose();
      await queryClient.invalidateQueries({ queryKey: visitKeys.all });
    };
    try {
      await answerBooking(visit.id, chosen, keys.current.keyFor(intent));
      keys.current.settle(intent, false);
      await done({ tone: 'success', text: DONE[chosen] });
    } catch (e) {
      keys.current.settle(intent, keepsKey(e));
      const code = e instanceof WalkInError ? e.reasonCode : null;
      if (code === 'not_waiting_approval') {
        const now = (e as ApiError).errors.current_status?.[0] as keyof typeof STATUS_LABELS | undefined;
        await done({ tone: 'error', text: `This request was already answered or cancelled, so nothing changed.${now && STATUS_LABELS[now] ? ` It is now: ${STATUS_LABELS[now]}.` : ''}` });
      } else if (code === 'approval_deadline_passed') {
        await done({ tone: 'error', text: 'The time to answer this request has passed, so nothing changed.' });
      } else if (e instanceof ApiError && e.status === 403) {
        await done({ tone: 'error', text: 'You cannot answer this request. The clinic can.' });
      } else if (e instanceof ApiError && e.code === 'CONCURRENT_MODIFICATION') {
        fail('The visit was being changed at the same time. Please try again.');
      } else if (inDoubt(e)) {
        setUnknown(chosen);
        fail(UNKNOWN[chosen]);
        // The read says what is still open.
        void queryClient.invalidateQueries({ queryKey: visitKeys.all });
      } else fail(userMessage(e));
    } finally {
      sending.current = false;
      setBusy(null);
    }
  };

  const actions = detail.data?.allowed_actions ?? [];
  const may = (name: Answer) => actions.includes(name) && (unknown === null || unknown === name);
  return (
    <>
      {!detail.data && !detail.isError ? (
        offline ? <StateView state="error" message="You are offline. Connect to answer." /> : <StateView state="loading" message="Checking this request" />
      ) : null}
      {detail.isError ? <StateView state="error" message="We could not check this request." onRetry={() => detail.refetch()} /> : null}
      {detail.data && !actions.includes('approve') && !actions.includes('decline') ? (
        // Still waiting: it is not this person's to answer (their own visit, for one).
        <Notice tone="info" message={`You cannot answer this request here. ${detail.data.status === 'PENDING_CONFIRMATION' ? 'The clinic can.' : 'It may already be answered.'}`} />
      ) : null}
      <Outcome note={error} />
      {confirming && may('decline') ? (
        <>
          <Notice tone="warning" message={`Decline this request? The time is released${paidOnline(visit) ? ', all the money the patient paid online is returned,' : ''} and the patient is told. This cannot be undone.`} />
          <Button label="Yes, decline it" variant="danger" loading={busy === 'decline'} disabled={offline || busy !== null} onPress={() => answer('decline')} />
          {unknown ? null : <Button label="Go back" variant="secondary" disabled={busy !== null} onPress={() => setConfirming(false)} />}
        </>
      ) : (
        <>
          {may('approve') ? <Button label="Approve" loading={busy === 'approve'} disabled={offline || busy !== null} onPress={() => answer('approve')} /> : null}
          {may('decline') ? <Button label="Decline" variant="danger" disabled={offline || busy !== null} onPress={() => setConfirming(true)} /> : null}
        </>
      )}
      <Button label="Close request" variant="secondary" disabled={busy !== null} onPress={onClose} />
    </>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    item: { gap: space[2], paddingVertical: space[2] },
    text: { gap: space[1] },
    time: { ...typography.label, color: c.textPrimary },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
