import { router } from 'expo-router';
import * as WebBrowser from 'expo-web-browser';
import { useEffect } from 'react';
import { Platform, StyleSheet, Text } from 'react-native';
import { Button, Screen } from '@/components/ui';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/**
 * Where the payment provider sends the payer back (the server's return address for this app). It carries no result and
 * nothing in it is read: the visit asks the server.
 */
export default function PaymentReturn() {
  const styles = useThemedStyles(createStyles);
  const back = router.canGoBack();

  // iOS leaves the in-app browser over the app. The other platforms have nothing to close.
  useEffect(() => {
    if (Platform.OS === 'ios') void Promise.resolve(WebBrowser.dismissBrowser()).catch(() => undefined);
  }, []);

  return (
    <Screen title="Back from the payment page">
      <Text style={styles.body}>Coming back here does not confirm a payment. Your visit shows what we have received.</Text>
      <Button label={back ? 'Back to my visit' : 'See my visits'} onPress={() => (back ? router.back() : router.replace('/appointments'))} />
    </Screen>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary } });
