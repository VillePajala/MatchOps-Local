/**
 * Rastit (stations, owner 2026-12-18, Q1 = B + a light A): consecutive
 * equal-length harjoitteet marked in the PLAN as one rasti section. The groups
 * do them at the same time and rotate at a signal; the run view goes together
 * -> the rasti section (the round countdown + the change signals) -> together.
 *
 * - The coach picks the rastit in the editor (r35 T20; since T28 "D" the long-press
 *   selection's "Rasteiksi", markSelection). There is no automatic suggestion.
 * - Each rasti is one block, so each round is one block of the run timer: the
 *   round's countdown is the block's, and it moves on by itself at its fixed
 *   end (Q2: a pause never moves it).
 * - A plan with rastit always runs them as rastit (r35: no start question);
 *   "Pura rastit" in the plan runs them in order.
 * - Every edit keeps a set whole (r35 rule 9): no row lands inside a set it
 *   does not belong to, and a rasti moved out of its set leaves it.
 *
 * Pure helpers; the marks live on the blocks (ActivityBlock.rasti, types.ts).
 */

import type { TFunction } from 'i18next';
import { blockMinutes, type PracticeTimer } from './practiceCardLogic';
import { blockEndsAt, isBreakBlock } from './practiceRun';
import {
  markActiveBlock,
  openPauseKind,
  pauseActive,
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

/**
 * A row that can be a rasti (r35 rule 3; "Rasteiksi" in the selection): an activity
 * that is not a break and has a drill, a title or a picture. Warm-up drills
 * may be rastit; groups parts and empty "Ei harjoitetta" rows may not.
 */
export const isRastiEligible = (b: TrainingBlock | undefined): b is ActivityBlock =>
  !!b && b.type === 'activity' && b.phase !== 'break' && (!!b.drillId || !!b.title?.trim() || !!b.diagram);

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

const withoutMark = <B extends TrainingBlock>(b: B): B => {
  if (b.type !== 'activity' || !b.rasti) return b;
  const { rasti: _gone, ...rest } = b;
  return rest as B;
};

/** "Pura rastit": the section's blocks become ordinary harjoitteet again. */
export function unmarkRastit<B extends TrainingBlock>(blocks: B[], sectionId: string): B[] {
  return blocks.map((b) => (b.type === 'activity' && b.rasti?.section === sectionId ? withoutMark(b) : b));
}

/**
 * The sets made consistent after an edit: the runs of normalizeRastiMarks, and
 * every set's group count = its number of rastit (C2: one group per rasti).
 */
export function tidyRastit<B extends TrainingBlock>(blocks: B[]): B[] {
  const tidy = normalizeRastiMarks(blocks);
  let out = tidy;
  for (const s of rastiSections(tidy)) {
    const groups = Math.min(TRAINING_LIMITS.GROUPS_MAX, Math.max(TRAINING_LIMITS.GROUPS_MIN, s.last - s.first + 1));
    if (groups === s.groups) continue;
    if (out === tidy) out = tidy.slice();
    for (let i = s.first; i <= s.last; i++) out[i] = { ...(out[i] as ActivityBlock), rasti: { section: s.id, groups } } as B;
  }
  return out;
}

/**
 * Kumoa after a removal when the plan has changed since (T28 "D"): every removed row goes back
 * next to the row it followed in `before` (the nearest earlier one still in the plan; the top
 * when none is), so rows added, moved or edited meanwhile stay as they are. A row already back
 * is not added twice. A set a removed row was in is marked again on its rows that are adjacent
 * again (remarkRastit); the result is tidied.
 */
export function restoreRemoved<B extends TrainingBlock>(current: readonly B[], before: readonly B[], removedIds: Iterable<string>): B[] {
  const removed = new Set(removedIds);
  const out = current.slice();
  before.forEach((b, i) => {
    if (!removed.has(b.id) || out.some((x) => x.id === b.id)) return;
    let at = 0;
    for (let k = i - 1; k >= 0; k--) {
      const anchor = out.findIndex((x) => x.id === before[k].id);
      if (anchor >= 0) {
        at = anchor + 1;
        break;
      }
    }
    out.splice(at, 0, b);
  });
  // A set a removed row belonged to gets its marks back on the rows that are adjacent again.
  const sets = new Set(before.flatMap((b) => (removed.has(b.id) && b.type === 'activity' && b.rasti ? [b.rasti.section] : [])));
  let restored: B[] = out;
  for (const id of sets) restored = remarkRastit(restored, before, id);
  return tidyRastit(restored);
}

/**
 * Kumoa after "Pura rastit" when the plan has changed since (T28 "D"): the set's rows that are
 * still in the plan get their rasti mark back. Rows no longer next to each other stay ordinary
 * harjoitteet (a set is always adjacent rows, tidyRastit).
 */
export function remarkRastit<B extends TrainingBlock>(current: readonly B[], before: readonly B[], sectionId: string): B[] {
  const marks = new Map<string, NonNullable<ActivityBlock['rasti']>>();
  for (const b of before) if (b.type === 'activity' && b.rasti?.section === sectionId) marks.set(b.id, b.rasti);
  return tidyRastit(current.map((b) => (b.type === 'activity' && marks.has(b.id) ? ({ ...b, rasti: marks.get(b.id) } as B) : b)));
}

/** The set ids of a plan. */
const setIds = (blocks: readonly TrainingBlock[]): Set<string> => new Set(rastiSections(blocks).map((s) => s.id));

/** The sets of `before` that `after` no longer has (an edit left them with one rasti, rule 9e). */
export const endedSets = (before: readonly TrainingBlock[], after: readonly TrainingBlock[]): string[] => {
  const now = setIds(after);
  return [...setIds(before)].filter((id) => !now.has(id));
};

/** Whether an edit changed a set: one ended, or one lost or gained a rasti (rule 9f's snapshot undo). */
export function setsChanged(before: readonly TrainingBlock[], after: readonly TrainingBlock[]): boolean {
  const members = (bs: readonly TrainingBlock[]) =>
    rastiSections(bs)
      .map((s) => `${s.id}:${bs.slice(s.first, s.last + 1).map((b) => b.id).sort().join(',')}`)
      .sort()
      .join('|');
  return members(before) !== members(after);
}

/**
 * "Merkitse rasteiksi (N)" (r35 rules 4-5): the picked rows become exactly one
 * new set.
 * - The picks move, in list order, to the place of the topmost pick; every
 *   other row keeps its order (a set lying between the picks moves down whole).
 *   A place inside a set that keeps 2+ rastit moves to just after that set.
 * - A pick that was in another set leaves it; that set keeps the rest if 2 or
 *   more remain, otherwise it ends.
 * - Every pick takes the picks' average minutes, rounded (at least 1): the set lasts as long as
 *   the drills it replaces (r38 A16; it was the topmost pick's minutes, which silently changed the
 *   practice length).
 * Fewer than STATIONS_MIN or more than STATIONS_MAX eligible picks: unchanged.
 */
export function markSelection<B extends TrainingBlock>(blocks: B[], pickedIds: readonly string[], id: string = newRastiId()): B[] {
  const wanted = new Set(pickedIds);
  const picked = blocks.filter((b) => wanted.has(b.id) && isRastiEligible(b));
  if (picked.length < TRAINING_LIMITS.STATIONS_MIN || picked.length > TRAINING_LIMITS.STATIONS_MAX) return blocks;
  const pickedSet = new Set(picked.map((b) => b.id));
  const topIndex = blocks.findIndex((b) => pickedSet.has(b.id));
  const minutes = Math.max(1, Math.round(picked.reduce((sum, b) => sum + b.minutes, 0) / picked.length));
  const groups = Math.min(TRAINING_LIMITS.GROUPS_MAX, Math.max(TRAINING_LIMITS.GROUPS_MIN, picked.length));
  // The rest with the picks taken out; the old sets keep their remaining rows (tidied below).
  const rest = blocks.filter((b) => !pickedSet.has(b.id));
  let at = blocks.slice(0, topIndex).filter((b) => !pickedSet.has(b.id)).length;
  // Never inside a set that keeps 2+ rastit: just after it.
  const restSets = rastiSections(normalizeRastiMarks(rest.slice()));
  const inside = restSets.find((s) => at > s.first && at <= s.last);
  if (inside) at = inside.last + 1;
  const marked = picked.map((b) => ({ ...(b as ActivityBlock), minutes, rasti: { section: id, groups } }) as unknown as B);
  return tidyRastit([...rest.slice(0, at), ...marked, ...rest.slice(at)]);
}

/** A move in the editor: a drag (from -> to) or the ↑ / ↓ buttons. */
export type PlanMove = { kind: 'drag'; from: number; to: number } | { kind: 'step'; index: number; direction: -1 | 1 };

/**
 * A move that keeps every set whole (r35 rule 9 a-c):
 * - a rasti moved next to its own set's other rastit stays in it (reorder);
 *   moved anywhere else it leaves the set;
 * - a row that does not belong to a set never lands strictly inside it: a drag
 *   puts it directly after the set; ↑ / ↓ steps over the whole set (↑ before
 *   it, ↓ after it), so the button never does nothing.
 * The result is tidied (a set left with one rasti ends; see endedSets).
 */
export function movePlan<B extends TrainingBlock>(blocks: B[], move: PlanMove): B[] {
  const from = move.kind === 'drag' ? move.from : move.index;
  const to = move.kind === 'drag' ? move.to : move.index + move.direction;
  if (from < 0 || from >= blocks.length || to < 0 || to >= blocks.length || from === to) return blocks;
  const next = blocks.slice();
  const [moved0] = next.splice(from, 1);
  next.splice(to, 0, moved0);
  let pos = to;
  const markOfMoved = markOf(moved0);
  if (markOfMoved) {
    const prev = markOf(next[pos - 1])?.section === markOfMoved.section;
    const after = markOf(next[pos + 1])?.section === markOfMoved.section;
    if (!prev && !after) next[pos] = withoutMark(moved0);
  }
  const moved = next[pos];
  const own = markOf(moved)?.section;
  // Strictly inside another set: both neighbours carry that set's mark.
  const a = markOf(next[pos - 1]);
  const b = markOf(next[pos + 1]);
  if (a && b && a.section === b.section && a.section !== own) {
    next.splice(pos, 1);
    const isMember = (x: B | undefined) => markOf(x)?.section === a.section;
    if (move.kind === 'step' && move.direction === -1) {
      let first = pos - 1;
      while (first - 1 >= 0 && isMember(next[first - 1])) first -= 1;
      pos = first;
    } else {
      let last = pos;
      while (last + 1 < next.length && isMember(next[last + 1])) last += 1;
      pos = last + 1;
    }
    next.splice(pos, 0, moved);
  }
  return tidyRastit(next);
}

/**
 * "Kirjastosta" / the replace picker on a row (r35 rule 9d): the new drill
 * takes the row's id, minutes and rasti mark.
 */
export const replaceKeepingPlace = <B extends TrainingBlock>(old: B, replacement: ActivityBlock): ActivityBlock => ({
  ...replacement,
  id: old.id,
  minutes: old.minutes,
  ...(old.type === 'activity' && old.rasti ? { rasti: old.rasti } : {}),
});

/** The set header's stepper (rule 8): every rasti of the set gets `minutes` (at least 1). */
export function withSetMinutes<B extends TrainingBlock>(blocks: B[], sectionId: string, minutes: number): B[] {
  const m = Math.max(1, Math.round(minutes));
  return blocks.map((b) => (markOf(b)?.section === sectionId ? ({ ...b, minutes: m } as B) : b));
}

/** A rasti's minutes changed: every rasti of its section gets the same (they rotate on one signal). */
export function withRastiMinutes<B extends TrainingBlock>(blocks: B[], index: number, minutes: number): B[] {
  const mark = markOf(blocks[index]);
  if (!mark) return blocks.map((b, i) => (i === index ? ({ ...b, minutes } as B) : b));
  return withSetMinutes(blocks, mark.section, minutes);
}

// ---------------------------------------------------------------------------
// What the views show (r35 rules 16, 19, 21)
// ---------------------------------------------------------------------------

/** Each round's own minutes (old data may be uneven, rule 21). */
export const roundMinutes = (blocks: readonly TrainingBlock[], section: Pick<RastiSection, 'first' | 'last'>): number[] =>
  blocks.slice(section.first, section.last + 1).map((b) => blockMinutes(b));

/** The set's total minutes. */
export const setMinutes = (blocks: readonly TrainingBlock[], section: Pick<RastiSection, 'first' | 'last'>): number =>
  roundMinutes(blocks, section).reduce((a, b) => a + b, 0);

/** The minutes of a round when every round is as long, else null (rule 21). */
export function evenRoundMinutes(blocks: readonly TrainingBlock[], section: Pick<RastiSection, 'first' | 'last'>): number | null {
  const all = roundMinutes(blocks, section);
  return all.every((m) => m === all[0]) ? all[0] : null;
}

/** The set's number in plan order (1-based), or null when the plan has only one set (rule 16). */
export function setNumber(blocks: readonly TrainingBlock[], sectionId: string): number | null {
  const all = rastiSections(blocks);
  if (all.length < 2) return null;
  const i = all.findIndex((s) => s.id === sectionId);
  return i >= 0 ? i + 1 : null;
}

type Translate = TFunction;

/** "Rastit", or "Rastiosa 2" when the plan has several sets (rule 16). */
export function setName(t: Translate, blocks: readonly TrainingBlock[], sectionId: string): string {
  const n = setNumber(blocks, sectionId);
  return n === null ? t('training.rasti.runTitle', 'Stations') : t('training.rasti.setN', 'Station set {{n}}', { n });
}

/** "3 × 10 min", or "3 kierrosta · 31 min" when the rounds differ (rule 21). */
export function roundsText(t: Translate, blocks: readonly TrainingBlock[], section: Pick<RastiSection, 'first' | 'last'>): string {
  const n = section.last - section.first + 1;
  const even = evenRoundMinutes(blocks, section);
  return even !== null
    ? t('training.rasti.roundsOf', '{{n}} × {{min}} min', { n, min: even })
    : t('training.rasti.roundsTotal', '{{n}} rounds · {{total}} min', { n, total: setMinutes(blocks, section) });
}

/** "Rastit · 3 × 10 min" / "Rastiosa 2 · 3 × 10 min": the set's title in the editor, the run and the summary. */
export const setTitle = (t: Translate, blocks: readonly TrainingBlock[], section: RastiSection): string =>
  `${setName(t, blocks, section.id)} · ${roundsText(t, blocks, section)}`;

/** Line 2 of a set in the views (rule 19): "3 kierrosta × 10 min · ryhmät kiertävät". */
export function setRoundsLine(t: Translate, blocks: readonly TrainingBlock[], section: Pick<RastiSection, 'first' | 'last'>): string {
  const n = section.last - section.first + 1;
  const even = evenRoundMinutes(blocks, section);
  return even !== null
    ? t('training.rasti.roundsLine', '{{n}} rounds × {{min}} min · groups rotate', { n, min: even })
    : t('training.rasti.roundsLineTotal', '{{n}} rounds · {{total}} min · groups rotate', { n, total: setMinutes(blocks, section) });
}

// ---------------------------------------------------------------------------
// The run: the active-time clock follows the plan
// ---------------------------------------------------------------------------

/**
 * Q5 (owner 2026-12-18): entering round 1 of a set pauses the measurement like
 * a change does (groups are formed). One constant, so the choice is one line.
 */
export const RASTI_SET_START_PAUSES = true;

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
 * The live measurement after the run entered block `index` at `at` (r36 T32: ONE takeover rule).
 * A plan boundary that has its own pause ends whatever pause is open and opens the plan's own:
 * - a break block: the break's pause; it ends by itself when the break ends. It takes over an open
 *   Tauko too (owner Q2, 2026-12-19): the break's end resumes the measurement;
 * - in rasti mode, the next round of the same set (a change) and round 1 of a set
 *   (RASTI_SET_START_PAUSES): a change / set-start pause that NEVER ends by itself in place (Q5):
 *   only "Aloita kierros N" (or Jatka) ends it - or the run leaving that change (⏮, a break, out of
 *   the set). If it took over the coach's Tauko, leaving it gives the coach's pause back
 *   (`heldCoach`): a coach's pause never ends by itself.
 * Into an ordinary drill the coach's Tauko stays (the reminder covers it).
 * The block is noted for the summary's rows (a rasti with its set's id).
 * `fromIndex` is the block the run left (the timer's own record); without it the last noted block stands in.
 */
export function liveEnteredBlock(
  live: LiveActiveTime,
  blocks: readonly TrainingBlock[],
  index: number,
  at: number,
  rastiMode: boolean,
  name: string,
  fromIndex?: number,
): LiveActiveTime {
  let next = live;
  const lastMark = next.blocks?.[next.blocks.length - 1];
  const prevMark = fromIndex !== undefined ? { blockIndex: fromIndex } : lastMark;
  const kind = activeKindOf(blocks, index, rastiMode);
  const section = kind === 'rasti' ? rastiSectionAt(blocks, index) : null;
  let changePause = false;
  let setStart = false;
  if (section && kind !== 'break') {
    const fromSameSet = !!prevMark && prevMark.blockIndex >= section.first && prevMark.blockIndex <= section.last;
    const forwardInSet = fromSameSet && index > prevMark!.blockIndex;
    setStart = index === section.first && !fromSameSet && RASTI_SET_START_PAUSES;
    changePause = forwardInSet || setStart;
  }
  const openKind = openPauseKind(next);
  const heldCoach = next.heldCoach === true;
  if (kind === 'break') {
    // The break takes over any open pause (a coach's Tauko, an unanswered change); two breaks in a row: one pause.
    if (openKind !== 'break') next = pauseActive(resumeActive(next, at), at, 'break');
  } else if (changePause) {
    const want = setStart ? 'rastiStart' : 'rastiChange';
    if (openKind === want || (openKind === 'rastiStart' && want === 'rastiChange')) {
      // A round after an unanswered change (or set start): the pause runs on, unbroken.
    } else {
      // A coach's Tauko is held (given back if the run leaves the change unanswered); a change that
      // ran into the next set's start is cut and re-opened as the set start (logic review #10).
      const hold = openKind === 'coach' || (openKind !== null && openKind !== 'break' && heldCoach);
      next = pauseActive(resumeActive(next, at), at, 'rastiChange', want);
      if (hold) next = { ...next, heldCoach: true };
    }
  } else if (openKind === 'break') {
    next = resumeActive(next, at);
  } else if (openKind === 'rastiStart' || openKind === 'rastiChange') {
    // Rule 13 (verifier): an unanswered change pause belongs to its own change only.
    next = resumeActive(next, at);
    if (heldCoach) next = pauseActive(next, at, undefined, 'coach');
  }
  return markActiveBlock(next, { blockIndex: index, at, name, kind, ...(section ? { section: section.id } : {}) });
}

/** What the run shows when it enters a block (rules 14-15): "VAIHTO!", the new-set cue, or nothing. */
export type RastiCue = { kind: 'change'; section: RastiSection } | { kind: 'setStart'; section: RastiSection } | null;

/**
 * The cue for a forward move prev -> next in rasti mode, or null. A change
 * that happened RASTI_CHANGE_MS ago or more shows nothing (a phone that slept
 * catches up silently, rule 14).
 */
export function rastiCue(prev: PracticeTimer, next: PracticeTimer, blocks: readonly TrainingBlock[], now: number): RastiCue {
  if (next.blockIndex <= prev.blockIndex) return null;
  if (now - next.startedAt >= ACTIVE_TIME_LIMITS.RASTI_CHANGE_MS) return null;
  const section = rastiSectionAt(blocks, next.blockIndex);
  if (!section) return null;
  if (next.blockIndex === section.first) return { kind: 'setStart', section };
  return { kind: 'change', section };
}

