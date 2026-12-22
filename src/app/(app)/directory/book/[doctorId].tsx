import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, Screen, StateView } from '@/components/ui';
import type { Appointment } from '@/features/booking/api';
import { countdownText, COVERAGE_PENDING, PAYMENT_NEEDED, secondsLeft } from '@/features/booking/flow';
import { PayerChoice, type Payer } from '@/features/booking/PayerChoice';
import { useBooking, type Held } from '@/features/booking/useBooking';
import { fetchDoctor, fetchDoctorServices } from '@/features/directory/api';
import { fetchDependents, fetchMyProfile } from '@/features/patients/api';
import { useOffline } from '@/features/presence/hooks';
import { fetchOpenTimes, type OpenTime } from '@/features/scheduling/api';
import { formatManilaTime } from '@/features/scheduling/format';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { centavosToPesos } from '@/lib/money';
import { manilaToday } from '@/lib/validation';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const TITLE = 'Book a visit';
const dayLabel = (day: string) => formatManilaDate(`${day}T00:00:00+08:00`);
const when = (iso: string) => `${formatManilaDate(iso)}, ${formatManilaTime(iso)} (Philippine time)`;
const peso = ({ amount }: { amount: number }) => (amount === 0 ? 'Free' : `₱${centavosToPesos(amount)}`);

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
  const [who, setWho] = useState('');
  const [payer, setPayer] = useState<Payer>('SELF_PAY');
  const [cardId, setCardId] = useState('');
  const [held, setHeld] = useState<OpenTime | null>(null);

  if (flow.booked) return <Result booked={flow.booked} note={flow.message?.text} onBack={() => back(doctorId)} />;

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
  const patientId = people.some((p) => p.value === who) ? who : me.id;
  const slot = open.find((t) => t.slot_id === slotId) ?? null;

  // While a hold is unanswered, our own hold may already have taken the time off the list: retry what was asked.
  const target = flow.holdUnknown ? held : slot;

  // A held time leaves the open list, so it is remembered from the moment it is asked for.
  if (flow.hold && held) {
    return (
      <Review
        key={flow.hold.reservation_id}
        flow={flow}
        hold={flow.hold}
        slot={held}
        doctorName={d.display_name}
        place={placeName(held.clinic_location_id)}
        service={serviceOf(held) ? `${serviceOf(held)!.name}, ${serviceOf(held)!.duration_minutes} min` : held.service_name}
        fee={serviceOf(held)?.fee ?? null}
        patientName={people.find((p) => p.value === patientId)!.label}
        patientId={patientId}
        payer={payer}
        cardId={cardId}
        onPayer={(p) => {
          setPayer(p);
          setCardId('');
          flow.clearMessage();
        }}
        onCard={(id) => {
          setCardId(id);
          flow.clearMessage();
        }}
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
      {flow.message ? <Notice tone={flow.message.tone} message={flow.message.text} /> : null}
      {flow.message?.text.includes('My visits') ? <Button label="Open My visits" variant="secondary" onPress={() => router.push('/appointments')} /> : null}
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
            {dependents.isError && !dependents.data ? (
              <>
                <Notice tone="error" message="We could not load your family members. You can still book for yourself." />
                <Button label="Load family members again" variant="secondary" onPress={() => dependents.refetch()} />
              </>
            ) : null}
          </Card>
          <Button
            label={flow.holdUnknown ? 'Try again' : 'Hold this time'}
            accessibilityHint="Keeps the time for you for a few minutes while you check the details."
            loading={flow.busy}
            disabled={offline || !target}
            onPress={() => {
              setHeld(target);
              setPayer('SELF_PAY');
              setCardId('');
              void flow.holdTime(target!.slot_id, patientId);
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
}

function Review({ flow, hold, slot, doctorName, place, service, fee, patientName, patientId, payer, cardId, onPayer, onCard }: ReviewProps) {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const hmo = payer === 'HMO';
  const paid = !hmo && fee?.amount !== 0;
  const button = paid && fee ? 'Reserve this time' : 'Book this time';
  const body = hmo ? { reservation_id: hold.reservation_id, payer_type: 'HMO' as const, hmo_membership_id: cardId } : { reservation_id: hold.reservation_id, payer_type: 'SELF_PAY' as const };

  return (
    <Screen title="Check and book" subtitle={doctorName}>
      {flow.message ? <Notice tone={flow.message.tone} message={flow.message.text} /> : null}
      {flow.bookUnknown ? <Button label="Open My visits" variant="secondary" onPress={() => router.push('/appointments')} /> : null}
      <Countdown hold={hold} waiting={flow.busy || flow.bookUnknown} onExpired={flow.expire} />
      <Card title="Your visit">
        <Fact label="When" value={when(hold.starts_at)} />
        <Fact label="Where" value={place} />
        <Fact label="Service" value={service} />
        <Fact label="Patient" value={patientName} />
        <Fact label="Listed fee" value={fee ? peso(fee) : 'Not listed'} />
      </Card>
      <Card title="Payment">
        <PayerChoice patientId={patientId} date={slot.local_date} payer={payer} cardId={cardId} locked={flow.busy || flow.bookUnknown} onPayer={onPayer} onCard={onCard} />
        {paid ? <Notice tone="warning" message={`${fee ? '' : 'If this service has a fee: '}Reserving does not confirm your visit; payment does. This app cannot take payment yet. An unpaid time is released and you will not have a visit.`} /> : null}
        <Text style={styles.meta}>Nothing is charged when you press {button}.</Text>
      </Card>
      {offline ? <Notice tone="warning" message="You are offline. Connect to book." /> : null}
      <Button label={button} loading={flow.busy} disabled={offline || (hmo && !cardId)} onPress={() => flow.book(body, button)} />
      <Button label="Choose another time" variant="secondary" disabled={flow.busy || offline} onPress={() => (flow.bookUnknown ? flow.book(body, button, true) : flow.release(hold))} />
    </Screen>
  );
}

/** Ticks each second. Only the end is announced (the screen changes), so a screen reader is not interrupted. */
function Countdown({ hold, waiting, onExpired }: { hold: Held; waiting: boolean; onExpired: () => void }) {
  const styles = useThemedStyles(createStyles);
  const [now, setNow] = useState(() => Date.now());
  const left = secondsLeft(hold.expires_at, now);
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
      {hold.counting ? `This time is held for you: ${countdownText(left)} left.` : `This time is held until ${when(hold.expires_at)}.`}
    </Text>
  );
}

function Result({ booked, note, onBack }: { booked: Appointment; note?: string; onBack: () => void }) {
  const confirmed = booked.status === 'CONFIRMED';
  const unpaid = booked.status === 'PENDING_PAYMENT';
  const title = confirmed ? 'Appointment confirmed' : unpaid ? 'Payment needed' : 'Booking received';
  return (
    <Screen title={title}>
      {note ? <Notice tone="info" message={note} /> : null}
      {confirmed ? <Notice tone="success" message="Your visit is booked." /> : null}
      {unpaid ? <Notice tone="warning" message={`${PAYMENT_NEEDED}${booked.hold_expires_at ? ` The time is reserved until ${when(booked.hold_expires_at)}, then it is released.` : ''}`} /> : null}
      {!confirmed && !unpaid ? <Notice tone="warning" message="This visit is not confirmed yet. Ask the clinic." /> : null}
      <Card title="Details">
        <Fact label="Reference" value={booked.reference_code} />
        <Fact label="When" value={when(booked.starts_at)} />
        <Fact label="Doctor" value={booked.doctor.display_name} />
        {booked.location ? <Fact label="Where" value={`${booked.location.clinic_name}, ${booked.location.name}`} /> : null}
        <Fact label="Patient" value={`${booked.patient.first_name} ${booked.patient.last_name}`} />
        <Fact label="Fee" value={peso(booked.fee)} />
        <Fact label="Payment" value={booked.payer_type === 'HMO' ? 'HMO' : 'Self-pay'} />
      </Card>
      {booked.payer_type === 'HMO' ? <Notice tone="warning" message={COVERAGE_PENDING} /> : null}
      <Button label="View this visit" onPress={() => router.replace({ pathname: '/appointments/[id]', params: { id: booked.id } })} />
      <Button label="Back to doctor" variant="secondary" onPress={onBack} />
    </Screen>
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

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
    countdown: { ...typography.label, color: c.textPrimary, marginBottom: space[1] },
  });
