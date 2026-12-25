import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { BrandIcon, Button, Card, Notice, Screen, TextField, type BrandIconName } from '@/components/ui';
import { fetchMe } from '@/features/auth/api';
import { fetchUnreadCount, notificationKeys } from '@/features/notifications/api';
import { useRealtimeStatus } from '@/features/realtime/RealtimeProvider';
import { LIVE_STATUSES } from '@/features/walkins/patientApi';
import { useMyEntries } from '@/features/walkins/patientHooks';
import { STATUS_SHORT, TURN_BANNER } from '@/features/walkins/patientCopy';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { useScreenInterval } from '@/features/realtime/useScreenInterval';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';

/**
 * Home shell. Each card names a feature that arrives with a later phase; none
 * of them calls an endpoint that does not exist yet (development-roadmap.md).
 */
const UPCOMING: readonly { icon: BrandIconName; title: string; body: string; phase: string }[] = [
  { icon: 'book-appointment', title: 'Online consultations', body: 'Book online consultations.', phase: 'Phases 4–6' },
];

export default function Home() {
  const styles = useThemedStyles(createStyles);
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  const name = me.data?.profile?.first_name;
  // Only accounts with the PATIENT role have a patient profile; staff-only accounts do not ask.
  const mine = useMyEntries(me.data?.roles.includes('PATIENT') ?? false);
  const live = (mine.data ?? []).filter((e) => LIVE_STATUSES.includes(e.status));
  const refetchInterval = useScreenInterval(useRealtimeStatus().refetchInterval);
  // The count only; the hint for a new notification refetches it.
  const notices = useQuery({ queryKey: notificationKeys.unread, queryFn: fetchUnreadCount, refetchInterval });
  useRefetchOnFocus(() => {
    void notices.refetch();
    if (me.data?.roles.includes('PATIENT')) void mine.refetch();
  });
  const unread = notices.data !== undefined ? notices.data : notices.isError ? null : 0;
  const [query, setQuery] = useState('');
  const search = () => router.push(query.trim() ? { pathname: '/search', params: { q: query.trim() } } : '/search');

  return (
    <Screen topInset title={name ? `Hello, ${name}` : 'Hello'} subtitle="Welcome to MediConnect.">
      <Notice tone="warning" message="In an emergency, call 911 or go to the nearest emergency room. MediConnect is not for emergencies." />
      <Button label={unread === null ? 'Notifications, unread count not available' : unread > 0 ? `Notifications, ${unread} unread` : 'Notifications'} variant="secondary" onPress={() => router.push('/notifications')} />
      {me.data?.roles.includes('DOCTOR') ? (
        <Card title="Clinic day">
          <Text style={styles.body}>Check in or out, take a break, and see today’s shifts at your clinics.</Text>
          <Button label="Open clinic day" onPress={() => router.push('/doctor/presence')} />
        </Card>
      ) : null}
      {live.length ? (
        <Card title="Your walk-in place">
          {live.map((e) => (
            <View key={e.id} style={styles.item}>
              <View style={styles.itemText}>
                <Text style={styles.itemTitle}>{e.status === 'CALLED' ? TURN_BANNER : `${e.label} · ${STATUS_SHORT[e.status]}`}</Text>
                <Text style={styles.body}>{[e.doctor_name, e.location_name].filter(Boolean).join(' · ')}</Text>
                <Button label={`View place ${e.label}`} variant={e.status === 'CALLED' ? 'primary' : 'secondary'} onPress={() => router.push({ pathname: '/walkin/[id]', params: { id: e.id } })} />
              </View>
            </View>
          ))}
        </Card>
      ) : null}
      {me.data?.roles.includes('PATIENT') ? (
        <Card title="My visits">
          <Text style={styles.body}>See your booked visits and your family members’.</Text>
          <Button label="Open my visits" variant="secondary" onPress={() => router.push('/appointments')} />
        </Card>
      ) : null}
      <Card title="Find a doctor">
        <View style={styles.item}>
          <BrandIcon name="find-a-doctor" size={40} />
          <View style={styles.itemText}>
            <Text style={styles.body}>Search doctors whose PRC licence was checked by MediConnect, by name, specialty, clinic or city.</Text>
          </View>
        </View>
        <View accessibilityRole="search" style={styles.search}>
          <TextField
            label="Search doctors"
            placeholder="For example pedia or Dr. Santos"
            value={query}
            onChangeText={setQuery}
            onSubmitEditing={search}
            returnKeyType="search"
            autoCapitalize="none"
            autoCorrect={false}
            maxLength={100}
          />
          <Button label="Search" onPress={search} />
        </View>
      </Card>
      <Card title="Coming soon to MediConnect">
        <Text style={styles.soon}>Your account is ready. This is on the way:</Text>
        {UPCOMING.map((item) => (
          <View key={item.title} style={styles.item} accessible accessibilityLabel={`${item.title}. ${item.body}`}>
            <BrandIcon name={item.icon} size={40} />
            <View style={styles.itemText}>
              <Text style={styles.itemTitle}>{item.title}</Text>
              <Text style={styles.body}>{item.body}</Text>
            </View>
          </View>
        ))}
      </Card>
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    soon: { ...typography.body, color: c.textSecondary },
    search: { gap: space[3], paddingTop: space[3] },
    item: { flexDirection: 'row', alignItems: 'flex-start', gap: space[3], paddingTop: space[3] },
    itemText: { flex: 1, gap: space[1] },
    itemTitle: { ...typography.label, color: c.textPrimary },
  });
