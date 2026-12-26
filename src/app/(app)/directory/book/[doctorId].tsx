import { useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams, usePreventRemove } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef, type ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, Screen, StateView } from '@/components/ui';
import { fetchVisit, fetchVisits, visitKeys } from '@/features/appointments/api';
import { fee as peso, STATUS_LABELS, statusLabel, when } from '@/features/appointments/copy';
import { Fact } from '@/features/appointments/Fact';
import { moneyLines, paysAtClinic, stateText } from '@/features/appointments/money';
import { useNow } from '@/features/appointments/useNow';
import type { Appointment } from '@/features/booking/api';
import { countdownText, COVERAGE_PENDING, PAYMENT_NEEDED, reservedText, secondsLeft, stillAhead } from '@/features/booking/flow';
import { PayerChoice, type Payer } from '@/features/booking/PayerChoice';
import { AFTER_PAYING, byHand, CHOOSE_PAYMENT, chosenOption, fetchTerms, HMO_NOTHING_ONLINE, PAYMENT_CONFIRMS, termChanges, termsKey, type Choice, type Terms } from '@/features/booking/terms';
import { TermsSection } from '@/features/booking/TermsSection';
import { useBooking, type Held, type Message } from '@/features/booking/useBooking';
import { fetchDoctor, fetchDoctorServices } from '@/features/directory/api';
import { focusElement } from '@/features/hmo/focus';
import { fetchDependents, fetchMyProfile } from '@/features/patients/api';
import { PAY_REFUSALS, payBlockedText, UNDER_REVIEW } from '@/features/payments/copy';
import { useOffline } from '@/features/presence/hooks';
import { fetchOpenTimes, type OpenTime } from '@/features/scheduling/api';
import { formatManilaTime } from '@/features/scheduling/format';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { manilaToday } from '@/lib/validation';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const TITLE = 'Book a visit';
const dayLabel = (day: string) => formatManilaDate(`${day}T00:00:00+08:00`);

/** A refreshed or linked page has no history to go back to. */
function back(doctorId: string) {
  if (router.canGoBack()) router.back();
  else router.replace({ pathname: '/directory/doctor/[id]', params: { id: doctorId } });
}

