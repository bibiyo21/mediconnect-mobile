/**
 * Move a confirmed visit: pick a time, hold it, then move. The server decides what may be moved; the old time stays
 * booked until it says the move was made. A moved visit stays confirmed, and HMO never blocks a move.
 */
import { ApiError } from '@mediconnect/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, StateView } from '@/components/ui';
import { holdSlot, releaseHold, type Hold } from '@/features/booking/api';
import { HOLD_ENDED, inDoubt, keepsKey, refusalText, UNKNOWN_HOLD } from '@/features/booking/flow';
import { fetchOpenTimes, type OpenTime } from '@/features/scheduling/api';
import { formatManilaTime } from '@/features/scheduling/format';
import { focusElement } from '@/features/hmo/focus';
import { WalkInError } from '@/features/walkins/api';
import { IntentKeys } from '@/features/walkins/idempotency';
import { session } from '@/lib/api';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { manilaToday } from '@/lib/validation';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { moveVisit, visitKeys, type AppointmentDetail } from './api';
import type { PanelProps } from './CancelPanel';
import { fee, MOVE_CHECK, MOVE_CLOSED, MOVE_REFUSALS, MOVE_UNKNOWN, moveCancelNote, moveNote, movedText, placeName, TIMES_STALE, when } from './copy';
import { Heading, Outcome, type Result } from './Outcome';

const DAYS = 14;
const dayLabel = (day: string) => formatManilaDate(`${day}T00:00:00+08:00`).replace(/ \d{4}$/, '');

/** Only times of the same service mode at the same place; the current time is not a move. */
export const movable = (times: OpenTime[], visit: AppointmentDetail, now: number) =>
  times.filter(
    (t) =>
      t.doctor_service_mode_id === visit.doctor_service_mode_id &&
      (t.clinic_location_id ?? null) === (visit.location?.id ?? null) &&
      Date.parse(t.starts_at) > now &&
      Date.parse(t.starts_at) !== Date.parse(visit.starts_at),
  );

