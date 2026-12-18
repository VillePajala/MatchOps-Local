/**
 * Rastit (stations, owner 2026-12-18, Q1 = B + a light A): consecutive
 * equal-length harjoitteet marked in the PLAN as one rasti section. The groups
 * do them at the same time and rotate at a signal; the run view goes together
 * -> the rasti section (the round countdown + the change signals) -> together.
 *
 * - The editor suggests "Merkitse rasteiksi" when a plan has two or more
 *   equal-length harjoitteet in a row (rastiSuggestion).
 * - Each rasti is one block, so each round is one block of the run timer: the
 *   round's countdown is the block's, and it moves on by itself at its fixed
 *   end (Q2: a pause never moves it).
 * - Start asks how to run the harjoitteet ONLY when the plan has a rasti
 *   section, so the coach can still run them in order (the light A).
 *
 * Pure helpers; the marks live on the blocks (ActivityBlock.rasti, types.ts).
 */

import { blockMinutes, type PracticeTimer } from './practiceCard';
import { blockEndsAt, isBreakBlock } from './practiceRun';
import {
  markActiveBlock,
  pauseActive,
  pausedSince,
  resumeActive,
  ACTIVE_TIME_LIMITS,
  type ActiveTimeBlockKind,
  type LiveActiveTime,
} from './activeTime';
import { TRAINING_LIMITS, normalizeRastiMarks, type ActivityBlock, type TrainingBlock } from './types';

/** One rasti section: blocks first..last (inclusive). */
export interface RastiSection {
  id: string;
  first: number;
  last: number;
  groups: number;
}

const markOf = (b: TrainingBlock | undefined) => (b && b.type === 'activity' ? b.rasti : undefined);

/** Every rasti section of the plan, in order (runs of two or more adjacent blocks with the same id). */
export function rastiSections(blocks: readonly TrainingBlock[]): RastiSection[] {
  const out: RastiSection[] = [];
  let i = 0;
  while (i < blocks.length) {
    const mark = markOf(blocks[i]);
    if (!mark) {
      i += 1;
      continue;
    }
    let end = i;
    while (end + 1 < blocks.length && markOf(blocks[end + 1])?.section === mark.section) end += 1;
    if (end > i) out.push({ id: mark.section, first: i, last: end, groups: mark.groups });
    i = end + 1;
  }
  return out;
}

/** The section block `index` belongs to, or null. */
export const rastiSectionAt = (blocks: readonly TrainingBlock[], index: number): RastiSection | null =>
  rastiSections(blocks).find((s) => index >= s.first && index <= s.last) ?? null;

export const hasRastit = (blocks: readonly TrainingBlock[]): boolean => rastiSections(blocks).length > 0;

/** A harjoite that may be a rasti: an activity with a drill or a title, not a break, not a warm-up. */
const canBeRasti = (b: TrainingBlock | undefined): b is ActivityBlock =>
  !!b && b.type === 'activity' && b.phase !== 'break' && b.phase !== 'warmup' && b.minutes > 0 && (!!b.drillId || !!b.title?.trim() || !!b.diagram);

/**
 * "Merkitse rasteiksi" (the editor's suggestion): the first run of two or more
 * equal-length harjoitteet in a row that are not marked yet (at most
 * STATIONS_MAX of them). Null when there is none.
 */
export function rastiSuggestion(blocks: readonly TrainingBlock[]): { first: number; last: number; minutes: number } | null {
  let i = 0;
  while (i < blocks.length) {
    const b = blocks[i];
    if (!canBeRasti(b) || b.rasti) {
      i += 1;
      continue;
    }
    let end = i;
    while (end + 1 < blocks.length && end - i + 1 < TRAINING_LIMITS.STATIONS_MAX) {
      const n = blocks[end + 1];
      if (!canBeRasti(n) || n.rasti || n.minutes !== b.minutes) break;
      end += 1;
    }
    if (end > i) return { first: i, last: end, minutes: b.minutes };
    i += 1;
  }
  return null;
}

/** A stable key for a suggestion ("Ei nyt" hides it until the blocks change). */
export const suggestionKey = (blocks: readonly TrainingBlock[], s: { first: number; last: number }): string =>
  blocks
    .slice(s.first, s.last + 1)
    .map((b) => b.id)
    .join('|');

export function newRastiId(): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `rasti_${rand}`;
}

