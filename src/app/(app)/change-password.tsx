import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useEffect, useRef, useState, type ComponentRef } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { View } from 'react-native';
import { Button, Notice, Screen, TextField } from '@/components/ui';
import { changePassword, noAnswer } from '@/features/auth/api';
import { focusElement } from '@/features/hmo/focus';
import { useOffline } from '@/features/presence/hooks';
import { applyServerErrors } from '@/lib/forms';
import { changePasswordSchema, type ChangePasswordForm } from '@/lib/validation';

const EMPTY: ChangePasswordForm = { current_password: '', password: '', password_confirmation: '' };

const NO_ANSWER =
  'We did not get an answer, so your password may or may not have changed. Do not repeat this straight away. Next time you sign in, try the new password first; if neither works, reset your password.';

const FIELDS = [
  { name: 'current_password', label: 'Current password', autoComplete: 'current-password', textContentType: 'password', hint: undefined },
  { name: 'password', label: 'New password', autoComplete: 'new-password', textContentType: 'newPassword', hint: 'At least 10 characters, with letters and numbers.' },
  { name: 'password_confirmation', label: 'Confirm new password', autoComplete: 'new-password', textContentType: 'newPassword', hint: undefined },
] as const;

/** Signed-in change of password (POST /auth/change-password). Passwords are held by the form only. */
export default function ChangePassword() {
  const queryClient = useQueryClient();
  const offline = useOffline();
  const [formError, setFormError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const resultRef = useRef<ComponentRef<typeof View>>(null);
  // The form that had focus is gone: move it to what happened.
  useEffect(() => {
    if (done) focusElement(resultRef.current);
  }, [done]);
  const { control, handleSubmit, setError, reset, formState } = useForm<ChangePasswordForm>({ resolver: zodResolver(changePasswordSchema), defaultValues: EMPTY });

  const change = useMutation({
    mutationFn: changePassword,
    // The request, passwords included, is dropped from memory when the screen is left.
    gcTime: 0,
    onSuccess: () => {
      reset(EMPTY);
      setDone(true);
      queryClient.invalidateQueries({ queryKey: ['devices'] });
    },
    onError: (error) => {
      if (!noAnswer(error)) return setFormError(applyServerErrors(error, setError, { current_password: 'current_password', password: 'password', password_confirmation: 'password_confirmation' }));
      // Emptied: sending it again takes typing it again, not one more press.
      reset(EMPTY);
      setFormError(NO_ANSWER);
    },
  });

  const submit = handleSubmit((values) => {
    if (offline || change.isPending) return;
    setFormError(null);
    change.mutate(values);
  });
  const back = () => (router.canGoBack() ? router.back() : router.replace('/account'));

  if (done) {
    return (
      <Screen title="Change password">
        <View ref={resultRef} role="alert" accessible tabIndex={-1}>
          <Notice tone="success" message="Your password was changed. Your other devices were signed out." />
        </View>
        <Button label="Back to account" onPress={back} />
      </Screen>
    );
  }

  return (
    <Screen title="Change password" subtitle="Your other devices will be signed out. This one stays signed in.">
      {offline ? <Notice tone="warning" message="You are offline. Connect to the internet to change your password." /> : null}
      {FIELDS.map((f) => (
        <Controller
          key={f.name}
          control={control}
          name={f.name}
          render={({ field }) => (
            <TextField
              label={f.label}
              hint={f.hint}
              secureTextEntry
              autoComplete={f.autoComplete}
              textContentType={f.textContentType}
              value={field.value}
              onChangeText={field.onChange}
              onBlur={field.onBlur}
              onSubmitEditing={f.name === 'password_confirmation' ? () => submit() : undefined}
              error={formState.errors[f.name]?.message}
            />
          )}
        />
      ))}
      {formError ? <Notice tone="error" message={formError} /> : null}
      <Button label="Change password" onPress={submit} loading={change.isPending} disabled={offline} />
    </Screen>
  );
}
