import { ApiError } from '@mediconnect/api-client';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { fetchVisit, visitKeys, type AppointmentDetail } from '@/features/appointments/api';
import { CancelPanel } from '@/features/appointments/CancelPanel';
import { CheckInCard } from '@/features/appointments/CheckInCard';
import { fee, payerName, placeName, PROPOSAL_CHANGED, PROPOSAL_CLOSED, statusLabel, when } from '@/features/appointments/copy';
import { CoveragePanel } from '@/features/appointments/CoveragePanel';
import { DeskPayments } from '@/features/appointments/DeskPayments';
import { Fact } from '@/features/appointments/Fact';
import { moneyLines, stateText, waivedText } from '@/features/appointments/money';
import { MovePanel } from '@/features/appointments/MovePanel';
import { useNow } from '@/features/appointments/useNow';
import type { ActionName, Note } from '@/features/appointments/Outcome';
import { ProposalPanel } from '@/features/appointments/ProposalPanel';
import { reservedText } from '@/features/booking/flow';
import { AFTER_PAYING } from '@/features/booking/terms';
import type { Payment } from '@/features/payments/api';
import { PaymentPanel } from '@/features/payments/PaymentPanel';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { userMessage } from '@/lib/errors';
import { viewingVisit } from '@/lib/pendingLink';
import { useScreenInterval } from '@/features/realtime/useScreenInterval';

const TITLE = 'Your visit';
const serverNow = (skew = 0) => Date.now() + skew;
// Back to the list already below, not a second copy on top.
const toList = () => router.dismissTo('/appointments');

