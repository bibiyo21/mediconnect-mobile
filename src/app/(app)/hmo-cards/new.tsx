import { Screen, StateView } from '@/components/ui';
import { CardFormView } from '@/features/hmo/CardFormView';
import { useCardData } from '@/features/hmo/useCardData';

export default function AddHmoCard() {
  const data = useCardData();
  return (
    <Screen title="Add a card" subtitle="Saving a card does not mean you are covered. A clinic confirms coverage for each visit.">
      {data.status === 'loading' ? <StateView state="loading" message="Loading" /> : null}
      {data.status === 'error' ? <StateView state="error" message={data.message} onRetry={data.retry} /> : null}
      {data.status === 'ready' ? <CardFormView card={null} selfId={data.selfId} dependents={data.dependents} cards={data.cards} /> : null}
    </Screen>
  );
}
