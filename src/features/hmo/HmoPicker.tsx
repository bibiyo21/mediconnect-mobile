import { newIdempotencyKey } from '@mediconnect/api-client';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useRef, useState, type ComponentRef, type Ref } from 'react';
import type { TextInput } from 'react-native';
import { Button, ChoiceGroup, Notice, StateView, TextField } from '@/components/ui';
import { fieldErrors, userMessage } from '@/lib/errors';
import { useDebouncedValue } from '@/lib/useDebouncedValue';
import { keepsKey } from '@/features/booking/flow';
import { IntentKeys } from '@/features/walkins/idempotency';
import { matchHmo, optionLabel, REGULATOR_WARNING, searchHmos, submitHmo, type HmoOption, type MatchResult } from './api';

interface Props {
  hmoId: string;
  submissionId: string;
  onChooseHmo: (id: string) => void;
  onSubmitted: (submissionId: string) => void;
  error?: string;
  inputRef?: Ref<ComponentRef<typeof TextInput>>;
}

/**
 * Find a listed HMO, or send the name of one that is not listed (CLAUDE.md §13.5): the name is matched first and
 * sent for review only when nothing listed fits or the patient says none does. Nothing sent is shown as accredited.
 */
export function HmoPicker({ hmoId, submissionId, onChooseHmo, onSubmitted, error, inputRef }: Props) {
  const [text, setText] = useState('');
  const q = useDebouncedValue(text.trim());
  const list = useQuery({ queryKey: ['hmo-search', q], queryFn: ({ signal }) => searchHmos(q, signal) });
  // Keeps the chosen one selectable while the patient types another name.
  const [chosen, setChosen] = useState<HmoOption | null>(null);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [nameError, setNameError] = useState<string | null>(null);
  const [candidates, setCandidates] = useState<MatchResult['candidates']>([]);
  const [note, setNote] = useState<{ hmoId: string; text: string } | null>(null);
  const [sent, setSent] = useState<string | null>(null);
  const keys = useRef(new IntentKeys(newIdempotencyKey));

  const select = (hmo: HmoOption) => {
    setChosen(hmo);
    setSent(null);
    onChooseHmo(hmo.id);
  };
  const choose = (hmo: HmoOption, byPatient = false) => {
    setOpen(false);
    setCandidates([]);
    setNote({ hmoId: hmo.id, text: byPatient ? `You chose ${hmo.name} from our list.` : `${hmo.name} is on our list, so we chose it for you.` });
    select(hmo);
  };

  const send = useMutation({
    networkMode: 'always', // offline fails at once with a message instead of waiting
    mutationFn: async (noneOfThese: boolean) => {
      const input = name.trim();
      if (!noneOfThese) {
        const match = await matchHmo(input);
        const first = match.candidates[0];
        if (match.outcome === 'EXACT' && first) return { kind: 'listed' as const, hmo: { id: first.hmo_id, name: first.name, regulator_not_listed: first.regulator_not_listed } };
        if (match.outcome === 'CANDIDATES') return { kind: 'candidates' as const, candidates: match.candidates };
      }
      try {
        const out = await submitHmo(input, keys.current.keyFor(input));
        keys.current.settle(input, false);
        if (out.outcome === 'MATCHED' && out.hmo) return { kind: 'listed' as const, hmo: out.hmo };
        if (!out.submission) throw new Error('Unexpected answer');
        return { kind: 'sent' as const, id: out.submission.id, input };
      } catch (failure) {
        keys.current.settle(input, keepsKey(failure));
        throw failure;
      }
    },
    onSuccess: (result) => {
      if (result.kind === 'listed') return choose(result.hmo);
      if (result.kind === 'candidates') return setCandidates(result.candidates);
      setOpen(false);
      setCandidates([]);
      setSent(result.input);
      onSubmitted(result.id);
    },
    onError: (failure) => setNameError(fieldErrors(failure).input ?? userMessage(failure)),
  });

  const submitName = (noneOfThese: boolean) => {
    if (send.isPending) return;
    if (name.trim().length < 2) return setNameError('Enter the HMO name.');
    setNameError(null);
    setNote(null);
    send.mutate(noneOfThese);
  };

  const found = list.data ?? [];
  const options = hmoId && chosen?.id === hmoId && !found.some((h) => h.id === hmoId) ? [chosen, ...found] : found;

  return (
    <>
      <TextField ref={inputRef} error={error} label="Find an HMO" value={text} onChangeText={setText} maxLength={100} autoComplete="off" autoCorrect={false} />
      {list.isPending && list.fetchStatus !== 'paused' ? <StateView state="loading" message="Loading HMOs" /> : null}
      {list.fetchStatus === 'paused' && !list.data ? <Notice tone="warning" message="You are offline. The HMO list loads when you reconnect." /> : null}
      {list.isError ? <StateView state="error" message="We could not load the HMO list." onRetry={() => list.refetch()} /> : null}
      {list.data && options.length === 0 ? <StateView state="empty" message="No listed HMO matches that name." /> : null}
      {options.length > 0 ? (
        <ChoiceGroup
          label="HMO"
          variant="list"
          options={options.map((h) => ({ value: h.id, label: optionLabel(h) }))}
          value={submissionId ? null : hmoId || null}
          onChange={(id) => {
            const hmo = options.find((h) => h.id === id);
            if (hmo) select(hmo);
          }}
        />
      ) : null}
      {options.find((h) => h.id === hmoId)?.regulator_not_listed ? <Notice tone="warning" message={REGULATOR_WARNING} /> : null}
      {note && note.hmoId === hmoId ? <Notice tone="success" message={note.text} /> : null}
      {submissionId && sent ? (
        <Notice tone="warning" message={`We sent “${sent}” for review. It is not a listed or accredited HMO. You can save your card, but you cannot book with it while it is being reviewed.`} />
      ) : null}
      {open ? (
        <>
          <TextField
            label="HMO name, as written on your card"
            hint="Enter the name only. Do not include your card number."
            value={name}
            onChangeText={(v) => {
              setName(v);
              setCandidates([]);
              setNameError(null);
            }}
            onSubmitEditing={() => submitName(false)}
            error={nameError ?? undefined}
            maxLength={200}
            autoComplete="off"
            autoFocus
          />
          {candidates.length > 0 ? (
            <>
              <Notice message="Did you mean one of these listed HMOs?" />
              {candidates.map((c) => (
                <Button key={c.hmo_id} label={`Use ${optionLabel(c)}`} variant="secondary" disabled={send.isPending} onPress={() => choose({ id: c.hmo_id, name: c.name, regulator_not_listed: c.regulator_not_listed }, true)} />
              ))}
              <Button label="None of these, send for review" variant="secondary" loading={send.isPending} onPress={() => submitName(true)} />
            </>
          ) : (
            <Button label="Send for review" variant="secondary" loading={send.isPending} onPress={() => submitName(false)} />
          )}
        </>
      ) : (
        <Button label="My HMO is not listed" variant="secondary" onPress={() => setOpen(true)} />
      )}
    </>
  );
}
