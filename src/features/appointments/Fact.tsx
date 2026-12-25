/** A label and its value, read as one. */
import { StyleSheet, Text, View } from 'react-native';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

export function Fact({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.meta}>{label}</Text>
      <Text style={styles.body}>{value}</Text>
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
