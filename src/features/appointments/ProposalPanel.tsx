/**
 * A new time the clinic or doctor proposed. Nothing moves until the patient or guardian accepts. Only the actions the
 * server lists are shown, and the offer is read again before the accept step and once more before the accept is sent.
 */
import { ApiError } from '@mediconnect/api-client';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Card } from '@/components/ui';
import { inDoubt, keepsKey } from '@/features/booking/flow';
import { WalkInError } from '@/features/walkins/api';
import { IntentKeys } from '@/features/walkins/idempotency';
import { session } from '@/lib/api';
import { userMessage } from '@/lib/errors';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { answerProposal, visitKeys, type AppointmentDetail } from './api';
import type { PanelProps } from './CancelPanel';
import { acceptRule, ANSWER_UNKNOWN, DECLINED, moveNote, movedText, PROPOSAL_CHANGED, PROPOSAL_CHECK, PROPOSAL_CLOSED, PROPOSAL_REFUSALS, when } from './copy';
import { Heading, Outcome, type Result } from './Outcome';

type Answer = 'accept' | 'decline';

export function ProposalPanel({ visit, offline, reload, open, blocked, onOpen, note, onNote }: PanelProps) {
  const styles = useThemedStyles(createStyles);
  const queryClient = useQueryClient();
  const [keys] = useState(() => new IntentKeys());
  const [step, setStep] = useState<Answer>('accept');
  const [busy, setBusy] = useState(false);
  const [unknown, setUnknown] = useState(false);
  // The heading takes focus on a change of step, not when the screen first shows the offer.
  const [moved, setMoved] = useState(false);

  const proposal = visit.reschedule_proposal;
  const mayAccept = visit.allowed_actions.includes('accept_reschedule');
  const mayDecline = visit.allowed_actions.includes('decline_reschedule');
  // A clinic or doctor is offered neither: this screen is the patient's answer.
  if (!proposal || (!mayAccept && !mayDecline)) return <Outcome note={note} />;
  const rule = acceptRule(visit, proposal.free_cancel_until_if_accepted);

  const say = (tone: Result['tone'], text: string, settled?: (v: AppointmentDetail) => Result | null) => onNote({ at: 'proposal', tone, text, settled });
  const proven = (answer: Answer) => (v: AppointmentDetail): Result | null => {
    if (answer === 'accept' && Date.parse(v.starts_at) === Date.parse(proposal.starts_at)) return { tone: 'success', text: movedText(v.starts_at) };
    return v.reschedule_proposal?.id === proposal.id ? null : { tone: 'error', text: PROPOSAL_CHECK };
  };
  const stillAcceptable = (v: AppointmentDetail) => v.reschedule_proposal?.id === proposal.id && v.allowed_actions.includes('accept_reschedule');
  const close = () => {
    setUnknown(false);
    onOpen(false);
  };
  const openStep = (next: Answer) => {
    onNote(null);
    setUnknown(false);
    setStep(next);
    setMoved(true);
    onOpen(true);
  };

  const review = async () => {
    setBusy(true);
    onNote(null);
    const fresh = await reload();
    setBusy(false);
    if (!fresh) return say('error', 'We could not check the proposed time, so nothing was sent. Try again.');
    if (stillAcceptable(fresh)) openStep('accept');
    else say('error', fresh.reschedule_proposal ? PROPOSAL_CHANGED : PROPOSAL_CLOSED);
  };

  /** The server judges the free-cancel rule when it accepts, so what is on screen must still hold. False: send nothing. */
  const confirmStillTrue = async () => {
    const fresh = await reload();
    if (!fresh) {
      say('error', unknown ? ANSWER_UNKNOWN.accept : 'We could not check the proposed time, so nothing was sent. Try again.', unknown ? proven('accept') : undefined);
      return false;
    }
    if (stillAcceptable(fresh)) {
      if (acceptRule(fresh, fresh.reschedule_proposal!.free_cancel_until_if_accepted) === rule) return true;
      const after = unknown ? 'We do not know whether your earlier request moved this visit.' : 'Nothing was sent.';
      say('error', `What happens if you accept has changed. Read it again before you accept. ${after}`, unknown ? proven('accept') : undefined);
      return false;
    }
    // Our unanswered try may be what closed the offer: the same key gets its answer and cannot move it again.
    if (unknown) return true;
    close();
    say('error', fresh.reschedule_proposal ? PROPOSAL_CHANGED : PROPOSAL_CLOSED);
    return false;
  };

  const send = async (answer: Answer) => {
    setBusy(true);
    onNote(null);
    if (answer === 'accept' && !(await confirmStillTrue())) return setBusy(false);
    const intent = `${answer}|${proposal.id}`;
    try {
      const after = await answerProposal(visit.id, proposal.id, answer, keys.keyFor(intent));
      keys.settle(intent, false);
      close();
      say('success', answer === 'accept' ? movedText(after.starts_at) : DECLINED);
      void queryClient.invalidateQueries({ queryKey: visitKeys.all });
      await reload();
    } catch (error) {
      keys.settle(intent, keepsKey(error));
      if (error instanceof ApiError && error.status === 401 && session.mode === 'cookie') void session.signOut('expired');
      // The same key can be sent again: stay on this step.
      if (keepsKey(error)) {
        if (inDoubt(error)) {
          setUnknown(true);
          say('error', ANSWER_UNKNOWN[answer], proven(answer));
          await reload();
        } else {
          const busyNow = error instanceof ApiError && error.code === 'CONCURRENT_MODIFICATION';
          say('error', busyNow ? 'The visit was being changed at the same time. Please press the button again.' : userMessage(error), unknown ? proven(answer) : undefined);
        }
        return;
      }
      const code = error instanceof WalkInError ? error.reasonCode : null;
      let text = (code && PROPOSAL_REFUSALS[code]) || userMessage(error);
      if (error instanceof ApiError && error.code === 'SLOT_UNAVAILABLE') text = 'The proposed time is no longer available. Your visit has not moved. Contact the clinic.';
      else if (error instanceof ApiError && error.status === 404) text = PROPOSAL_CLOSED;
      // After an unanswered try, "closed" may mean that our own answer closed it.
      if (unknown && (code === 'proposal_closed' || (error instanceof ApiError && error.status === 404))) text = PROPOSAL_CHECK;
      // The first request may have worked under the access held then.
      const changed = error instanceof ApiError && (error.code as string) === 'IDEMPOTENCY_AUTHORITY_CHANGED';
      close();
      say('error', changed ? PROPOSAL_CHECK : text, changed ? proven(answer) : undefined);
      await reload();
    } finally {
      setBusy(false);
    }
  };

  const check = async () => {
    setBusy(true);
    const fresh = await reload();
    setBusy(false);
    if (!fresh) return say('error', 'We still could not check this visit. Try again.', proven(step));
    const result = proven(step)(fresh);
    close();
    if (result) say(result.tone, result.text);
    else say('info', 'The proposed time is still waiting for your answer. This visit has not moved.');
  };

  const who = proposal.proposed_by === 'DOCTOR' ? 'Your doctor' : 'The clinic';
  const title = !open ? `${who} proposed a new time` : step === 'accept' ? 'Accept this new time?' : 'Decline this new time?';

  return (
    <Card>
      <Heading key={title} focus={moved}>{title}</Heading>
      <Fact label="Current time" value={when(visit.starts_at)} />
      <Fact label="Proposed time" value={when(proposal.starts_at)} />
      <Fact label="Answer by" value={when(proposal.expires_at)} />
      {open && step === 'decline' ? (
        <Text style={styles.body}>The proposed time will be released. Your visit stays as it is.</Text>
      ) : (
        <>
          {rule ? <Text style={styles.body}>{rule}</Text> : null}
          {visit.payer_type === 'HMO' ? <Text style={styles.meta}>{moveNote(Boolean(visit.coverage?.self_pay_consented))}</Text> : null}
          <Text style={styles.meta}>Your visit does not move unless you accept. If you do not answer in time, it stays as it is.</Text>
        </>
      )}
      {!mayAccept ? <Text style={styles.body}>This proposed time can no longer be accepted. Contact the clinic.</Text> : null}
      <Outcome note={note} />
      {open ? (
        <>
          {(step === 'accept' ? mayAccept : mayDecline) || unknown ? (
            <Button label={step === 'accept' ? 'Yes, accept new time' : 'Yes, decline it'} loading={busy} disabled={offline} onPress={() => send(step)} />
          ) : null}
          {unknown ? (
            <Button label="Check this visit" variant="secondary" disabled={busy || offline} onPress={check} />
          ) : (
            <Button label="Go back" variant="secondary" disabled={busy} onPress={() => { onNote(null); close(); }} />
          )}
        </>
      ) : !blocked ? (
        <>
          {mayAccept ? <Button label="Accept new time" loading={busy} disabled={offline} onPress={review} /> : null}
          {mayDecline ? <Button label="Decline" variant="secondary" disabled={busy || offline} onPress={() => openStep('decline')} /> : null}
        </>
      ) : null}
    </Card>
  );
}

function Fact({ label, value }: { label: string; value: string }) {
  const styles = useThemedStyles(createStyles);
  return (
    <View accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={styles.meta}>{label}</Text>
      <Text style={styles.body}>{value}</Text>
    </View>
  );
}

const createStyles = (c: ThemeColors) => StyleSheet.create({ body: { ...typography.body, color: c.textPrimary }, meta: { ...typography.small, color: c.textMuted } });