/** Book an in-person visit: place, day, time and patient; hold the time; choose who pays; confirm. */
export default function BookVisit() {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const { doctorId } = useLocalSearchParams<{ doctorId: string }>();
  const [range] = useState(() => ({ from: manilaToday(), to: manilaToday(new Date(Date.now() + 13 * 86400 * 1000)) }));
  const doctor = useQuery({ queryKey: ['directory-doctor', doctorId], queryFn: () => fetchDoctor(doctorId) });
  const services = useQuery({ queryKey: ['directory-doctor-services', doctorId], queryFn: () => fetchDoctorServices(doctorId) });
  const times = useQuery({ queryKey: ['directory-open-times', doctorId, range.from], queryFn: () => fetchOpenTimes(doctorId, range.from, range.to), staleTime: 0 });
  const profile = useQuery({ queryKey: ['patient-profile'], queryFn: fetchMyProfile });
  const dependents = useQuery({ queryKey: ['dependents'], queryFn: fetchDependents });
  const flow = useBooking(times.refetch);

  const [place, setPlace] = useState('');
  const [day, setDay] = useState('');
  const [slotId, setSlotId] = useState('');
  // '' is "nobody picked yet", which means the patient themselves.
  const [who, setWho] = useState('');
  const [payer, setPayer] = useState<Payer>('SELF_PAY');
  const [cardId, setCardId] = useState('');
  // Fixed when the hold is asked for, so a later list reload cannot rename or swap the patient.
  const [held, setHeld] = useState<{ time: OpenTime; patientId: string; patientName: string; fee: { amount: number } | null } | null>(null);
  // Read on every opening: after a lost answer or a restart this is how a visit already booked is found. Nothing is stored.
  const visits = useQuery({ queryKey: ['appointments', 'before-booking'], queryFn: () => fetchVisits('upcoming', null), staleTime: 0, refetchOnMount: 'always' });

  // Back never drops an unanswered booking without asking; from the review it releases the time and shows the times.
  const [leaving, setLeaving] = useState<'asking' | 'yes' | null>(null);
  const unanswered = flow.bookUnknown || flow.sending;
  usePreventRemove(leaving !== 'yes' && !flow.booked && (unanswered || flow.hold !== null), () => {
    if (unanswered) setLeaving('asking');
    else if (flow.hold && !flow.busy) void flow.release(flow.hold);
  });
  // Runs after the guard is off. The refused action is not replayed: a browser "back" cannot be.
  useEffect(() => {
    if (leaving === 'yes') back(doctorId);
  }, [leaving, doctorId]);

  if (flow.booked) return <Result booked={flow.booked} skew={flow.hold?.skew} listedFee={held?.fee ?? null} note={flow.message?.text} onBack={() => back(doctorId)} />;

  const needed = [doctor, services, times, profile];
  if (needed.some((q) => !q.data)) {
    const failed = needed.find((q) => q.isError && !q.data);
    const retry = () => needed.forEach((q) => void q.refetch());
    return (
      <Screen title={TITLE}>
        {failed ? <StateView state="error" message={userMessage(failed.error)} onRetry={retry} /> : offline ? <StateView state="error" message="You are offline. Connect to the internet to see open times." onRetry={retry} /> : <StateView state="loading" message="Loading open times" />}
      </Screen>
    );
  }
  const d = doctor.data!;
  const me = profile.data!;

  // In-person only: the server refuses online bookings for now.
  const open = times.data!.filter((t) => t.consultation_type === 'IN_PERSON' && Date.parse(t.starts_at) > times.dataUpdatedAt);
  const placeName = (id: string | null) => {
    const l = d.practice_locations.find((x) => x.clinic_location_id === id);
    return l ? `${l.clinic_name}, ${l.location_name}` : 'Clinic location not listed';
  };
  const places = [...new Set(open.map((t) => t.clinic_location_id ?? ''))];
  const chosenPlace = places.includes(place) ? place : places[0] ?? '';
  const here = open.filter((t) => (t.clinic_location_id ?? '') === chosenPlace);
  const days = [...new Set(here.map((t) => t.local_date))];
  const chosenDay = days.includes(day) ? day : days[0] ?? '';
  const onDay = here.filter((t) => t.local_date === chosenDay);
  const serviceOf = (t: OpenTime) => services.data!.find((s) => s.id === t.doctor_service_id);
  const manyServices = new Set(here.map((t) => t.doctor_service_id)).size > 1;

  const people = [{ value: me.id, label: `Me (${me.first_name} ${me.last_name})` }, ...(dependents.data ?? []).map((p) => ({ value: p.id, label: `${p.first_name} ${p.last_name}` }))];
  // A chosen person who is no longer listed is asked for again, never replaced by "Me".
  const patientId = who === '' ? me.id : people.some((p) => p.value === who) ? who : null;
  const slot = open.find((t) => t.slot_id === slotId) ?? null;

  // While a hold is unanswered, our own hold may already have taken the time off the list: retry what was asked.
  const target = flow.holdUnknown && held ? { time: held.time, patientId: held.patientId } : slot && patientId ? { time: slot, patientId } : null;
  const booked = stillAhead(visits.data?.items ?? [], doctorId);

  // A held time leaves the open list, so it is remembered from the moment it is asked for.
  if (flow.hold && held) {
    return (
      <Review
        key={flow.hold.reservation_id}
        flow={flow}
        hold={flow.hold}
        slot={held.time}
        doctorName={d.display_name}
        place={placeName(held.time.clinic_location_id)}
        service={serviceOf(held.time) ? `${serviceOf(held.time)!.name}, ${serviceOf(held.time)!.duration_minutes} min` : held.time.service_name}
        fee={held.fee}
        patientName={held.patientName}
        patientId={held.patientId}
        payer={payer}
        cardId={cardId}
        onPayer={(p) => {
          setPayer(p);
          setCardId('');
          flow.clearMessage();
        }}
        onCard={(id) => {
          setCardId(id);
          // '' is the list unchoosing a card that became unusable: the message saying why stays.
          if (id) flow.clearMessage();
        }}
        leaving={leaving !== null && unanswered}
        onStay={() => setLeaving(null)}
        onLeave={() => setLeaving('yes')}
      />
    );
  }

  // An unanswered hold locks the choice: only the same request may be sent again.
  const choose = <T,>(set: (value: T) => void) => (value: T) => {
    if (flow.holdUnknown) return;
    set(value);
    flow.clearMessage();
  };

  return (
    <Screen title={TITLE} subtitle={d.display_name}>
      {flow.message?.top || (open.length === 0 && !flow.holdUnknown) ? <Feedback message={flow.message} /> : null}
      {booked.length > 0 ? (
        <>
          <Notice tone="warning" message={`You already have a visit with this doctor. Check it before you book another: ${booked.map((v) => `${when(v.starts_at)}, ${v.patient.first_name}, ${STATUS_LABELS[v.status]}`).join('; ')}.`} />
          <Button label="Open My visits" variant="secondary" onPress={() => router.push('/appointments')} />
        </>
      ) : null}
      {visits.isError && !visits.data ? (
        <>
          <Notice tone="warning" message="We could not check the visits you already have. Check My visits before you book." />
          <Button label="Check my visits again" variant="secondary" onPress={() => visits.refetch()} />
        </>
      ) : null}
      {offline ? <Notice tone="warning" message="You are offline. Connect to book." /> : null}
      <Text style={styles.meta}>In-person visits only. Online consultations cannot be booked yet. Times are in Philippine time and can change until you hold one.</Text>
      {open.length === 0 && !flow.holdUnknown ? (
        <>
          <StateView state="empty" message="No in-person times are open in the next two weeks. The clinic may have other times or walk-ins." />
          <Button label="Check again" variant="secondary" onPress={() => times.refetch()} />
          <Button label="Back to doctor" variant="secondary" onPress={() => back(doctorId)} />
        </>
      ) : (
        <>
          <Card title="When and where">
            {places.length > 1 ? (
              <ChoiceGroup<string> label="Where" variant="list" value={chosenPlace} onChange={choose(setPlace)} options={places.map((p) => ({ value: p, label: placeName(p) }))} />
            ) : (
              <Text style={styles.body}>{placeName(chosenPlace)}</Text>
            )}
            <ChoiceGroup<string> label="Date" value={chosenDay} onChange={choose(setDay)} options={days.map((x) => ({ value: x, label: dayLabel(x).replace(/ \d{4}$/, '') }))} />
            <ChoiceGroup<string>
              label="Time"
              value={onDay.some((t) => t.slot_id === slotId) ? slotId : null}
              onChange={choose(setSlotId)}
              options={onDay.map((t) => ({ value: t.slot_id, label: `${formatManilaTime(t.starts_at)}${manyServices ? ` ${t.service_name}` : ''}` }))}
            />
            {slot && serviceOf(slot) ? <Text style={styles.meta}>{serviceOf(slot)!.name}, {serviceOf(slot)!.duration_minutes} min. Listed fee: {peso(serviceOf(slot)!.fee)}</Text> : null}
          </Card>
          <Card title="Who is the visit for?">
            <ChoiceGroup<string> label="Patient" variant="list" value={patientId} onChange={choose(setWho)} options={people} />
            {patientId === null && !flow.holdUnknown ? <Notice tone="warning" message="The person you chose is no longer on your family list. Choose who the visit is for." /> : null}
            {dependents.isError && !dependents.data ? (
              <>
                <Notice tone="error" message="We could not load your family members. You can still book for yourself." />
                <Button label="Load family members again" variant="secondary" onPress={() => dependents.refetch()} />
              </>
            ) : null}
          </Card>
          {flow.message && !flow.message.top ? <Feedback message={flow.message} /> : null}
          {visits.isLoading ? <Text style={styles.meta}>Checking your visits…</Text> : null}
          <Button
            label={flow.holdUnknown ? 'Try again' : 'Hold this time'}
            accessibilityHint="Keeps the time for you for a few minutes while you check the details."
            loading={flow.busy}
            disabled={offline || !target || visits.isLoading}
            onPress={() => {
              if (!flow.holdUnknown) setHeld({ time: target!.time, patientId: target!.patientId, patientName: people.find((p) => p.value === target!.patientId)!.label, fee: serviceOf(target!.time)?.fee ?? null });
              setPayer('SELF_PAY');
              setCardId('');
              void flow.holdTime(target!.time.slot_id, target!.patientId);
            }}
          />
        </>
      )}
    </Screen>
  );
}

