/**
 * Building a training session (harjoitus) as pure helpers: a new session, the
 * harjoitteet (from a drill or made for this practice), a "Ryhmissä" part
 * (models A / B / C, plan section 13 #7) with its harjoitteet, rotation and
 * groups (named, with coaches, by level / mixed / by hand), the order (up /
 * down, never drag) and the session list (upcoming / past). Used by
 * SessionEditor, the Practice Card and the Training tab. Plan:
 * docs/03-active-plans/training-planner-plan.md, sections 4.1, 8 and 13.
 *
 * A harjoite copies what it uses from a drill (title, diagram, coaching
 * points, instructions): a later edit or delete of the drill never changes the
 * session.
 */

import { newDrill, newTrainingId } from './drillLibraryLogic';
import {
  TRAINING_LIMITS,
  blockMinutes,
  groupsBlockMinutes,
  warmupSectionsText,
  courtOf,
  type ActivityBlock,
  type AttendanceEntry,
  type Drill,
  type DrillCopy,
  type DrillDiagram,
  type GroupModel,
  type GroupsBlock,
  type PartDrill,
  type TrainingBlock,
  type TrainingGroup,
  type TrainingLevel,
  type TrainingSession,
} from './types';
import type { GameType } from '@/types/game';
import { nextUnplannedOccurrence, slotMinutes, type SlotOccurrence } from './calendar';
import type { TrainingSchedule } from './types';

/** The minutes a new harjoite and a new rotation start with. */
export const DEFAULT_BLOCK_MINUTES = 15;
export const DEFAULT_ROTATION_MINUTES = 8;
/** A new session's planned length. */
export const DEFAULT_SESSION_MINUTES = 75;

/** Piste labels: 1, 2, 3 ... (the groups are named; the pistes are numbered). */
export const stationLabel = (index: number): string => String(index + 1);

/** Today as YYYY-MM-DD in the device's own time zone. */
export function localDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A blank session (the whole age group). Not saved: the editor saves it. */
export function newTrainingSession(
  teamId?: string | null,
  date: string = localDate(),
  now: string = new Date().toISOString(),
): TrainingSession {
  return {
    id: newTrainingId('ts'),
    ...(teamId ? { teamId } : {}),
    date,
    startTime: '',
    durationMinutes: DEFAULT_SESSION_MINUTES,
    coachIds: [],
    status: 'planned',
    blocks: [],
    attendance: [],
    createdAt: now,
    updatedAt: now,
  };
}

/** What a harjoite copies from a library drill. */
export function drillCopy(drill: Drill): DrillCopy {
  return {
    drillId: drill.id,
    title: drill.name,
    diagram: drill.diagram,
    ...(drill.coachingPoints.length > 0 ? { coachingPoints: [...drill.coachingPoints] } : {}),
    ...(drill.technicalPoints?.length ? { technicalPoints: [...drill.technicalPoints] } : {}),
    ...(drill.tacticalPoints?.length ? { tacticalPoints: [...drill.tacticalPoints] } : {}),
    ...(drill.description.trim() ? { description: drill.description } : {}),
    ...(drill.easier?.trim() ? { easier: drill.easier } : {}),
    ...(drill.harder?.trim() ? { harder: drill.harder } : {}),
  };
}

/** The copy's own fields, so a new copy replaces them all (level variants stay: they are the session's). */
export function withoutCopy<X extends DrillCopy>(
  x: X,
): Omit<X, 'drillId' | 'title' | 'diagram' | 'coachingPoints' | 'technicalPoints' | 'tacticalPoints' | 'description' | 'easier' | 'harder'> {
  const { drillId: _i, title: _t, diagram: _d, coachingPoints: _p, technicalPoints: _tp, tacticalPoints: _tc, description: _x, easier: _e, harder: _r, ...rest } = x;
  return rest;
}

/** A harjoite from a library drill, with the drill's minutes (or the default). */
export function activityFromDrill(drill: Drill): ActivityBlock {
  return {
    id: newTrainingId('blk'),
    type: 'activity',
    phase: drill.category === 'warmup' ? 'warmup' : drill.category === 'cooldown' ? 'cooldown' : 'main',
    minutes: drill.durationMinutes > 0 ? drill.durationMinutes : DEFAULT_BLOCK_MINUTES,
    ...drillCopy(drill),
  };
}

/** A harjoite with only a title the coach types ("Pelit"), no drill. */
export function freeBlock(title = '', minutes = DEFAULT_BLOCK_MINUTES): ActivityBlock {
  return { id: newTrainingId('blk'), type: 'activity', phase: 'main', minutes, drillId: null, ...(title ? { title } : {}) };
}

/** The minutes a new warm-up harjoite starts with (the coach changes it). */
export const DEFAULT_WARMUP_MINUTES = 15;

/**
 * The coach's warm-up plan as an ordinary harjoite (#7): a snapshot of its
 * sections as the instructions, so a later edit of the plan never changes a
 * saved session.
 */
export function warmupBlockFromPlan(
  sections: readonly { title: string; content: string }[],
  minutes: number = DEFAULT_WARMUP_MINUTES,
): ActivityBlock {
  const description = warmupSectionsText(sections);
  return {
    id: newTrainingId('blk'),
    type: 'activity',
    phase: 'warmup',
    minutes: Math.min(TRAINING_LIMITS.MINUTES_MAX, Math.max(0, Math.round(minutes))),
    drillId: null,
    ...(description ? { description } : {}),
  };
}

