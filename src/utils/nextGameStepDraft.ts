/**
 * The open "Milloin seuraava peli?" step, kept on the device (review R3).
 *
 * The step is the bridge between the setup wizard (or basic Home's "Uusi
 * ottelu") and the coach's first plan, and Android may kill the app while the
 * coach checks the fixture list in another app. While the step is open its
 * answers live here; on the next start Home opens the step again with them.
 * The record is removed when the step is left (plan made, "Ei nyt", back).
 *
 * localStorage, not sessionStorage like the wizard's own draft: this one has to
 * survive a full process kill, and it holds nothing but a date, a time, home/away and a name. A
 * record older than a week is ignored - a step left open that long is not one
 * the coach is still in the middle of.
 */

import { gameSide, type GameSide } from '@/utils/gameResult';

const PREFIX = 'matchops_next_game_step_';
const MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;
const CLOCK_TIME = /^\d{2}:\d{2}$/;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

export interface NextGameStepDraft {
  /** YYYY-MM-DD, or '' while no date is picked. */
  gameDate: string;
  opponent: string;
  /** "HH:MM", or '' while no kick-off time is given. */
  gameTime: string;
  homeOrAway: GameSide;
  /** Only when the coach changed it; otherwise the team's usual length. */
  length?: { numberOfPeriods: 1 | 2; periodMinutes: number };
}

/** The step before anything is answered: a home match, as in the full form. */
export const EMPTY_NEXT_GAME_STEP: NextGameStepDraft = { gameDate: '', opponent: '', gameTime: '', homeOrAway: 'home' };

function readLength(value: unknown): Pick<NextGameStepDraft, 'length'> {
  const { numberOfPeriods, periodMinutes } = (value ?? {}) as Partial<NonNullable<NextGameStepDraft['length']>>;
  if (numberOfPeriods !== 1 && numberOfPeriods !== 2) return {};
  if (typeof periodMinutes !== 'number' || !(periodMinutes >= 1 && periodMinutes <= 90)) return {};
  return { length: { numberOfPeriods, periodMinutes } };
}

interface StoredDraft extends NextGameStepDraft {
  savedAt: number;
}

const keyFor = (userId: string | null | undefined): string => `${PREFIX}${userId ?? 'local'}`;

/** The open step's answers, or null when no step is open. */
export function readNextGameStepDraft(
  userId: string | null | undefined,
  now: number = Date.now(),
): NextGameStepDraft | null {
  if (typeof window === 'undefined') return null;
  try {
    // eslint-disable-next-line no-restricted-globals -- one onboarding step's answers, not app data
    const raw = localStorage.getItem(keyFor(userId));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredDraft> | null;
    if (!parsed || typeof parsed.savedAt !== 'number' || now - parsed.savedAt > MAX_AGE_MS) return null;
    return {
      gameDate: typeof parsed.gameDate === 'string' && ISO_DATE.test(parsed.gameDate) ? parsed.gameDate : '',
      opponent: typeof parsed.opponent === 'string' ? parsed.opponent : '',
      // Missing in a step left open before these were asked.
      gameTime: typeof parsed.gameTime === 'string' && CLOCK_TIME.test(parsed.gameTime) ? parsed.gameTime : '',
      homeOrAway: gameSide(parsed.homeOrAway),
      ...readLength(parsed.length),
    };
  } catch {
    return null;
  }
}

/** The step is open (or its answers changed). */
export function writeNextGameStepDraft(
  userId: string | null | undefined,
  draft: NextGameStepDraft,
  now: number = Date.now(),
): void {
  try {
    const value: StoredDraft = { ...draft, savedAt: now };
    // eslint-disable-next-line no-restricted-globals -- one onboarding step's answers, not app data
    localStorage.setItem(keyFor(userId), JSON.stringify(value));
  } catch {
    // Not persistable: the step still works for this page load.
  }
}

/** The step was left: nothing to reopen. */
export function clearNextGameStepDraft(userId: string | null | undefined): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- one onboarding step's answers, not app data
    localStorage.removeItem(keyFor(userId));
  } catch {
    // Nothing to clear.
  }
}
