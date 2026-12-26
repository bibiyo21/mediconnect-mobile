/**
 * Pay for a self-pay visit. Opening or leaving the provider's page proves nothing, so the state shown is always read
 * from the server. A payment is started only by a press that names the amount.
 */
import { ApiError } from '@mediconnect/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { AccessibilityInfo, AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, StateView } from '@/components/ui';
import { visitKeys, type AppointmentDetail } from '@/features/appointments/api';
import { fee, when } from '@/features/appointments/copy';
import { ending, paysAtClinic } from '@/features/appointments/money';
import { Outcome, type Note, type Result } from '@/features/appointments/Outcome';
import { countdownText, inDoubt, keepsKey, secondsLeft } from '@/features/booking/flow';
import { focusElement } from '@/features/hmo/focus';
import { WalkInError } from '@/features/walkins/api';
import { IntentKeys } from '@/features/walkins/idempotency';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { cancelPayment, fetchPayment, startPayment, type Payment, type PaymentMethod } from './api';
import { CANCEL_PENDING, CANCEL_REFUSALS, CANCEL_UNKNOWN, GIVEN_UP, goingBack, isDead, isOpen, METHODS, moneyRefund, outcome, PAY_REFUSALS, PAY_UNAVAILABLE, PAY_UNKNOWN, payBlockedText, safeLink } from './copy';
import { useScreenInterval } from '@/features/realtime/useScreenInterval';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';

/** The server asks the provider again at most every 10 seconds. After about 10 minutes (failed reads count) the patient checks by hand. */
export const POLL_MS = 12_000;
export const POLL_LIMIT = 50;

/** What the server may still change by itself: an open payment, or money on its way back. */
const watched = (p: Payment) => isOpen(p) || p.refund?.status === 'APPROVED' || p.refund?.status === 'PROCESSING';

interface Props {
  visit: AppointmentDetail;
  offline: boolean;
  reload: () => Promise<unknown>;
  /** Another action is open on the visit: offer no payment button next to it. */
  blocked: boolean;
  /** Tells the screen whether finance is checking this payment (null while not read), so nothing there asks to pay or book. */
  onReview?: (underReview: boolean | null) => void;
  /** Tells the screen what the payment's refund record says. */
  onRefund?: (refund: Payment['refund']) => void;
}

