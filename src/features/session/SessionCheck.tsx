import { StyleSheet, Text } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, LinkButton, Notice, StateView } from '@/components/ui';
import { session } from '@/lib/api';
import { size, space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { SignOutBrowserButton } from './OpenSessionNotice';

interface Props {
  state: 'loading' | 'unavailable' | 'refused';
  onRetry: () => void;
}

/** Web build, before the navigator exists or over a tab shown again: is someone signed in? */
export function SessionCheck({ state, onRetry }: Props) {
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
          {state === 'refused' ? (
            <>
              <Notice tone="error" message="This account cannot be used in the app right now. You are still signed in on this browser." />
              <SignOutBrowserButton onOtherSignedIn={onRetry} />
            </>
          ) : (
            <Notice tone="error" message="We could not check your sign-in. You may still be signed in." />
          )}
          <Button label="Try again" variant={state === 'refused' ? 'secondary' : 'primary'} onPress={onRetry} />
          <LinkButton label="Sign in instead" onPress={() => void session.signOut(state === 'refused' ? 'refused' : 'unverified')} />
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
