import { zodResolver } from '@hookform/resolvers/zod';
import { ApiError, newIdempotencyKey } from '@mediconnect/api-client';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { AccessibilityInfo, Platform } from 'react-native';
import { Controller, useForm, useWatch, type Path } from 'react-hook-form';
import { Button, ChoiceGroup, Notice, TextField } from '@/components/ui';
import type { Dependent } from '@/features/patients/api';
import { IntentKeys, keepsKey } from '@/features/walkins/idempotency';
import { fieldErrors } from '@/lib/errors';
import { applyServerErrors } from '@/lib/forms';
import { formatDateInput } from '@/lib/validation';
import { addCard, cardLabel, fetchPlans, updateCard, type Membership } from './api';
import { setFlash } from './flash';
import { cardSchema, chosenPrincipal, principalCards, RELATIONSHIP_OPTIONS, toChanges, toForm, toNewCard, type CardForm } from './form';
import { HmoPicker } from './HmoPicker';
import { CARDS_KEY } from './useCardData';

const FIELD_MAP: Record<string, Path<CardForm>> = {
  patient_profile_id: 'patient_profile_id', hmo_id: 'hmo_id', hmo_plan_id: 'hmo_plan_id', membership_number: 'membership_number', member_name: 'member_name',
  relationship_to_principal: 'relationship_to_principal', principal_member_id: 'principal_member_id', valid_from: 'valid_from', valid_until: 'valid_until',
};

export function leaveForm(): void {
  if (router.canGoBack()) router.back();
  else router.replace('/hmo-cards');
}

/** The answer may or may not have been saved: the retry must replay the same key. */
const inDoubt = (error: unknown) => keepsKey(error) || (error instanceof ApiError && error.status >= 500);

