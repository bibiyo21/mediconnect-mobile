import { SplashScreen, type ErrorBoundaryProps } from 'expo-router';
import { useEffect, useRef, type ComponentRef } from 'react';
import { Platform, StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/ui/Button';
import { Notice } from '@/components/ui/Notice';
import { focusElement } from '@/features/hmo/focus';
import { reportError } from '@/lib/errorReporting';
import { size, space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/**
 * Shown when a screen throws while drawing. It stands in for the whole root layout, so it uses no provider, and it never
 * shows the error's own text. The wording claims nothing about what was saved or reported.
 *
 * "Try again" on the web build loads the page afresh: whoever is signed in by then, nothing of the failed page is left in
 * memory (review-sentry H1). Phones draw the app again with `retry`; SessionProvider emptied the cache when it went.
 */
export function AppErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  const styles = useThemedStyles(createStyles);
  const title = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    // The screen took the place of the one in front: name it, and put the keyboard or screen reader on its heading.
    if (Platform.OS === 'web' && typeof document !== 'undefined') document.title = 'Something went wrong · MediConnect';
    focusElement(title.current);
    reportError(error);
    // A failure during start-up would otherwise stay hidden behind the splash screen.
    SplashScreen.hideAsync().catch(() => undefined);
  }, [error]);
  return (
    <View style={styles.screen}>
      <View ref={title} accessible tabIndex={-1}>
        <Text accessibilityRole="header" style={styles.title}>
          Something went wrong
        </Text>
      </View>
      <Notice tone="error" message="This screen could not be shown. If you were saving, booking or paying, check whether it went through before you do it again." />
      <Button label="Try again" onPress={() => (Platform.OS === 'web' ? window.location.reload() : void retry())} />
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    screen: { flex: 1, width: '100%', maxWidth: size.formMax, alignSelf: 'center', justifyContent: 'center', gap: space[4], padding: space[6], backgroundColor: c.background },
    title: { ...typography.title, color: c.textPrimary },
  });
