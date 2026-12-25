import { ApiError } from '@mediconnect/api-client';
import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { AppState, Platform, StyleSheet, Text } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { fetchVisit, visitKeys } from '@/features/appointments/api';
import { statusLabel, when } from '@/features/appointments/copy';
import { stateText, waivedText } from '@/features/appointments/money';
import { useNow } from '@/features/appointments/useNow';
import { fetchLatestPayment, type Payment } from '@/features/payments/api';
import { isOpen, outcome } from '@/features/payments/copy';
import { useOffline } from '@/features/presence/hooks';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/**
 * Where the payment provider sends the payer back (the server's return address for this app). It carries no result and
 * nothing in it is read: the server is asked for the latest payment, also when the app lost track of it.
 */
export default function PaymentReturn() {
  const styles = useThemedStyles(createStyles);
  const offline = useOffline();
  const back = router.canGoBack();
  const read = useQuery({ queryKey: ['payments', 'latest'], queryFn: fetchLatestPayment, staleTime: 0, refetchOnMount: 'always' });
  const { data: payment, refetch } = read;

  // iOS leaves the in-app browser over the app. The other platforms have nothing to close.
  useEffect(() => {
    if (Platform.OS === 'ios') void Promise.resolve(WebBrowser.dismissBrowser()).catch(() => undefined);
  }, []);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refetch();
    });
    return () => sub?.remove();
  }, [refetch]);

  const forbidden = read.error instanceof ApiError && read.error.status === 403;
  return (
    <Screen title="Back from the payment page">
      <Text style={styles.body}>Coming back here does not confirm a payment. This shows what we have received for your latest one.</Text>
      {forbidden ? (
        <StateView state="empty" message="This account cannot see payments. If you paid from another account, sign in with that account." />
      ) : payment === undefined ? (
        read.isError ? (
          <StateView state="error" message={`${userMessage(read.error)} Do not pay again until you can see your payment.`} onRetry={() => refetch()} />
        ) : offline ? (
          <StateView state="error" message="You are offline. Connect to see your payment. Do not pay again before you have checked." onRetry={() => refetch()} />
        ) : (
          <StateView state="loading" message="Checking your payment" />
        )
      ) : (
        <>
          {offline ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
          {read.isError && !offline ? <Notice tone="warning" message="We could not check your payment just now. Do not pay again until you can see it." /> : null}
          {payment === null ? (
            <StateView state="empty" message="We found no payment. If you paid from another account, sign in with that account. Do not pay again before you have checked." />
          ) : (
            <Latest payment={payment} />
          )}
          <Button label="Check payment status" variant="secondary" loading={read.isRefetching} disabled={offline} onPress={() => void refetch()} />
        </>
      )}
      <Button label={back ? 'Go back' : 'See my visits'} onPress={() => (back ? router.back() : router.replace('/appointments'))} />
    </Screen>
  );
}

/** The payment, with its visit's doctor and time when they can be read. */
function Latest({ payment }: { payment: Payment }) {
  const styles = useThemedStyles(createStyles);
  const id = payment.payable_id;
  const visit = useQuery({ queryKey: visitKeys.one(id), queryFn: () => fetchVisit(id) });
  const { tone, text } = outcome(payment);
  // The visit's own words only where its read agrees with the payment's; an older read says nothing.
  const same = visit.data?.status === payment.appointment_status ? visit.data : undefined;
  const ended = { status: payment.appointment_status, expiry_reason: payment.expiry_reason };
  const now = useNow([same?.confirm_by], same?.skew);
  const state = same ? stateText(same, now, payment.refund) : null;
  const waived = same ? waivedText(same) : null;
  return (
    <Card title={visit.data ? when(visit.data.starts_at) : 'Your latest payment'}>
      {visit.data ? <Text style={styles.body}>{`${visit.data.doctor.display_name} · ${visit.data.service.name}`}</Text> : null}
      {visit.isError ? <Text style={styles.meta}>We could not load the visit details just now.</Text> : null}
      {state ? <Notice tone={payment.appointment_status === 'PENDING_CONFIRMATION' ? 'warning' : 'info'} message={state} /> : null}
      {waived ? <Notice tone="info" message={waived} /> : null}
      <Notice tone={tone} message={isOpen(payment) && !payment.under_review ? `${text} If you have paid, do not pay again.` : text} />
      <Text style={styles.meta}>{`Visit: ${statusLabel(same ?? ended)}`}</Text>
      {payment.can_start_payment ? <Text style={styles.body}>You can start a new payment from this visit, while the time is still reserved.</Text> : null}
      <Button label="Open this visit" variant="secondary" onPress={() => router.push({ pathname: '/appointments/[id]', params: { id } })} />
    </Card>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary }, meta: { ...typography.small, color: c.textMuted } });
