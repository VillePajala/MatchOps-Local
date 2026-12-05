/**
 * Building a training session (harjoitus) as pure helpers: a new session, the
 * blocks (osiot) from a drill or as a free block, a stations block (pisteet)
 * with its groups and rotation, the block order (up / down, never drag) and
 * the session list (upcoming / past). Used by SessionEditor and the Training
 * tab. Plan: docs/03-active-plans/training-planner-plan.md, sections 4.1 and 8
 * (A2, A3).
 *
 * A block copies what it uses from a drill (title, diagram, coaching points):
 * a later edit or delete of the drill never changes the session.
 */

import { newTrainingId } from './drillLibrary';
import {
  TRAINING_LIMITS,
  type ActivityBlock,
  type AttendanceEntry,
  type Drill,
  type Station,
  type StationsBlock,
  type TrainingBlock,
  type TrainingSession,
  type WarmupBlock,
} from './types';

/** The minutes a new free block and a new station rotation start with. */
export const DEFAULT_BLOCK_MINUTES = 15;
export const DEFAULT_ROTATION_MINUTES = 8;
/** A new session's planned length. */
export const DEFAULT_SESSION_MINUTES = 75;

/** Station labels: A, B, C, D. */
export const stationLabel = (index: number): string => String.fromCharCode(65 + index);

