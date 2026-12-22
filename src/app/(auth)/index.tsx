import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { BrandMark, Button, Notice, Screen } from '@/components/ui';
import { formatManilaDate } from '@/lib/dates';
import { OpenSessionNotice } from '@/features/session/OpenSessionNotice';
import { useSession } from '@/features/session/SessionProvider';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

export default function Welcome() {
  const styles = useThemedStyles(createStyles);
  const { signOutReason, signOutDetail } = useSession();
  return (
    <Screen topInset>
      <View style={styles.hero}>
        <BrandMark size={72} />
        <Text accessibilityRole="header" style={styles.brand}>
          MediConnect
        </Text>
        <Text style={styles.tagline}>Find doctors, book consultations and keep your care in one place.</Text>
      </View>
      {signOutReason === 'expired' ? <Notice tone="warning" message="Your session ended. Please sign in again." /> : null}
      <OpenSessionNotice reason={signOutReason} />
      {signOutReason === 'unconfirmed' ? (
        <Notice tone="warning" message="You are signed out on this phone. We could not tell our server. You can end this device under Signed-in devices the next time you sign in." />
      ) : null}
      {signOutReason === 'tokenKept' ? <Notice tone="warning" message="You are signed out. This phone could not delete its saved sign-in, which no longer works." /> : null}
      {signOutReason === 'tokenKeptUnconfirmed' ? (
        <Notice tone="error" message="This phone could not delete your saved sign-in, and we could not tell our server. The app may open signed in again. If it does, sign out again." />
      ) : null}
      {signOutReason === 'deletionRequested' ? (
        <Notice tone="info" message={`Your account is scheduled for deletion${signOutDetail ? ` on ${formatManilaDate(signOutDetail)}` : ''}. To keep it, sign in before then.`} />
      ) : null}
      <View style={styles.actions}>
        <Button label="Sign in" onPress={() => router.push('/sign-in')} />
        <Button label="Create an account" variant="secondary" onPress={() => router.push('/register/contact')} />
      </View>
      <Text style={styles.disclaimer}>MediConnect does not provide emergency care. In an emergency, call 911 or go to the nearest emergency room.</Text>
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    hero: { flex: 1, justifyContent: 'center', gap: space[3], paddingVertical: space[8] },
    brand: { ...typography.display, color: c.primary },
    tagline: { ...typography.body, color: c.textMuted },
    actions: { gap: space[2] },
    disclaimer: { ...typography.small, color: c.textMuted, textAlign: 'center' },
  });