// ---------------------------------------------------------------------------
// Designing and editing a harjoite inside the practice (#16)
// ---------------------------------------------------------------------------

/** A harjoite of the practice as the drill editor needs it (a single one or one inside a groups part). */
export type PracticeItem = DrillCopy & { minutes: number };

/**
 * "Päivitä kirjastoon" (the library drill gets the edit), "Tallenna uutena
 * versiona" (a new own drill; for a harjoite made only for this practice it
 * is how it joins the library) and "Vain tähän harjoitustapahtumaan" (only the copy
 * in this practice changes).
 */
export const PRACTICE_SAVE_CHOICES = ['library', 'version', 'only'] as const;
export type PracticeSaveChoice = (typeof PRACTICE_SAVE_CHOICES)[number];

/** The choices a harjoite offers: "update the library" only for one of the coach's own library drills. */
export function saveChoicesFor(item: Pick<DrillCopy, 'drillId'>, library: readonly Drill[]): PracticeSaveChoice[] {
  const own = !!item.drillId && library.some((d) => d.id === item.drillId && d.source === 'own');
  return own ? ['library', 'version', 'only'] : ['version', 'only'];
}

/**
 * The drill the editor opens for a harjoite: the library drill when it is
 * there (or a starter drill), with this practice's copy on top (title,
 * minutes, instructions, points, diagram); else a blank own drill with them.
 */
export function drillForEditing(item: PracticeItem, library: readonly Drill[], gameType: GameType = 'soccer'): Drill {
  const base = (item.drillId ? library.find((d) => d.id === item.drillId) : undefined) ?? newDrill(gameType);
  const { technicalPoints: _baseTech, tacticalPoints: _baseTact, easier: _baseEasier, harder: _baseHarder, ...rest } = base;
  // Tekninen / Taktinen sisältö (O10) go with the copy's content: a copy that carries its own lists
  // (any of the three) keeps exactly those; a copy with none of its own shows the library's.
  const ownLists = item.coachingPoints !== undefined || item.technicalPoints !== undefined || item.tacticalPoints !== undefined;
  const technicalPoints = ownLists ? item.technicalPoints : base.technicalPoints;
  const tacticalPoints = ownLists ? item.tacticalPoints : base.tacticalPoints;
  // Helpota / Vaikeuta (#31): the copy's; a copy made before #31 has none of its own, so the library's.
  const easier = item.easier ?? base.easier;
  const harder = item.harder ?? base.harder;
  return {
    ...rest,
    ...(technicalPoints?.length ? { technicalPoints: [...technicalPoints] } : {}),
    ...(tacticalPoints?.length ? { tacticalPoints: [...tacticalPoints] } : {}),
    ...(easier ? { easier } : {}),
    ...(harder ? { harder } : {}),
    name: item.title ?? base.name,
    durationMinutes: item.minutes > 0 ? item.minutes : base.durationMinutes,
    description: item.description ?? base.description,
    coachingPoints: item.coachingPoints ? [...item.coachingPoints] : base.coachingPoints,
    diagram: item.diagram !== undefined ? item.diagram : base.diagram,
    // The sport of the drawing it opens with (owner r18: a drawing carries its own court).
    gameType: item.diagram ? courtOf(item.diagram) : base.gameType,
  };
}

/**
 * Apply a save choice: what goes to the library (null for "only this
 * practice") and the harjoite's new copy. The level variants stay (they are
 * the practice's own).
 */
export function applyPracticeSave<X extends PracticeItem>(
  item: X,
  edited: Drill,
  choice: PracticeSaveChoice,
  now: string = new Date().toISOString(),
): { libraryDrill: Drill | null; item: X } {
  const minutes = edited.durationMinutes > 0 ? edited.durationMinutes : item.minutes;
  if (choice === 'only') {
    return { libraryDrill: null, item: { ...withoutCopy(item), ...drillCopy(edited), drillId: item.drillId, minutes } as X };
  }
  const libraryDrill: Drill =
    choice === 'library' && item.drillId
      ? { ...edited, id: item.drillId, source: 'own', updatedAt: now }
      : { ...edited, id: newTrainingId('drill'), source: 'own', isFavorite: false, createdAt: now, updatedAt: now };
  return { libraryDrill, item: { ...withoutCopy(item), ...drillCopy(libraryDrill), minutes } as X };
}

// ---------------------------------------------------------------------------
// Groups parts ("Ryhmissä")
// ---------------------------------------------------------------------------

const clamp = (n: number, min: number, max: number) => Math.min(max, Math.max(min, Math.round(n)));
const clampPistes = (n: number) => clamp(n, TRAINING_LIMITS.STATIONS_MIN, TRAINING_LIMITS.STATIONS_MAX);
const clampGroups = (n: number) => clamp(n, TRAINING_LIMITS.GROUPS_MIN, TRAINING_LIMITS.GROUPS_MAX);

const emptyPartDrill = (minutes: number): PartDrill => ({ id: newTrainingId('st'), drillId: null, minutes, coachIds: [] });
const emptyGroup = (): TrainingGroup => ({ id: newTrainingId('grp'), playerIds: [], coachIds: [] });

