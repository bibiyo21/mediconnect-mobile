/** The doctor's own earnings and payouts, read only (6M-6). Held in memory only. */
import { unwrap, type components } from '@mediconnect/api-client';
import { take } from '@/features/walkins/api';
import { api } from '@/lib/api';
import { centavosToPesos } from '@/lib/money';

export type Earnings = components['schemas']['MyEarningsResource'];
export type Payout = components['schemas']['PayoutResource'];
export type PayoutPage = { items: Payout[]; next: number | null };

export const earningsKeys = { all: ['doctor-money'] as const, summary: ['doctor-money', 'summary'] as const, payouts: ['doctor-money', 'payouts'] as const };

export async function fetchEarnings(): Promise<Earnings> {
  return unwrap(await api.GET('/doctors/me/earnings'));
}

export async function fetchPayouts(page: number): Promise<PayoutPage> {
  const result = await api.GET('/doctors/me/payouts', { params: { query: { page } } });
  const items = take<Payout[]>(result);
  const meta = (result.data as { meta?: { last_page?: number } | string } | undefined)?.meta;
  return { items, next: typeof meta === 'object' && page < (meta.last_page ?? 1) ? page + 1 : null };
}

/** 1234567 centavos → "₱12,345.67". Integers and strings only. */
export const peso = ({ amount }: { amount: number }) => `₱${centavosToPesos(amount).replace(/\B(?=(\d{3})+\.)/g, ',')}`;

export const PAYOUT_STATUS: Record<Payout['status'], string> = {
  DRAFT: 'Being prepared',
  APPROVED: 'Approved, not yet sent',
  PROCESSING: 'Being sent',
  PAID: 'Paid',
  FAILED: 'Failed',
  CANCELLED: 'Cancelled',
};
