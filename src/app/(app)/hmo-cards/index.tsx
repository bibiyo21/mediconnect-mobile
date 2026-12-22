import { ApiError } from '@mediconnect/api-client';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState, type ComponentRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card, Notice, Screen, StateView } from '@/components/ui';
import { cardLabel, cardTitle, cardWarning, removeCard, type Membership } from '@/features/hmo/api';
import { takeFlash } from '@/features/hmo/flash';
import { focusElement } from '@/features/hmo/focus';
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
  const [removeError, setRemoveError] = useState<string | null>(null);
  // Removal swaps out the focused control, so focus is moved by hand: to the question, back to Remove, or to the result.
  const [focusOn, setFocusOn] = useState<{ on: 'question' | 'remove' | 'result'; id?: string } | null>(null);
  const focusTarget = useRef<ComponentRef<typeof View>>(null);
  useEffect(() => {
    if (focusOn) focusElement(focusTarget.current);
  }, [focusOn]);

  useFocusEffect(
    useCallback(() => {
      const flash = takeFlash();
      if (flash) setMessage({ tone: 'success', text: flash });
    }, []),
  );

  const remove = useMutation({
    networkMode: 'always',
    mutationFn: removeCard,
    onSuccess: (_, id) => {
      setRemoving(null);
      setMessage({ tone: 'success', text: 'The card was removed.' });
      setFocusOn({ on: 'result' });
      queryClient.setQueryData<Membership[]>(CARDS_KEY, (cards) => cards?.filter((c) => c.id !== id));
      void queryClient.invalidateQueries({ queryKey: CARDS_KEY });
    },
    onError: (error) => {
      if (error instanceof ApiError && error.status === 404) {
        setRemoving(null);
        setMessage({ tone: 'error', text: 'That card was already removed.' });
        setFocusOn({ on: 'result' });
      } else {
        setRemoveError(userMessage(error));
      }
      void queryClient.invalidateQueries({ queryKey: CARDS_KEY });
    },
  });

  const whose = (card: Membership) => {
    if (data.status !== 'ready') return '';
    const d = data.dependents.find((x) => x.id === card.patient_profile_id);
    if (d) return `${d.first_name} ${d.last_name}`;
    return 'Myself'; // useCardData keeps only the patient's and current dependents' cards
  };

  return (
    <Screen title="HMO cards" subtitle="Saving a card does not mean you are covered. A clinic confirms coverage for each visit.">
      {message ? (
        <View ref={focusOn?.on === 'result' ? focusTarget : undefined} accessible tabIndex={-1}>
          <Notice tone={message.tone} message={message.text} />
        </View>
      ) : null}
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
                    <View ref={focusOn?.on === 'question' ? focusTarget : undefined} accessible tabIndex={-1}>
                      <Notice
                        tone="warning"
                        message={`Remove this card, ${label}? Past bookings keep their record of it. If an upcoming visit uses this card, the clinic cannot confirm its coverage and you cannot move that visit.`}
                      />
                    </View>
                    {removeError ? <Notice tone="error" message={removeError} /> : null}
                    <Button label="Yes, remove it" variant="danger" loading={remove.isPending} onPress={() => {
                        setRemoveError(null);
                        remove.mutate(c.id);
                      }}
                    />
                    <Button label="Keep it" variant="secondary" disabled={remove.isPending}
                      onPress={() => {
                        setRemoving(null);
                        setFocusOn({ on: 'remove', id: c.id });
                      }}
                    />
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
                      ref={focusOn?.on === 'remove' && focusOn.id === c.id ? focusTarget : undefined}
                      label="Remove"
                      accessibilityLabel={`Remove ${label}`}
                      variant="danger"
                      onPress={() => {
                        setMessage(null);
                        setRemoveError(null);
                        setRemoving(c.id);
                        setFocusOn({ on: 'question' });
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
