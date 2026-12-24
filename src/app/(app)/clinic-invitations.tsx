import { useInfiniteQuery, useMutation, useQuery, useQueryClient, type InfiniteData } from '@tanstack/react-query';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { MfaSetupNotice } from '@/features/auth/MfaSetupNotice';
import { fetchMe, signOut } from '@/features/auth/api';
import { acceptInvitation, declineInvitation, fetchInvitations, invitationsKey, type Invitation, type InvitationPage } from '@/features/invitations/api';
import { failure, needsTwoStep, roleOf, TWO_STEP, TWO_STEP_NOW, WORK_PLACE } from '@/features/invitations/copy';
import { useOffline } from '@/features/presence/hooks';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { formatManilaDate } from '@/lib/dates';
import { userMessage } from '@/lib/errors';
import { space, typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

type Answer = { invitation: Invitation; accept: boolean };

/** Invitations to a clinic's team, for the person invited (HAG-125). Nothing changes until the server says so. */
export default function ClinicInvitations() {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const offline = useOffline();
  const list = useInfiniteQuery({
    queryKey: invitationsKey,
    queryFn: ({ pageParam }) => fetchInvitations(pageParam),
    initialPageParam: 1,
    getNextPageParam: (page) => page.next,
  });
  useRefetchOnFocus(list.refetch);
  // Read again after an answer: the account's roles, and whether the server now asks for two-step sign-in.
  const me = useQuery({ queryKey: ['me'], queryFn: fetchMe });
  const logout = useMutation({ mutationFn: signOut });

  const [message, setMessage] = useState<{ tone: 'success' | 'error'; text: string } | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  const sending = useRef(false);

  /** The server's answer, not a guess: it is not open any more. A read in flight must not bring it back. */
  const remove = async (id: string) => {
    await queryClient.cancelQueries({ queryKey: invitationsKey });
    queryClient.setQueryData<InfiniteData<InvitationPage, number>>(invitationsKey, (data) =>
      data ? { ...data, pages: data.pages.map((p) => ({ ...p, items: p.items.filter((i) => i.id !== id) })) } : data,
    );
  };
  const answer = useMutation({
    mutationFn: ({ invitation, accept }: Answer) => (accept ? acceptInvitation(invitation.id) : declineInvitation(invitation.id)),
    onSuccess: async (answered, { invitation, accept }) => {
      await remove(invitation.id);
      const clinic = invitation.clinic.name;
      setMessage({ tone: 'success', text: accept ? `You accepted. You are now ${roleOf(answered.member_role).as} at ${clinic}. ${WORK_PLACE}${answered.member_role === 'CLINIC_MANAGER' ? ` ${TWO_STEP_NOW}` : ''}` : `You declined the invitation from ${clinic}.` });
    },
    onError: async (error, { invitation, accept }) => {
      const found = failure(error, invitation.clinic.name, accept);
      if (found.gone) await remove(invitation.id);
      setMessage({ tone: 'error', text: found.message });
    },
    // Not awaited: offline it would wait for the connection, and the button with it.
    onSettled: () => {
      sending.current = false;
      setDeclining(null);
      void queryClient.invalidateQueries({ queryKey: invitationsKey });
      void queryClient.invalidateQueries({ queryKey: ['me'] });
    },
  });
  const send = (invitation: Invitation, accept: boolean) => {
    if (sending.current) return;
    sending.current = true;
    setMessage(null);
    answer.mutate({ invitation, accept });
  };

  const items = list.data?.pages.flatMap((p) => p.items) ?? [];
  const pending = (id: string, accept: boolean) => answer.isPending && answer.variables.invitation.id === id && answer.variables.accept === accept;
  const blocked = offline || answer.isPending;
  // A new manager without two-step sign-in: the server now refuses this account.
  const twoStep = needsTwoStep(me.error) || needsTwoStep(list.error);

  return (
    <Screen title="Clinic invitations" subtitle="A clinic can invite you to join its team. Nothing changes until you accept.">
      {message ? <Notice tone={message.tone} message={message.text} /> : null}
      {twoStep ? (
        <>
          <MfaSetupNotice leftOpen={false} setupUrl={null} />
          <Button label="Sign out" variant="secondary" loading={logout.isPending} onPress={() => logout.mutate()} />
          {logout.isError ? <Notice tone="error" message={`We could not confirm that you are signed out. ${userMessage(logout.error)}`} /> : null}
        </>
      ) : null}
      {offline && list.data ? <Notice tone="warning" message="You are offline. This may be out of date." /> : null}
      {!list.data && !list.isError ? (
        offline ? (
          <StateView state="error" message="You are offline. Connect to the internet to see your invitations." onRetry={() => list.refetch()} />
        ) : (
          <StateView state="loading" message="Loading your invitations" />
        )
      ) : null}
      {list.isError && !twoStep ? <StateView state="error" message={userMessage(list.error)} onRetry={() => (list.isFetchNextPageError ? list.fetchNextPage() : list.refetch())} /> : null}
      {list.data && !list.isError && items.length === 0 ? <StateView state="empty" message="You have no open invitations. An invitation can end, or the clinic can withdraw it." /> : null}
      {items.map((i) => {
        const role = roleOf(i.member_role);
        const name = i.clinic.name;
        return (
          <Card key={i.id} title={name}>
            <Text style={styles.body}>{`Where: ${i.location?.name ?? 'every location of this clinic'}`}</Text>
            <Text style={styles.body}>{`Role: ${role.name}`}</Text>
            <Text style={styles.meta}>{`Open until ${formatManilaDate(i.expires_at)}`}</Text>
            {role.can ? <Text style={styles.body}>{role.can}</Text> : null}
            <Text style={styles.body}>{WORK_PLACE}</Text>
            {i.member_role === 'CLINIC_MANAGER' ? <Notice tone="warning" message={TWO_STEP} /> : null}
            {declining === i.id ? (
              <View style={styles.confirm}>
                <Text style={styles.body}>{`Decline the invitation from ${name}? You cannot accept it afterwards; the clinic would have to send a new one.`}</Text>
                <Button label="Keep invitation" accessibilityLabel={`Keep invitation: ${name}`} variant="secondary" disabled={answer.isPending} onPress={() => setDeclining(null)} />
                <Button label="Yes, decline" accessibilityLabel={`Yes, decline: ${name}`} variant="danger" loading={pending(i.id, false)} disabled={blocked} onPress={() => send(i, false)} />
              </View>
            ) : (
              <>
                <Button label="Accept invitation" accessibilityLabel={`Accept invitation: ${name}`} loading={pending(i.id, true)} disabled={blocked} onPress={() => send(i, true)} />
                <Button label="Decline" accessibilityLabel={`Decline: ${name}`} variant="secondary" disabled={blocked} onPress={() => setDeclining(i.id)} />
              </>
            )}
          </Card>
        );
      })}
      {list.hasNextPage && !list.isError ? <Button label="Show more" variant="secondary" loading={list.isFetchingNextPage} disabled={offline} onPress={() => list.fetchNextPage()} /> : null}
      <Button label="Home" variant="secondary" onPress={() => router.dismissTo('/')} />
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
    confirm: { gap: space[2] },
  });
