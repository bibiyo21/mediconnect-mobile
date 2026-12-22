import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, ChoiceGroup, Notice, StateView, TextField } from '@/components/ui';
import { optionLabel, REGULATOR_WARNING, searchHmos, type HmoOption } from '@/features/hmo/api';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/** Choose one listed HMO to filter doctors by. The list is only loaded once the patient asks for it. */
export function HmoFilter({ value, onChange }: { value: HmoOption | null; onChange: (hmo: HmoOption | null) => void }) {
  const styles = useThemedStyles(createStyles);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim());
  const list = useQuery({ queryKey: ['hmo-search', q], queryFn: ({ signal }) => searchHmos(q, signal), enabled: open });

  if (value) {
    return (
      <View style={styles.group}>
        <Text style={styles.body}>HMO: {value.name}</Text>
        {value.regulator_not_listed ? <Notice tone="warning" message={REGULATOR_WARNING} /> : null}
        <Text style={styles.meta}>Doctors listed as accepting this HMO. This is not a promise of coverage, and some clinics may not be able to take it yet.</Text>
        <Button label="Remove HMO filter" variant="secondary" onPress={() => onChange(null)} />
      </View>
    );
  }
  if (!open) return <Button label="Filter by HMO" variant="secondary" onPress={() => setOpen(true)} />;
  const found = list.data ?? [];
  return (
    <View style={styles.group}>
      <TextField label="Find an HMO" value={text} onChangeText={setText} maxLength={100} autoComplete="off" autoCorrect={false} />
      {list.fetchStatus === 'paused' && !list.data ? <Text style={styles.meta}>You are offline. The HMO list loads when you reconnect.</Text> : null}
      {list.isPending && list.fetchStatus !== 'paused' ? <StateView state="loading" message="Loading HMOs" /> : null}
      {list.isError ? <StateView state="error" message="We could not load the HMO list." onRetry={() => list.refetch()} /> : null}
      {list.data && found.length === 0 ? <StateView state="empty" message="No listed HMO matches that name." /> : null}
      {found.length > 0 ? (
        <ChoiceGroup<string>
          label="HMO"
          variant="list"
          value={null}
          options={found.map((h) => ({ value: h.id, label: optionLabel(h) }))}
          onChange={(id) => {
            const hmo = found.find((h) => h.id === id);
            if (!hmo) return;
            setOpen(false);
            setText('');
            onChange(hmo);
          }}
        />
      ) : null}
      <Button label="Close HMO filter" variant="secondary" onPress={() => setOpen(false)} />
    </View>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    group: { gap: space[2] },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
