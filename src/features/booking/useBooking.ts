/**
 * The hold, then book, state. A hold names the patient, so who the visit is for is chosen before the time is held.
 * Nothing is persisted and nothing about the patient goes into the route.
 */
import { ApiError } from '@mediconnect/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { visitKeys } from '@/features/appointments/api';
import { NOT_ON_REGISTER } from '@/features/hmo/api';
import { CARDS_KEY } from '@/features/hmo/useCardData';
import { IntentKeys } from '@/features/walkins/idempotency';
import { userMessage } from '@/lib/errors';
import { bookAppointment, holdSlot, releaseHold, type Appointment, type BookBody, type Hold } from './api';
import { CHECK_FIRST, HOLD_ENDED, inDoubt, keepsKey, refusalText, UNKNOWN_HOLD } from './flow';
import { NOTHING_BOOKED, TERMS_CHANGED, UPDATE_REQUIRED, type Terms } from './terms';

export type Held = Hold & {
  /** Server clock minus device clock, in milliseconds. */
  skew: number;
  /** False when the device clock is already past the expiry the moment the hold arrives: no countdown then. */
  counting: boolean;
};

/** `top`: the patient was taken to another step, so the message belongs above it; otherwise beside the button pressed. */
/** `visits`: the message sends the patient to My visits. */
export type Message = { tone: 'info' | 'error'; text: string; top?: boolean; visits?: boolean };

