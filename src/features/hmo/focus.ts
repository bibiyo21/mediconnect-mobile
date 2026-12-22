import type { ComponentRef } from 'react';
import { AccessibilityInfo, Platform, type View } from 'react-native';

/** Moves keyboard focus (web) or screen reader focus (iOS, Android) to an element. */
export function focusElement(element: ComponentRef<typeof View> | null): void {
  if (!element) return;
  if (Platform.OS === 'web') (element as unknown as { focus: () => void }).focus();
  else AccessibilityInfo.sendAccessibilityEvent(element, 'focus');
}