/** A part's minutes kept in step with its harjoitteet (and rotation). */
const withMinutes = (block: GroupsBlock): GroupsBlock => ({
  ...block,
  minutes: Math.min(TRAINING_LIMITS.MINUTES_MAX, groupsBlockMinutes(block)),
});

/**
 * A new groups part. B / C: `count` empty pistes and as many groups; A: one
 * empty harjoite and `count` groups. `fromGroups` (the previous part's groups)
 * are reused - names, coaches, players and levels - so the groups are made
 * once per practice.
 */
export function newGroupsBlock(
  model: GroupModel = 'rotate',
  count = 3,
  rotationMinutes = DEFAULT_ROTATION_MINUTES,
  fromGroups?: readonly TrainingGroup[],
): GroupsBlock {
  const reused = fromGroups?.map((g) => ({ ...g, id: newTrainingId('grp'), playerIds: [...g.playerIds], coachIds: [...g.coachIds] }));
  const groupCount = model === 'same' ? clampGroups(reused?.length ?? count) : clampPistes(reused?.length ?? count);
  const groups = fitGroups(reused ?? [], groupCount);
  const drills =
    model === 'same'
      ? [emptyPartDrill(DEFAULT_BLOCK_MINUTES)]
      : Array.from({ length: groupCount }, () => emptyPartDrill(rotationMinutes));
  return withMinutes({ id: newTrainingId('blk'), type: 'groups', phase: 'main', model, drills, rotationMinutes, groups, minutes: 0 });
}

/**
 * `count` groups from these: extra groups are dropped (their players join the
 * remaining groups, smallest first), missing ones are added empty.
 */
export function fitGroups(groups: readonly TrainingGroup[], count: number): TrainingGroup[] {
  const kept = groups.slice(0, count).map((g) => ({ ...g, playerIds: [...g.playerIds] }));
  while (kept.length < count) kept.push(emptyGroup());
  for (const id of groups.slice(count).flatMap((g) => g.playerIds)) {
    const target = kept.reduce((min, g) => (g.playerIds.length < min.playerIds.length ? g : min), kept[0]);
    target.playerIds.push(id);
  }
  return kept;
}

/** B / C: how many pistes (2-6); the groups follow, one per piste. */
export function setPisteCount(block: GroupsBlock, count: number): GroupsBlock {
  const n = clampPistes(count);
  const drills = block.drills.slice(0, n);
  while (drills.length < n) drills.push(emptyPartDrill(block.rotationMinutes));
  return withMinutes({ ...block, drills, groups: fitGroups(block.groups, n) });
}

/** A: how many groups (2-8); the harjoitteet stay. */
export function setGroupCount(block: GroupsBlock, count: number): GroupsBlock {
  return { ...block, groups: fitGroups(block.groups, clampGroups(count)) };
}

/**
 * Switch the model. To B / C: one piste per group, keeping every group and
 * every harjoite (empty pistes added for extra groups; at least two). The
 * editor offers B / C only while both fit in STATIONS_MAX, so nothing is cut.
 */
export function setGroupModel(block: GroupsBlock, model: GroupModel): GroupsBlock {
  if (model === block.model) return block;
  if (model === 'same') {
    const drills = block.drills.map((d) => ({ ...d, minutes: d.minutes > 0 ? d.minutes : block.rotationMinutes || DEFAULT_ROTATION_MINUTES }));
    return withMinutes({ ...block, model, drills: drills.length > 0 ? drills : [emptyPartDrill(DEFAULT_BLOCK_MINUTES)] });
  }
  const rotationMinutes = block.rotationMinutes > 0 ? block.rotationMinutes : DEFAULT_ROTATION_MINUTES;
  // One piste per group: keep every group and every harjoite (empty pistes are added when there are more groups).
  return setPisteCount({ ...block, model, rotationMinutes }, Math.max(block.drills.length, block.groups.length));
}

/** B / C: a new rotation length; the part's minutes follow. */
export function setRotationMinutes(block: GroupsBlock, rotationMinutes: number): GroupsBlock {
  return withMinutes({ ...block, rotationMinutes: clamp(rotationMinutes, 1, 60) });
}

/** A: add a harjoite at the end (from a drill, or empty). B / C: add a piste (and a group). */
export function addPartDrill(block: GroupsBlock, drill: Drill | null): GroupsBlock {
  const cap = block.model === 'same' ? TRAINING_LIMITS.PART_DRILLS_MAX : TRAINING_LIMITS.STATIONS_MAX;
  if (block.drills.length >= cap) return block;
  const minutes = block.model === 'same' ? (drill && drill.durationMinutes > 0 ? drill.durationMinutes : DEFAULT_BLOCK_MINUTES) : block.rotationMinutes;
  const item: PartDrill = { ...emptyPartDrill(minutes), ...(drill ? drillCopy(drill) : {}) };
  const next = { ...block, drills: [...block.drills, item] };
  return withMinutes(block.model === 'same' ? next : { ...next, groups: fitGroups(block.groups, next.drills.length) });
}

