import { ApiError } from '@mediconnect/api-client';
import { onlineManager, QueryClient } from '@tanstack/react-query';
import * as Network from 'expo-network';
import { Platform } from 'react-native';
import { followAppState } from './appFocus';

// React Query pauses and resumes requests with the device's connectivity.
onlineManager.setEventListener((setOnline) => {
  const subscription = Network.addNetworkStateListener((state) => setOnline(state.isConnected !== false));
  return () => subscription.remove();
});

// Intervals stop with the app in the background.
followAppState();

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: 30_000,
      // On a phone, re-reading on return has one owner: RealtimeProvider (and the two payment screens for the payment).
      refetchOnWindowFocus: Platform.OS === 'web',
      // Never retry client errors (401/403/404/422); retry network and 5xx twice.
      retry: (count, error) => !(error instanceof ApiError && error.status < 500) && count < 2,
    },
    // A write pressed offline must fail there and then: the default holds it and sends it on reconnect, long after the press.
    mutations: { retry: false, networkMode: 'always' },
  },
});
