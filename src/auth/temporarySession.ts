/**
 * A sign-in that is not "the coach signed in".
 *
 * Deleting the cloud data from local use (CloudAuthModal) signs in to the old cloud
 * account only for the deletion. The Supabase client is shared, so AuthProvider heard
 * that sign-in too and made the account the app's user: the app switched to that
 * account's own (empty) database, Settings and the dialog went away before the coach
 * could confirm anything, and the session stayed. While a temporary session is on,
 * AuthProvider ignores auth events.
 *
 * Also stored, because the session itself is: closed in the middle, the app would
 * start signed in to that account. The next launch ends such a leftover session.
 */
const STORAGE_KEY = 'matchops-temporary-session';

let active = false;

export function beginTemporarySession(): void {
  active = true;
  try {
    // eslint-disable-next-line no-restricted-globals -- auth-flow marker that must live as long as Supabase's own stored session (not app data)
    localStorage.setItem(STORAGE_KEY, '1');
  } catch {
    // Unwritable storage: only the leftover after a closed app is not recognised.
  }
}

/** The temporary session has been signed out (or was never established). */
export function endTemporarySession(): void {
  active = false;
  try {
    // eslint-disable-next-line no-restricted-globals -- see beginTemporarySession
    localStorage.removeItem(STORAGE_KEY);
  } catch {
    // Nothing to clear.
  }
}

/** A temporary session is in use on this page right now. */
export function isTemporarySessionActive(): boolean {
  return active;
}

/** The app was closed while a temporary session was on: its stored session must be ended. */
export function hasLeftoverTemporarySession(): boolean {
  if (active) return false;
  try {
    // eslint-disable-next-line no-restricted-globals -- see beginTemporarySession
    return localStorage.getItem(STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}
