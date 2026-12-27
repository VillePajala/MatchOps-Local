/**
 * Onboarding milestones (Onboarding v3, D17) - the ONE seam every milestone
 * goes through.
 *
 * Each milestone is a first-time ISO timestamp in the coach's own settings row
 * (`AppSettings.onboardingMilestones`; cloud column `onboarding_milestones`,
 * migration 062), so local and cloud behave the same and the record follows the
 * account to a new phone. No event stream, no content, no third party.
 *
 * Writes are serialized through one chain: every write is a read-modify-write
 * of the settings, and two milestones recorded in the same moment (the wizard
 * records two within a second) must not overwrite each other.
 *
 * A milestone that cannot be written is not an error the coach sees:
 * milestones are measurement, never app data, and must never block anything.
 *
 * A coach who turned off Settings -> Data "Error reporting and usage
 * statistics" (`AppSettings.diagnosticsEnabled === false`) gets no milestone
 * written at all. Every write re-reads the account's settings, so the check
 * follows the account, not a device cache.
 */

import { getAppSettings, updateAppSettings } from '@/utils/appSettings';
import type { AppSettings, OnboardingMilestone, OnboardingMilestones } from '@/types/settings';
import logger from '@/utils/logger';
import { diagnosticsEnabledFromSettings } from '@/utils/diagnosticsPreference';

export type { OnboardingMilestone } from '@/types/settings';

let writeChain: Promise<void> = Promise.resolve();

/** Run one settings read-modify-write after every earlier one has finished. */
function enqueue(task: () => Promise<void>): Promise<void> {
  const next = writeChain.then(task).catch((error) => {
    logger.warn('[onboardingMilestones] write failed (ignored)', { error });
  });
  writeChain = next;
  return next;
}

const toStoreId = (userId: string | null | undefined): string | undefined => userId ?? undefined;

/**
 * The settings patch that records `milestones` that are not recorded yet, or
 * null when there is nothing new. Pure, for the tests.
 */
export function milestonePatch(
  current: OnboardingMilestones | undefined,
  milestones: OnboardingMilestone[],
  at: Date,
): Pick<AppSettings, 'onboardingMilestones'> | null {
  const missing = milestones.filter((m) => !current?.[m]);
  if (missing.length === 0) return null;
  const next: OnboardingMilestones = { ...current };
  for (const m of missing) next[m] = at.toISOString();
  return { onboardingMilestones: next };
}

/** Record a milestone once; later calls keep the first timestamp. */
export function recordMilestone(
  milestone: OnboardingMilestone,
  userId: string | null | undefined,
  at: Date = new Date(),
): Promise<void> {
  return enqueue(async () => {
    const settings = await getAppSettings(toStoreId(userId));
    if (!diagnosticsEnabledFromSettings(settings)) return;
    const patch = milestonePatch(settings.onboardingMilestones, [milestone], at);
    if (patch) await updateAppSettings(patch, toStoreId(userId));
  });
}

/**
 * Record entries that are APP STATE rather than measurement - the basic-layout
 * notice's "shown" and "stopped" marks (see layoutNotice.ts). They are written
 * whatever the diagnostics switch says, the same as the layout itself: without
 * them the notice would come back on every visit. Earlier timestamps are kept.
 *
 * Resolves true when the marks are stored (or already were), false when the
 * write failed - the caller then does not show the notice, so a failing store
 * can never make it repeat.
 */
export function recordAppStateMilestones(
  milestones: OnboardingMilestone[],
  userId: string | null | undefined,
  at: Date = new Date(),
): Promise<boolean> {
  let stored = false;
  return enqueue(async () => {
    const settings = await getAppSettings(toStoreId(userId));
    const patch = milestonePatch(settings.onboardingMilestones, milestones, at);
    if (patch) await updateAppSettings(patch, toStoreId(userId));
    stored = true;
  }).then(() => stored);
}

/**
 * Whether this ACCOUNT has already been through the setup wizard - finished
 * ("Valmis") or skipped (review R9). Read from the synced settings row, so a new
 * phone knows it too; the per-device localStorage flag is only a fast cache.
 */
export function hasSeenSetupWizard(milestones: OnboardingMilestones | undefined | null): boolean {
  return !!(milestones?.wizardDone || milestones?.wizardSkipped);
}

/** Every milestone recorded for the account (empty when none). */
export async function getMilestones(userId: string | null | undefined): Promise<OnboardingMilestones> {
  try {
    const settings = await getAppSettings(toStoreId(userId));
    return settings.onboardingMilestones ?? {};
  } catch {
    return {};
  }
}

/**
 * A NEW account reached the setup wizard: it gets the basic layout and its
 * sign-up time is recorded, in one write.
 *
 * Called only where the wizard is shown, which is only for an account whose
 * empty-account check succeeded - so an existing account never lands here and
 * keeps the full layout (OD4). A layout already chosen is never overwritten.
 * `signedUpAt` is the auth record's creation time when known: the moment the
 * account was made, not the moment this ran.
 */
