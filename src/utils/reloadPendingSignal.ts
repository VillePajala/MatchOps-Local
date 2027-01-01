/**
 * The app is about to reload itself (useAppResume, after a long time in the
 * background). Cards that wait for a calm moment stay away until it is done:
 * one that came up now would be gone in a second, unread.
 */
let pending = false;

export function setReloadPending(on: boolean): void {
  pending = on;
}

export function isReloadPending(): boolean {
  return pending;
}
