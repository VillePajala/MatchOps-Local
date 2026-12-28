/**
 * Home's "Edellisen ottelun tulos puuttuu" row: the games whose row the coach
 * closed with ✕. Closed for good, on this device - the row is a reminder, not
 * data, so it does not follow the account. Read during render, so a missing or
 * refusing storage simply means "not dismissed" (the row shows).
 */

const KEY = 'matchops.home.missingResultDismissed';
/** Only the newest unrecorded game ever has a row, so a short memory is plenty. */
const MAX_KEPT = 20;

function read(): string[] {
  try {
    const raw = window.localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function isMissingResultDismissed(gameId: string): boolean {
  return read().includes(gameId);
}

/** Hides the row for this game for good. Returns false when storage refused (hidden this visit only). */
export function dismissMissingResult(gameId: string): boolean {
  const kept = read().filter((id) => id !== gameId);
  try {
    window.localStorage.setItem(KEY, JSON.stringify([...kept, gameId].slice(-MAX_KEPT)));
    return true;
  } catch {
    return false;
  }
}
