'use client';

import { useSyncExternalStore } from 'react';
import { AGE_GROUPS } from '@/config/gameOptions';
import { FIELD_SIZES, type FieldSize } from '@/config/formationPresets';

/**
 * Wizard-active store (module level, dependency-free).
 *
 * The marketing-consent prompt lives in layout.tsx OUTSIDE the page tree, so it
 * can't read page state; this tiny external store lets it defer while the
 * setup wizard is on screen (same role the guided tour's isActive plays for
 * it). Kept in its own module so importing it does NOT pull the wizard's
 * data-layer dependencies into the layout bundle (review #725).
 */
let wizardActive = false;
const listeners = new Set<() => void>();

/** Set by SetupWizard on mount/unmount. */
export const setSetupWizardActive = (value: boolean): void => {
  if (wizardActive === value) return;
  wizardActive = value;
  listeners.forEach((l) => l());
};

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const getSnapshot = () => wizardActive;
const getServerSnapshot = () => false;

/** True while the setup wizard is mounted - the marketing prompt defers on it. */
export function useSetupWizardActive(): boolean {
  return useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);
}

// --- First-game signal (Onboarding v2 PR 22) --------------------------------
// The marketing-consent prompt waits until the coach has actually arrived
// (first game saved) instead of popping mid-onboarding. page.tsx publishes
// hasSavedGames here; existing users with games are unaffected (true at once).
let firstGameExists = false;
const gameListeners = new Set<() => void>();

/** Published by page.tsx whenever hasSavedGames changes. */
export const setFirstGameExists = (value: boolean): void => {
  if (firstGameExists === value) return;
  firstGameExists = value;
  gameListeners.forEach((l) => l());
};

const subscribeGame = (listener: () => void) => {
  gameListeners.add(listener);
  return () => {
    gameListeners.delete(listener);
  };
};
const getGameSnapshot = () => firstGameExists;
const getGameServerSnapshot = () => false;

/** True once the account has at least one saved game. */
export function useFirstGameExists(): boolean {
  return useSyncExternalStore(subscribeGame, getGameSnapshot, getGameServerSnapshot);
}

// --- Home on screen (review 7.5) ---------------------------------------------
// The marketing-consent prompt must open on Home, never over a match: the first
// game exists the moment a coach starts it, and returning to the app after 30 s
// mid-match used to raise the prompt over the live match five seconds later.
let homeShowing = false;
const homeListeners = new Set<() => void>();

/** Published by page.tsx: Start/Home is the screen in front, settled (no loading gate). */
export const setHomeShowing = (value: boolean): void => {
  if (homeShowing === value) return;
  homeShowing = value;
  // Coming to Home starts a new visit (see the inline prompts below).
  if (value) homeVisit += 1;
  // Leaving Home ends the first visit after onboarding (see below).
  if (!value && onboardingJustFinished) {
    onboardingJustFinished = false;
    onboardingListeners.forEach((l) => l());
  }
  // ...and frees the visit's one prompt.
  if (!value && homePromptThisVisit !== null) {
    homePromptThisVisit = null;
    promptListeners.forEach((l) => l());
  }
  homeListeners.forEach((l) => l());
};

// --- One prompt per Home visit (critical batch "no dialogs") -----------------
// The marketing-consent card and the basic-layout notice never share a visit:
// the first to show claims it, the other waits for a later one. A visit runs
// from Home coming to the front until it leaves (a match, a reload).
let homeVisit = 0;
export type HomePromptKind = 'consent' | 'layoutNotice';
let homePromptThisVisit: HomePromptKind | null = null;
const promptListeners = new Set<() => void>();

/** Which Home visit this is (counts up each time Home comes to the front). */
export const getHomeVisit = (): number => homeVisit;

/** Takes this visit's one prompt. False when the other kind already has it. */
export const claimHomePrompt = (kind: HomePromptKind): boolean => {
  if (homePromptThisVisit === kind) return true;
  if (homePromptThisVisit !== null) return false;
  homePromptThisVisit = kind;
  promptListeners.forEach((l) => l());
  return true;
};

const subscribePrompt = (listener: () => void) => {
  promptListeners.add(listener);
  return () => {
    promptListeners.delete(listener);
  };
};
const getPromptSnapshot = () => homePromptThisVisit;
const getPromptServerSnapshot = (): HomePromptKind | null => null;

/** The prompt that has this Home visit, if any. */
export function useHomePromptThisVisit(): HomePromptKind | null {
  return useSyncExternalStore(subscribePrompt, getPromptSnapshot, getPromptServerSnapshot);
}

const subscribeHome = (listener: () => void) => {
  homeListeners.add(listener);
  return () => {
    homeListeners.delete(listener);
  };
};
const getHomeSnapshot = () => homeShowing;
const getHomeServerSnapshot = () => false;

/** Synchronous read of the same flag, for decisions taken outside render
 *  (the app update waits for Home before it reloads). */
export const isHomeShowing = (): boolean => homeShowing;

/** True while Home is the screen in front. */
export function useHomeShowing(): boolean {
  return useSyncExternalStore(subscribeHome, getHomeSnapshot, getHomeServerSnapshot);
}

// --- First Home visit after onboarding (review R13) ---------------------------
// The coach who has just finished the wizard (team, players, first game and its
// plan) lands on Home - and the marketing-consent prompt used to pop up there
// five seconds later, over the very first look at their own Home. The flag is
// raised when onboarding ends and cleared the first time Home leaves the screen
// (opening a match, a reload starts a new visit too), so the prompt waits for a
// later visit. In memory only: it is about this one visit.
let onboardingJustFinished = false;
const onboardingListeners = new Set<() => void>();

