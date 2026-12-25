import { QueryClientProvider } from '@tanstack/react-query';
import { SplashScreen, Stack } from 'expo-router';
import { StatusBar } from 'expo-status-bar';
import { useEffect } from 'react';
import { Platform } from 'react-native';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { AppErrorBoundary } from '@/components/AppErrorBoundary';
import { PrivacyCover } from '@/components/PrivacyCover';
import { startErrorReporting } from '@/lib/errorReporting';
import '@/lib/pendingLink';
import { queryClient } from '@/lib/queryClient';
import { SessionCheck } from '@/features/session/SessionCheck';
import { checkSession, SessionProvider, useSession } from '@/features/session/SessionProvider';
import { useTheme, useNavigationTheme } from '@/theme/useTheme';

export { AppErrorBoundary as ErrorBoundary };

startErrorReporting();

// Keep the splash screen up while the stored session is restored.
SplashScreen.preventAutoHideAsync().catch(() => undefined);

function RootNavigator() {
  const { colors } = useTheme();
  const nav = useNavigationTheme(colors);
  const { status, refused } = useSession();

  useEffect(() => {
    if (status !== 'restoring') SplashScreen.hideAsync().catch(() => undefined);
  }, [status]);

  // A phone waits behind the splash screen; the web build has none, so it says what it is doing.
  if (status === 'restoring') return Platform.OS === 'web' ? <SessionCheck state="loading" onRetry={checkSession} /> : null;
  if (status === 'unavailable') return <SessionCheck state={refused ? 'refused' : 'unavailable'} onRetry={() => void checkSession()} />;

  const signedIn = status === 'signedIn';
  return (
    <Stack screenOptions={{ headerShown: false, contentStyle: nav.stack.contentStyle }}>
      <Stack.Protected guard={signedIn}>
        <Stack.Screen name="(app)" />
      </Stack.Protected>
      <Stack.Protected guard={!signedIn}>
        <Stack.Screen name="(auth)" />
      </Stack.Protected>
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <QueryClientProvider client={queryClient}>
        <SessionProvider>
          <StatusBar style="auto" />
          <RootNavigator />
          <PrivacyCover />
        </SessionProvider>
      </QueryClientProvider>
    </SafeAreaProvider>
  );
}
