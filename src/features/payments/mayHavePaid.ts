import { fetchPayment } from './api';

/**
 * False only where the payment read proves no money arrived; a failed read proves nothing. The server answers with the payment that
 * counts, received money first. A visit's own money lines do not show money that came after a staff waiver.
 */
export async function mayHavePaid(appointmentId: string): Promise<boolean> {
  try {
    const payment = await fetchPayment(appointmentId, true);
    return !!payment && (payment.paid_at !== null || payment.refund !== null || payment.under_review);
  } catch {
    return true;
  }
}
