import { fetchPayment } from './api';
import { moneyRefund } from './copy';

/**
 * What the visit's payment says about money. `mayHavePaid` is false only where the payment read proves no money arrived; a failed
 * read proves nothing. The server answers with the payment that counts, received money first. A visit's own money lines do not
 * show money that came after a staff waiver.
 */
export async function readMoney(appointmentId: string): Promise<{ mayHavePaid: boolean; refunded: boolean }> {
  try {
    const payment = await fetchPayment(appointmentId);
    if (!payment) return { mayHavePaid: false, refunded: false };
    return { mayHavePaid: payment.paid_at !== null || payment.refund !== null || payment.under_review, refunded: !!moneyRefund(payment) };
  } catch {
    return { mayHavePaid: true, refunded: false };
  }
}

export const mayHavePaid = async (appointmentId: string): Promise<boolean> => (await readMoney(appointmentId)).mayHavePaid;