interface ReviewProps {
  flow: ReturnType<typeof useBooking>;
  hold: Held;
  slot: OpenTime;
  doctorName: string;
  place: string;
  service: string;
  fee: { amount: number } | null;
  patientName: string;
  patientId: string;
  payer: Payer;
  cardId: string;
  onPayer: (payer: Payer) => void;
  onCard: (id: string) => void;
  /** The patient pressed back while the booking is unanswered. */
  leaving: boolean;
  onStay: () => void;
  onLeave: () => void;
}

/** A message, and the way to My visits when it sends the patient there. */
function Feedback({ message }: { message: Message | null }) {
  if (!message) return null;
  return (
    <>
      <Notice tone={message.tone} message={message.text} />
      {message.visits ? <Button label="Open My visits" variant="secondary" onPress={() => router.push('/appointments')} /> : null}
    </>
  );
}

/** Takes focus when a new step replaces the screen, so a screen reader starts there. */
function StepStart({ children }: { children: ReactNode }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => focusElement(ref.current), []);
  return (
    <View ref={ref} accessible tabIndex={-1}>
      {children}
    </View>
  );
}

function Review({ leaving, onStay, onLeave, flow, hold, slot, doctorName, place, service, fee, patientName, patientId, payer, cardId, onPayer, onCard }: ReviewProps) {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const hmo = payer === 'HMO';
  const queryClient = useQueryClient();
  // Read once for this hold: the server compares at booking, and a change is then shown, not slipped in.
  const read = useQuery({ queryKey: termsKey(hold.reservation_id, payer), queryFn: () => fetchTerms(hold.reservation_id, payer), staleTime: Infinity });
  const terms = read.data;
  const [choice, setChoice] = useState<Choice | null>(null);
  const [choiceError, setChoiceError] = useState('');
  // The terms the patient had accepted when the server said they changed.
  const [was, setWas] = useState<Terms | null>(null);
  const option = terms && !hmo ? chosenOption(terms, choice) : undefined;
  const asks = !hmo && (terms?.payment_options.length ?? 0) > 1;
  // 404 (`null`): booking is as it was before the clinic's settings.
  const paid = !hmo && fee?.amount !== 0;
  const sendsRequest = !!terms && !hmo && (!asks || !!option) && byHand(terms, option) && (!option || option.choice === 'CLINIC');
  // Before a way is chosen it reserves only where every way is online.
  const ways = option ? [option] : hmo ? [] : (terms?.payment_options ?? []);
  const reserves = terms ? ways.length > 0 && ways.every((o) => o.choice !== 'CLINIC') : terms === null && paid && !!fee;
  const button = sendsRequest ? 'Send booking request' : reserves ? 'Reserve this time' : 'Book this time';
  const accepted = terms ? { accepted_terms: terms.terms_hash } : {};
  const body = hmo
    ? { reservation_id: hold.reservation_id, payer_type: 'HMO' as const, hmo_membership_id: cardId, ...accepted }
    : { reservation_id: hold.reservation_id, payer_type: 'SELF_PAY' as const, ...accepted, ...(option ? { payment_choice: option.choice } : {}) };
  const press = () => {
    if (asks && !option && !flow.bookUnknown) return setChoiceError(CHOOSE_PAYMENT);
    setChoiceError('');
    void flow.book(body, button, {
      termsChanged: () => {
        setWas(terms ?? null);
        setChoice(null);
        void queryClient.resetQueries({ queryKey: ['booking-terms', hold.reservation_id] });
      },
      readTerms: async () => {
        setWas(null);
        setChoice(null);
        await queryClient.resetQueries({ queryKey: ['booking-terms', hold.reservation_id] });
        return queryClient.getQueryData<Terms | null>(termsKey(hold.reservation_id, payer));
      },
    });
  };
  // Only against the same payer's terms: self-pay and HMO terms differ without anything having changed.
  const changes = was && terms && was.payer_type === terms.payer_type ? termChanges(was, terms) : [];
  // The terms carry today's fee; the listed one is what was read before the time was held.
  const listed = terms ? terms.consultation_fee : fee;

  // Its own short screen, so it is in view wherever the patient had scrolled to when they pressed back.
  if (leaving) {
    return (
      <Screen key="leave" title="Leave this screen?">
        <StepStart>
          <Notice tone="error" message="Your booking may already be made. Check My visits before you book again." />
        </StepStart>
        <Button label="Stay here" onPress={onStay} />
        <Button label="Leave anyway" variant="danger" onPress={onLeave} />
      </Screen>
    );
  }

  return (
    <Screen title="Check and book" subtitle={doctorName}>
      <StepStart>
        <Countdown hold={hold} waiting={flow.busy || flow.bookUnknown} onExpired={flow.expire} />
      </StepStart>
      <Card title="Your visit">
        <Fact label="When" value={when(hold.starts_at)} />
        <Fact label="Where" value={place} />
        <Fact label="Service" value={service} />
        <Fact label="Patient" value={patientName} />
        <Fact label={terms && !hmo ? 'Consultation fee' : 'Listed fee'} value={listed ? peso(listed) : 'Not listed'} />
      </Card>
      <Card title="Payment">
        <PayerChoice patientId={patientId} date={slot.local_date} payer={payer} cardId={cardId} locked={flow.busy || flow.bookUnknown} onPayer={onPayer} onCard={onCard} />
        {changes.map((change) => <Notice key={change} tone="warning" message={change} />)}
        {terms === undefined ? (
          read.isError ? (
            <StateView state="error" message="We could not check the price and terms of this booking, so it cannot be booked yet." onRetry={() => void read.refetch().then(({ data }) => { if (data !== undefined) flow.lateTerms(data); })} />
          ) : offline ? (
            <StateView state="error" message="You are offline. Connect to see the price and payment rules." />
          ) : (
            <StateView state="loading" message="Getting the price and payment rules" />
          )
        ) : null}
        {terms && !hmo ? (
          <TermsSection
            terms={terms}
            choice={choice}
            locked={flow.busy || flow.bookUnknown}
            error={choiceError || undefined}
            now={read.dataUpdatedAt + hold.skew}
            onChoice={(c) => {
              setChoice(c);
              setChoiceError('');
              flow.clearMessage();
            }}
          />
        ) : null}
        {terms && hmo && terms.consultation_fee.amount > 0 ? <Text style={styles.body}>{HMO_NOTHING_ONLINE}</Text> : null}
        {terms === null && paid ? <Notice tone="warning" message={fee ? PAYMENT_CONFIRMS : `If this service has a fee: ${PAYMENT_CONFIRMS.charAt(0).toLowerCase()}${PAYMENT_CONFIRMS.slice(1)}`} /> : null}
        <Text style={styles.meta}>Nothing is charged when you press {button}.</Text>
      </Card>
      {offline ? <Notice tone="warning" message="You are offline. Connect to book." /> : null}
      {/* Beside the buttons: at the top of this screen it would be out of view. */}
      <Feedback message={flow.message} />
      {flow.bookUnknown && !flow.message?.visits ? <Button label="Open My visits" variant="secondary" onPress={() => router.push('/appointments')} /> : null}
      <Button label={button} loading={flow.busy} disabled={offline || (hmo && !cardId) || terms === undefined} onPress={press} />
      <Button label="Choose another time" variant="secondary" disabled={flow.busy || offline} onPress={() => flow.release(hold, body, button)} />
    </Screen>
  );
}