export function PaymentPanel({ visit, offline, reload, blocked, onReview, onRefund }: Props) {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const queryKey = [...visitKeys.one(visit.id), 'payment'];
  const [method, setMethod] = useState<PaymentMethod | null>(null);
  const [methodError, setMethodError] = useState('');
  const [note, setNote] = useState<Note | null>(null);
  const [busy, setBusy] = useState(false);
  // While the answer is unknown the method is locked, so a retry is the same request with the same key.
  const [unknown, setUnknown] = useState(false);
  const keys = useRef(new IntentKeys());
  // The server refused: the clinic has no time left to answer. No payment form after that.
  const [tooLate, setTooLate] = useState(false);
  const sending = useRef(false);
  const say = (tone: Result['tone'], text: string) => setNote({ at: 'pay', tone, text });
  // The reads made before automatic checking of this payment began.
  const [since, setSince] = useState<{ id: string | null; reads: number }>({ id: null, reads: 0 });
  const readsMade = () => {
    const state = queryClient.getQueryState(queryKey);
    return (state?.dataUpdateCount ?? 0) + (state?.errorUpdateCount ?? 0);
  };
  // After a start the pressed button is gone: focus moves to what became of it.
  const statusRef = useRef<ComponentRef<typeof View>>(null);
  const [started, setStarted] = useState(0);
  // The payment the patient asked to cancel; cancelling takes a second press.
  const [cancelling, setCancelling] = useState<string | null>(null);
  // The server accepted this visit's cancel: late money for it goes back, whatever status the payment closed with.
  const [gaveUp, setGaveUp] = useState<string | null>(null);
  const confirmRef = useRef<ComponentRef<typeof View>>(null);
  const cancelRef = useRef<ComponentRef<typeof View>>(null);
  // "Keep the payment" removes itself: focus returns to the button that opened the question.
  const [kept, setKept] = useState(0);
  // Read when a hold runs out, so the wording can follow.
  const [now, setNow] = useState(() => Date.now());

  // No polling under another screen; returning to this one asks once.
  const shown = useScreenInterval(true);
  const read = useQuery({
    queryKey,
    queryFn: async () => {
      const found = await fetchPayment(visit.id);
      // A server state ends the earlier request: a kept key would replay its old answer, and its old link.
      if (found) keys.current = new IntentKeys();
      if (found) {
        // Open, paid or under review settles a start that went unanswered; a dead payment may be the earlier one.
        const startSettled = !(isDead(found) || goingBack(found)) || found.under_review;
        if (startSettled) setUnknown(false);
        setNote((n) => ((startSettled && n?.text === PAY_UNKNOWN) || (!isOpen(found) && n?.text === CANCEL_UNKNOWN) ? null : n));
      }
      return found;
    },
    staleTime: 0,
    refetchInterval: (q) => (shown && q.state.data && watched(q.state.data) && (since.id !== q.state.data.id || q.state.dataUpdateCount + q.state.errorUpdateCount - since.reads < POLL_LIMIT) ? POLL_MS : false),
  });
  const { data: payment, dataUpdatedAt, refetch } = read;
  useRefetchOnFocus(refetch);
  // Each payment gets its own count.
  if (payment && since.id !== payment.id) setSince({ id: payment.id, reads: readsMade() });
  const stopped = !!payment && since.id === payment.id && readsMade() - since.reads >= POLL_LIMIT;
  const check = () => {
    if (payment) setSince({ id: payment.id, reads: readsMade() });
    void refetch();
    void reload();
  };

  useEffect(() => {
    if (started) focusElement(statusRef.current);
  }, [started]);

  useEffect(() => {
    if (cancelling) focusElement(confirmRef.current);
  }, [cancelling]);

  // The server moved the visit: show its new state.
  useEffect(() => {
    if (payment && payment.appointment_status !== visit.status) void reload();
    // Only a new read may do this, not a re-render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [dataUpdatedAt]);

  // The refund state the visit was last read after. Another one means its money lines may be old.
  const seenRefund = useRef<string | null>(null);
  const refundState = payment?.refund?.status ?? null;
  useEffect(() => {
    if (refundState === seenRefund.current) return;
    seenRefund.current = refundState;
    void reload();
  }, [refundState, reload]);

  // The visit changed (cancelled, for example): the payment and its refund may have too.
  const seen = useRef(visit.status);
  useEffect(() => {
    if (seen.current === visit.status) return;
    seen.current = visit.status;
    void refetch();
  }, [visit.status, refetch]);

  // Coming back from the provider's page or another app.
  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch();
    });
    return () => sub?.remove();
  }, [refetch]);

  useEffect(() => {
    if (kept) focusElement(cancelRef.current);
  }, [kept]);

  const review = payment === undefined ? null : !!payment?.under_review;
  const underReview = review === true;
  useEffect(() => {
    onReview?.(review);
  }, [review, onReview]);

  const refund = payment?.refund ?? null;
  useEffect(() => {
    onRefund?.(refund);
  }, [refund, onRefund]);

  const status = payment ? outcome(payment) : null;
  const text = status?.text;
  useEffect(() => {
    // `Notice` relies on a live region, which iOS does not have.
    if (text && Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);

  const unpaid = visit.status === 'PENDING_PAYMENT';
  const open = payment ? isOpen(payment) : false;
  // The server decides whether a payment can be started or continued now.
  const canPay = visit.allowed_actions.includes('pay');

  const start = async (chosen: PaymentMethod) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote(null);
    setMethodError('');
    const intent = `pay|${visit.id}|${chosen}`;
    try {
      const made = await startPayment(visit.id, chosen, keys.current.keyFor(intent));
      keys.current.settle(intent, false);
      setUnknown(false);
      // An older read on the way must not overwrite this answer.
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, made);
      setStarted((n) => n + 1);
      // A retry can be answered with the first reply, link and all: ask what is true now.
      void refetch();
      // Starting a payment can extend the reservation.
      await reload();
    } catch (error) {
      keys.current.settle(intent, keepsKey(error));
      if (error instanceof ApiError && error.code === 'DEPENDENCY_UNAVAILABLE') {
        say('error', PAY_UNAVAILABLE);
        void refetch();
      } else if (error instanceof ApiError && error.code === 'INVALID_STATE_TRANSITION') {
        setUnknown(false);
        const code = error instanceof WalkInError ? error.reasonCode : null;
        say('error', PAY_REFUSALS[code ?? ''] ?? PAY_REFUSALS.not_awaiting_payment);
        if (code === 'approval_time_passed') setTooLate(true);
        void refetch();
        await reload();
      } else if (error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION') {
        say('error', 'The visit was being changed at the same time. Please try again.');
      } else if (inDoubt(error)) {
        setUnknown(true);
        say('error', PAY_UNKNOWN);
        void refetch();
      } else {
        say('error', userMessage(error));
      }
    } finally {
      sending.current = false;
      setBusy(false);
    }
  };

  const cancel = async (target: Payment) => {
    if (sending.current) return;
    sending.current = true;
    setBusy(true);
    setNote(null);
    const intent = `cancel|${target.id}`;
    try {
      const done = await cancelPayment(target.id, keys.current.keyFor(intent));
      keys.current.settle(intent, false);
      // A new payment needs a new choice and a new press.
      setMethod(null);
      setUnknown(false);
      setGaveUp(target.id);
      await queryClient.cancelQueries({ queryKey, exact: true });
      queryClient.setQueryData(queryKey, done);
      setStarted((n) => n + 1);
      await reload();
    } catch (error) {
      keys.current.settle(intent, keepsKey(error));
      const code = error instanceof WalkInError ? error.reasonCode : null;
      if (error instanceof ApiError && error.code === 'DEPENDENCY_UNAVAILABLE') say('error', CANCEL_REFUSALS.payment_not_cancellable);
      else if (code && CANCEL_REFUSALS[code]) say('error', CANCEL_REFUSALS[code]);
      else if (inDoubt(error)) say('error', CANCEL_UNKNOWN);
      else say('error', userMessage(error));
      if (inDoubt(error)) {
        // The held link may already be cancelled: drop it until the server answers again (a failed read keeps this).
        await queryClient.cancelQueries({ queryKey, exact: true });
        queryClient.setQueryData<Payment | null>(queryKey, (held) => held && { ...held, next_action: null });
      }
      void refetch();
      await reload();
    } finally {
      setCancelling(null);
      sending.current = false;
      setBusy(false);
    }
  };

  const openPage = async (url: string) => {
    setNote(null);
    try {
      // noopener: on the web the provider's page gets no handle on this one.
      await WebBrowser.openBrowserAsync(url, { windowFeatures: 'noopener=yes,noreferrer=yes' });
    } catch {
      say('error', 'We could not open the payment page. Try again.');
    }
    // Whatever happened there, only the server's answer counts.
    void refetch();
  };

  // Why the server offers no payment for this unpaid visit. A reason comes from the visit, so it needs no payment read.
  const reason = unpaid && !canPay && visit.pay_blocked_reason !== 'not_awaiting_payment' ? visit.pay_blocked_reason : undefined;
  const reasonText = reason ? payBlockedText(reason) : null;

  // Not the payer (the server refuses): nothing to show here but why.
  if (read.error instanceof ApiError && read.error.status === 403) return reasonText ? <Card title="Payment"><Notice tone="warning" message={reasonText} /></Card> : null;
  // A visit paid at the clinic has no payment to make; money that still arrived for one is shown.
  const relevant = (unpaid || visit.status === 'EXPIRED') && !paysAtClinic(visit);
  if (payment === null && !relevant) return null;
  if (payment === undefined) {
    if (!relevant && !read.isError) return null;
    return (
      <Card title="Payment">
        {reasonText ? <Notice tone="warning" message={reasonText} /> : null}
        {read.isError ? (
          <StateView state="error" message="We could not check the payment. Do not pay again until you can see it here." onRetry={() => refetch()} />
        ) : offline ? (
          <StateView state="error" message="You are offline. Connect to see the payment." />
        ) : (
          <StateView state="loading" message="Checking payment" />
        )}
      </Card>
    );
  }

  const bookNew = () => router.push({ pathname: '/directory/book/[doctorId]', params: { doctorId: visit.doctor.id } });
  const unsure = open && !!payment?.cancel_requested;
  // The server's clock where its `Date` header can be read; the web build across origins cannot.
  const skew = payment?.skew ?? visit.skew ?? 0;
  // The clock only words this; the server's `pay` action is what allows or refuses a payment. Its "hold expired" counts anyway.
  const holdPassed = reason === 'hold_expired' || (visit.hold_expires_at !== null && Date.parse(visit.hold_expires_at) <= now + skew);
  const reviewing = underReview || reason === 'payment_under_review';
  // No time left for the clinic to answer. Never "book another time" while finance checks a payment.
  const late = !reviewing && (tooLate || (reason === 'approval_time_passed' && !holdPassed));
  const link = payment && open && !unsure && unpaid && canPay && !late ? safeLink(payment.next_action) : null;
  // The server gave a link we will not open: asking again returns the same one.
  const refused = !unsure && open && unpaid && canPay && !link && !!payment?.next_action?.url && payment.next_action.type !== 'NONE';
  // Nothing is open or kept: no payment, or one that ended without money or whose money is going back.
  const ended = payment === null || ((isDead(payment) || goingBack(payment)) && !payment.under_review);
  // Whether a new payment can follow this one is the server's answer (can_start_payment), never worked out from its status.
  const canStart = unpaid && canPay && !late && (payment === null || payment.can_start_payment === true);
  const deadline = !unpaid ? null : payment && open ? payment.expires_at : ended ? visit.hold_expires_at : null;
  // A request that ended says why on the visit screen, with its own way to book again.
  const bookAgain = !reviewing && ended && !canPay && !ending(visit) && (visit.status === 'EXPIRED' || (unpaid && holdPassed));
  const unavailable = unpaid && !canPay && !open && ended && !holdPassed;
  // The one sentence about why it cannot be paid. A payment under review says so itself.
  const why = underReview ? null : reason ? (holdPassed && !reviewing ? null : reasonText) : unavailable && !late ? PAY_UNAVAILABLE : null;
  // Finance is checking: an earlier refusal that says to book again does not stay on the screen.
  const stale = reviewing && !!note && [PAY_REFUSALS.hold_expired, PAY_REFUSALS.approval_time_passed, PAY_REFUSALS.payment_under_review].includes(note.text);
  const shownNote = stale ? null : note;
  const byHand = visit.approval_mode === 'MANUAL';
  // Nothing to pay with any more: refused as too late, or the server does not offer payment.
  const withdrawn = late || !canPay;
  // The server's online part while one is due (a reservation fee alone); the fee where the answer has no online amounts.
  // A visit paid at the clinic has nothing due here, also when money arrived for it.
  const due = paysAtClinic(visit) ? null : visit.due_online ? (unpaid ? visit.due_online : null) : visit.fee;
  const amount = withdrawn && (!payment || ended || open) ? null : payment && !ended ? payment.amount : due;

  return (
    <Card title="Payment">
      {amount ? <Text style={styles.amount}>{`Amount: ${fee(amount)}`}</Text> : null}
      {status ? (
        <View ref={statusRef} accessible tabIndex={-1}>
          <Notice tone={status.tone} message={status.text} />
        </View>
      ) : null}
      {deadline ? <TimeLeft silent={withdrawn} until={deadline} skew={skew} onPassed={() => { setNow(Date.now()); void refetch(); void reload(); }} /> : null}
      {payment && !open && payment.id === gaveUp && !moneyRefund(payment) ? <Notice tone="info" message={GIVEN_UP} /> : null}
      {why && why !== shownNote?.text ? <Notice tone="warning" message={why} /> : null}

      {open && payment ? (
        <>
          {link ? <Text style={styles.body}>{`Pay on the payment provider's page, then come back to the app. Opening or closing that page does not confirm anything. If you closed it without paying, you can open it again until the payment ends.${Platform.OS === 'web' ? ' If nothing opens, allow pop-ups.' : ''}`}</Text> : null}
          {unsure ? <Notice tone="warning" message={CANCEL_PENDING} /> : null}
          {refused ? <Notice tone="warning" message="We cannot open this payment link here. Contact the clinic." /> : null}
          {unpaid && !canPay && !why && !reviewing ? <Notice tone="warning" message="We cannot offer a payment page for this visit right now. Contact the clinic." /> : null}
          {!unpaid ? <Notice tone="warning" message="This visit is no longer waiting for payment. Do not pay on the provider's page. If you already paid, contact the clinic." /> : null}
        </>
      ) : null}
      {stopped && payment && watched(payment) ? <Text style={styles.meta}>We stopped checking automatically. Press &quot;Check payment status&quot;.</Text> : null}
      {read.isError ? <Notice tone="warning" message="We could not check the payment just now." /> : null}
      <Outcome note={shownNote} />
      {payment?.under_review && visit.status === 'EXPIRED' ? <Text style={styles.body}>Contact the clinic about it.</Text> : null}

      {canStart && !blocked ? (
        <>
          <ChoiceGroup<PaymentMethod>
            label="Payment method"
            variant="list"
            options={METHODS}
            value={method}
            disabled={unknown || busy}
            error={methodError || undefined}
            onChange={(m) => {
              setMethod(m);
              setMethodError('');
            }}
          />
          {byHand ? <Text style={styles.body}>{`To send your request to the clinic, pay ${fee(visit.due_online ?? visit.fee)}.`}</Text> : null}
          <Text style={styles.meta}>You approve the payment and enter any wallet or card details on the provider&apos;s page, not in this app.</Text>
          <Text style={styles.meta}>To change the method after you start, cancel that payment first.</Text>
          <Button
            label={unknown ? 'Try again' : `Continue to pay ${fee(visit.due_online ?? visit.fee)}`}
            loading={busy}
            disabled={offline}
            onPress={() => (method ? void start(method) : setMethodError('Choose how to pay.'))}
          />
        </>
      ) : null}
      {link && !blocked && cancelling !== payment?.id ? <Button label="Open payment page" disabled={offline} onPress={() => void openPage(link)} /> : null}
      {open && payment && !link && !refused && unpaid && canPay && !late && !blocked ? (
        <Button label={unsure ? 'Continue with this payment' : 'Get the payment link again'} variant="secondary" loading={busy} disabled={offline} onPress={() => void start(payment.method)} />
      ) : null}
      {open || payment?.refund || payment?.under_review ? <Button label="Check payment status" variant="secondary" loading={read.isRefetching} disabled={offline} onPress={check} /> : null}
      {open && payment && !blocked ? (
        cancelling === payment.id ? (
          <>
            <View ref={confirmRef} accessible tabIndex={-1}>
              <Notice tone="warning" message={`Cancel this payment? Do not cancel if you already approved it on the provider's page.${unpaid ? ' The time held for your visit does not change.' : ''}`} />
            </View>
            <Button label="Yes, cancel the payment" variant="danger" loading={busy} disabled={offline} onPress={() => void cancel(payment)} />
            <Button label="Keep the payment" variant="secondary" disabled={busy} onPress={() => { setCancelling(null); setKept((n) => n + 1); }} />
          </>
        ) : (
          <Button ref={cancelRef} label={unpaid && canPay ? 'Cancel payment to use another method' : 'Cancel this payment'} variant="secondary" disabled={offline || busy} onPress={() => setCancelling(payment.id)} />
        )
      ) : null}
      {bookAgain ? (
        <>
          <Notice tone="warning" message="The reserved time has ended." />
          <Button label="Book a new time" onPress={bookNew} />
        </>
      ) : null}
      {late && unpaid && !bookAgain ? <Button label="Book another time" variant="secondary" onPress={bookNew} /> : null}
    </Card>
  );
}

/** Ticks each second and is not announced. `silent`: the time is still watched, but nothing can be paid, so nothing is said. */
function TimeLeft({ until, skew, onPassed, silent }: { until: string; skew: number; onPassed: () => void; silent: boolean }) {
  const styles = useThemedStyles(createStyles);
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(until, now + skew);
  const passed = useRef(onPassed);
  useEffect(() => {
    passed.current = onPassed;
  }, [onPassed]);
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  const over = left === 0;
  useEffect(() => {
    if (over) passed.current();
  }, [over, until]);
  return silent ? null : <Text style={styles.body}>{over ? `The time to pay ended at ${when(until)}.` : `Time left to pay: about ${countdownText(left)}, until ${when(until)}.`}</Text>;
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    amount: { ...typography.heading, color: c.textPrimary },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
