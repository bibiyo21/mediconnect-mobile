/** A one-off success message handed to the list screen. In memory only, so nothing goes into route params. */
let message: string | null = null;

export function setFlash(next: string): void {
  message = next;
}

export function takeFlash(): string | null {
  const current = message;
  message = null;
  return current;
}
