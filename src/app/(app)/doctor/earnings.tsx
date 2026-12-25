import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { StyleSheet, Text } from 'react-native';
import { Card, Notice, Button, Screen, StateView } from '@/components/ui';
import { earningsKeys, fetchEarnings, fetchPayouts, PAYOUT_STATUS, peso } from '@/features/earnings/api';
import { useOffline } from '@/features/presence/hooks';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { useScreenInterval } from '@/features/realtime/useScreenInterval';

/** What the doctor can be paid and what has been paid. Read only: MediConnect finance makes the payouts. */
export default function DoctorEarnings() {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const refetchInterval = useScreenInterval(useRealtimeStatus().refetchInterval);
  const summary = useQuery({ queryKey: earningsKeys.summary, queryFn: fetchEarnings, refetchInterval });
  const payouts = useInfiniteQuery({
    queryKey: earningsKeys.payouts,
    queryFn: ({ pageParam }) => fetchPayouts(pageParam),
    initialPageParam: 1,
    getNextPageParam: (page) => page.next,
  });
  const reload = () => {
    void summary.refetch();
    void payouts.refetch();
  };
  useRefetchOnFocus(reload);

  const money = summary.data;
  const items = payouts.data?.pages.flatMap((p) => p.items) ?? [];
  const failed = summary.error ?? payouts.error;
  const loading = !failed && (!money || !payouts.data);

  return (
    <Screen title="Earnings and payouts">
      {offline && money ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {!offline && money && failed ? <Notice tone="warning" message="This may be out of date." /> : null}
      {loading ? (
        offline ? (
          <StateView state="error" message="You are offline. Connect to the internet to see your earnings." onRetry={reload} />
        ) : (
          <StateView state="loading" message="Loading your earnings" />
        )
      ) : null}
      {failed ? <StateView state="error" message={userMessage(failed)} onRetry={payouts.isFetchNextPageError ? () => void payouts.fetchNextPage() : reload} /> : null}

      {money ? (
        <Card title="Ready to be paid">
          <Text style={styles.amount}>{peso(money.withdrawable)}</Text>
          <Text style={styles.body}>{`Smallest payout: ${peso(money.minimum_amount)}. Money becomes ready ${money.hold_days_after_completion} days after a visit is completed, cancelled or missed. Money with an open refund is held until the refund is finished. Payouts being prepared, sent or paid are already taken off this amount. A cancelled payout is added back.`}</Text>
          {money.withdrawable.kept > 0 ? (
            <Text style={styles.body}>{`From completed visits: ${peso({ amount: money.withdrawable.completed })}. Kept from cancelled or missed visits: ${peso({ amount: money.withdrawable.kept })}.`}</Text>
          ) : null}
          {money.on_hold.amount > 0 ? <Text style={styles.body}>{`Not ready yet: ${peso(money.on_hold)}, from visits completed, cancelled or missed less than ${money.hold_days_after_completion} days ago.`}</Text> : null}
          {money.open_refunds.amount > 0 ? <Text style={styles.body}>{`Held for open refunds: ${peso(money.open_refunds)}. Some or all of it may be returned to the patient.`}</Text> : null}
          {money.account ? (
            <>
              <Text style={styles.body}>{`Payouts go to ${money.account.bank_code}, ${money.account.account_name}, ${money.account.masked_number}`}</Text>
              {money.account.verification_status === 'PENDING' ? <Notice tone="info" message="This account is waiting to be checked. Nothing is paid to it until then." /> : null}
            </>
          ) : (
            <Notice tone="info" message="No payout account is set up yet. Contact MediConnect support." />
          )}
        </Card>
      ) : null}

      {payouts.data && items.length === 0 ? <StateView state="empty" message="You have no payouts yet." /> : null}
      {items.map((p) => (
        <Card key={p.id} title={peso(p.amount)}>
          <Text style={styles.label}>{PAYOUT_STATUS[p.status]}</Text>
          <Text style={styles.meta}>{p.paid_at ? `Paid ${formatManilaDate(p.paid_at)}` : `Created ${formatManilaDate(p.created_at)}`}</Text>
          {p.account ? <Text style={styles.meta}>{`To ${p.account.bank_code} ${p.account.masked_number}`}</Text> : null}
          {p.status === 'PAID' && p.bank_reference ? <Text style={styles.meta}>{`Bank reference ${p.bank_reference}`}</Text> : null}
        </Card>
      ))}
      {payouts.hasNextPage && !payouts.isError ? <Button label="Show more" variant="secondary" loading={payouts.isFetchingNextPage} disabled={offline} onPress={() => payouts.fetchNextPage()} /> : null}
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    amount: { ...typography.title, color: c.textPrimary },
    label: { ...typography.label, color: c.textPrimary },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