/** Called when the setup wizard (or its next-game step) hands over to Home. */
export const markOnboardingJustFinished = (): void => {
  if (onboardingJustFinished) return;
  onboardingJustFinished = true;
  onboardingListeners.forEach((l) => l());
};

/**
 * Another Home prompt took this visit (the basic-layout notice): the
 * marketing-consent prompt waits for a later visit too, so the coach never gets
 * two dialogs in a row. Same flag and same clearing as the post-onboarding visit.
 */
export const deferHomePromptsThisVisit = (): void => markOnboardingJustFinished();

const subscribeOnboarding = (listener: () => void) => {
  onboardingListeners.add(listener);
  return () => {
    onboardingListeners.delete(listener);
  };
};
const getOnboardingSnapshot = () => onboardingJustFinished;
const getOnboardingServerSnapshot = () => false;

/** True during the first Home visit right after onboarding. */
export function useOnboardingJustFinished(): boolean {
  return useSyncExternalStore(subscribeOnboarding, getOnboardingSnapshot, getOnboardingServerSnapshot);
}

// --- Onboarding user id (review #728 round 2) --------------------------------
// Leaf consumers (NewGameSetupModal's wizard hints) must not depend on React
// contexts: host-modal test suites partially mock AuthProvider and every
// context import became a breakage vector (useAuth crash round 1, missing
// useAuthOptional in partial mock factories round 2). page.tsx publishes the
// SETTLED user id here instead: undefined = auth still resolving (nothing is
// read or written under a guessed key), null = settled local/no-account,
// string = signed-in user.
let onboardingUserId: string | null | undefined = undefined;
const userListeners = new Set<() => void>();

export const setOnboardingUserId = (value: string | null | undefined): void => {
  if (onboardingUserId === value) return;
  onboardingUserId = value;
  userListeners.forEach((l) => l());
};

const subscribeUser = (listener: () => void) => {
  userListeners.add(listener);
  return () => {
    userListeners.delete(listener);
  };
};
const getUserSnapshot = () => onboardingUserId;
const getUserServerSnapshot = () => undefined;

export function useOnboardingUserId(): string | null | undefined {
  return useSyncExternalStore(subscribeUser, getUserSnapshot, getUserServerSnapshot);
}

// --- Wizard format preference (review #742 issue 4) ---------------------------
// Lives here, not in SetupWizard.tsx, for the same reason as everything else in
// this module: consumers (NewGameSetupModal) must not pull the wizard's
// data-layer imports just to read one localStorage hint.
const FORMAT_PREFIX = 'matchops_setup_format_';
/** Any field size the wizard offers (Onboarding v3: all five, 3v3-11v11). */
export type SetupFormat = FieldSize;

/** Written by the wizard when the coach answers Pelimuoto. */
export function storeSetupFormat(userId: string | null | undefined, format: SetupFormat): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- per-user UI default hint, not app data
    localStorage.setItem(`${FORMAT_PREFIX}${userId ?? 'local'}`, format);
  } catch {
    // Non-critical preference - ignore.
  }
}

/**
 * The coach's own Pelimuoto answer; New Game Setup prefers this size for its
 * DEFAULT formation. undefined userId = auth unsettled (or no publisher, e.g.
 * tests) -> null, so callers fall back to the player-count guess.
 */
export function getStoredSetupFormat(userId: string | null | undefined): SetupFormat | null {
  if (typeof window === 'undefined' || userId === undefined) return null;
  try {
    // eslint-disable-next-line no-restricted-globals -- per-user UI default hint, not app data
    const value = localStorage.getItem(`${FORMAT_PREFIX}${userId ?? 'local'}`);
    return value && (FIELD_SIZES as string[]).includes(value) ? (value as SetupFormat) : null;
  } catch {
    return null;
  }
}

// --- Wizard age-group preference ---------------------------------------------
// The SAME shape as the format above, and for the same reason: the wizard asks
// a question, and the answer has to reach a game or it changes nothing a coach
// can see. Writing it only onto the team would leave it unread - nothing in
// new-game setup or the Rules screen looks at teams.ageGroup.
const AGE_GROUP_PREFIX = 'matchops_setup_age_group_';

/** Written by the wizard when the coach answers Ikäluokka. */
export function storeSetupAgeGroup(userId: string | null | undefined, ageGroup: string): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- per-user UI default hint, not app data
    localStorage.setItem(`${AGE_GROUP_PREFIX}${userId ?? 'local'}`, ageGroup);
  } catch {
    // Non-critical preference - ignore.
  }
}

/**
 * The coach's own Ikäluokka answer, used as the DEFAULT age group for a new
 * game. Validated against AGE_GROUPS on the way out rather than trusted: this
 * is localStorage, and an unrecognised value would otherwise be written onto a
 * game and then into the stats filters.
 *
 * Ranks BELOW a season or tournament setting (see NewGameSetupModal): an
 * explicit competition value is a statement about this fixture, while this is
 * a guess about the coach.
 */
export function getStoredSetupAgeGroup(userId: string | null | undefined): string | null {
  if (typeof window === 'undefined' || userId === undefined) return null;
  try {
    // eslint-disable-next-line no-restricted-globals -- per-user UI default hint, not app data
    const value = localStorage.getItem(`${AGE_GROUP_PREFIX}${userId ?? 'local'}`);
    return value && AGE_GROUPS.includes(value) ? value : null;
  } catch {
    return null;
  }
}
