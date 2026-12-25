import { SplashScreen, type ErrorBoundaryProps } from 'expo-router';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { reportError } from '@/lib/errorReporting';
import { size, space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/**
 * Shown when a screen throws while drawing. It stands in for the whole root layout, so it uses no provider, and it never
 * shows the error's own text. The wording claims nothing about what was saved or reported.
 */
export function AppErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const styles = useThemedStyles(createStyles);
  useEffect(() => {
    reportError(error);
    // A failure during start-up would otherwise stay hidden behind the splash screen.
    SplashScreen.hideAsync().catch(() => undefined);
  }, [error]);
  return (
    <View style={styles.screen}>
      <Text accessibilityRole="header" style={styles.title}>
        Something went wrong
      </Text>
      <Notice tone="error" message="This screen could not be shown. If you were saving, booking or paying, check whether it went through before you do it again." />
      <Button label="Try again" onPress={() => void retry()} />
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    screen: { flex: 1, width: '100%', maxWidth: size.formMax, alignSelf: 'center', justifyContent: 'center', gap: space[4], padding: space[6], backgroundColor: c.background },
    title: { ...typography.title, color: c.textPrimary },
  });
