import { useMutation } from '@tanstack/react-query';
import { Button, Notice, Screen } from '@/components/ui';
import { userMessage } from '@/lib/errors';
import { signOut } from './api';
import { MfaSetupNotice } from './MfaSetupNotice';

/** Shown in place of the signed-in screens when the server asks this account to set two-step sign-in up. */
export function TwoStepRequired({ setupUrl }: { setupUrl: string | null }) {
  const logout = useMutation({ mutationFn: signOut });
  return (
    <Screen title="Two-step sign-in" topInset>
      <MfaSetupNotice leftOpen={false} setupUrl={setupUrl} />
      <Notice message="When it is set up, sign out here and sign in again." />
      <Button label="Sign out" variant="secondary" loading={logout.isPending} onPress={() => logout.mutate()} />
      {logout.isError ? <Notice tone="error" message={`We could not confirm that you are signed out. ${userMessage(logout.error)}`} /> : null}
    </Screen>
  );
}