/** Blocks first..last become one rasti section (groups = the number of rastit). */
export function markRastit<B extends TrainingBlock>(blocks: B[], first: number, last: number, id: string = newRastiId()): B[] {
  const count = last - first + 1;
  if (count < TRAINING_LIMITS.STATIONS_MIN) return blocks;
  const groups = Math.min(TRAINING_LIMITS.GROUPS_MAX, Math.max(TRAINING_LIMITS.GROUPS_MIN, count));
  return normalizeRastiMarks(
    blocks.map((b, i) => (i >= first && i <= last && b.type === 'activity' ? ({ ...b, rasti: { section: id, groups } } as B) : b)),
  );
}

/** "Pura rastit": the section's blocks become ordinary harjoitteet again. */
export function unmarkRastit<B extends TrainingBlock>(blocks: B[], sectionId: string): B[] {
  return blocks.map((b) => {
    if (b.type !== 'activity' || b.rasti?.section !== sectionId) return b;
    const { rasti: _gone, ...rest } = b;
    return rest as B;
  });
}

/** A rasti's minutes changed: every rasti of its section gets the same (they rotate on one signal). */
export function withRastiMinutes<B extends TrainingBlock>(blocks: B[], index: number, minutes: number): B[] {
  const mark = markOf(blocks[index]);
  if (!mark) return blocks.map((b, i) => (i === index ? ({ ...b, minutes } as B) : b));
  return blocks.map((b) => (markOf(b)?.section === mark.section ? ({ ...b, minutes } as B) : b));
}

/** The plan after the editor touched it (reorder, delete, insert): the marks made consistent again. */
export const tidyRastit = <B extends TrainingBlock>(blocks: B[]): B[] => normalizeRastiMarks(blocks);

// ---------------------------------------------------------------------------
// The run: the active-time clock follows the plan
// ---------------------------------------------------------------------------

/** How a block shows in the active-time rows. */
export function activeKindOf(blocks: readonly TrainingBlock[], index: number, rastiMode: boolean): ActiveTimeBlockKind {
  if (isBreakBlock(blocks[index])) return 'break';
  return rastiMode && rastiSectionAt(blocks, index) ? 'rasti' : 'drill';
}

/**
 * The blocks a timer move entered, with when each started: the next one (or
 * several, when a phone that slept caught up), or the one gone back to.
 */
export function enteredBlocks(prev: PracticeTimer | null, next: PracticeTimer, blocks: readonly TrainingBlock[]): { index: number; at: number }[] {
  if (!prev || next.blockIndex <= prev.blockIndex) return [{ index: next.blockIndex, at: next.startedAt }];
  const out: { index: number; at: number }[] = [];
  let at = blockEndsAt(prev, blocks);
  for (let i = prev.blockIndex + 1; i < next.blockIndex; i++) {
    out.push({ index: i, at });
    at += blockMinutes(blocks[i]) * 60_000;
  }
  out.push({ index: next.blockIndex, at: next.startedAt });
  return out;
}

/**
 * The live measurement after the run entered block `index` at `at`:
 * - a break block pauses the clock (the break ends it again, by itself);
 * - in rasti mode, the next round of the same section pauses it for the
 *   change ("Vaihto"); it goes on after RASTI_CHANGE_MS or "Aloita kierros N";
 * - the block is noted for the summary's rows.
 * A pause the coach made never ends by itself.
 */
export function liveEnteredBlock(
  live: LiveActiveTime,
  blocks: readonly TrainingBlock[],
  index: number,
  at: number,
  rastiMode: boolean,
  name: string,
): LiveActiveTime {
  let next = settleRastiChange(live, at);
  const prevMark = next.blocks?.[next.blocks.length - 1];
  const kind = activeKindOf(blocks, index, rastiMode);
  if (kind === 'break') {
    next = pauseActive(next, at, 'break');
  } else {
    if (next.autoPause === 'break') next = resumeActive(next, at);
    const section = rastiMode ? rastiSectionAt(blocks, index) : null;
    const sameSection =
      !!section && !!prevMark && prevMark.blockIndex !== index && prevMark.blockIndex >= section.first && prevMark.blockIndex <= section.last;
    if (sameSection && index > prevMark!.blockIndex) next = pauseActive(next, at, 'rastiChange');
  }
  return markActiveBlock(next, { blockIndex: index, at, name, kind });
}

/** A rasti change pause that has run its time ends by itself (at its due time, not now). */
export function settleRastiChange(live: LiveActiveTime, now: number): LiveActiveTime {
  const since = pausedSince(live);
  if (live.autoPause !== 'rastiChange' || since === null) return live;
  const due = since + ACTIVE_TIME_LIMITS.RASTI_CHANGE_MS;
  return now >= due ? resumeActive(live, due) : live;
}