/** Today as YYYY-MM-DD in the device's own time zone. */
export function localDate(now: Date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** A blank session for a team. Not saved: the editor saves it. */
export function newTrainingSession(
  teamId: string,
  date: string = localDate(),
  now: string = new Date().toISOString(),
): TrainingSession {
  return {
    id: newTrainingId('ts'),
    teamId,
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

/** What a block or station copies from a library drill. */
function drillCopy(drill: Drill) {
  return {
    drillId: drill.id,
    title: drill.name,
    diagram: drill.diagram,
    ...(drill.coachingPoints.length > 0 ? { coachingPoints: [...drill.coachingPoints] } : {}),
  };
}

/** A block from a library drill, with the drill's minutes (or the default). */
export function activityFromDrill(drill: Drill): ActivityBlock {
  return {
    id: newTrainingId('blk'),
    type: 'activity',
    phase: drill.category === 'warmup' ? 'warmup' : drill.category === 'cooldown' ? 'cooldown' : 'main',
    minutes: drill.durationMinutes > 0 ? drill.durationMinutes : DEFAULT_BLOCK_MINUTES,
    ...drillCopy(drill),
  };
}

/** A free block: a title the coach types ("Pelit"), no drill. */
export function freeBlock(title = '', minutes = DEFAULT_BLOCK_MINUTES): ActivityBlock {
  return { id: newTrainingId('blk'), type: 'activity', phase: 'main', minutes, drillId: null, ...(title ? { title } : {}) };
}

const emptyStation = (index: number): Station => ({
  id: newTrainingId('st'),
  label: stationLabel(index),
  drillId: null,
  coachIds: [],
});

/** A stations block with `count` empty stations (2-4), one group per station. */
export function newStationsBlock(count = 3, rotationMinutes = DEFAULT_ROTATION_MINUTES): StationsBlock {
  const n = clampStations(count);
  return {
    id: newTrainingId('blk'),
    type: 'stations',
    phase: 'main',
    stations: Array.from({ length: n }, (_, i) => emptyStation(i)),
    rotationMinutes,
    groupCount: n,
    minutes: n * rotationMinutes,
  };
}

const clampStations = (n: number) =>
  Math.min(TRAINING_LIMITS.STATIONS_MAX, Math.max(TRAINING_LIMITS.STATIONS_MIN, Math.round(n)));

/**
 * Change how many stations a block has (2-4). Stations past the new count are
 * dropped; new ones are empty. The groups follow (one per station): the
 * players of a dropped group join the remaining groups, smallest first.
 */
export function setStationCount(block: StationsBlock, count: number): StationsBlock {
  const n = clampStations(count);
  const stations = block.stations.slice(0, n).map((s, i) => ({ ...s, label: stationLabel(i) }));
  while (stations.length < n) stations.push(emptyStation(stations.length));
  const next: StationsBlock = { ...block, stations, groupCount: n, minutes: n * block.rotationMinutes };
  if (!block.groups) return next;
  const groups = block.groups.slice(0, n).map((g) => [...g]);
  while (groups.length < n) groups.push([]);
  for (const id of block.groups.slice(n).flat()) smallest(groups).push(id);
  return { ...next, groups };
}

/** A stations block with a new rotation length; its minutes follow. */
export function setRotationMinutes(block: StationsBlock, rotationMinutes: number): StationsBlock {
  const m = Math.min(TRAINING_LIMITS.MINUTES_MAX, Math.max(1, Math.round(rotationMinutes)));
  return { ...block, rotationMinutes: m, minutes: Math.min(TRAINING_LIMITS.MINUTES_MAX, block.stations.length * m) };
}

/** Put a drill on a station (a copy), or clear it back to a free station. */
export function setStationDrill(station: Station, drill: Drill | null): Station {
  const { drillId: _id, title: _title, diagram: _diagram, coachingPoints: _points, ...rest } = station;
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

/** The blocks' minutes added up (stations blocks as stations x rotation). */
export function blocksTotalMinutes(blocks: readonly TrainingBlock[]): number {
  return blocks.reduce((sum, b) => sum + (b.type === 'stations' ? b.stations.length * b.rotationMinutes : b.minutes), 0);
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
 * The groups as they are on the day (groups follow attendance, plan Q6): the
 * stored groups without players who are away or no longer on the roster, and
 * anyone attending but not yet in a group added to the smallest group. With
 * no stored groups, the attending players split evenly.
 */
export function effectiveGroups(block: Pick<StationsBlock, 'groups' | 'groupCount'>, attendingIds: readonly string[]): string[][] {
  const count = Math.max(1, block.groupCount);
  if (!block.groups) return splitIntoGroups(attendingIds, count);
  const attending = new Set(attendingIds);
  const groups = Array.from({ length: count }, (_, i) => (block.groups?.[i] ?? []).filter((id) => attending.has(id)));
  const placed = new Set(groups.flat());
  for (const id of attendingIds) if (!placed.has(id)) smallest(groups).push(id);
  return groups;
}

export interface RotationRound {
  /** 0-based round. */
  round: number;
  /** Minutes from the block's start. */
  startMinute: number;
  /** stationOfGroup[g] = the station index group g is at in this round. */
  stationOfGroup: number[];
}

/**
 * The rotation: every group visits every station once. Group g starts at
 * station g and moves one station on (A -> B -> C -> A) each rotation.
 */
export function rotationSchedule(block: Pick<StationsBlock, 'stations' | 'rotationMinutes' | 'groupCount'>): RotationRound[] {
  const stations = block.stations.length;
  if (stations === 0) return [];
  const groups = Math.max(1, block.groupCount);
  return Array.from({ length: stations }, (_, round) => ({
    round,
    startMinute: round * block.rotationMinutes,
    stationOfGroup: Array.from({ length: groups }, (_, g) => (g + round) % stations),
  }));
}

// ---------------------------------------------------------------------------
// The session list
// ---------------------------------------------------------------------------

/**
 * Upcoming (today and later, soonest first) and past (newest first) sessions,
 * optionally of one team only.
 */
export function splitSessions(
  sessions: readonly TrainingSession[],
  today: string,
  teamId?: string | null,
): { upcoming: TrainingSession[]; past: TrainingSession[] } {
  const mine = teamId ? sessions.filter((s) => s.teamId === teamId) : [...sessions];
  const byTime = (a: TrainingSession, b: TrainingSession) =>
    a.date !== b.date ? (a.date < b.date ? -1 : 1) : (a.startTime || '99:99').localeCompare(b.startTime || '99:99');
  return {
    upcoming: mine.filter((s) => s.date >= today).sort(byTime),
    past: mine.filter((s) => s.date < today).sort((a, b) => byTime(b, a)),
  };
}

// ---------------------------------------------------------------------------
// The warm-up block and the next session
// ---------------------------------------------------------------------------

/** The minutes a new warm-up block starts with (the coach changes it in the block). */
export const DEFAULT_WARMUP_MINUTES = 15;

/**
 * A warm-up block from the coach's warm-up plan (plan Q4): a snapshot copy of
 * its sections, so a later edit of the plan never changes a saved session.
 * Empty sections are left out; titles and texts are capped like stored ones.
 */
export function warmupBlockFromPlan(
  sections: readonly { title: string; content: string }[],
  minutes: number = DEFAULT_WARMUP_MINUTES,
): WarmupBlock {
  return {
    id: newTrainingId('blk'),
    type: 'warmup',
    phase: 'warmup',
    minutes: Math.min(TRAINING_LIMITS.MINUTES_MAX, Math.max(0, Math.round(minutes))),
    sections: sections
      .map((s) => ({
        title: (s.title ?? '').trim().slice(0, TRAINING_LIMITS.NAME_MAX),
        content: (s.content ?? '').trim().slice(0, TRAINING_LIMITS.TEXT_MAX),
      }))
      .filter((s) => s.title || s.content)
      .slice(0, TRAINING_LIMITS.LIST_MAX),
  };
}

/** HH:MM -> minutes from midnight, or null. */
const startMinute = (time: string): number | null => {
  const m = /^(\d{2}):(\d{2})$/.exec(time);
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
};

/**
 * The next training session (the "Tällä viikolla" strip and the basic Home):
 * the soonest one today or later, of one team when given, never a cancelled
 * one. A session today stays "next" until its planned end (start + length),
 * so the coach can open its card during the session; one without a time
 * stays for the whole day.
 */
export function nextTrainingSession(
  sessions: readonly TrainingSession[],
  now: Date = new Date(),
  teamId?: string | null,
): TrainingSession | null {
  const today = localDate(now);
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  const { upcoming } = splitSessions(sessions, today, teamId);
  return (
    upcoming.find((s) => {
      if (s.status === 'cancelled') return false;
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
 * The date a new session starts on (#6): the first day from today that is on
 * the coach's rhythm and has no session yet; with no rhythm (or none free in
 * the next eight weeks), the first day from today with no session.
 */
export function nextPracticeDate(sessions: readonly TrainingSession[], today: string = localDate()): string {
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
 * one, else the latest of all. With no earlier session, a blank session.
 * The team: the one asked for, else the previous session's team.
 */
export function nextSessionDefaults(
  sessions: readonly TrainingSession[],
  teamId: string | null,
  today: string = localDate(),
): TrainingSession {
  const date = nextPracticeDate(sessions, today);
  const earlier = sessions.filter((s) => s.status !== 'cancelled').sort(newestFirst);
  const previous = earlier.find((s) => weekday(s.date) === weekday(date)) ?? earlier[0];
  const blank = newTrainingSession(teamId || previous?.teamId || '', date);
  if (!previous) return blank;
  return {
    ...blank,
    startTime: previous.startTime,
    ...(typeof previous.durationMinutes === 'number' ? { durationMinutes: previous.durationMinutes } : {}),
    ...(previous.location ? { location: previous.location } : {}),
  };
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
