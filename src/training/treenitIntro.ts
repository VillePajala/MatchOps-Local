/**
 * "Uutta: Treenit" (r25, owner option A): a bottom sheet on Home that tells an
 * EXISTING coach about Treenit, once per device, after the update that brings
 * it. It replaces the short "Päivitetty" note of that update, so the two never
 * stack.
 *
 * Who sees it (decided at launch by ServiceWorkerRegistration, which already
 * tracks the releases a device has seen):
 * - a device that had already run an earlier release (the release tracking
 *   knew it), or whose coach had passed the welcome screen before this load
 *   (an install from before the tracking): the intro is DUE;
 * - a fresh install (a new sign-up, or a new phone) never: its state is set to
 *   seen at the first launch, so a later update does not show it either.
 *
 * The state is a per-device UI marker in localStorage (like the Treenit tab's
 * "Uusi" badge), not app data. Unwritable storage: the intro may show again on
 * the next launch, never more than once per visit (`shownThisVisit`).
 */
import { TRAINING_FOR_EVERYONE } from './feature';

/** 'due' = show it on Home when safe; 'seen' = shown and answered, or not for this device. */
export const TREENIT_INTRO_KEY = 'matchops.training.intro';

export type TreenitIntroState = 'due' | 'seen' | null;

/**
 * Had the coach passed the welcome screen BEFORE this page load? Read when the
 * module loads (before any effect): a cloud-only first install marks the
 * welcome seen in an effect and reloads, and must still count as fresh.
 */
const WELCOME_SEEN_AT_LOAD: boolean = (() => {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem('matchops_welcome_seen') === 'true';
  } catch {
    return false;
  }
})();

let shownThisVisit = false;
const listeners = new Set<() => void>();

export function readTreenitIntro(): TreenitIntroState {
  if (shownThisVisit) return 'seen';
  try {
    const v = window.localStorage.getItem(TREENIT_INTRO_KEY);
    return v === 'due' || v === 'seen' ? v : null;
  } catch {
    return 'seen'; // Storage refused: no intro (it could not be remembered as answered).
  }
}

function write(state: 'due' | 'seen'): void {
  try {
    window.localStorage.setItem(TREENIT_INTRO_KEY, state);
  } catch {
    // Unwritable: handled by the visit flag (seen) or simply not shown (due).
  }
  listeners.forEach((l) => l());
}

export function subscribeTreenitIntro(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Called once per launch by the release tracking, before it writes anything.
 * `previousSeen` is the release the device had seen before this launch (null =
 * not tracked yet: a fresh install, or an install from before the tracking).
 * `welcomeSeen`: the coach had passed the welcome screen before this page load.
 * The first call on a device decides for good: an existing coach (a tracked
 * release, or the welcome passed) -> due; a fresh install -> never.
 * Returns true while the intro is due: the caller then shows no "Päivitetty"
 * note for this update - the intro replaces it.
 */
export function noteLaunchForTreenitIntro(previousSeen: number | null, welcomeSeen: boolean = WELCOME_SEEN_AT_LOAD): boolean {
  if (!TRAINING_FOR_EVERYONE) return false;
  const state = readTreenitIntro();
  if (state === 'seen') return false;
  if (state === 'due') return true;
  const existingCoach = previousSeen !== null || welcomeSeen;
  write(existingCoach ? 'due' : 'seen');
  return existingCoach;
}

/** The coach answered the intro (Avaa Treenit, Myöhemmin, X, back): never again on this device. */
export function markTreenitIntroSeen(): void {
  shownThisVisit = true;
  write('seen');
}

/** Tests only. */
export function resetTreenitIntroForTests(): void {
  shownThisVisit = false;
}

/**
 * How many starter drills there are, for the first-open card's text and the Treenit intro sheet
 * (final review S22). A constant so Home does not import the starter drills (T8); a test pins it
 * to STARTER_DRILL_DEFS.length.
 */
export const STARTER_DRILL_COUNT = 45;
