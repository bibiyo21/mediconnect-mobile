import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { cardLabel, cardTitle, cardWarning, removeCard, type Membership } from '@/features/hmo/api';
import { takeFlash } from '@/features/hmo/flash';
import { CARDS_KEY, useCardData } from '@/features/hmo/useCardData';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';

/** The patient's and dependents' saved HMO cards. Numbers are shown masked, as the server returns them. */
export default function HmoCards() {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const data = useCardData();
  const [message, setMessage] = useState<{ tone: 'error' | 'success'; text: string } | null>(null);
  const [removing, setRemoving] = useState<string | null>(null);

  useFocusEffect(
    useCallback(() => {
      const flash = takeFlash();
      if (flash) setMessage({ tone: 'success', text: flash });
    }, []),
  );

  const remove = useMutation({
    networkMode: 'always',
    mutationFn: removeCard,
    onSuccess: async () => {
      setRemoving(null);
      setMessage({ tone: 'success', text: 'The card was removed.' });
      await queryClient.invalidateQueries({ queryKey: CARDS_KEY });
    },
    onError: (error) => setMessage({ tone: 'error', text: userMessage(error) }),
  });

  const whose = (card: Membership) => {
    if (data.status !== 'ready') return '';
    const d = data.dependents.find((x) => x.id === card.patient_profile_id);
    if (d) return `${d.first_name} ${d.last_name}`;
    return card.patient_profile_id === data.selfId ? 'Myself' : 'a dependent';
  };

  return (
    <Screen title="HMO cards" subtitle="Saving a card does not mean you are covered. A clinic confirms coverage for each visit.">
      {message ? <Notice tone={message.tone} message={message.text} /> : null}
      {data.status === 'loading' ? <StateView state="loading" message="Loading your HMO cards" /> : null}
      {data.status === 'error' ? <StateView state="error" message={data.message} onRetry={data.retry} /> : null}
      {data.status === 'ready' ? (
        <>
          {data.cards.length === 0 ? <StateView state="empty" message="You have no saved HMO cards." /> : null}
          {data.cards.map((c) => {
            const warning = cardWarning(c);
            const label = cardLabel(c);
            return (
              <Card key={c.id} title={cardTitle(c)}>
                <Text style={styles.body}>
                  Card {c.membership_number_masked}
                  {c.plan ? ` · ${c.plan.name}` : ''}
                </Text>
                <Text style={styles.meta}>
                  {c.member_name} (for {whose(c)})
                </Text>
                {c.valid_until ? <Text style={styles.meta}>{`${c.expired ? 'Expired on' : 'Valid until'} ${c.valid_until}`}</Text> : null}
                {warning ? <Notice tone="warning" message={warning} /> : null}
                {removing === c.id ? (
                  <>
                    <Notice
                      tone="warning"
                      message={`Remove this card, ${label}? Past bookings keep their record of it. If an upcoming visit uses this card, the clinic cannot confirm its coverage and you cannot move that visit.`}
                    />
                    <Button label="Yes, remove it" variant="danger" loading={remove.isPending} onPress={() => remove.mutate(c.id)} />
                    <Button label="Keep it" variant="secondary" disabled={remove.isPending} onPress={() => setRemoving(null)} />
                  </>
                ) : (
                  <>
                    <Button
                      label="Edit"
                      accessibilityLabel={`Edit ${label}`}
                      variant="secondary"
                      onPress={() => {
                        setMessage(null);
                        router.push({ pathname: '/hmo-cards/[id]', params: { id: c.id } });
                      }}
                    />
                    <Button
                      label="Remove"
                      accessibilityLabel={`Remove ${label}`}
                      variant="danger"
                      onPress={() => {
                        setMessage(null);
                        setRemoving(c.id);
                      }}
                    />
                  </>
                )}
              </Card>
            );
          })}
          <Button
            label="Add a card"
            onPress={() => {
              setMessage(null);
              router.push('/hmo-cards/new');
            }}
          />
        </>
      ) : null}
    </Screen>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