/** Remove a harjoite / piste (B / C keep at least two pistes; the groups follow). */
export function removePartDrill(block: GroupsBlock, id: string): GroupsBlock {
  const drills = block.drills.filter((d) => d.id !== id);
  if (block.model === 'same') return withMinutes({ ...block, drills });
  if (drills.length < TRAINING_LIMITS.STATIONS_MIN) return block;
  return withMinutes({ ...block, drills, groups: fitGroups(block.groups, drills.length) });
}

/** Replace one harjoite / piste of the part. */
export function updatePartDrill(block: GroupsBlock, item: PartDrill): GroupsBlock {
  return withMinutes({ ...block, drills: block.drills.map((d) => (d.id === item.id ? item : d)) });
}

/** Put a library drill on a harjoite / piste (a copy), or clear it back to a free one. */
export function setPartDrillCopy(item: PartDrill, drill: Drill | null): PartDrill {
  const rest = withoutCopy(item);
  return drill ? { ...rest, ...drillCopy(drill) } : { ...rest, drillId: null };
}

/** Move the block at `index` one step up (-1) or down (+1); out of range = unchanged. */
export function moveBlock<T>(blocks: readonly T[], index: number, direction: -1 | 1): T[] {
  const target = index + direction;
  if (index < 0 || index >= blocks.length || target < 0 || target >= blocks.length) return [...blocks];
  const next = [...blocks];
  [next[index], next[target]] = [next[target], next[index]];
  return next;
}

