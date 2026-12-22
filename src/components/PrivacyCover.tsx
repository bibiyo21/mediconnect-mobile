import { useEffect, useState } from 'react';
import { AppState, Platform, StyleSheet, Text, View } from 'react-native';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/**
 * Hides the screen while the app is not active, so the app switcher picture does not show what was on it.
 * Reliable on iOS only as far as React draws before the picture is taken. Android takes its recents picture
 * without waiting for this and needs FLAG_SECURE (expo-screen-capture), which is not installed.
 */
export function PrivacyCover() {
  const styles = useThemedStyles(createStyles);
  const [state, setState] = useState(AppState.currentState);
  useEffect(() => {
    const subscription = AppState.addEventListener('change', setState);
    return () => subscription.remove();
  }, []);
  // A browser tab has no app switcher picture.
  if (Platform.OS === 'web' || (state !== 'inactive' && state !== 'background')) return null;
  return (
    <View style={styles.cover} testID="privacy-cover">
      <Text style={styles.name}>MediConnect</Text>
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    cover: { position: 'absolute', top: 0, right: 0, bottom: 0, left: 0, alignItems: 'center', justifyContent: 'center', backgroundColor: c.background },
    name: { ...typography.title, color: c.textPrimary },
  });
