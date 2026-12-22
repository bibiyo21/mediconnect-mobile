/**
 * Arriving for an in-person visit. The clinic's staff check the patient in (the server has no self check-in), so this
 * says what to show at the desk and reads the visit again to see whether they have.
 */
import { StyleSheet, Text } from 'react-native';
import { Button, Card, Notice } from '@/components/ui';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import type { AppointmentDetail } from './api';
import { when } from './copy';

interface Props {
  visit: AppointmentDetail;
  offline: boolean;
  refreshing: boolean;
  onRefresh: () => void;
}

export function CheckInCard({ visit, offline, refreshing, onRefresh }: Props) {
  const styles = useThemedStyles(createStyles);
  // Nothing to arrive at online, and a visit waiting for a new time should not send the patient to the clinic.
  const waiting = visit.status === 'CONFIRMED' && visit.location !== null && !visit.needs_rescheduling;
  if (!visit.checked_in_at && !waiting) return null;

  return (
    <Card title="Check-in">
      {visit.checked_in_at ? (
        // Announced when a refresh finds it.
        <Notice tone="success" message={`Checked in on ${when(visit.checked_in_at)}.${visit.status === 'CHECKED_IN' ? ' Wait for the clinic to call you.' : ''}`} />
      ) : (
        <>
          <Text style={styles.body}>When you arrive, show this reference at the desk:</Text>
          <Text style={styles.reference} selectable>{visit.reference_code}</Text>
          <Text style={styles.body}>The clinic’s staff check you in. You cannot check in from the app.</Text>
          <Button label="Refresh check-in status" variant="secondary" loading={refreshing} disabled={offline} onPress={onRefresh} />
        </>
      )}
    </Card>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary }, reference: { ...typography.heading, color: c.textPrimary } });