export function beginNewAccountOnboarding(
  userId: string | null | undefined,
  signedUpAt?: Date,
): Promise<void> {
  return enqueue(async () => {
    const settings = await getAppSettings(toStoreId(userId));
    const at = signedUpAt && !Number.isNaN(signedUpAt.getTime()) ? signedUpAt : new Date();
    // The layout is app behaviour and is always written; the sign-up
    // timestamp is measurement and follows the coach's switch.
    const milestones = diagnosticsEnabledFromSettings(settings)
      ? milestonePatch(settings.onboardingMilestones, ['signedUp'], at)
      : null;
    const patch: Partial<AppSettings> = {
      ...(settings.appLayout ? {} : { appLayout: 'basic' as const }),
      ...(milestones ?? {}),
    };
    if (Object.keys(patch).length > 0) await updateAppSettings(patch, toStoreId(userId));
  });
}

/**
 * A game reached full time. `finishedGames` counts every finished game of the
 * account INCLUDING this one. Only accounts that signed up under milestone
 * tracking (a `signedUp` timestamp exists) get game milestones: stamping "now"
 * on a coach with forty games would record a first game that never happened
 * today.
 */
export function recordGameFinished(
  userId: string | null | undefined,
  finishedGames: number,
  at: Date = new Date(),
): Promise<void> {
  if (finishedGames < 1) return Promise.resolve();
  return enqueue(async () => {
    const settings = await getAppSettings(toStoreId(userId));
    if (!diagnosticsEnabledFromSettings(settings)) return;
    if (!settings.onboardingMilestones?.signedUp) return;
    const reached: OnboardingMilestone[] =
      finishedGames >= 2 ? ['firstGameFinished', 'secondGameFinished'] : ['firstGameFinished'];
    const patch = milestonePatch(settings.onboardingMilestones, reached, at);
    if (patch) await updateAppSettings(patch, toStoreId(userId));
  });
}

/**
 * The match clock started for the first time on a game (planning-first
 * measurement). Like the game milestones, only for accounts that signed up
 * under milestone tracking: on an older account this would stamp a "first"
 * start that happened months ago.
 */
export function recordFirstMatchStarted(
  userId: string | null | undefined,
  at: Date = new Date(),
): Promise<void> {
  return enqueue(async () => {
    const settings = await getAppSettings(toStoreId(userId));
    if (!diagnosticsEnabledFromSettings(settings)) return;
    if (!settings.onboardingMilestones?.signedUp) return;
    const patch = milestonePatch(settings.onboardingMilestones, ['firstMatchStarted'], at);
    if (patch) await updateAppSettings(patch, toStoreId(userId));
  });
}

/**
 * The milestones that follow from what exists, each stamped with the CREATION
 * time of the plan or game that reached it - not with the moment this ran.
 * Plans and games are made on several screens (the first-plan flow, the
 * planner, "Luo ottelu", games from a plan), so reading them back is the one
 * place that sees every path. Pure, for the tests: `null` when nothing is new.
 *
 * Times before the sign-up (a clock a little off on another phone) are moved
 * to the sign-up time, so the order of milestones stays true.
 */
export function creationMilestonePatch(
  current: OnboardingMilestones | undefined,
  gameCreatedAts: ReadonlyArray<number>,
  planCreatedAts: ReadonlyArray<number>,
): Pick<AppSettings, 'onboardingMilestones'> | null {
  const signedUpMs = current?.signedUp ? Date.parse(current.signedUp) : NaN;
  if (Number.isNaN(signedUpMs)) return null;
  const valid = (list: ReadonlyArray<number>) =>
    list.filter((ms) => Number.isFinite(ms) && ms > 0).sort((a, b) => a - b);
  const games = valid(gameCreatedAts);
  const plans = valid(planCreatedAts);
  const stamp = (ms: number) => new Date(Math.max(ms, signedUpMs)).toISOString();
  const reached: Array<[OnboardingMilestone, number]> = [];
  if (plans.length >= 1) reached.push(['firstPlanCreated', plans[0]]);
  if (plans.length >= 2) reached.push(['secondPlanCreated', plans[1]]);
  if (games.length >= 2) reached.push(['secondGameCreated', games[1]]);
  const missing = reached.filter(([m]) => !current?.[m]);
  if (missing.length === 0) return null;
  const next: OnboardingMilestones = { ...current };
  for (const [m, ms] of missing) next[m] = stamp(ms);
  return { onboardingMilestones: next };
}

/**
 * Record the plan and game creation milestones (see creationMilestonePatch).
 * Times are milliseconds since the epoch; invalid ones are ignored. A no-op
 * for accounts that predate milestone tracking, like recordGameFinished.
 */
export function recordCreationMilestones(
  userId: string | null | undefined,
  gameCreatedAts: ReadonlyArray<number>,
  planCreatedAts: ReadonlyArray<number>,
): Promise<void> {
  if (gameCreatedAts.length < 2 && planCreatedAts.length < 1) return Promise.resolve();
  return enqueue(async () => {
    const settings = await getAppSettings(toStoreId(userId));
    if (!diagnosticsEnabledFromSettings(settings)) return;
    const patch = creationMilestonePatch(settings.onboardingMilestones, gameCreatedAts, planCreatedAts);
    if (patch) await updateAppSettings(patch, toStoreId(userId));
  });
}

/** Test seam: wait for every queued write. */
export function flushMilestoneWrites(): Promise<void> {
  return writeChain;
}
