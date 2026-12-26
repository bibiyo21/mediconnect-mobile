/** The part-payments the clinic recorded for a self-pay visit. Its statement, not a receipt. */
import { StyleSheet, Text } from 'react-native';
import { Card } from '@/components/ui';
import { formatManilaDate } from '@/lib/dates';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import type { AppointmentDetail } from './api';
import { fee } from './copy';

const METHODS = { CASH: 'Cash', CARD: 'Card', BANK_TRANSFER: 'Bank transfer', OTHER: 'Other' };

export function DeskPayments({ payments }: { payments: NonNullable<AppointmentDetail['desk_payments']> }) {
  const styles = useThemedStyles(createStyles);
  return (
    <Card>
      {payments.map((p) => (
        <Text key={p.id} style={styles.body}>{`${formatManilaDate(p.recorded_at)} · ${METHODS[p.method ?? 'OTHER']} · ${fee({ amount: p.amount_collected })}`}</Text>
      ))}
      <Text style={styles.meta}>The clinic recorded these payments. If something is wrong, contact the clinic. This is not an official receipt.</Text>
    </Card>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary }, meta: { ...typography.small, color: c.textMuted } });
