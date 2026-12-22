/**
 * A queue write whose answer was lost (review-6m5d m-1). Before the same button may replay its key, the board is
 * read again: if what the action depends on has moved, the earlier try may have worked and a replay would return
 * its old answer as if something had just happened.
 */
import type { ConsultationStatus, QueueBoard } from './api';

export const LANDED =
  'We did not get an answer, but the list has changed since you pressed, so it looks like it went through. Check the list before you press again.';
export const NOBODY_CALLED = 'The list changed and nobody is being called now. Check the list, then press again.';
export const MOVED_NOT_SENT =
  'The list changed since your earlier try, which may have gone through. Nothing was sent this time. Check the list, then press again if you still need to.';
export const NOT_READ = 'We could not read the queue again, so nothing was sent. Try again.';
export const SENT_AS_NEW = 'The list changed since your earlier try, so this was sent as a new action.';

/** Call next worked only if someone is called or being seen now who was not before: a new first in line is not a call. */
export function calledSince(before: string, after: string): boolean {
  const busy = (mark: string) => mark.split('|').slice(1).map((part) => part.split(':')[0]);
  const was = busy(before);
  return busy(after).some((id) => !was.includes(id));
}

/** Thrown instead of, or after, a send: the message says what happened. */
export class QueueDoubt extends Error {}

/**
 * The part of the board an action acts on. Call next (no entry): who is first in line and who is called or being seen.
 * An entry action: that entry's state, recall count, priority, and consultation status.
 */
export function actionMark(board: QueueBoard | undefined, queueId: string | null, entryId: string | null, consultation: ConsultationStatus | null): string {
  const queues = board?.queues ?? [];
  if (entryId === null) {
    const entries = queues.find((q) => q.id === queueId)?.entries ?? [];
    const head = entries.find((e) => e.status === 'WAITING')?.id ?? '';
    const busy = entries.filter((e) => e.status === 'CALLED' || e.status === 'IN_CONSULTATION').map((e) => `${e.id}:${e.status}`);
    return [head, ...busy].join('|');
  }
  const e = queues.flatMap((q) => q.entries).find((x) => x.id === entryId);
  if (!e) return 'gone';
  return [e.status, e.recall_count ?? 0, e.priority_level, e.priority_reason_code ?? '', e.status === 'IN_CONSULTATION' ? (consultation ?? '') : ''].join('|');
}