export function MovePanel({ visit, offline, reload, open, blocked, onOpen, note, onNote }: PanelProps) {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const [keys] = useState(() => new IntentKeys());
  const [range, setRange] = useState({ from: '', to: '' });
  const [day, setDay] = useState('');
  const [slotId, setSlotId] = useState('');
  const [hold, setHold] = useState<(Hold & { skew: number }) | null>(null);
  const [busy, setBusy] = useState(false);
  // Unanswered requests: only the same one may be sent again.
  const [holdUnknown, setHoldUnknown] = useState(false);
  const [moveUnknown, setMoveUnknown] = useState(false);
  const times = useQuery({
    queryKey: ['move-times', visit.doctor.id, range.from],
    queryFn: () => fetchOpenTimes(visit.doctor.id, range.from, range.to),
    enabled: open,
    staleTime: 0,
  });

  // Leaving the screen with a time held and no move sent gives the time back.
  const unused = useRef<string | null>(null);
  // An unanswered hold has no id yet: asking again returns it, so it can be given back.
  const unanswered = useRef<(() => void) | null>(null);
  const gone = useRef(false);
  const release = (id: string) => void releaseHold(id).catch(() => undefined);
  const abandon = () => {
    if (unused.current) release(unused.current);
    unanswered.current?.();
    unused.current = null;
    unanswered.current = null;
  };
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (unused.current) void releaseHold(unused.current).catch(() => undefined);
      unanswered.current?.();
    };
  }, []);
  // "Keep current time" with nothing held removes itself: focus goes back to "Move visit".
  const refocus = useRef(false);
  const opener = (element: ComponentRef<typeof View> | null) => {
    if (element && refocus.current) {
      refocus.current = false;
      focusElement(element);
    }
  };

  const say = (tone: Result['tone'], text: string, settled?: (v: AppointmentDetail) => Result | null) => onNote({ at: 'move', tone, text, settled });
  const expired = (error: unknown) => {
    if (error instanceof ApiError && error.status === 401 && session.mode === 'cookie') void session.signOut('expired');
  };
  const drop = () => {
    unused.current = null;
    setHold(null);
    setMoveUnknown(false);
  };
  const close = () => {
    drop();
    setHoldUnknown(false);
    onOpen(false);
  };
  const startAgain = (tone: Result['tone'], text: string) => {
    drop();
    setSlotId('');
    say(tone, text);
    void times.refetch();
  };

  const list = movable(times.data ?? [], visit, times.dataUpdatedAt);
  const days = [...new Set(list.map((t) => t.local_date))];
  const chosenDay = days.includes(day) ? day : (days[0] ?? '');
  const onDay = list.filter((t) => t.local_date === chosenDay);
  const slot = list.find((t) => t.slot_id === slotId) ?? null;
  // While a hold is unanswered our own hold may have taken the time off the list: retry what was asked.
  const target = holdUnknown ? slotId : (slot?.slot_id ?? '');

  const askHold = async (id: string) => {
    const intent = `hold|${id}|${visit.patient.id}`;
    try {
      const made = await holdSlot({ slot_id: id, patient_profile_id: visit.patient.id }, keys.keyFor(intent));
      keys.settle(intent, false);
      return made;
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      throw error;
    }
  };

  const holdTime = async () => {
    setBusy(true);
    onNote(null);
    try {
      const made = await askHold(target);
      unanswered.current = null;
      // The answer came after the screen was left: give the time back.
      if (gone.current) return release(made.reservation_id);
      unused.current = made.reservation_id;
      setHoldUnknown(false);
      setHold(made);
    } catch (error) {
      expired(error);
      const id = target;
      unanswered.current = inDoubt(error) ? () => void askHold(id).then((h) => release(h.reservation_id)).catch(() => undefined) : null;
      if (gone.current) return unanswered.current?.();
      if (error instanceof ApiError && (error.code === 'SLOT_UNAVAILABLE' || error.status === 422)) {
        setHoldUnknown(false);
        if (error.status === 422) say('error', refusalText(error));
        else startAgain('error', error.message);
      } else if (inDoubt(error)) {
        setHoldUnknown(true);
        say('error', UNKNOWN_HOLD);
      } else say('error', userMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const move = async (held: Hold) => {
    const intent = `move|${visit.id}|${held.reservation_id}`;
    const proven = (v: AppointmentDetail): Result | null =>
      Date.parse(v.starts_at) === Date.parse(held.starts_at) ? { tone: 'success', text: movedText(v.starts_at) } : null;
    setBusy(true);
    onNote(null);
    unused.current = null;
    try {
      const moved = await moveVisit(visit.id, held.reservation_id, keys.keyFor(intent));
      keys.settle(intent, false);
      close();
      say('success', movedText(moved.starts_at));
      void queryClient.invalidateQueries({ queryKey: visitKeys.all });
      await reload();
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      expired(error);
      // The same key can be sent again: keep the hold.
      if (keepsKey(error)) {
        if (inDoubt(error)) {
          setMoveUnknown(true);
          say('error', MOVE_UNKNOWN, proven);
          await reload();
        } else {
          if (!moveUnknown) unused.current = held.reservation_id;
          const busyNow = error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION';
          say('error', busyNow ? 'The visit was being changed at the same time. Please press "Confirm new time" again.' : userMessage(error), moveUnknown ? proven : undefined);
        }
        return;
      }
      // The first request may have worked under the access held then: treat it as unanswered.
      const changed = error instanceof ApiError && (error.code as string) === 'IDEMPOTENCY_AUTHORITY_CHANGED';
      // A final refusal leaves the new hold live, so give it back.
      await releaseHold(held.reservation_id).catch(() => undefined);
      const code = error instanceof WalkInError ? error.reasonCode : null;
      const refusal = code ? MOVE_REFUSALS[code] : undefined;
      const status = error instanceof ApiError ? error.status : 0;
      const lost = status === 404 || (error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE');
      if (changed) {
        close();
        say('error', MOVE_CHECK, proven);
      } else if (refusal?.again) startAgain('error', refusal.text);
      else if (refusal) {
        close();
        say('error', refusal.text);
      } else if (lost && moveUnknown) {
        close();
        say('error', MOVE_CHECK, proven);
      } else startAgain('error', status === 404 ? HOLD_ENDED : userMessage(error));
      await reload();
    } finally {
      setBusy(false);
    }
  };

  /** Gives the held time back. After an unanswered move the release decides: the server refuses a used hold. */
  const giveBack = async (held: Hold, another: boolean) => {
    setBusy(true);
    onNote(null);
    unused.current = null;
    try {
      await releaseHold(held.reservation_id);
      if (another) return startAgain('info', 'The new time was released. Your visit has not changed.');
      close();
      say('info', moveUnknown ? 'The new time was released. Your earlier request did not move this visit.' : 'Your visit has not changed.');
    } catch (error) {
      expired(error);
      const status = error instanceof ApiError ? error.status : 0;
      if (!moveUnknown) {
        if (another) return startAgain('info', 'We could not release the time; it is released when the hold ends. Your visit has not changed.');
        close();
        say('info', 'Your visit has not changed. The new time is released when the hold ends.');
      } else if (status === 422 || status === 404) {
        // Used or ended: the visit says which.
        const fresh = await reload();
        close();
        if (fresh && Date.parse(fresh.starts_at) === Date.parse(held.starts_at)) say('success', movedText(fresh.starts_at));
        else say('error', MOVE_CHECK);
      } else say('error', 'We still do not know whether your visit was moved. Check your connection and try again.');
    } finally {
      setBusy(false);
    }
  };

  const keep = async () => {
    if (hold) return giveBack(hold, false);
    setBusy(true);
    // An unanswered hold has no id yet: the same request returns it, so it can be given back.
    if (holdUnknown) await askHold(slotId).then((h) => releaseHold(h.reservation_id)).catch(() => undefined);
    unanswered.current = null;
    setBusy(false);
    refocus.current = true;
    close();
    onNote(null);
  };

  // The clinic cancelled or changed the visit while this panel was open: give the time back and say why.
  const closedByServer = open && !busy && !moveUnknown && !visit.allowed_actions.includes('reschedule');
  useEffect(() => {
    if (!closedByServer) return;
    abandon();
    const timer = setTimeout(() => {
      close();
      say('error', MOVE_CLOSED);
    }, 0);
    return () => clearTimeout(timer);
    // Only the change itself: the helpers are rebuilt on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [closedByServer]);

  // The server frees the time when the hold ends, so "held until" must not stay on screen.
  const heldUntil = hold && !moveUnknown && !busy ? Date.parse(hold.expires_at) - hold.skew : null;
  useEffect(() => {
    if (heldUntil === null) return;
    const left = heldUntil - Date.now();
    // A clock already past the end when the hold arrived: leave it to the server.
    if (!(left > 0)) return;
    // A longer delay than timers can hold fires at once.
    const timer = setTimeout(() => startAgain('error', HOLD_ENDED), Math.min(left, 2 ** 31 - 1));
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [heldUntil]);

  if (!open) {
    return (
      <>
        <Outcome note={note} />
        {visit.allowed_actions.includes('reschedule') && !blocked ? (
          <Button
            ref={opener}
            label="Move visit"
            variant="secondary"
            disabled={offline}
            onPress={() => {
              onNote(null);
              setRange({ from: manilaToday(), to: manilaToday(new Date(Date.now() + (DAYS - 1) * 86400 * 1000)) });
              setSlotId('');
              setDay('');
              drop();
              setHoldUnknown(false);
              onOpen(true);
            }}
          />
        ) : null}
      </>
    );
  }

  if (hold) {
    return (
      <Card key="held">
        <Heading>Check the new time</Heading>
        <Text style={styles.body}>{`The new time is held until ${when(hold.expires_at)}. Your current time stays booked until you confirm.`}</Text>
        <Fact label="Current time" value={when(visit.starts_at)} />
        <Fact label="New time" value={when(hold.starts_at)} />
        <Fact label="Where" value={placeName(visit.location)} />
        <Fact label="Fee" value={`${fee(visit.fee)} (unchanged)`} />
        {moveCancelNote(visit) ? <Text style={styles.meta}>{moveCancelNote(visit)}</Text> : null}
        {visit.payer_type === 'HMO' ? <Text style={styles.meta}>{moveNote(Boolean(visit.coverage?.self_pay_consented))}</Text> : null}
        <Outcome note={note} />
        <Button label="Confirm new time" loading={busy} disabled={offline} onPress={() => move(hold)} />
        {moveUnknown ? null : <Button label="Choose another time" variant="secondary" disabled={busy || offline} onPress={() => giveBack(hold, true)} />}
        <Button label="Keep current time" variant="secondary" disabled={busy || (moveUnknown && offline)} onPress={keep} />
      </Card>
    );
  }

  return (
    <Card key="pick">
      <Heading>Move this visit</Heading>
      <Text style={styles.meta}>Choose a new time with the same doctor, service and place. Times are in Philippine time and can change until you hold one. Your current time stays booked until you confirm.</Text>
      {visit.payer_type === 'HMO' ? <Text style={styles.meta}>{moveNote(Boolean(visit.coverage?.self_pay_consented))}</Text> : null}
      {!times.data && !times.isError ? (
        offline ? <StateView state="error" message="You are offline. Connect to the internet to see open times." /> : <StateView state="loading" message="Loading times" />
      ) : null}
      {times.isError && !times.data ? <StateView state="error" message="We could not load the times. Check your connection and try again." onRetry={() => times.refetch()} /> : null}
      {times.isError && times.data ? (
        <>
          <Notice tone="warning" message={TIMES_STALE} />
          <Button label="Load times again" variant="secondary" onPress={() => times.refetch()} />
        </>
      ) : null}
      {times.data && list.length === 0 && !holdUnknown ? <StateView state="empty" message="No other times are listed for the next 2 weeks. Contact the clinic." /> : null}
      {list.length > 0 ? (
        <>
          <ChoiceGroup<string> label="New date" disabled={holdUnknown} value={chosenDay} onChange={(d) => { setDay(d); setSlotId(''); }} options={days.map((d) => ({ value: d, label: dayLabel(d) }))} />
          <ChoiceGroup<string>
            label="New time"
            disabled={holdUnknown}
            value={slot && slot.local_date === chosenDay ? slot.slot_id : null}
            onChange={(id) => { setSlotId(id); onNote(null); }}
            options={onDay.map((t) => ({ value: t.slot_id, label: formatManilaTime(t.starts_at) }))}
          />
        </>
      ) : null}
      <Outcome note={note} />
      {list.length > 0 || holdUnknown ? <Button label={holdUnknown ? 'Try again' : 'Hold this time'} loading={busy} disabled={offline || !target} onPress={holdTime} /> : null}
      <Button label="Keep current time" variant="secondary" disabled={busy} onPress={keep} />
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.meta}>{label}</Text>
      <Text style={styles.body}>{value}</Text>
    </View>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary }, meta: { ...typography.small, color: c.textMuted } });
