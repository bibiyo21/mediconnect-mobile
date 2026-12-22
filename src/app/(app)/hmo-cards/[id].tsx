import { useLocalSearchParams } from 'expo-router';
import { Button, Screen, StateView } from '@/components/ui';
import { cardLabel } from '@/features/hmo/api';
import { CardFormView, leaveForm } from '@/features/hmo/CardFormView';
import { useCardData } from '@/features/hmo/useCardData';

/** The route carries only the card's id; the card itself comes from the list. */
export default function EditHmoCard() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const data = useCardData();
  const card = data.status === 'ready' ? data.cards.find((c) => c.id === id) : undefined;
  return (
    <Screen title="Edit card" subtitle={card ? cardLabel(card) : undefined}>
      {data.status === 'loading' ? <StateView state="loading" message="Loading" /> : null}
      {data.status === 'error' ? <StateView state="error" message={data.message} onRetry={data.retry} /> : null}
      {data.status === 'ready' && !card ? (
        <>
          <StateView state="empty" message="This card is no longer saved." />
          <Button label="Back to your cards" variant="secondary" onPress={leaveForm} />
        </>
      ) : null}
      {data.status === 'ready' && card ? <CardFormView card={card} selfId={data.selfId} dependents={data.dependents} cards={data.cards} /> : null}
    </Screen>
  );
}
