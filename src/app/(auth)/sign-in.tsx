import { zodResolver } from '@hookform/resolvers/zod';
import { useMutation } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useState } from 'react';
import { Controller, useForm } from 'react-hook-form';
import { Button, LinkButton, Notice, Screen, TextField } from '@/components/ui';
import { signIn } from '@/features/auth/api';
import { MfaSetupNotice } from '@/features/auth/MfaSetupNotice';
import { useRegistrationDraft } from '@/features/auth/RegistrationDraft';
import { OpenSessionNotice } from '@/features/session/OpenSessionNotice';
import { useSession } from '@/features/session/useSession';
import { applyServerErrors } from '@/lib/forms';
import { signInSchema, type SignInForm } from '@/lib/validation';

export default function SignIn() {
  const [formError, setFormError] = useState<string | null>(null);
  const [mfaSetup, setMfaSetup] = useState<{ leftOpen: boolean; setupUrl: string | null } | null>(null);
  const { draft, update } = useRegistrationDraft();
  // One-time notice (for example "password changed"), shown until the next action here.
  const notice = draft.signInNotice;
  const { signOutReason } = useSession();
  const { control, handleSubmit, setError, formState, getValues } = useForm<SignInForm>({
    resolver: zodResolver(signInSchema),
    defaultValues: { identifier: draft.resetContact ?? '', password: '' },
  });

  const mutation = useMutation({
    mutationFn: (values: SignInForm) => signIn(values.identifier, values.password),
    onSuccess: (result) => {
      if (result.kind === 'mfaRequired') {
        update({ mfaChallengeId: result.challengeId });
        router.push('/mfa');
      }
      if (result.kind === 'mfaSetupRequired') setMfaSetup({ leftOpen: result.leftOpen, setupUrl: result.setupUrl });
      // signedIn: the root navigator switches to the app.
    },
    onError: (error) => setFormError(applyServerErrors(error, setError, { identifier: 'identifier', password: 'password' })),
  });

  const submit = handleSubmit((values) => {
    // Enter and Done still submit while the button is off.
    if (mutation.isPending) return;
    setFormError(null);
    setMfaSetup(null);
    if (notice) update({ signInNotice: undefined });
    mutation.mutate(values);
  });

  return (
    <Screen title="Welcome back" subtitle="Sign in with your email address or mobile number.">
      <OpenSessionNotice reason={signOutReason} />
      {notice && !formError && !mfaSetup ? <Notice tone="success" message={notice} /> : null}
      <Controller
        control={control}
        name="identifier"
        render={({ field }) => (
          <TextField
            label="Email or mobile number"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="username"
            textContentType="username"
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            error={formState.errors.identifier?.message}
          />
        )}
      />
      <Controller
        control={control}
        name="password"
        render={({ field }) => (
          <TextField
            label="Password"
            secureTextEntry
            autoComplete="current-password"
            textContentType="password"
            value={field.value}
            onChangeText={field.onChange}
            onBlur={field.onBlur}
            onSubmitEditing={() => submit()}
            error={formState.errors.password?.message}
          />
        )}
      />
      {formError ? <Notice tone="error" message={formError} /> : null}
      {mfaSetup ? <MfaSetupNotice leftOpen={mfaSetup.leftOpen} setupUrl={mfaSetup.setupUrl} /> : null}
      <Button label="Sign in" onPress={submit} loading={mutation.isPending} />
      <LinkButton
        label="Forgot your password?"
        onPress={() => {
          update({ resetContact: getValues('identifier').trim() || undefined, signInNotice: undefined });
          router.push('/reset-password');
        }}
      />
      <LinkButton label="New to MediConnect? Create an account" onPress={() => router.replace('/register/contact')} />
    </Screen>
  );
}
