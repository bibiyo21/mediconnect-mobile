import { newIdempotencyKey } from '@mediconnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, ChoiceGroup, Notice, Screen, StateView, TextField } from '@/components/ui';
import { addOnlineAcceptance, endAcceptance, fetchAcceptances, type Acceptance, type NewAcceptance } from '@/features/acceptances/api';
import { day, refusal, statusOf, UNKNOWN_END, UNKNOWN_SAVE } from '@/features/acceptances/copy';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { fetchMyDoctorProfile } from '@/features/doctors/api';
import { fetchPlans, optionLabel, REGULATOR_WARNING, searchHmos, type HmoOption } from '@/features/hmo/api';
import { useOffline } from '@/features/presence/hooks';
import { isDate } from '@/features/scheduling/format';
import { IntentKeys } from '@/features/walkins/idempotency';
import { userMessage } from '@/lib/errors';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { manilaToday } from '@/lib/validation';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const TITLE = 'Online HMO acceptance';

/**
 * The doctor's own HMO acceptance for online consultations (§12.8). A row is sent for review and is shown to patients only after
 * MediConnect verifies it. It is never worded as coverage, and it blocks no visit.
 */
export default function DoctorHmos() {
  const profile = useQuery({ queryKey: ['doctor-profile'], queryFn: fetchMyDoctorProfile });
  const doctorId = profile.data?.id;
  const rows = useQuery({ queryKey: ['acceptances', doctorId], queryFn: () => fetchAcceptances(doctorId!), enabled: !!doctorId });
  const offline = useOffline();

  const failed = !profile.data ? profile : !rows.data ? rows : null;
  if (failed?.isError) return <Screen title={TITLE}><StateView state="error" message={userMessage(failed.error)} onRetry={() => failed.refetch()} /></Screen>;
  if (!profile.data || !rows.data) {
    const paused = (profile.data ? rows : profile).fetchStatus === 'paused';
    return <Screen title={TITLE}>{paused ? <Notice tone="warning" message="You are offline. Connect to see your HMO acceptance." /> : <StateView state="loading" message="Loading your HMO acceptance" />}</Screen>;
  }
  return <Content doctorId={profile.data.id} status={profile.data.onboarding_status} rows={rows.data.filter((a) => a.consultation_type === 'ONLINE')} offline={offline} />;
}

function Content({ doctorId, status, rows, offline }: { doctorId: string; status: string; rows: Acceptance[]; offline: boolean }) {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const reload = () => queryClient.invalidateQueries({ queryKey: ['acceptances', doctorId] });
  const [notice, setNotice] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [ending, setEnding] = useState<string | null>(null);
  const today = manilaToday(new Date());

  const end = useMutation({
    networkMode: 'always', // offline fails at once with a message instead of waiting
    mutationFn: (a: Acceptance) => endAcceptance(doctorId, a.id),
    onSuccess: async () => {
      setEnding(null);
      setNotice({ tone: 'success', text: 'The acceptance was ended.' });
      await reload();
    },
    onError: async (error) => {
      setNotice({ tone: 'error', text: inDoubt(error) ? UNKNOWN_END : refusal(error) });
      setEnding(null);
      await reload();
    },
  });

  return (
    <Screen title={TITLE} subtitle="HMOs you accept for online consultations. Your clinic adds in-person acceptance.">
      {offline ? <Notice tone="warning" message="You are offline. Connect to make changes." /> : null}
      {notice ? <Notice tone={notice.tone} message={notice.text} /> : null}
      <Card title="Your online acceptance">
        {rows.length === 0 ? <StateView state="empty" message="You have not sent any HMO for online consultations." /> : null}
        {rows.map((a) => {
          const s = statusOf(a, today);
          const name = a.plan ? `${a.hmo.name}, ${a.plan.name}` : a.hmo.name;
          const what = `${name} from ${day(a.effective_from)}`;
          return (
            <View key={a.id} style={styles.item}>
              <Text style={styles.name}>{name}</Text>
              <Text style={styles.body}>{`${s.label}. ${s.text}`}</Text>
              <Text style={styles.meta}>
                From {day(a.effective_from)}{a.effective_until ? ` to ${day(a.effective_until)}` : ', no end date'}{a.loa_required ? ' · LOA (approval letter) required' : ''}
              </Text>
              {a.hmo.regulator_not_listed ? <Notice tone="warning" message={REGULATOR_WARNING} /> : null}
              {a.verification_status === 'REJECTED' && a.review_note ? <Notice tone="error" message={`Reason: ${a.review_note}`} /> : null}
              {!s.open ? null : ending === a.id ? (
                <>
                  <Text style={styles.body}>Patients will no longer see that you accept {name} online. To restore it you send it again.</Text>
                  <Button label="Yes, end acceptance" variant="danger" loading={end.isPending} disabled={offline} onPress={() => end.mutate(a)} />
                  <Button label="Keep it" variant="secondary" disabled={end.isPending} onPress={() => setEnding(null)} />
                </>
              ) : (
                <Button label="End acceptance" accessibilityLabel={`End acceptance of ${what}`} variant="secondary" disabled={offline || end.isPending} onPress={() => { setNotice(null); setEnding(a.id); }} />
              )}
            </View>
          );
        })}
      </Card>
      {status === 'VERIFIED' || status === 'ACTIVE' ? (
        <AddForm doctorId={doctorId} offline={offline} today={today} onSent={reload} />
      ) : (
        <Notice tone="info" message="You can add HMO acceptance once your doctor profile is verified." />
      )}
    </Screen>
  );
}