/** Ticks each second. Only the end is announced (the screen changes), so a screen reader is not interrupted. */
function Countdown({ hold, waiting, onExpired }: { hold: Held; waiting: boolean; onExpired: () => void }) {
  const styles = useThemedStyles(createStyles);
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(hold.expires_at, now + hold.skew);
  // A request in flight or unanswered decides the outcome itself; the server refuses an ended hold.
  const over = hold.counting && left === 0 && !waiting;

  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, []);
  useEffect(() => {
    if (over) onExpired();
  }, [over, onExpired]);

  return (
    <Text style={styles.countdown}>
      {!hold.counting ? `This time is held until ${when(hold.expires_at)}.` : left > 0 ? `This time is held for you: ${countdownText(left)} left.` : 'The hold time has passed. We are still waiting to learn whether your booking was made.'}
    </Text>
  );
}

function Result({ booked, skew, listedFee, note, onBack }: { booked: Appointment; skew?: number; listedFee: { amount: number } | null; note?: string; onBack: () => void }) {
  const offline = useOffline();
  const toPay = booked.status === 'PENDING_PAYMENT';
  // The booking is made. Whether it can be paid is the server's answer about the visit, read before "Pay" is offered.
  const read = useQuery({ queryKey: visitKeys.one(booked.id), queryFn: () => fetchVisit(booked.id), enabled: toPay, staleTime: 0, refetchOnMount: 'always' });
  const latest = toPay && read.isFetchedAfterMount ? read.data : undefined;
  const visit = latest ?? booked;
  const now = useNow([visit.confirm_by], latest?.skew ?? skew);
  const confirmed = visit.status === 'CONFIRMED';
  const unpaid = visit.status === 'PENDING_PAYMENT';
  const waiting = visit.status === 'PENDING_CONFIRMATION';
  const refused = unpaid && !!latest && !latest.allowed_actions.includes('pay');
  // Never on a guess: not from a read that failed, and not while offline.
  const payable = unpaid && !offline && !read.isError && latest?.allowed_actions.includes('pay') ? latest : null;
  const reason = refused ? latest.pay_blocked_reason : undefined;
  const why = refused ? payBlockedText(reason) : null;
  const reviewing = reason === 'payment_under_review';
  // The server's "hold expired" counts even where this device's clock says otherwise.
  const reserved = reservedText(visit.hold_expires_at, visit.hold_expires_at ? when(visit.hold_expires_at) : '', reason === 'hold_expired' ? Number.MAX_SAFE_INTEGER : undefined);
  const title = confirmed ? 'Appointment confirmed' : unpaid && !refused ? 'Payment needed' : waiting ? 'Waiting for the clinic' : 'Booking received';
  const open = () => router.replace({ pathname: '/appointments/[id]', params: { id: booked.id } });
  return (
    <Screen title={title}>
      {note ? <Notice tone="info" message={note} /> : null}
      <StepStart>
        {confirmed ? <Notice tone="success" message="Your visit is booked." /> : null}
        {unpaid && !refused ? <Notice tone="warning" message={`${PAYMENT_NEEDED}${reserved}${booked.approval_mode === 'MANUAL' ? ` ${AFTER_PAYING}` : ''}`} /> : null}
        {refused && !reviewing ? <Notice tone="warning" message={`This visit is not confirmed until it is paid.${reserved}${reason === 'hold_expired' ? ' Contact the clinic.' : ''}`} /> : null}
        {reviewing ? <Notice tone="info" message={`${UNDER_REVIEW} Your visit is not confirmed.`} /> : why ? <Notice tone="warning" message={why} /> : null}
        {confirmed && paysAtClinic(visit) ? <Notice tone="info" message="You pay at the clinic. You do not pay anything online." /> : null}
        {waiting ? <Notice tone="warning" message={`Your request was sent. ${stateText(visit, now)}`} /> : null}
        {!confirmed && !unpaid && !waiting ? <Notice tone="warning" message={toPay ? stateText(visit, now) ?? PAY_REFUSALS.not_awaiting_payment : 'This visit is not confirmed yet. Ask the clinic.'} /> : null}
      </StepStart>
      {listedFee && listedFee.amount !== booked.fee.amount ? <Notice tone="warning" message={`The fee for this visit is ${peso(booked.fee)}. The listed fee was ${peso(listedFee)} when you held the time.`} /> : null}
      <Card title="Details">
        <Fact label="Reference" value={booked.reference_code} />
        {toPay && !unpaid ? <Fact label="Status" value={statusLabel(visit)} /> : null}
        <Fact label="When" value={when(booked.starts_at)} />
        <Fact label="Doctor" value={booked.doctor.display_name} />
        {booked.location ? <Fact label="Where" value={`${booked.location.clinic_name}, ${booked.location.name}`} /> : null}
        <Fact label="Patient" value={`${booked.patient.first_name} ${booked.patient.last_name}`} />
        <Fact label="Fee" value={peso(booked.fee)} />
        {moneyLines(visit).map((line) => <Fact key={line.label} label={line.label} value={line.value} />)}
        <Fact label="Payment" value={booked.payer_type === 'HMO' ? 'HMO' : 'I will pay myself'} />
      </Card>
      {booked.payer_type === 'HMO' ? <Notice tone="warning" message={COVERAGE_PENDING} /> : null}
      {unpaid && offline ? (
        <StateView state="error" message="You are offline. Connect to the internet to see this visit." onRetry={() => void read.refetch()} />
      ) : unpaid && read.isError ? (
        <StateView state="error" message={userMessage(read.error)} onRetry={() => void read.refetch()} />
      ) : unpaid && !latest ? (
        <StateView state="loading" message="Checking payment" />
      ) : null}
      {payable ? <Button label={`Pay ${peso(payable.due_online ?? payable.fee)}`} onPress={open} /> : <Button label="View this visit" onPress={open} />}
      <Button label="Back to doctor" variant="secondary" onPress={onBack} />
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
    countdown: { ...typography.label, color: c.textPrimary, marginBottom: space[1] },
  });
