/**
 * Web build: a write was refused because another account is signed in, and the page starts over (review-6m10 m-3).
 * Only the fact survives the reload, in this tab's session storage: no name, no id.
 */
const KEY = 'mediconnect.moved';
export const MOVED_ACCOUNT = 'Another account is now signed in here. Your last action was not carried out.';

export function markMoved(): void {
  try {
    sessionStorage.setItem(KEY, '1');
  } catch {
    // Storage blocked: the page still starts over, without the sentence.
  }
}

/** True once after `markMoved`. */
export function takeMoved(): boolean {
  try {
    const moved = sessionStorage.getItem(KEY) === '1';
    sessionStorage.removeItem(KEY);
    return moved;
  } catch {
    return false;
  }
}
