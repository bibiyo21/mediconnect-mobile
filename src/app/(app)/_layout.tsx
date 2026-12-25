import { router, Stack, type Href } from 'expo-router';
import { useEffect } from 'react';
import { homeWhenFirst } from '@/components/HomeHeaderLink';
import { TwoStepRequired } from '@/features/auth/TwoStepRequired';
import { registerForPush } from '@/features/notifications/push';
import { RealtimeProvider } from '@/features/realtime/RealtimeProvider';
import { useSession } from '@/features/session/useSession';
import { takePendingVisit } from '@/lib/pendingLink';
import { useNavigationTheme, useTheme } from '@/theme/useTheme';

/** These have a Home button of their own on the page, so their header offers none: one way home, not two. */
const OWN_HOME = new Set(['appointments/index', 'notifications', 'clinic-invitations']);

export default function AppLayout() {
  // A visit link opened while signed out is followed after sign-in. Deferred: the navigator mounts first.
  useEffect(() => {
    const timer = setTimeout(() => {
      const id = takePendingVisit();
      if (id) router.push(`/appointments/${id}` as Href);
    }, 0);
    return () => clearTimeout(timer);
  }, []);

  // Does nothing until the app has a push module (features/notifications/push).
  useEffect(() => {
    void registerForPush().catch(() => undefined);
  }, []);

  const { colors } = useTheme();
  const nav = useNavigationTheme(colors);
  const { mfaOwed } = useSession();
  // The server refuses this account everywhere: no screen, no socket and no polling until it signs out.
  if (mfaOwed) return <TwoStepRequired setupUrl={mfaOwed.setupUrl} />;
  return (
    <RealtimeProvider>
      <Stack screenOptions={({ navigation, route }) => ({ ...nav.stack, headerBackButtonDisplayMode: 'minimal', ...(OWN_HOME.has(route.name) ? null : homeWhenFirst(navigation, route)) })}>
        {/* The title names the back link on pushed screens ("MediConnect, back"), not the route group. */}
        <Stack.Screen name="(tabs)" options={{ headerShown: false, title: 'MediConnect' }} />
        <Stack.Screen name="notifications" options={{ title: 'Notifications' }} />
        <Stack.Screen name="devices" options={{ title: 'Signed-in devices' }} />
        <Stack.Screen name="clinic-invitations" options={{ title: 'Clinic invitations' }} />
        <Stack.Screen name="profile" options={{ title: 'Your profile' }} />
        <Stack.Screen name="change-password" options={{ title: 'Change password' }} />
        <Stack.Screen name="contact" options={{ title: 'Contact details' }} />
        <Stack.Screen name="family/index" options={{ title: 'Family members' }} />
        <Stack.Screen name="family/new" options={{ title: 'Add a family member' }} />
        <Stack.Screen name="family/[id]" options={{ title: 'Family member' }} />
        <Stack.Screen name="hmo-cards/index" options={{ title: 'HMO cards' }} />
        <Stack.Screen name="hmo-cards/new" options={{ title: 'Add a card' }} />
        <Stack.Screen name="hmo-cards/[id]" options={{ title: 'Edit card' }} />
        <Stack.Screen name="delete-account" options={{ title: 'Delete your account' }} />
        <Stack.Screen name="doctor/index" options={{ title: 'Doctor profile' }} />
        <Stack.Screen name="doctor/documents" options={{ title: 'Licence documents' }} />
        <Stack.Screen name="doctor/start" options={{ title: 'Register as a doctor' }} />
        <Stack.Screen name="doctor/edit" options={{ title: 'Edit doctor profile' }} />
        <Stack.Screen name="doctor/clinics" options={{ title: 'Your clinics' }} />
        <Stack.Screen name="doctor/services" options={{ title: 'Services and fees' }} />
        <Stack.Screen name="doctor/appointments" options={{ title: 'My appointments' }} />
        <Stack.Screen name="doctor/schedule" options={{ title: 'Weekly schedule' }} />
        <Stack.Screen name="doctor/schedule-edit" options={{ title: 'Schedule' }} />
        <Stack.Screen name="doctor/time-off" options={{ title: 'Time off and extra hours' }} />
        <Stack.Screen name="doctor/presence" options={{ title: 'Clinic day' }} />
        <Stack.Screen name="doctor/queue" options={{ title: 'Walk-in queue' }} />
        <Stack.Screen name="doctor/check-in" options={{ title: 'Check in' }} />
        <Stack.Screen name="doctor/check-out" options={{ title: 'Check out' }} />
        <Stack.Screen name="doctor/earnings" options={{ title: 'Earnings and payouts' }} />
        <Stack.Screen name="doctor/hmos" options={{ title: 'Online HMO acceptance' }} />
        <Stack.Screen name="search" options={{ title: 'Find a doctor' }} />
        <Stack.Screen name="directory/index" options={{ title: 'Doctors' }} />
        <Stack.Screen name="directory/doctor/[id]" options={{ title: 'Doctor' }} />
        <Stack.Screen name="directory/clinic/[id]" options={{ title: 'Clinic' }} />
        <Stack.Screen name="directory/book/[doctorId]" options={{ title: 'Book a visit' }} />
        <Stack.Screen name="directory/walkin/[serviceId]" options={{ title: 'Join walk-in queue' }} />
        <Stack.Screen name="appointments/index" options={{ title: 'My visits' }} />
        <Stack.Screen name="appointments/[id]" options={{ title: 'Visit' }} />
        <Stack.Screen name="payments/return" options={{ title: 'Payment' }} />
        <Stack.Screen name="walkin/[id]" options={{ title: 'Your walk-in place' }} />
      </Stack>
    </RealtimeProvider>
  );
}