/** The block at `from` taken out and put at `to` (a drag, phase 1 P); out of range: unchanged. */
export function moveBlockTo<T>(blocks: readonly T[], from: number, to: number): T[] {
  if (from < 0 || from >= blocks.length || to < 0 || to >= blocks.length || from === to) return [...blocks];
  const next = [...blocks];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** The blocks' minutes added up (a groups part as its own total). */
export function blocksTotalMinutes(blocks: readonly TrainingBlock[]): number {
  return blocks.reduce((sum, b) => sum + blockMinutes(b), 0);
}

/** The split's step: whole 5-minute steps while the length allows. */
const SPLIT_STEP = 5;

/**
 * "Jaa aika tasan" (#29b): `total` minutes over `n` harjoitteet. The rule:
 * everyone gets the same whole 5-minute share (floor), then the leftover
 * goes out 5 minutes at a time to the longest harjoitteet (by `current`,
 * the minutes before the split; on a tie the later one - the end of a
 * practice is usually the game), and a leftover under 5 (a length not in
 * fives) to the first of those. The sum is always `total`:
 * 80 / 4 -> 20 x 4; 80 / 5 -> 15, 15, 15, 15, 20; 80 / 6 -> 10, 10, 15, 15, 15, 15;
 * 77 / 4 -> 15, 20, 20, 22. A length under 5 per harjoite splits in whole
 * minutes instead (12 / 4 -> 3 x 4), and one under 1 per harjoite leaves
 * some at 0. n <= 0 -> []; total <= 0 -> all 0.
 */
export function splitEvenly(total: number, n: number, current: readonly number[] = []): number[] {
  if (!(n > 0)) return [];
  const length = Math.max(0, Math.round(total) || 0);
  const step = length >= SPLIT_STEP * n ? SPLIT_STEP : 1;
  const base = Math.floor(length / n / step) * step;
  const out = Array.from({ length: n }, () => base);
  const order = out.map((_, i) => i).sort((a, b) => (current[b] ?? 0) - (current[a] ?? 0) || b - a);
  let left = length - base * n;
  for (let k = 0; left >= step; k++) {
    out[order[k % n]] += step;
    left -= step;
  }
  if (left > 0) out[order[0]] += left;
  return out;
}

/** The rows "Jaa aika tasan" splits: harjoitteet and rastit; never a break (Q2) or a groups part. */
const splitsRow = (b: TrainingBlock): b is ActivityBlock => b.type === 'activity' && b.phase !== 'break';

/** Whether "Jaa aika tasan" can be offered (r35 rule 10): 2+ rows to split and at least 1 minute each. */
export function canSplitEvenly(blocks: readonly TrainingBlock[], total: number | undefined): boolean {
  const rows = blocks.filter(splitsRow).length;
  if (rows < 2 || !total || total <= 0) return false;
  const fixed = blocks.reduce((sum, b) => sum + (splitsRow(b) ? 0 : blockMinutes(b)), 0);
  return total - fixed >= rows;
}

/**
 * "Jaa aika tasan" in a practice (#29b, r35 rule 7): `total` split over its
 * harjoitteet and rastit. Breaks and an old groups part keep their own
 * minutes, which come off the total first (Q2). Without rastit this is
 * splitEvenly (whole 5-minute shares). With rastit, every rasti is one round
 * and a set is ONE unit of its rounds (verifier, r35): every row and every
 * round gets the same whole-minute share (rounds of 6-8 min are normal, so no
 * 5-minute steps), all rastit of a set alike. The few minutes left over go
 * out one at a time to the ordinary harjoitteet, the longest first (the later
 * one on a tie); with none, to a set only when each of its rounds can take one,
 * else they stay unused. Only this practice changes; the library's lengths stay.
 */
export function splitBlocksEvenly(blocks: readonly TrainingBlock[], total: number): TrainingBlock[] {
  const rows = blocks.filter(splitsRow);
  const fixed = blocks.reduce((sum, b) => sum + (splitsRow(b) ? 0 : blockMinutes(b)), 0);
  const length = Math.max(0, Math.round(total - fixed) || 0);
  if (!rows.some((b) => b.rasti)) {
    const shares = splitEvenly(length, rows.length, rows.map((b) => b.minutes));
    const of = new Map(rows.map((b, i) => [b.id, shares[i]]));
    return blocks.map((b) => (splitsRow(b) ? { ...b, minutes: of.get(b.id) ?? b.minutes } : b));
  }
  // The units: an ordinary row (1 share) or a set (one share per round).
  type Unit = { ids: string[]; current: number; at: number; set: boolean };
  const units: Unit[] = [];
  const bySet = new Map<string, Unit>();
  rows.forEach((b, at) => {
    const section = b.rasti?.section;
    const unit = section ? bySet.get(section) : undefined;
    if (unit) {
      unit.ids.push(b.id);
      return;
    }
    const fresh: Unit = { ids: [b.id], current: b.minutes, at, set: !!section };
    units.push(fresh);
    if (section) bySet.set(section, fresh);
  });
  const shares = units.reduce((n, u) => n + u.ids.length, 0);
  const base = Math.floor(length / shares);
  const minutes = new Map(units.map((u) => [u, base]));
  let left = length - base * shares;
  const order = [...units].sort((a, b) => b.current - a.current || b.at - a.at);
  const ordinary = order.filter((u) => !u.set);
  for (let k = 0; left > 0 && ordinary.length > 0; k++) {
    const u = ordinary[k % ordinary.length];
    minutes.set(u, minutes.get(u)! + 1);
    left -= 1;
  }
  // No ordinary harjoite: a set takes a minute a round while the leftover covers all its rounds.
  for (const u of order) {
    if (ordinary.length > 0 || left < u.ids.length) continue;
    minutes.set(u, minutes.get(u)! + 1);
    left -= u.ids.length;
  }
  const of = new Map(units.flatMap((u) => u.ids.map((id) => [id, minutes.get(u)!] as const)));
  return blocks.map((b) => (splitsRow(b) ? { ...b, minutes: of.get(b.id) ?? b.minutes } : b));
}

// ---------------------------------------------------------------------------
// Groups and rotation
// ---------------------------------------------------------------------------

function smallest(groups: string[][]): string[] {
  return groups.reduce((min, g) => (g.length < min.length ? g : min), groups[0]);
}

/**
 * Split players evenly into `count` groups, in the order given (dealt like
 * cards, so the group sizes differ by one at most).
 */
export function splitIntoGroups(playerIds: readonly string[], count: number): string[][] {
  const n = Math.max(1, count);
  const groups: string[][] = Array.from({ length: n }, () => []);
  playerIds.forEach((id, i) => groups[i % n].push(id));
  return groups;
}

/** Move a player into group `groupIndex` (out of whichever group had them). */
export function movePlayerToGroup(groups: readonly string[][], playerId: string, groupIndex: number): string[][] {
  if (groupIndex < 0 || groupIndex >= groups.length) return groups.map((g) => [...g]);
  return groups.map((g, i) => {
    const rest = g.filter((id) => id !== playerId);
    return i === groupIndex ? [...rest, playerId] : rest;
  });
}

/** Who takes part: everyone on the roster except those marked absent or excused. */
export function attendingPlayerIds(rosterIds: readonly string[], attendance: readonly AttendanceEntry[]): string[] {
  const away = new Set(attendance.filter((a) => a.status === 'absent' || a.status === 'excused').map((a) => a.playerId));
  return rosterIds.filter((id) => !away.has(id));
}

/**
 * Who the groups are made from (#12): with name-by-name attendance on, the
 * players not marked away; with it off, everyone on the roster.
 */
export function groupPool(rosterIds: readonly string[], attendance: readonly AttendanceEntry[], attendanceEnabled: boolean): string[] {
  return attendanceEnabled ? attendingPlayerIds(rosterIds, attendance) : [...rosterIds];
}

/**
 * The groups as they are on the day (groups follow attendance, plan Q6): the
 * stored groups without players who are away or no longer on the roster, and
 * anyone taking part but not yet in a group added to the smallest group. With
 * no players stored in any group, the players split evenly.
 */
export function effectiveGroups(block: Pick<GroupsBlock, 'groups'>, poolIds: readonly string[]): string[][] {
  const count = Math.max(1, block.groups.length);
  if (!block.groups.some((g) => g.playerIds.length > 0)) return splitIntoGroups(poolIds, count);
  const pool = new Set(poolIds);
  const groups = Array.from({ length: count }, (_, i) => (block.groups[i]?.playerIds ?? []).filter((id) => pool.has(id)));
  const placed = new Set(groups.flat());
  for (const id of poolIds) if (!placed.has(id)) smallest(groups).push(id);
  return groups;
}

/** "7-8" players per group for `players` in `groups` groups; null when there is nothing to size. */
export function groupSizeRange(players: number, groups: number): { min: number; max: number } | null {
  if (!(players > 0) || !(groups > 0)) return null;
  return { min: Math.floor(players / groups), max: Math.ceil(players / groups) };
}

const levelRank = (levels: readonly TrainingLevel[], playerLevels: Readonly<Record<string, string>>) => (id: string) => {
  const index = levels.findIndex((l) => l.id === playerLevels[id]);
  return index === -1 ? levels.length : index;
};

/**
 * Mixed groups (#13): every level spread evenly over the groups - the players
 * in level order, dealt like cards. Without levels, an even split.
 */
export function mixedGroups(
  poolIds: readonly string[],
  count: number,
  levels: readonly TrainingLevel[] = [],
  playerLevels: Readonly<Record<string, string>> = {},
): string[][] {
  const rank = levelRank(levels, playerLevels);
  const ordered = [...poolIds].map((id, i) => ({ id, i })).sort((a, b) => rank(a.id) - rank(b.id) || a.i - b.i);
  return splitIntoGroups(ordered.map((x) => x.id), count);
}

/**
 * Level groups (#13): each level gets groups of its own, as many as its share
 * of the players (at least one while groups last; largest remainder), and its
 * players split evenly in them. Players with no level are their own bucket.
 * With more levels than groups, the smallest levels share the last group
 * (that group has no level). Returns the player lists and each group's level.
 */
export function levelGroups(
  poolIds: readonly string[],
  count: number,
  levels: readonly TrainingLevel[],
  playerLevels: Readonly<Record<string, string>>,
): { groups: string[][]; levelIds: (string | undefined)[] } {
  const n = Math.max(1, count);
  const buckets: { levelId?: string; ids: string[] }[] = [
    ...levels.map((l) => ({ levelId: l.id, ids: poolIds.filter((id) => playerLevels[id] === l.id) })),
    { ids: poolIds.filter((id) => !levels.some((l) => l.id === playerLevels[id])) },
  ].filter((b) => b.ids.length > 0);
  if (buckets.length === 0) return { groups: Array.from({ length: n }, () => []), levelIds: Array.from({ length: n }, () => undefined) };
  if (buckets.length > n) {
    const kept = buckets.slice(0, n - 1);
    const rest = buckets.slice(n - 1).flatMap((b) => b.ids);
    return { groups: [...kept.map((b) => b.ids), rest], levelIds: [...kept.map((b) => b.levelId), undefined] };
  }
  const total = poolIds.length;
  const shares = buckets.map((b) => (b.ids.length / total) * n);
  const alloc = shares.map((x) => Math.max(1, Math.floor(x)));
  while (alloc.reduce((a, b) => a + b, 0) > n) alloc[alloc.indexOf(Math.max(...alloc))] -= 1;
  const byRemainder = shares.map((x, i) => ({ i, r: x - Math.floor(x) })).sort((a, b) => b.r - a.r);
  for (let k = 0; alloc.reduce((a, b) => a + b, 0) < n; k++) alloc[byRemainder[k % byRemainder.length].i] += 1;
  const groups: string[][] = [];
  const levelIds: (string | undefined)[] = [];
  buckets.forEach((b, i) => {
    for (const g of splitIntoGroups(b.ids, alloc[i])) {
      groups.push(g);
      levelIds.push(b.levelId);
    }
  });
  return { groups, levelIds };
}

/** The part's groups with these player lists (and levels, for level groups); names and coaches stay. */
export function withGroupPlayers(block: GroupsBlock, players: string[][], levelIds?: (string | undefined)[]): GroupsBlock {
  return {
    ...block,
    groups: block.groups.map((g, i) => {
      const { levelId: _old, ...rest } = g;
      const levelId = levelIds?.[i];
      return { ...rest, playerIds: players[i] ?? [], ...(levelIds ? (levelId ? { levelId } : {}) : g.levelId ? { levelId: g.levelId } : {}) };
    }),
  };
}

export interface RotationRound {
  /** 0-based round. */
  round: number;
  /** Minutes from the part's start. */
  startMinute: number;
  /** stationOfGroup[g] = the piste index group g is at in this round. */
  stationOfGroup: number[];
}

/**
 * The rotation (models B / C): every group visits every piste once. Group g
 * starts at piste g and moves one piste on (1 -> 2 -> 3 -> 1) each rotation.
 */
export function rotationSchedule(block: Pick<GroupsBlock, 'drills' | 'rotationMinutes' | 'groups'>): RotationRound[] {
  const stations = block.drills.length;
  if (stations === 0) return [];
  const groups = Math.max(1, block.groups.length);
  return Array.from({ length: stations }, (_, round) => ({
    round,
    startMinute: round * block.rotationMinutes,
    stationOfGroup: Array.from({ length: groups }, (_, g) => (g + round) % stations),
  }));
}

/** Model A: each harjoite's start minute from the part's start. */
export function partDrillStarts(block: Pick<GroupsBlock, 'drills'>): number[] {
  let at = 0;
  return block.drills.map((d) => {
    const start = at;
    at += d.minutes;
    return start;
  });
}

// ---------------------------------------------------------------------------
// The session list
// ---------------------------------------------------------------------------

/**
 * Upcoming (today and later, soonest first) and past (newest first) sessions.
 * Every session is for the whole age group (#2): no team filter.
 */
export function splitSessions(
  sessions: readonly TrainingSession[],
  today: string,
): { upcoming: TrainingSession[]; past: TrainingSession[] } {
  const byTime = (a: TrainingSession, b: TrainingSession) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
  return {
    upcoming: sessions.filter((s) => s.date >= today).sort(byTime),
    past: sessions.filter((s) => s.date < today).sort((a, b) => byTime(b, a)),
  };
}

// ---------------------------------------------------------------------------
// The next session
// ---------------------------------------------------------------------------

/** HH:MM -> minutes from midnight, or null. */
const startMinute = (time: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * The next training session (the "Tällä viikolla" strip and the basic Home):
 * the soonest one today or later, never a cancelled one. A session today stays "next" until its planned end (start + length),
 * so the coach can open its card during the session; one without a time
 * stays for the whole day.
 */
export function nextTrainingSession(
  sessions: readonly TrainingSession[],
  now: Date = new Date(),
  /** A practice running now (its own "Treeni käynnissä" row): never shown again as the next one. */
  runningId?: string | null,
): TrainingSession | null {
  const today = localDate(now);
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  const { upcoming } = splitSessions(sessions, today);
  return (
    upcoming.find((s) => {
      if (s.status === 'cancelled') return false;
      // r38 A1: a practice already held is never "next", even before its planned end.
      if (s.status === 'done') return false;
      if (runningId && s.id === runningId) return false;
      if (s.date !== today) return true;
      const start = startMinute(s.startTime);
      if (start === null) return true;
      const length = s.durationMinutes ?? blocksTotalMinutes(s.blocks);
      return nowMinute < start + Math.max(length, 1);
    }) ?? null
  );
}

// ---------------------------------------------------------------------------
// Iteration 1 (owner 2026-12-06, plan section 13): defaults and chips
// ---------------------------------------------------------------------------

/** How far back the coach's practice rhythm is read. */
export const RHYTHM_WINDOW_DAYS = 42;

const addDays = (date: string, days: number): string => {
  const d = new Date(`${date}T12:00:00`);
  d.setDate(d.getDate() + days);
  return localDate(d);
};
const weekday = (date: string): number => new Date(`${date}T12:00:00`).getDay();

/** Newest first: by date, then by start time. */
const newestFirst = (a: TrainingSession, b: TrainingSession) =>
  a.date !== b.date ? (a.date < b.date ? 1 : -1) : (b.startTime || '').localeCompare(a.startTime || '');

/**
 * The coach's practice weekdays (0 = Sunday): the weekdays of the sessions of
 * the last six weeks and later (cancelled ones left out) that were used at
 * least twice; when none was used twice, every weekday that was used.
 */
export function practiceWeekdays(sessions: readonly TrainingSession[], today: string): number[] {
  const from = addDays(today, -RHYTHM_WINDOW_DAYS);
  const counts = new Map<number, number>();
  for (const s of sessions) {
    if (s.status === 'cancelled' || s.date < from) continue;
    const day = weekday(s.date);
    counts.set(day, (counts.get(day) ?? 0) + 1);
  }
  const twice = [...counts].filter(([, n]) => n >= 2).map(([day]) => day);
  return (twice.length > 0 ? twice : [...counts.keys()]).sort((a, b) => a - b);
}

/**
 * The date a new session starts on (#6): with regular slots (#26), the first
 * slot date from today with no practice planned; else the first day from
 * today that is on the coach's rhythm and has no session yet; with no rhythm
 * (or none free in the next eight weeks), the first day from today with no
 * session.
 */
export function nextPracticeDate(
  sessions: readonly TrainingSession[],
  today: string = localDate(),
  schedule?: TrainingSchedule,
): string {
  const slot = schedule && schedule.slots.length > 0 ? nextUnplannedOccurrence(schedule, sessions, today) : null;
  if (slot) return slot.date;
  const taken = new Set(sessions.filter((s) => s.status !== 'cancelled').map((s) => s.date));
  const rhythm = new Set(practiceWeekdays(sessions, today));
  const HORIZON = 56;
  if (rhythm.size > 0) {
    for (let i = 0; i < HORIZON; i++) {
      const date = addDays(today, i);
      if (rhythm.has(weekday(date)) && !taken.has(date)) return date;
    }
  }
  for (let i = 0; i < HORIZON; i++) {
    const date = addDays(today, i);
    if (!taken.has(date)) return date;
  }
  return today;
}

/**
 * A new session that starts where the coach usually starts (#6): the date by
 * the rhythm (nextPracticeDate); the length, start time and place copied from
 * the latest earlier session - the latest on the same weekday when there is
 * one, else the latest of all - and its expected count (#3). With no earlier
 * session, a blank session. The previous session's team is carried over
 * silently (never shown; the club layer moves a team's sessions by it).
 */
export function nextSessionDefaults(
  sessions: readonly TrainingSession[],
  today: string = localDate(),
  schedule?: TrainingSchedule,
): TrainingSession {
  const slot = schedule && schedule.slots.length > 0 ? nextUnplannedOccurrence(schedule, sessions, today) : null;
  if (slot) return sessionForSlot(sessions, slot);
  const date = nextPracticeDate(sessions, today);
  return defaultsForDate(sessions, date);
}

/** The #6 defaults for a practice on this date (from the previous practice, the same weekday's first). */
function defaultsForDate(sessions: readonly TrainingSession[], date: string): TrainingSession {
  const earlier = sessions.filter((s) => s.status !== 'cancelled').sort(newestFirst);
  const previous = earlier.find((s) => weekday(s.date) === weekday(date)) ?? earlier[0];
  const blank = newTrainingSession(previous?.teamId, date);
  if (!previous) return blank;
  return {
    ...blank,
    startTime: previous.startTime,
    ...(typeof previous.durationMinutes === 'number' ? { durationMinutes: previous.durationMinutes } : {}),
    ...(previous.location ? { location: previous.location } : {}),
    ...(typeof previous.expectedCount === 'number' ? { expectedCount: previous.expectedCount } : {}),
  };
}

/**
 * A new practice for a slot date (#26: an unplanned mark, the Home reminder,
 * nextSessionDefaults with slots): the slot's date, start, length and place,
 * the rest from the previous practice (#6, e.g. the expected count).
 */
export function sessionForSlot(sessions: readonly TrainingSession[], occurrence: SlotOccurrence): TrainingSession {
  const base = defaultsForDate(sessions, occurrence.date);
  const { location: _l, ...rest } = base;
  const location = occurrence.slot.location ?? base.location;
  return {
    ...rest,
    startTime: occurrence.slot.start,
    durationMinutes: slotMinutes(occurrence.slot) || base.durationMinutes,
    ...(location ? { location } : {}),
  };
}

/** A practice for a date with no slot: the #6 defaults on that date (the calendar's "Suunnittele harjoitustapahtuma"). */
export function sessionForDate(sessions: readonly TrainingSession[], date: string): TrainingSession {
  return defaultsForDate(sessions, date);
}

/** The latest practice before this date that has harjoitteet (cancelled ones left out). */
export function previousPracticeWithDrills(sessions: readonly TrainingSession[], date: string): TrainingSession | null {
  return [...sessions].sort(newestFirst).find((s) => s.status !== 'cancelled' && s.date < date && s.blocks.length > 0) ?? null;
}

/**
 * The harjoitteet copied for a new practice ("käytä viime kerran pohjaa",
 * #26): the same snapshots (title, picture, points, instructions - a
 * harjoite is already a copy, so the library is not touched), each with new
 * ids so the two practices never share a block, a piste or a group.
 */
export function copyBlocks(blocks: readonly TrainingBlock[]): TrainingBlock[] {
  return blocks.map((block): TrainingBlock => {
    const copy = JSON.parse(JSON.stringify(block)) as TrainingBlock;
    if (copy.type === 'activity') return { ...copy, id: newTrainingId('blk') };
    return {
      ...copy,
      id: newTrainingId('blk'),
      drills: copy.drills.map((d) => ({ ...d, id: newTrainingId('st') })),
      groups: copy.groups.map((g) => ({ ...g, id: newTrainingId('grp') })),
    };
  });
}

/**
 * A new practice for a slot date with the previous practice's harjoitteet
 * (#26). Its theme comes along too (the harjoitteet were chosen for it); the
 * time, length and place are the slot's. Null when there is no earlier
 * practice with harjoitteet.
 */
export function sessionFromPrevious(sessions: readonly TrainingSession[], occurrence: SlotOccurrence): TrainingSession | null {
  const previous = previousPracticeWithDrills(sessions, occurrence.date);
  if (!previous) return null;
  const base = sessionForSlot(sessions, occurrence);
  return { ...base, ...(previous.theme ? { theme: previous.theme } : {}), blocks: copyBlocks(previous.blocks) };
}

const sameText = (a: string, b: string) => a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();
const addUnique = (list: string[], value: string | undefined) => {
  const v = value?.trim();
  if (v && !list.some((x) => sameText(x, v))) list.push(v);
};

/**
 * The place chips (#4): the places of the coach's sessions (most recent
 * first), then the venue book (game venues), each once (case ignored).
 */
export function sessionPlaceOptions(sessions: readonly TrainingSession[], venues: readonly string[]): string[] {
  const out: string[] = [];
  for (const s of [...sessions].sort(newestFirst)) addUnique(out, s.location);
  for (const v of venues) addUnique(out, v);
  return out;
}

/**
 * The theme chips (#5): the themes the coach has used (most used first, then
 * the most recent), then the starter set (the drill focus tags, in the
 * coach's language) that is not already there. Each once, case ignored.
 */
export function sessionThemeOptions(sessions: readonly TrainingSession[], starterThemes: readonly string[]): string[] {
  const used = new Map<string, { text: string; count: number; last: string }>();
  for (const s of sessions) {
    const text = s.theme?.trim();
    if (!text) continue;
    const key = text.toLocaleLowerCase();
    const entry = used.get(key);
    if (!entry) used.set(key, { text, count: 1, last: s.date });
    else {
      entry.count += 1;
      if (s.date > entry.last) Object.assign(entry, { text, last: s.date });
    }
  }
  const out = [...used.values()]
    .sort((a, b) => b.count - a.count || (a.last < b.last ? 1 : a.last > b.last ? -1 : 0))
    .map((e) => e.text);
  for (const theme of starterThemes) addUnique(out, theme);
  return out;
}

/** Every drawing in the practice (its harjoitteet and the groups parts' ones), for its sport (practiceSport). */
export const sessionDrawings = (blocks: readonly TrainingBlock[]): (DrillDiagram | null | undefined)[] =>
  blocks.flatMap((b) => (b.type === 'activity' ? [b.diagram] : b.drills.map((d) => d.diagram)));
