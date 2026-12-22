import { StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, LinkButton, Notice, StateView } from '@/components/ui';
import { session } from '@/lib/api';
import { checkSession } from '@/features/session/SessionProvider';
import { size, space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/** Web build, before the navigator exists: is someone signed in? */
export function SessionCheck({ state }: { state: 'loading' | 'unavailable' }) {
  const styles = useThemedStyles(createStyles);
  return (
    <SafeAreaView style={styles.screen}>
      {state === 'loading' ? (
        <StateView state="loading" message="Checking your sign-in" />
      ) : (
        <>
          <Text accessibilityRole="header" style={styles.title}>
            MediConnect
          </Text>
          <Notice tone="error" message="We could not check your sign-in. You may still be signed in." />
          <Button label="Try again" onPress={() => void checkSession()} />
          <LinkButton label="Sign in instead" onPress={() => void session.signOut('unverified')} />
        </>
      )}
    </SafeAreaView>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    screen: { flex: 1, width: '100%', maxWidth: size.contentMax, alignSelf: 'center', justifyContent: 'center', gap: space[4], padding: space[4], backgroundColor: c.background },
    title: { ...typography.title, color: c.textPrimary },
  });
