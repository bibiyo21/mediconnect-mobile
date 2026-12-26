/** What the visit costs and how it can be paid, as the server's terms say. For a self-pay visit; an HMO visit shows none. */
import { StyleSheet, Text } from 'react-native';
import { ChoiceGroup, Notice } from '@/components/ui';
import { Fact } from '@/features/appointments/Fact';
import { fee as peso } from '@/features/appointments/copy';
import { typography } from '@/theme/tokens';
import { useThemedStyles, type ThemeColors } from '@/theme/useTheme';
import { APPROVAL_NOTE, byHand, cancellationBeforeApproval, cancellationText, chosenOption, followUpText, missedVisitText, optionLabel, PAID_THEN_APPROVED, paidThenApproved, PAYMENT_CONFIRMS, type Choice, type Terms } from './terms';

interface Props {
  terms: Terms;
  choice: Choice | null;
  onChoice: (choice: Choice) => void;
  /** An unanswered booking locks the choice: only the same request may be sent again. */
  locked: boolean;
  error?: string;
  /** The server's clock, where it can be read. */
  now: number;
}

export function TermsSection({ terms, choice, onChoice, locked, error, now }: Props) {
  const styles = useThemedStyles(createStyles);
  const options = terms.payment_options;
  const option = chosenOption(terms, choice);
  const followUp = followUpText(terms);
  const reservation = terms.reservation_fee.amount > 0;
  const thenApproved = paidThenApproved(terms, option);
  const missedVisit = missedVisitText(terms, option);
  return (
    <>
      {followUp ? <Notice tone="info" message={followUp} /> : null}
      {reservation ? (
        <>
          <Fact label="Reservation fee" value={peso(terms.reservation_fee)} />
          <Text style={styles.meta}>{terms.reservation_fee_deductible ? 'The reservation fee is part of the consultation fee.' : 'The reservation fee is charged on top of the consultation fee.'}</Text>
        </>
      ) : null}
      {/* A free visit has no fees to speak of. */}
      {!reservation && followUp ? <Fact label="Reservation fee" value="Waived" /> : null}
      {!reservation && !followUp && terms.consultation_fee.amount > 0 ? <Fact label="Reservation fee" value="None" /> : null}
      {terms.total_due.amount !== terms.consultation_fee.amount ? <Fact label="Total for this visit" value={peso(terms.total_due)} /> : null}
      {options.length > 1 ? (
        <ChoiceGroup<Choice> label="How do you want to pay?" variant="list" disabled={locked} value={option?.choice ?? null} onChange={onChoice} error={error} options={options.map((o) => ({ value: o.choice, label: optionLabel(o) }))} />
      ) : null}
      {options.length === 1 ? (
        <>
          <Fact label="To pay online now" value={option!.online_due.amount > 0 ? peso(option!.online_due) : 'Nothing'} />
          {option!.at_clinic_due.amount > 0 ? <Fact label="You pay at the clinic" value={peso(option!.at_clinic_due)} /> : null}
        </>
      ) : null}
      {byHand(terms, option) ? <Notice tone="warning" message={thenApproved ? PAID_THEN_APPROVED : APPROVAL_NOTE} /> : null}
      {option?.choice === 'CLINIC' && option.at_clinic_due.amount > 0 && !byHand(terms, option) ? <Notice tone="info" message="You pay at the clinic. You do not pay anything online." /> : null}
      {options.length ? <Text style={styles.body}>{thenApproved ? cancellationBeforeApproval(terms, option, now) : cancellationText(terms, option, now)}</Text> : null}
      {options.length && missedVisit ? <Text style={styles.body}>{missedVisit}</Text> : null}
      {option && option.choice !== 'CLINIC' && !thenApproved ? <Notice tone="warning" message={PAYMENT_CONFIRMS} /> : null}
    </>
  );
}

const createStyles = (c: ThemeColors) =>
  StyleSheet.create({
    body: { ...typography.body, color: c.textPrimary },
    meta: { ...typography.small, color: c.textMuted },
  });