const EMPTY: NewAcceptance = { hmoId: '', planId: '', loa: '', from: '', until: '' };

function AddForm({ doctorId, offline, today, onSent }: { doctorId: string; offline: boolean; today: string; onSent: () => Promise<unknown> }) {
  const [form, setForm] = useState<NewAcceptance>(() => ({ ...EMPTY, from: today }));
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim());
  const list = useQuery({ queryKey: ['hmo-search', q], queryFn: ({ signal }) => searchHmos(q, signal) });
  const [chosen, setChosen] = useState<HmoOption | null>(null);
  const plans = useQuery({ queryKey: ['hmo-plans', form.hmoId], queryFn: () => fetchPlans(form.hmoId), enabled: form.hmoId !== '' });
  const [keys] = useState(() => new IntentKeys(newIdempotencyKey));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [result, setResult] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const set = (patch: Partial<NewAcceptance>) => {
    setForm((f) => ({ ...f, ...patch }));
    setErrors({});
  };

  const send = useMutation({
    networkMode: 'always',
    mutationFn: async (body: NewAcceptance) => {
      const intent = JSON.stringify(body);
      try {
        await addOnlineAcceptance(doctorId, body, keys.keyFor(intent));
        keys.settle(intent, false);
      } catch (error) {
        keys.settle(intent, keepsKey(error));
        throw error;
      }
    },
    onSuccess: async () => {
      setForm({ ...EMPTY, from: today });
      setChosen(null);
      setResult({ tone: 'success', text: 'Sent for review. Patients see it only after MediConnect verifies it.' });
      await onSent();
    },
    onError: async (error) => {
      setResult({ tone: 'error', text: inDoubt(error) ? UNKNOWN_SAVE : refusal(error) });
      await onSent();
    },
  });

  // Without the plans, "All plans" could be sent by mistake and tell patients more than is true.
  const plansReady = form.hmoId === '' || plans.data !== undefined;
  const submit = () => {
    const next: Record<string, string> = {};
    if (!form.hmoId) next.hmo = 'Choose the HMO.';
    if (!isDate(form.from)) next.from = 'Use a date like 2027-01-31.';
    if (form.until && !isDate(form.until)) next.until = 'Use a date like 2027-12-31.';
    else if (form.until && form.until < form.from) next.until = 'The end cannot be before the start.';
    setErrors(next);
    setResult(null);
    if (Object.keys(next).length === 0) send.mutate(form);
  };

  const found = list.data ?? [];
  const options = chosen && !found.some((h) => h.id === chosen.id) ? [chosen, ...found] : found;

  return (
    <Card title="Add an HMO">
      <TextField label="Find an HMO" value={text} onChangeText={setText} maxLength={100} autoComplete="off" autoCorrect={false} />
      {list.isPending && list.fetchStatus !== 'paused' ? <StateView state="loading" message="Loading HMOs" /> : null}
      {list.isError ? <StateView state="error" message="We could not load the HMO list." onRetry={() => list.refetch()} /> : null}
      {list.data && options.length === 0 ? <StateView state="empty" message="No listed HMO matches that name." /> : null}
      {options.length > 0 ? (
        <ChoiceGroup<string>
          label="HMO"
          variant="list"
          value={form.hmoId || null}
          error={errors.hmo}
          options={options.map((h) => ({ value: h.id, label: optionLabel(h) }))}
          onChange={(id) => {
            setChosen(options.find((h) => h.id === id) ?? null);
            set({ hmoId: id, planId: '' });
          }}
        />
      ) : errors.hmo ? <Notice tone="error" message={errors.hmo} /> : null}
      {chosen?.regulator_not_listed ? <Notice tone="warning" message={REGULATOR_WARNING} /> : null}
      {form.hmoId && plans.isPending && plans.fetchStatus !== 'paused' ? <StateView state="loading" message="Loading plans" /> : null}
      {form.hmoId && plans.isError ? <StateView state="error" message="The plans of this HMO did not load." onRetry={() => plans.refetch()} /> : null}
      {form.hmoId && plans.data ? (
        <ChoiceGroup<string> label="Plan" variant="list" value={form.planId} onChange={(planId) => set({ planId })} options={[{ value: '', label: 'All plans' }, ...plans.data.map((p) => ({ value: p.id, label: p.name }))]} />
      ) : null}
      <ChoiceGroup<NewAcceptance['loa']> label="Approval letter (LOA)" value={form.loa} onChange={(loa) => set({ loa })} options={[{ value: '', label: 'Not known' }, { value: 'yes', label: 'Required' }, { value: 'no', label: 'Not required' }]} />
      <TextField label="Accepted from" value={form.from} onChangeText={(from) => set({ from })} hint="YYYY-MM-DD" autoCapitalize="none" error={errors.from} />
      <TextField label="Accepted until (optional)" value={form.until} onChangeText={(until) => set({ until })} hint="YYYY-MM-DD" autoCapitalize="none" error={errors.until} />
      {result ? <Notice tone={result.tone} message={result.text} /> : null}
      <Button label="Send for review" onPress={submit} loading={send.isPending} disabled={offline || !plansReady} />
    </Card>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    item: { gap: space[2], paddingVertical: space[2], borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: c.border },
    name: { ...typography.label, color: c.textPrimary },
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