/** One visit. The route holds the appointment id only; a notification or link opens it as mediconnect://appointments/{id}. */
export default function Visit() {
  const offline = useOffline();
  const refetchInterval = useScreenInterval(useRealtimeStatus().refetchInterval);
  const { id } = useLocalSearchParams<{ id: string }>();
  const visit = useQuery({ queryKey: visitKeys.one(id), queryFn: () => fetchVisit(id), refetchInterval });
  const [note, setNote] = useState<Note | null>(null);
  // One action at a time: cancel, move, or the answer to one proposal.
  const [active, setActive] = useState<string | null>(null);
  // Whether finance checks the payment; null until the payment is read.
  const [review, setReview] = useState<boolean | null>(null);
  // The payment's refund record, for what an ended request says about the money.
  const [refund, setRefund] = useState<Payment['refund']>(null);
  const { refetch } = visit;
  useRefetchOnFocus(refetch);
  const queryClient = useQueryClient();
  // If the session turns out to be expired, this visit is shown again after sign-in.
  useFocusEffect(useCallback(() => viewingVisit(id), [id]));
  const now = useNow([visit.data?.confirm_by], visit.data?.skew);
  // The server says the visit no longer waits for this payment, yet reads as unpaid: read it once more.
  const unexplained = visit.data?.pay_blocked_reason === 'not_awaiting_payment';
  const readAgain = useRef(false);
  useEffect(() => {
    if (!unexplained || readAgain.current) return;
    readAgain.current = true;
    void refetch();
  }, [unexplained, refetch]);

  const gone = visit.error instanceof ApiError && (visit.error.status === 404 || visit.error.status === 403);
  if (!visit.data || gone) {
    return (
      <Screen title={TITLE}>
        {gone ? (
          <StateView state="empty" message="We could not find that visit." />
        ) : visit.isError ? (
          <StateView state="error" message={userMessage(visit.error)} onRetry={() => refetch()} />
        ) : offline ? (
          <StateView state="error" message="You are offline. Connect to the internet to see this visit." onRetry={() => refetch()} />
        ) : (
          <StateView state="loading" message="Loading your visit" />
        )}
        <Button label="My visits" variant="secondary" onPress={toList} />
      </Screen>
    );
  }

  const v = visit.data;
  const waiting = stateText(v, now, refund);
  const byHand = v.approval_mode === 'MANUAL';
  const reserved = v.hold_expires_at !== null && Date.parse(v.hold_expires_at) > serverNow(v.skew);
  const canPay = v.allowed_actions.includes('pay');
  // Why the server offers no payment. The payment card says it, so the notice here tells nobody how to pay.
  const blocked = !canPay && v.pay_blocked_reason !== 'not_awaiting_payment' ? v.pay_blocked_reason : undefined;
  const readsPayment = v.payer_type === 'SELF_PAY' && v.fee.amount > 0;
  const reviewing = review === true || blocked === 'payment_under_review';
  // Another time is offered only once it is known that finance checks no payment for this visit.
  const mayBookAgain = !reviewing && (!readsPayment || review === false);
  // The server's "hold expired" counts even where this device's clock says otherwise.
  const reservedNow = blocked === 'hold_expired' ? Number.MAX_SAFE_INTEGER : serverNow(v.skew);
  const howToPay = canPay ? ' Pay below, or contact the clinic.' : !blocked || blocked === 'hold_expired' ? ' Contact the clinic.' : '';
  // Not refetch(): the query library holds a read while the phone is offline, so a write waiting on it would be sent on
  // reconnect, long after the press. This read fails at once.
  const reload = async (): Promise<AppointmentDetail | undefined> => {
    try {
      await queryClient.cancelQueries({ queryKey: visitKeys.one(id), exact: true });
      const fresh = await fetchVisit(id);
      queryClient.setQueryData(visitKeys.one(id), fresh);
      return fresh;
    } catch {
      // Lets the screen say what failed (or that the visit is gone); nothing waits on this.
      void refetch();
      return undefined;
    }
  };

  // A read can settle an unanswered request, or withdraw the offer being answered.
  const proven = note?.settled?.(v);
  if (note && proven) {
    setNote({ at: note.at, ...proven });
    setActive(null);
  }
  const offer = `proposal:${v.reschedule_proposal?.id}`;
  if (active?.startsWith('proposal:') && active !== offer) {
    setActive(null);
    // The offer was withdrawn, expired or replaced under the open step: say so.
    if (!proven) setNote({ at: 'proposal', tone: 'error', text: v.reschedule_proposal ? PROPOSAL_CHANGED : PROPOSAL_CLOSED });
  }
  const panel = (name: ActionName, key: string = name) => ({
    visit: v,
    offline,
    reload,
    open: active === key,
    blocked: active !== null && active !== key,
    onOpen: (open: boolean) => setActive(open ? key : null),
    note: note?.at === name ? note : null,
    onNote: setNote,
  });

  return (
    <Screen title={TITLE} subtitle={`Reference ${v.reference_code}`}>
      {offline ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {visit.isError && !offline ? (
        <>
          <Notice tone="warning" message="We could not update this visit. This may be out of date." />
          <Button label="Update now" variant="secondary" onPress={() => refetch()} />
        </>
      ) : null}
      {v.status === 'PENDING_PAYMENT' && !reviewing ? (
        <Notice tone="warning" message={`This visit is not confirmed until it is paid.${reservedText(v.hold_expires_at, v.hold_expires_at ? when(v.hold_expires_at) : '', reservedNow)}${howToPay}${byHand && reserved && !blocked ? ` ${AFTER_PAYING}` : ''}`} />
      ) : null}
      {waiting ? <Notice tone={v.status === 'PENDING_CONFIRMATION' ? 'warning' : 'info'} message={waiting} /> : null}
      {waiting && v.status !== 'PENDING_CONFIRMATION' && mayBookAgain ? <Button label="Book another time" variant="secondary" onPress={() => router.push({ pathname: '/directory/book/[doctorId]', params: { doctorId: v.doctor.id } })} /> : null}
      {waivedText(v) ? <Notice tone="info" message={waivedText(v)!} /> : null}
      {v.needs_rescheduling ? (
        <Notice tone="warning" message={`The clinic changed its schedule and this visit needs a new time. ${v.reschedule_proposal ? 'See the proposed time below.' : v.allowed_actions.includes('reschedule') ? 'Move it below, or contact the clinic.' : 'Contact the clinic.'}`} />
      ) : null}
      <ProposalPanel key={v.reschedule_proposal?.id ?? 'none'} {...panel('proposal', offer)} />
      <Card title="Details">
        <Fact label="Status" value={statusLabel(v)} />
        {v.status === 'CANCELLED' && v.cancelled_by_party ? <Fact label="Cancelled by" value={{ PATIENT: 'The patient or a guardian', DOCTOR: 'The doctor', CLINIC: 'The clinic', SYSTEM: 'MediConnect' }[v.cancelled_by_party]} /> : null}
        <Fact label="When" value={when(v.starts_at)} />
        <Fact label="Doctor" value={v.doctor.display_name} />
        <Fact label="Where" value={placeName(v.location)} />
        <Fact label="Service" value={v.service.name} />
        <Fact label="Patient" value={`${v.patient.first_name} ${v.patient.last_name}`} />
        <Fact label="Payment" value={payerName(v)} />
        <Fact label="Fee" value={fee(v.fee)} />
        {moneyLines(v).map((line) => <Fact key={line.label} label={line.label} value={line.value} />)}
      </Card>
      {v.desk_payments?.length ? <DeskPayments payments={v.desk_payments} /> : null}
      {readsPayment ? <PaymentPanel key={v.id} visit={v} offline={offline} reload={reload} blocked={active !== null} onReview={setReview} onRefund={setRefund} /> : null}
      <CheckInCard visit={v} offline={offline} onRefresh={reload} />
      {v.coverage ? <CoveragePanel key={`${v.coverage.id}:${v.starts_at}`} visit={v} coverage={v.coverage} offline={offline} onChanged={reload} /> : null}
      <MovePanel {...panel('move')} />
      <CancelPanel {...panel('cancel')} />
      <Button label="My visits" variant="secondary" onPress={toList} />
      {/* Opened from a link or a closed app there is nothing behind this screen. */}
      {router.canGoBack() ? null : <Button label="Home" variant="secondary" onPress={() => router.dismissTo('/')} />}
    </Screen>
  );
}