export function CardFormView({ card: latest, selfId, dependents, cards }: { card: Membership | null; selfId: string; dependents: Dependent[]; cards: Membership[] }) {
  // The card as it was when the form opened: a background refetch must not turn another device's change into an edit.
  const [card] = useState(latest);
  const queryClient = useQueryClient();
  const { control, handleSubmit, setValue, setError, setFocus, getValues, formState } = useForm<CardForm>({
    resolver: zodResolver(cardSchema(card === null)),
    defaultValues: toForm(card, selfId),
  });
  const values = useWatch({ control }) as CardForm;
  const offered = principalCards(cards, values, card?.id);
  const plans = useQuery({ queryKey: ['hmo-plans', values.hmo_id], queryFn: () => fetchPlans(values.hmo_id), enabled: values.hmo_id !== '' });
  const [formError, setFormError] = useState<string | null>(null);
  const keys = useRef(new IntentKeys(newIdempotencyKey));

  const save = useMutation({
    networkMode: 'always', // offline fails at once with a message instead of waiting
    // No variables: the card number must not sit in the mutation cache.
    mutationFn: async () => {
      const current = getValues();
      const principal = chosenPrincipal(current, principalCards(cards, current, card?.id));
      if (card) {
        const changes = toChanges(card, current, principal);
        if (Object.keys(changes).length) await updateCard(card.id, changes);
        return;
      }
      const body = toNewCard(current, principal);
      const intent = JSON.stringify(body);
      try {
        await addCard(body, keys.current.keyFor(intent));
        keys.current.settle(intent, false);
      } catch (error) {
        keys.current.settle(intent, inDoubt(error));
        throw error;
      }
    },
    onSuccess: () => {
      setFlash('The card was saved.');
      void queryClient.invalidateQueries({ queryKey: CARDS_KEY }); // not awaited: a slow reload must not hold the form
      leaveForm();
    },
    onError: (error) => {
      const general = applyServerErrors(error, setError, FIELD_MAP);
      const fields = fieldErrors(error);
      const message = !card && inDoubt(error)
        ? 'We do not know whether the card was saved. Press "Save card" again; it will not be saved twice.'
        : (general ?? Object.values(fields).join(' '));
      setFormError(message);
      if (Platform.OS === 'ios') AccessibilityInfo.announceForAccessibility(message);
      const invalid = Object.keys(fields).find((name) => FIELD_MAP[name]);
      if (general === null && invalid) setFocus(FIELD_MAP[invalid]);
    },
  });

  const submit = handleSubmit(() => {
    setFormError(null);
    save.mutate();
  });

  const chooseHmo = (hmoId: string, submissionId = '') => {
    setValue('hmo_id', hmoId, { shouldValidate: formState.isSubmitted });
    setValue('hmo_submission_id', submissionId, { shouldValidate: formState.isSubmitted });
    setValue('hmo_plan_id', '');
    setValue('principal_member_id', '');
  };

  const errors = formState.errors;
  const text = (name: 'membership_number' | 'member_name' | 'valid_from' | 'valid_until', label: string, extra: Partial<React.ComponentProps<typeof TextField>> = {}) => (
    <Controller
      control={control}
      name={name}
      render={({ field }) => (
        <TextField
          ref={field.ref}
          label={label}
          value={field.value}
          onChangeText={name.startsWith('valid_') ? (v) => field.onChange(formatDateInput(v)) : field.onChange}
          onBlur={field.onBlur}
          error={errors[name]?.message}
          autoComplete="off"
          {...extra}
        />
      )}
    />
  );
  const choice = (name: 'patient_profile_id' | 'hmo_plan_id' | 'relationship_to_principal' | 'principal_member_id', label: string, options: readonly { value: string; label: string }[]) => (
    <Controller
      control={control}
      name={name}
      render={({ field }) => <ChoiceGroup label={label} variant="list" options={options} value={field.value} onChange={field.onChange} error={errors[name]?.message} />}
    />
  );

  const dependentMember = values.relationship_to_principal !== '' && values.relationship_to_principal !== 'SELF';
  const date = { placeholder: 'YYYY-MM-DD', keyboardType: 'number-pad' as const, maxLength: 10 };

  return (
    <>
      {card ? null : (
        <>
          {choice('patient_profile_id', 'Whose card is it?', [
            { value: selfId, label: 'Myself' },
            ...dependents.map((d) => ({ value: d.id, label: `${d.first_name} ${d.last_name}` })),
          ])}
          {/* A Controller only so that a missing HMO moves focus to the search box. */}
          <Controller
            control={control}
            name="hmo_id"
            render={({ field }) => (
              <HmoPicker
                inputRef={field.ref}
                hmoId={values.hmo_id}
                submissionId={values.hmo_submission_id}
                onChooseHmo={(id) => chooseHmo(id)}
                onSubmitted={(id) => chooseHmo('', id)}
                error={errors.hmo_id?.message}
              />
            )}
          />
        </>
      )}
      {plans.data && plans.data.length > 0
        ? choice('hmo_plan_id', 'Plan (optional)', [{ value: '', label: 'Not sure' }, ...plans.data.map((p) => ({ value: p.id, label: p.name }))])
        : null}
      {text('membership_number', card ? 'New card number (leave blank to keep it)' : 'Card number', { maxLength: 80, autoCorrect: false, spellCheck: false, autoCapitalize: 'characters' })}
      {text('member_name', 'Name on the card', { maxLength: 200, autoCorrect: false, autoCapitalize: 'words' })}
      {choice('relationship_to_principal', 'Relationship to the principal member (optional)', RELATIONSHIP_OPTIONS)}
      {dependentMember && offered.length > 0
        ? choice('principal_member_id', 'Principal member’s saved card (optional)', [
            { value: '', label: 'Not saved here' },
            ...offered.map((c) => ({ value: c.id, label: `${c.member_name} · ${cardLabel(c)}` })),
          ])
        : null}
      {text('valid_from', 'Valid from (optional)', date)}
      {text('valid_until', 'Valid until (optional)', date)}
      {/* Beside the button that was pressed: at the top of this long form it would be off screen. */}
      {formError ? <Notice tone="error" message={formError} /> : null}
      <Button label="Save card" onPress={submit} loading={save.isPending} />
      <Button label="Cancel" variant="secondary" disabled={save.isPending} onPress={leaveForm} />
    </>
  );
}
