import { focusManager } from '@tanstack/react-query';
import { AppState, Platform } from 'react-native';

/**
 * On a phone the query library cannot tell that the app is in the background, so its intervals keep running there.
 * The web build already has the browser's visibility events.
 */
export function followAppState(): void {
  if (Platform.OS === 'web') return;
  focusManager.setEventListener((setFocused) => {
    const subscription = AppState.addEventListener('change', (state) => setFocused(state === 'active'));
    return () => subscription?.remove();
  });
}
