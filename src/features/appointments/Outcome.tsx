/** A result or error, shown where the action is. Takes focus and is announced, so it cannot be missed. */
import { useEffect, useRef, type ComponentRef } from 'react';
import { AccessibilityInfo, Platform, StyleSheet, Text, View } from 'react-native';
import { Notice } from '@/components/ui';
import { focusElement } from '@/features/hmo/focus';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import type { AppointmentDetail } from './api';

export type ActionName = 'cancel' | 'move' | 'proposal' | 'pay';
export interface Result {
  tone: 'error' | 'success' | 'info';
  text: string;
  /** Above what it is about, instead of beside the buttons. */
  above?: boolean;
}
export interface Note extends Result {
  at: ActionName;
  /** For an unanswered request: what a later read of the visit proves, if anything. */
  settled?: (visit: AppointmentDetail) => Result | null;
}

export function Outcome({ note }: { note: Note | null }) {
  const ref = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (!note) return;
    // `Notice` relies on a live region, which iOS does not have.
    if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(note.text);
    focusElement(ref.current);
  }, [note]);
  if (!note) return null;
  return (
    <View ref={ref} accessible tabIndex={-1}>
      <Notice tone={note.tone} message={note.text} />
    </View>
  );
}

/** The title of a step; it takes focus when the step appears. */
export function Heading({ children, focus = true }: { children: string; focus?: boolean }) {
  const styles = useThemedStyles(createStyles);
  const ref = useRef<ComponentRef<typeof View>>(null);
  const first = useRef(focus);
  useEffect(() => {
    if (first.current) focusElement(ref.current);
  }, []);
  return (
    <View ref={ref} accessible accessibilityRole="header" tabIndex={-1}>
      <Text style={styles.title}>{children}</Text>
    </View>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ title: { ...typography.heading, color: c.textPrimary } });
