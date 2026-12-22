import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useForm, type Path } from 'react-hook-form';
import { StyleSheet, Text } from 'react-native';
import { Button, Card, Notice, Screen } from '@/components/ui';
import { addDependent, fetchDependents } from '@/features/patients/api';
import { DependentFormFields } from '@/features/patients/DependentFormFields';
import { IntentKeys } from '@/features/walkins/idempotency';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { userMessage } from '@/lib/errors';
import { applyServerErrors } from '@/lib/forms';
import { dependentSchema, type DependentForm } from '@/lib/validation';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

const addSchema = dependentSchema.refine((v) => v.guardian_attestation, { path: ['guardian_attestation'], message: "Confirm that you are authorised to manage this person's health information." });

const UNKNOWN = 'We do not know whether they were added. Press "Try again"; it will not add them twice. Check your family list before adding them again.';

const FIELD_MAP: Record<string, Path<DependentForm>> = {
  first_name: 'first_name', middle_name: 'middle_name', last_name: 'last_name', date_of_birth: 'date_of_birth',
  sex: 'sex', relationship: 'relationship', guardian_attestation: 'guardian_attestation', guardian_attestation_version: 'guardian_attestation',
};

export default function AddFamilyMember() {
  const queryClient = useQueryClient();
  const [formError, setFormError] = useState<string | null>(null);
  // One key per "add" action: a retry after a lost response replays instead of adding twice.
  const [keys] = useState(() => new IntentKeys());
  // Sent without a final answer: these values, and no others, may be sent again.
  const [unknown, setUnknown] = useState<DependentForm | null>(null);
  const { control, handleSubmit, setError, formState } = useForm<DependentForm>({
    resolver: zodResolver(addSchema),
    defaultValues: { first_name: '', middle_name: '', last_name: '', date_of_birth: '', sex: '', relationship: undefined as unknown as DependentForm['relationship'], guardian_attestation: false },
  });

  // After an unknown outcome: the list as the server has it now, so nobody adds the same person again.
  const styles = useThemedStyles(createStyles);
  const family = useQuery({ queryKey: ['dependents'], queryFn: fetchDependents, enabled: unknown !== null, refetchOnMount: 'always', staleTime: 0 });

  const add = useMutation({
    mutationFn: (values: DependentForm) => addDependent(values, keys.keyFor('add')),
    onSuccess: () => {
      keys.settle('add', false);
      queryClient.invalidateQueries({ queryKey: ['dependents'] });
      if (router.canGoBack()) router.back();
      else router.replace('/family');
    },
    onError: (error, values) => {
      // A final answer ends this attempt: corrected details are a new request with a new key.
      keys.settle('add', keepsKey(error));
      if (keepsKey(error) && (unknown || inDoubt(error))) {
        setUnknown(values);
        // The list behind this form, and the one shown here, may be out of date.
        void queryClient.invalidateQueries({ queryKey: ['dependents'] });
        setFormError(`${userMessage(error)} ${UNKNOWN}`);
      } else {
        setUnknown(null);
        setFormError(applyServerErrors(error, setError, FIELD_MAP));
      }
    },
  });

  const submit = handleSubmit((values) => {
    setFormError(null);
    add.mutate(values);
  });
  const retry = () => {
    if (!unknown) return;
    setFormError(null);
    add.mutate(unknown);
  };

  return (
    <Screen title="Add a family member" subtitle="Their details are private. Only you and the doctors you book with will see them.">
      <DependentFormFields control={control} errors={formState.errors} withAttestation disabled={unknown !== null} />
      {formError ? <Notice tone="error" message={formError} /> : null}
      {unknown ? (
        <Card title="Your family list now">
          {family.isFetching ? <Text style={styles.line}>Checking your family list…</Text> : null}
          {!family.isFetching && (family.isError || family.fetchStatus === 'paused') ? (
            <>
              <Text style={styles.line}>We could not read your family list.</Text>
              <Button label="Read the list again" variant="secondary" onPress={() => void family.refetch()} />
            </>
          ) : null}
          {!family.isFetching && !family.isError && family.data?.length === 0 ? <Text style={styles.line}>No one is on it yet.</Text> : null}
          {!family.isFetching && !family.isError
            ? family.data?.map((d) => (
                <Text key={d.id} style={styles.line}>
                  {d.first_name} {d.last_name}
                </Text>
              ))
            : null}
        </Card>
      ) : null}
      <Button label={unknown ? 'Try again' : 'Add family member'} onPress={unknown ? retry : submit} loading={add.isPending} />
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    line: { ...typography.body, color: c.textPrimary },
  });