export function useBooking(refetchTimes: () => unknown) {
  const queryClient = useQueryClient();
  const [keys] = useState(() => new IntentKeys());
  const [hold, setHold] = useState<Held | null>(null);
  const [booked, setBooked] = useState<Appointment | null>(null);
  const [message, setMessage] = useState<Message | null>(null);
  // A booking (or the release that leaves it) is on the wire.
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState(false);
  // An unanswered request: the same one is the only one that may be sent again.
  const [holdUnknown, setHoldUnknown] = useState(false);
  const [bookUnknown, setBookUnknown] = useState(false);

  // What the unanswered booking sent: the retry is that request, whatever the screen reads in between.
  const sent = useRef<BookBody | null>(null);
  // A second press in the same frame, before the button is shown as busy.
  const inFlight = useRef(false);

  // A hold that was asked for after the screen is gone is given back. Unanswered, asking again returns it.
  const gone = useRef(false);
  const unanswered = useRef<(() => void) | null>(null);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      unanswered.current?.();
    };
  }, []);
  const giveBack = (id: string) => void releaseHold(id).catch(() => undefined);

  // `Notice` relies on a live region, which iOS does not have.
  const say = (next: Message) => {
    setMessage(next);
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(next.text);
  };
  const fail = (text: string, visits = false) => say({ tone: 'error', text, visits });


  /** The hold is over: say why and read the open times again. */
  const startAgain = (text: string, tone: 'info' | 'error' = 'error', visits = false) => {
    setHold(null);
    setBookUnknown(false);
    say({ tone, text, visits, top: hold !== null });
    void refetchTimes();
  };

  const holdTime = async (slotId: string, patientId: string) => {
    const intent = `hold|${slotId}|${patientId}`;
    setBusy(true);
    setMessage(null);
    try {
      const made = await holdSlot({ slot_id: slotId, patient_profile_id: patientId }, keys.keyFor(intent));
      keys.settle(intent, false);
      unanswered.current = null;
      if (gone.current) return giveBack(made.reservation_id);
      setHoldUnknown(false);
      setHold({ ...made, counting: Date.parse(made.expires_at) > Date.now() + made.skew });
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      const key = keys.keyFor(intent);
      unanswered.current = inDoubt(error)
        ? () => void holdSlot({ slot_id: slotId, patient_profile_id: patientId }, key).then((h) => giveBack(h.reservation_id)).catch(() => undefined)
        : null;
      if (gone.current) return unanswered.current?.();
      if (error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE') {
        setHoldUnknown(false);
        startAgain(error.message);
      } else if (error instanceof ApiError && error.status === 422) {
        setHoldUnknown(false);
        fail(refusalText(error));
      } else if (inDoubt(error)) {
        setHoldUnknown(true);
        fail(UNKNOWN_HOLD);
      } else fail(userMessage(error));
    } finally {
      setBusy(false);
    }
  };

  /**
   * `leaving`: the hold turned out to be booked already, so the same request is sent again only to show that booking.
   * `termsChanged`: nothing was booked because the accepted terms are no longer in force.
   */
  const book = async (next: BookBody, button: string, { leaving = false, termsChanged, readTerms, onBooked }: {
    leaving?: boolean;
    termsChanged?: () => void;
    /** Reads the terms of the hold afresh: null where the server has none, undefined where the read failed. */
    readTerms?: () => Promise<Terms | null | undefined>;
    onBooked?: (made: Appointment) => void;
  } = {}) => {
    if (inFlight.current) return;
    inFlight.current = true;
    const body = bookUnknown && sent.current ? sent.current : next;
    sent.current = body;
    const intent = `book|${body.reservation_id}|${body.payer_type}|${body.hmo_membership_id ?? ''}|${body.payment_choice ?? ''}|${body.accepted_terms ?? ''}`;
    setBusy(true);
    setSending(true);
    setMessage(null);
    try {
      const made = await bookAppointment(body, keys.keyFor(intent));
      keys.settle(intent, false);
      if (leaving) say({ tone: 'info', text: 'Your earlier request had booked this visit, so the time was not released. To give it up, cancel it in My visits.', visits: true });
      onBooked?.(made);
      setBooked(made);
      void queryClient.invalidateQueries({ queryKey: visitKeys.all });
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      if (error instanceof ApiError && error.reasonCode === 'terms_changed') {
        setBookUnknown(false);
        fail(TERMS_CHANGED);
        termsChanged?.();
      } else if (error instanceof ApiError && error.reasonCode === 'update_required') {
        setBookUnknown(false);
        // Nothing was booked. The clinic may have got rules of its own since the hold: read them before saying anything.
        const terms = readTerms ? await readTerms() : null;
        fail(terms === null ? UPDATE_REQUIRED : terms ? TERMS_CHANGED : NOTHING_BOOKED);
      } else if (error instanceof ApiError && (error.code === 'SLOT_UNAVAILABLE' || error.status === 404)) {
        const why = error.status === 404 ? HOLD_ENDED : error.message;
        const check = bookUnknown || why.includes('already used');
        startAgain(check ? `${why} ${CHECK_FIRST}` : why, 'error', check);
      } else if (error instanceof ApiError && error.status === 422) {
        setBookUnknown(false);
        const unlisted = error.reasonCode === 'hmo_not_on_register';
        // The card list is read again, so that card is shown as unusable and unchosen.
        if (unlisted) void queryClient.invalidateQueries({ queryKey: CARDS_KEY });
        fail(unlisted ? NOT_ON_REGISTER : refusalText(error));
      } else if (bookUnknown || inDoubt(error)) {
        setBookUnknown(true);
        void queryClient.invalidateQueries({ queryKey: visitKeys.all });
        fail(`We do not know whether your booking was made. Press "${button}" again; it will not book twice.`);
      } else if (error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION') {
        fail(`That time was busy for a moment. Please press "${button}" again.`);
      } else fail(userMessage(error));
    } finally {
      inFlight.current = false;
      setBusy(false);
      setSending(false);
    }
  };

  /**
   * Gives up the held time. Never books: after an unanswered booking the release decides, because the server refuses
   * it (422) once a booking was made from the hold, and refuses a late booking once the hold is released.
   */
  const release = async (held: Held, body?: BookBody, button = '') => {
    const unanswered = bookUnknown;
    setBusy(true);
    setSending(true);
    setMessage(null);
    try {
      await releaseHold(held.reservation_id);
      startAgain(unanswered ? 'The time was released. Your earlier request did not book it.' : 'The time was released.', 'info');
    } catch (error) {
      const status = error instanceof ApiError ? error.status : 0;
      // 422: this hold is already a booking.
      if (status === 422 && unanswered && body) await book(body, button, { leaving: true });
      else if (status === 422) fail(`${refusalText(error as ApiError)} ${CHECK_FIRST}`, true);
      else if (unanswered && status === 404) startAgain(`${HOLD_ENDED} ${CHECK_FIRST}`, 'error', true);
      else if (unanswered) fail(`We still do not know whether your booking was made, so this time was not released. ${CHECK_FIRST}`, true);
      else startAgain('We could not release the time. It is released automatically when the hold ends.');
    } finally {
      setBusy(false);
      setSending(false);
    }
  };

  /** The terms were read after all, by a retry, for a booking refused for want of them. */
  const lateTerms = (terms: Terms | null) => {
    if (message?.text === NOTHING_BOOKED) fail(terms ? TERMS_CHANGED : UPDATE_REQUIRED);
  };

  return { hold, booked, message, busy, sending, holdUnknown, bookUnknown, lateTerms, holdTime, book, release, expire: () => startAgain(HOLD_ENDED), clearMessage: () => setMessage(null) };
}
