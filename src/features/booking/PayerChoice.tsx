/** How the visit is paid. HMO needs a saved card of the patient the time is held for. */
import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { StyleSheet, Text } from 'react-native';
import { Button, ChoiceGroup, LinkButton, Notice, StateView } from '@/components/ui';
import { cardLabel, fetchCards } from '@/features/hmo/api';
import { takeFlash } from '@/features/hmo/flash';
import { CARDS_KEY } from '@/features/hmo/useCardData';
import { useRefetchOnFocus } from '@/features/realtime/useRefetchOnFocus';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { cardBlocked, COVERAGE_BEFORE_BOOKING } from './flow';

export type Payer = 'SELF_PAY' | 'HMO';

interface Props {
  patientId: string;
  /** The visit's local date, YYYY-MM-DD. */
  date: string;
  payer: Payer;
  cardId: string;
  /** An unanswered booking locks the choice: only the same request may be sent again. */
  locked: boolean;
  onPayer: (payer: Payer) => void;
  onCard: (id: string) => void;
}

export function PayerChoice({ patientId, date, payer, cardId, locked, onPayer, onCard }: Props) {
  return (
    <>
      <ChoiceGroup<Payer>
        label="How will you pay?"
        variant="list"
        value={payer}
        disabled={locked}
        onChange={onPayer}
        options={[
          { value: 'SELF_PAY', label: 'I will pay myself' },
          { value: 'HMO', label: 'Use an HMO card' },
        ]}
      />
      {payer === 'HMO' ? <Cards patientId={patientId} date={date} cardId={cardId} locked={locked} onCard={onCard} /> : null}
    </>
  );
}

function Cards({ patientId, date, cardId, locked, onCard }: Pick<Props, 'patientId' | 'date' | 'cardId' | 'locked' | 'onCard'>) {
  const styles = useThemedStyles(createStyles);
  const cards = useQuery({ queryKey: CARDS_KEY, queryFn: fetchCards });
  // A card added on the next screen shows up on the way back.
  useRefetchOnFocus(cards.refetch);

  const mine = (cards.data ?? []).filter((c) => c.patient_profile_id === patientId);
  const usable = mine.filter((c) => !cardBlocked(c, date));
  const blocked = mine.filter((c) => cardBlocked(c, date));

  // A chosen card that became unusable on reload is unchosen, so the button does not stay enabled for it.
  const gone = !!cards.data && cardId !== '' && !locked && !usable.some((c) => c.id === cardId);
  useEffect(() => {
    if (gone) onCard('');
  }, [gone, onCard]);

  // "The card was saved." belongs here when the card was added from booking.
  const [saved, setSaved] = useState<string | null>(null);
  useFocusEffect(useCallback(() => {
    const flash = takeFlash();
    if (flash) setSaved(flash);
  }, []));

  return (
    <>
      {cards.isPending && cards.fetchStatus === 'paused' ? <Text style={styles.meta}>You are offline. Your HMO cards load when you reconnect.</Text> : null}
      {cards.isPending && cards.fetchStatus !== 'paused' ? <StateView state="loading" message="Loading your HMO cards" /> : null}
      {cards.isError && !cards.data ? <StateView state="error" message={userMessage(cards.error)} onRetry={() => cards.refetch()} /> : null}
      {cards.data && usable.length === 0 ? <Text style={styles.meta}>There is no HMO card you can use for this visit.</Text> : null}
      {saved ? <Notice tone="success" message={saved} /> : null}
      {usable.length > 0 ? <ChoiceGroup<string> disabled={locked} label="HMO card" variant="list" value={cardId || null} onChange={onCard} options={usable.map((c) => ({ value: c.id, label: cardLabel(c) }))} /> : null}
      {blocked.map((c) => (
        <Text key={c.id} style={styles.meta}>{cardLabel(c)} cannot be used: {cardBlocked(c, date)}.</Text>
      ))}
      {cards.data ? <LinkButton label="Add an HMO card" onPress={() => router.push('/hmo-cards/new')} /> : null}
      {cards.isError && cards.data ? <Button label="Check my cards again" variant="secondary" onPress={() => cards.refetch()} /> : null}
      <Notice tone="warning" message={COVERAGE_BEFORE_BOOKING} />
    </>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ meta: { ...typography.small, color: c.textMuted } });
