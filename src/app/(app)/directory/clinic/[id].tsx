import { useQuery } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Linking, StyleSheet, Text, View } from 'react-native';
import { Card, LinkButton, Notice, Screen, StateView } from '@/components/ui';
import { BOOKING_NOTICE, DAYS, fetchClinic, fetchClinicDoctors } from '@/features/directory/api';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/** A clinic's public page: branches, hours, services and doctors (read only). */
export default function DirectoryClinic() {
  const styles = useThemedStyles(createStyles);
  const { id } = useLocalSearchParams<{ id: string }>();
  const clinic = useQuery({ queryKey: ['directory-clinic', id], queryFn: () => fetchClinic(id) });
  const doctors = useQuery({ queryKey: ['directory-clinic-doctors', id], queryFn: () => fetchClinicDoctors(id) });

  if (clinic.isPending) return <Screen title="Clinic"><StateView state="loading" message="Loading clinic" /></Screen>;
  if (clinic.isError) return <Screen title="Clinic"><StateView state="error" message={userMessage(clinic.error)} onRetry={() => clinic.refetch()} /></Screen>;
  const c = clinic.data;
  // The server can send closures of branches it does not list; unnamed, they would read as the whole clinic.
  const closures = c.upcoming_closures.filter((x) => x.clinic_location_id === null || c.locations.some((l) => l.id === x.clinic_location_id));

  return (
    <Screen title={c.name} subtitle={c.description ?? c.organization_name}>
      <Notice tone="info" message={BOOKING_NOTICE} />
      {c.locations.map((l) => {
        const here = (doctors.data ?? []).filter((d) => d.location_ids.includes(l.id));
        return (
          <Card key={l.id} title={l.name}>
            <Text style={styles.body}>{[l.address_line1, l.address_line2, l.barangay, l.city, l.province].filter(Boolean).join(', ')}</Text>
            {l.phone ? (
              // The number stays readable if the device cannot place a call.
              <LinkButton label={`Call ${l.phone}`} onPress={() => void Linking.openURL(`tel:${l.phone!.replace(/[^+\d]/g, '')}`).catch(() => undefined)} />
            ) : null}
            <View style={styles.hours} accessibilityLabel="Opening hours">
              {DAYS.map((day, i) => {
                const ranges = l.operating_hours.filter((h) => h.day_of_week === i + 1).map((h) => `${h.opens_at}–${h.closes_at}`);
                return (
                  <View key={day} style={styles.hourRow}>
                    <Text style={styles.day}>{day}</Text>
                    <Text style={styles.meta}>{ranges.length ? ranges.join(', ') : 'Closed'}</Text>
                  </View>
                );
              })}
            </View>
            {here.length ? <Text style={styles.label}>Doctors here</Text> : null}
            {here.map((d) => <LinkButton key={d.id} label={`${d.display_name}${d.primary_specialty ? `, ${d.primary_specialty}` : ''}`} onPress={() => router.push(`/directory/doctor/${d.id}`)} />)}
          </Card>
        );
      })}
      {closures.length ? (
        <Card title="Upcoming closures and special hours">
          {closures.map((x) => {
            const branch = c.locations.find((l) => l.id === x.clinic_location_id)?.name;
            const hours = x.is_closed ? 'Closed' : `${x.special_opens_at}–${x.special_closes_at}`;
            return (
              <Text key={`${x.clinic_location_id}-${x.date}-${x.name}`} style={styles.body}>
                {`${formatManilaDate(`${x.date}T00:00:00+08:00`)} · ${x.name} · ${hours}${branch ? ` (${branch})` : ''}`}
              </Text>
            );
          })}
        </Card>
      ) : null}
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
    label: { ...typography.label, color: c.textPrimary },
    hours: { gap: space[1] },
    hourRow: { flexDirection: 'row', justifyContent: 'space-between', gap: space[3] },
    day: { ...typography.small, color: c.textPrimary },
  });
