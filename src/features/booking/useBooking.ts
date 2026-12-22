/**
 * The hold, then book, state. A hold names the patient, so who the visit is for is chosen before the time is held.
 * Nothing is persisted and nothing about the patient goes into the route.
 */
import { ApiError } from '@mediconnect/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { visitKeys } from '@/features/appointments/api';
import { IntentKeys } from '@/features/walkins/idempotency';
import { session } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { bookAppointment, holdSlot, releaseHold, type Appointment, type BookBody, type Hold } from './api';
import { CHECK_FIRST, HOLD_ENDED, inDoubt, keepsKey, refusalText, UNKNOWN_HOLD } from './flow';

export type Held = Hold & {
  /** False when the device clock is already past the expiry the moment the hold arrives: no countdown then. */
  counting: boolean;
};

export function useBooking(refetchTimes: () => unknown) {
  const queryClient = useQueryClient();
  const [keys] = useState(() => new IntentKeys());
  const [hold, setHold] = useState<Held | null>(null);
  const [booked, setBooked] = useState<Appointment | null>(null);
  const [message, setMessage] = useState<{ tone: 'info' | 'error'; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  // An unanswered request: the same one is the only one that may be sent again.
  const [holdUnknown, setHoldUnknown] = useState(false);
  const [bookUnknown, setBookUnknown] = useState(false);

  const fail = (text: string) => setMessage({ tone: 'error', text });

  // Native refreshes its token by itself. The web build's cookie session has ended if the server says 401.
  const expired = (error: unknown) => {
    if (error instanceof ApiError && error.status === 401 && session.mode === 'cookie') void session.signOut('expired');
  };

  /** The hold is over: say why and read the open times again. */
  const startAgain = (text: string, tone: 'info' | 'error' = 'error') => {
    setHold(null);
    setBookUnknown(false);
    setMessage({ tone, text });
    void refetchTimes();
  };

  const holdTime = async (slotId: string, patientId: string) => {
    const intent = `hold|${slotId}|${patientId}`;
    setBusy(true);
    setMessage(null);
    try {
      const made = await holdSlot({ slot_id: slotId, patient_profile_id: patientId }, keys.keyFor(intent));
      keys.settle(intent, false);
      setHoldUnknown(false);
      setHold({ ...made, counting: Date.parse(made.expires_at) > Date.now() });
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      expired(error);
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

  /** `leaving`: the patient wants another time while an earlier booking request is unanswered. */
  const book = async (body: BookBody, button: string, leaving = false) => {
    const intent = `book|${body.reservation_id}|${body.payer_type}|${body.hmo_membership_id ?? ''}`;
    setBusy(true);
    setMessage(null);
    try {
      const made = await bookAppointment(body, keys.keyFor(intent));
      keys.settle(intent, false);
      if (leaving) setMessage({ tone: 'info', text: 'Your earlier request had booked this visit, so the time was not released. To give it up, cancel it in My visits.' });
      setBooked(made);
      void queryClient.invalidateQueries({ queryKey: visitKeys.all });
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      expired(error);
      if (error instanceof ApiError && (error.code === 'SLOT_UNAVAILABLE' || error.status === 404)) {
        const why = error.status === 404 ? HOLD_ENDED : error.message;
        startAgain(bookUnknown || why.includes('already used') ? `${why} ${CHECK_FIRST}` : why);
      } else if (error instanceof ApiError && error.status === 422) {
        setBookUnknown(false);
        fail(refusalText(error));
      } else if (bookUnknown || inDoubt(error)) {
        setBookUnknown(true);
        fail(leaving ? `We still do not know whether your booking was made, so this time was not released. ${CHECK_FIRST}` : `We do not know whether your booking was made. Press "${button}" again; it will not book twice.`);
      } else if (error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION') {
        fail(`That time was busy for a moment. Please press "${button}" again.`);
      } else fail(userMessage(error));
    } finally {
      setBusy(false);
    }
  };

  const release = async (held: Held) => {
    setBusy(true);
    setMessage(null);
    try {
      await releaseHold(held.reservation_id);
      startAgain('The time was released.', 'info');
    } catch (error) {
      expired(error);
      // 422: this hold is already a booking.
      if (error instanceof ApiError && error.status === 422) fail(`${refusalText(error)} ${CHECK_FIRST}`);
      else startAgain('We could not release the time. It is released automatically when the hold ends.');
    } finally {
      setBusy(false);
    }
  };

  return { hold, booked, message, busy, holdUnknown, bookUnknown, holdTime, book, release, expire: () => startAgain(HOLD_ENDED), clearMessage: () => setMessage(null) };
}
