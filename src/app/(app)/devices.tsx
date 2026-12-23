import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { StyleSheet, Text } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { fetchDevices, signOutDevice, type Device } from '@/features/auth/api';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const PLATFORM: Record<Device['platform'], string> = { IOS: 'iPhone', ANDROID: 'Android', WEB: 'Web browser' };

function formatDate(iso: string | null): string {
  if (!iso) return 'Unknown';
  return new Date(iso).toLocaleString('en-PH', { timeZone: 'Asia/Manila', dateStyle: 'medium', timeStyle: 'short' });
}

export default function Devices() {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const devices = useQuery({ queryKey: ['devices'], queryFn: fetchDevices });
  const revoke = useMutation({
    mutationFn: signOutDevice,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: ['devices'] }),
  });

  return (
    <Screen title="Signed-in devices" subtitle="Sign out any device you do not recognise.">
      {devices.isPending ? <StateView state="loading" message="Loading devices" /> : null}
      {devices.isError ? <StateView state="error" message={userMessage(devices.error)} onRetry={() => devices.refetch()} /> : null}
      {devices.data?.length === 0 ? <StateView state="empty" message="No other devices are signed in." /> : null}
      {devices.data?.map((device) => (
        <Card key={device.id} title={device.device_name ?? PLATFORM[device.platform] ?? 'Device'}>
          {device.device_name || device.app_version ? (
            <Text style={styles.meta}>
              {[device.device_name ? (PLATFORM[device.platform] ?? device.platform) : null, device.app_version ? `App version ${device.app_version}` : null].filter(Boolean).join(' · ')}
            </Text>
          ) : null}
          <Text style={styles.meta}>Last active: {formatDate(device.last_seen_at)}</Text>
          {device.current ? (
            <Text style={styles.current}>This device</Text>
          ) : (
            <>
              {revoke.isError && revoke.variables === device.id ? <Notice tone="error" message={userMessage(revoke.error)} /> : null}
              <Button
                label="Sign out this device"
                variant="danger"
                // One button per device: the name tells them apart for a screen reader.
                accessibilityLabel={`Sign out this device: ${device.device_name ?? PLATFORM[device.platform] ?? 'Device'}, last active ${formatDate(device.last_seen_at)}`}
                loading={revoke.isPending && revoke.variables === device.id}
                onPress={() => revoke.mutate(device.id)}
              />
            </>
          )}
        </Card>
      ))}
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    meta: { ...typography.small, color: c.textMuted },
    current: { ...typography.label, color: c.success },
  });
