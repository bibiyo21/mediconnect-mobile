import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { useForm, type Path } from 'react-hook-form';
import { Button, Notice, Screen } from '@/components/ui';
import { addDependent } from '@/features/patients/api';
import { DependentFormFields } from '@/features/patients/DependentFormFields';
import { IntentKeys } from '@/features/walkins/idempotency';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { userMessage } from '@/lib/errors';
import { applyServerErrors } from '@/lib/forms';
import { dependentSchema, type DependentForm } from '@/lib/validation';

const addSchema = dependentSchema.refine((v) => v.guardian_attestation, { path: ['guardian_attestation'], message: "Confirm that you are authorised to manage this person's health information." });

const UNKNOWN = 'We do not know whether they were added. Press "Try again"; it will not add them twice.';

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
      <Button label={unknown ? 'Try again' : 'Add family member'} onPress={unknown ? retry : submit} loading={add.isPending} />
    </Screen>
  );
}
