/**
 * The goal's time as the coach types it: digits only, the colon comes by itself
 * ("2341" -> "23:41"). One or two digits are minutes ("23" -> 23:00). Empty means
 * the minute is not known.
 */

/** No match runs longer; a longer time is a typing mistake. */
const MAX_MINUTES = 200;

/** What the field shows for what was typed: the last two digits are seconds. */
export function maskGoalTime(typed: string): string {
  const digits = typed.replace(/\D/g, '').slice(0, 5);
  return digits.length <= 2 ? digits : `${digits.slice(0, -2)}:${digits.slice(-2)}`;
}

/** Leaving the field: plain minutes are written out, so the coach sees how they were read. */
export function completeGoalTime(text: string): string {
  return /^\d{1,2}$/.test(text) ? `${text}:00` : text;
}

/**
 * The time in seconds; null when the field is empty (minute not known); undefined
 * when it is not a time. 00:00 is not one: a goal at 0 s reads as "not known".
 */
export function parseGoalTime(text: string): number | null | undefined {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const match = /^(\d{1,3}):([0-5]\d)$/.exec(completeGoalTime(trimmed));
  if (!match) return undefined;
  const seconds = Number(match[1]) * 60 + Number(match[2]);
  return seconds > 0 && seconds <= MAX_MINUTES * 60 ? seconds : undefined;
}
