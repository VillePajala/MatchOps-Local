/**
 * Training planner (Harjoitukset): the data model.
 *
 * Plan: docs/03-active-plans/training-planner-plan.md, section 4.1. Two stored
 * records, both whole documents (one record = one atomic save):
 * - `Drill` (harjoite): the coach's own drill library.
 * - `TrainingSession` (harjoitus): a dated session for a team, with its blocks
 *   (osiot) and attendance inside it.
 *
 * A session keeps COPIES of what it uses (drill title, diagram, coaching points,
 * the warm-up sections): an edited or deleted drill never changes a past session.
 *
 * Everything read from storage or the cloud goes through `normalizeDrill` /
 * `normalizeTrainingSession`, which drop what is malformed instead of throwing,
 * so one damaged record never hides the rest of the library.
 */

import { ValidationError } from '@/interfaces/DataStoreErrors';
import type { GameType } from '@/types/game';

// ---------------------------------------------------------------------------
// Drills
// ---------------------------------------------------------------------------

export const DRILL_CATEGORIES = [
  'warmup',
  'technical',
  'tactical',
  'physical',
  'small_sided_game',
  'rondo',
  'set_piece',
  'goalkeeping',
  'cooldown',
  'other',
] as const;
export type DrillCategory = (typeof DRILL_CATEGORIES)[number];

export interface DrillEquipment {
  /** Free text the coach types ("kartiot", "liivit"); never translated. */
  type: string;
  quantity: number;
  color?: string;
}

/**
 * The fixed focus tags (painopisteet; owner 2026-12-04), stored as these ids and
 * translated in the UI (`training.focus.<id>`). A drill's `focusTags` holds these
 * ids and the coach's own free-text tags in one list; anything not in this list
 * is an own tag and is shown as typed.
 */
export const DRILL_FOCUS_TAGS = [
  'warmup',
  'passing',
  'dribbling',
  'shooting',
  'defending',
  'attacking',
  'transitions',
  'goalkeeping',
  'small_sided',
  'physical',
] as const;
export type DrillFocusTag = (typeof DRILL_FOCUS_TAGS)[number];
export const isFixedFocusTag = (tag: string): tag is DrillFocusTag =>
  (DRILL_FOCUS_TAGS as readonly string[]).includes(tag);

/** Where a drill comes from. Starter drills ship with the app and are never stored per user. */
export type DrillSource = 'own' | 'starter' | `club:${string}`;

/**
 * One still frame on the Pelikirja pitch (src/playbook/types.ts): x 0..68 across,
 * y 0..100 along it. Versioned so Phase 2 can add text labels, multi-point
 * arrows and more zone kinds without a data migration.
 */
export const DRILL_DIAGRAM_VERSION = 1;
export const DRILL_DIAGRAM_AREAS = ['full', 'half', 'quarter', 'grid'] as const;
export type DrillDiagramArea = (typeof DRILL_DIAGRAM_AREAS)[number];

export interface DrillDiagramPlayer {
  id: string;
  x: number;
  y: number;
  /** A / B = the two teams of the drill, N = neutral (joker). */
  side: 'A' | 'B' | 'N';
  label?: string;
}

export const DRILL_OBJECT_TYPES = ['cone', 'goal_small', 'ball'] as const;
export interface DrillDiagramObject {
  type: (typeof DRILL_OBJECT_TYPES)[number];
  x: number;
  y: number;
  color?: string;
}

/** The MVP subset of the Pelikirja arrow kinds (pass / run / dribble). */
export const DRILL_ARROW_KINDS = ['pass', 'run', 'drib'] as const;
export interface DrillDiagramArrow {
  kind: (typeof DRILL_ARROW_KINDS)[number];
  from: [number, number];
  to: [number, number];
}

/** Rectangles only in the MVP. */
export interface DrillDiagramZone {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface DrillDiagram {
  v: typeof DRILL_DIAGRAM_VERSION;
  area: DrillDiagramArea;
  players: DrillDiagramPlayer[];
  objects: DrillDiagramObject[];
  arrows: DrillDiagramArrow[];
  zones: DrillDiagramZone[];
}

export interface Drill {
  id: string;
  name: string;
  category: DrillCategory;
  durationMinutes: number;
  description: string;
  coachingPoints: string[];
  equipment: DrillEquipment[];
  diagram: DrillDiagram | null;
  gameType: GameType;
  isFavorite: boolean;
  source: DrillSource;
  /** Set on starter drills (a filter); absent on the coach's own. */
  ageGroups?: string[];
  /** How many players the drill suits (1-99, min <= max); either end may be open. Migration 073. */
  playersMin?: number;
  playersMax?: number;
  /** Fixed focus tag ids (DRILL_FOCUS_TAGS) and own tags; absent when none. Migration 073. */
  focusTags?: string[];
  createdAt: string;
  updatedAt: string;
}

// ---------------------------------------------------------------------------
// Training sessions
// ---------------------------------------------------------------------------

export const TRAINING_SESSION_STATUSES = ['planned', 'done', 'cancelled'] as const;
export type TrainingSessionStatus = (typeof TRAINING_SESSION_STATUSES)[number];

/** Exactly these four (plan Q6): no health status, no free text per child. */
export const ATTENDANCE_STATUSES = ['present', 'absent', 'late', 'excused'] as const;
export type AttendanceStatus = (typeof ATTENDANCE_STATUSES)[number];

export interface AttendanceEntry {
  playerId: string;
  status: AttendanceStatus;
}

export const TRAINING_BLOCK_PHASES = ['warmup', 'main', 'cooldown', 'break'] as const;
export type TrainingBlockPhase = (typeof TRAINING_BLOCK_PHASES)[number];

interface TrainingBlockBase {
  id: string;
  phase: TrainingBlockPhase;
  /** The block's length. A stations block keeps it equal to stations x rotation minutes. */
  minutes: number;
  focus?: string;
}

/** What a session copies from a drill when the drill is added (a snapshot). */
interface DrillCopy {
  /** The library drill it came from; null for a free block / station. */
  drillId: string | null;
  /** The drill's name at the time it was added, or the free block's title. */
  title?: string;
  diagram?: DrillDiagram | null;
  coachingPoints?: string[];
}

export interface ActivityBlock extends TrainingBlockBase, DrillCopy {
  type: 'activity';
}

export interface Station extends DrillCopy {
  id: string;
  label: string;
  /** Personnel ids: none, one or more coaches (owner 2026-12-04). */
  coachIds: string[];
  focus?: string;
}

export interface StationsBlock extends TrainingBlockBase {
  type: 'stations';
  stations: Station[];
  rotationMinutes: number;
  /** Number of groups; equals the number of stations by default. */
  groupCount: number;
  /**
   * The players of each group (player ids; group i starts at station i and
   * moves one station on per rotation). Absent when the coach has not split
   * the team yet. Groups follow attendance: who is absent is left out when the
   * groups are shown (plan Q6). Kept inside the block JSON (no column).
   */
  groups?: string[][];
}

/** The coach's warm-up plan, copied into the session (plan Q4). */
export interface WarmupBlock extends TrainingBlockBase {
  type: 'warmup';
  sections: { title: string; content: string }[];
}

export type TrainingBlock = ActivityBlock | StationsBlock | WarmupBlock;

export interface TrainingSession {
  id: string;
  /** Required: a session is always for a team. */
  teamId: string;
  seasonId?: string;
  /** YYYY-MM-DD (local date). */
  date: string;
  /** HH:MM, '' when not set. */
  startTime: string;
  /** Only when the coach overrides the blocks' total; see sessionDurationMinutes. */
  durationMinutes?: number;
  location?: string;
  theme?: string;
  /** Personnel ids. */
  coachIds: string[];
  status: TrainingSessionStatus;
  blocks: TrainingBlock[];
  attendance: AttendanceEntry[];
  /** "Mitä seuraavaksi" - one short note per session. */
  nextNote?: string;
  /** Reserved for Phase 5 (a session that prepares a game). */
  linkedGameId?: string;
  createdAt: string;
  updatedAt: string;
}

/** Date range for getTrainingSessions, both ends inclusive (YYYY-MM-DD). */
export interface TrainingSessionRange {
  from?: string;
  to?: string;
}

// ---------------------------------------------------------------------------
// Limits (mirrored by the CHECKs in migration 071)
// ---------------------------------------------------------------------------

export const TRAINING_LIMITS = {
  NAME_MAX: 200,
  TEXT_MAX: 4000,
  SHORT_TEXT_MAX: 500,
  MINUTES_MAX: 600,
  LIST_MAX: 50,
  BLOCKS_MAX: 30,
  STATIONS_MIN: 2,
  STATIONS_MAX: 4,
  ATTENDANCE_MAX: 100,
  DIAGRAM_ITEMS_MAX: 60,
  /** Focus tags per drill, and one own tag's length (073). */
  TAGS_MAX: 20,
  TAG_MAX: 40,
  PLAYERS_MAX: 99,
} as const;

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

/** The session's length: the coach's override, else the sum of its blocks. */
export function sessionDurationMinutes(session: Pick<TrainingSession, 'durationMinutes' | 'blocks'>): number {
  if (typeof session.durationMinutes === 'number') return session.durationMinutes;
  return session.blocks.reduce((sum, block) => sum + block.minutes, 0);
}

/** A sessions block lasts stations x rotation minutes. */
export function stationsBlockMinutes(block: Pick<StationsBlock, 'stations' | 'rotationMinutes'>): number {
  return block.stations.length * block.rotationMinutes;
}

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

export const isTrainingDate = (value: unknown): value is string =>
  typeof value === 'string' && DATE_RE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00Z`));

// ---------------------------------------------------------------------------
// Normalizers (storage / cloud -> app). Tolerant: drop what is malformed.
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;

const isObject = (value: unknown): value is Raw =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const str = (value: unknown, max: number): string | undefined => {
  if (typeof value !== 'string') return undefined;
  const trimmed = value.trim();
  return trimmed ? trimmed.slice(0, max) : undefined;
};

const minutes = (value: unknown): number | undefined => {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined;
  return Math.min(TRAINING_LIMITS.MINUTES_MAX, Math.max(0, Math.round(value)));
};

const coord = (value: unknown, max: number): number | undefined =>
  typeof value === 'number' && Number.isFinite(value) ? Math.min(max, Math.max(0, value)) : undefined;

const oneOf = <T extends string>(allowed: readonly T[], value: unknown): T | undefined =>
  typeof value === 'string' && (allowed as readonly string[]).includes(value) ? (value as T) : undefined;

const stringList = (value: unknown, max: number = TRAINING_LIMITS.LIST_MAX): string[] =>
  Array.isArray(value)
    ? value
        .map((item) => str(item, TRAINING_LIMITS.SHORT_TEXT_MAX))
        .filter((item): item is string => item !== undefined)
        .slice(0, max)
    : [];

const idList = (value: unknown): string[] => [...new Set(stringList(value))];

const point = (value: unknown): [number, number] | undefined => {
  if (!Array.isArray(value) || value.length !== 2) return undefined;
  const x = coord(value[0], 68);
  const y = coord(value[1], 100);
  return x === undefined || y === undefined ? undefined : [x, y];
};

const optional = <K extends string, V>(key: K, value: V | undefined): Partial<Record<K, V>> =>
  value === undefined ? {} : ({ [key]: value } as Record<K, V>);

export function normalizeDrillDiagram(raw: unknown): DrillDiagram | null {
  if (!isObject(raw) || raw.v !== DRILL_DIAGRAM_VERSION) return null;
  const cap = TRAINING_LIMITS.DIAGRAM_ITEMS_MAX;
  const list = (value: unknown): unknown[] => (Array.isArray(value) ? value.slice(0, cap) : []);

  const players: DrillDiagramPlayer[] = [];
  for (const p of list(raw.players)) {
    if (!isObject(p)) continue;
    const id = str(p.id, 64);
    const x = coord(p.x, 68);
    const y = coord(p.y, 100);
    const side = oneOf(['A', 'B', 'N'] as const, p.side);
    if (!id || x === undefined || y === undefined || !side) continue;
    players.push({ id, x, y, side, ...optional('label', str(p.label, 3)) });
  }
  const objects: DrillDiagramObject[] = [];
  for (const o of list(raw.objects)) {
    if (!isObject(o)) continue;
    const type = oneOf(DRILL_OBJECT_TYPES, o.type);
    const x = coord(o.x, 68);
    const y = coord(o.y, 100);
    if (!type || x === undefined || y === undefined) continue;
    objects.push({ type, x, y, ...optional('color', str(o.color, 32)) });
  }
  const arrows: DrillDiagramArrow[] = [];
  for (const a of list(raw.arrows)) {
    if (!isObject(a)) continue;
    const kind = oneOf(DRILL_ARROW_KINDS, a.kind);
    const from = point(a.from);
    const to = point(a.to);
    if (!kind || !from || !to) continue;
    arrows.push({ kind, from, to });
  }
  const zones: DrillDiagramZone[] = [];
  for (const z of list(raw.zones)) {
    if (!isObject(z) || z.kind !== 'rect') continue;
    const x = coord(z.x, 68);
    const y = coord(z.y, 100);
    const w = coord(z.w, 68);
    const h = coord(z.h, 100);
    if (x === undefined || y === undefined || !w || !h) continue;
    zones.push({ kind: 'rect', x, y, w, h });
  }
  return {
    v: DRILL_DIAGRAM_VERSION,
    area: oneOf(DRILL_DIAGRAM_AREAS, raw.area) ?? 'full',
    players,
    objects,
    arrows,
    zones,
  };
}

function normalizeEquipment(raw: unknown): DrillEquipment[] {
  if (!Array.isArray(raw)) return [];
  const out: DrillEquipment[] = [];
  for (const item of raw.slice(0, TRAINING_LIMITS.LIST_MAX)) {
    if (!isObject(item)) continue;
    const type = str(item.type, TRAINING_LIMITS.SHORT_TEXT_MAX);
    if (!type) continue;
    const quantity = typeof item.quantity === 'number' && Number.isFinite(item.quantity)
      ? Math.min(999, Math.max(0, Math.round(item.quantity)))
      : 1;
    out.push({ type, quantity, ...optional('color', str(item.color, 32)) });
  }
  return out;
}

/** A player count end: an integer 1..99, else nothing. */
const playerCount = (value: unknown): number | undefined =>
  typeof value === 'number' && Number.isFinite(value)
    ? Math.min(TRAINING_LIMITS.PLAYERS_MAX, Math.max(1, Math.round(value)))
    : undefined;

/** min..max with the ends in order (swapped when reversed); open ends stay open. */
export function normalizePlayerRange(min: unknown, max: unknown): { playersMin?: number; playersMax?: number } {
  let lo = playerCount(min);
  let hi = playerCount(max);
  if (lo !== undefined && hi !== undefined && lo > hi) [lo, hi] = [hi, lo];
  return { ...optional('playersMin', lo), ...optional('playersMax', hi) };
}

/** Tags trimmed, own tags capped in length, duplicates (case-insensitive) dropped, at most TAGS_MAX. */
export function normalizeFocusTags(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of raw) {
    const tag = str(item, TRAINING_LIMITS.TAG_MAX);
    if (!tag) continue;
    const key = tag.toLocaleLowerCase('fi');
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(tag);
    if (out.length >= TRAINING_LIMITS.TAGS_MAX) break;
  }
  return out;
}

function normalizeSource(raw: unknown): DrillSource {
  if (raw === 'own' || raw === 'starter') return raw;
  if (typeof raw === 'string' && /^club:[^\s]{1,128}$/.test(raw)) return raw as DrillSource;
  return 'own';
}

const EPOCH = '1970-01-01T00:00:00.000Z';
const timestamp = (value: unknown): string =>
  typeof value === 'string' && !Number.isNaN(Date.parse(value)) ? value : EPOCH;

/** A stored drill, or null when it has no id or name. */
export function normalizeDrill(raw: unknown): Drill | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id, 200);
  const name = str(raw.name, TRAINING_LIMITS.NAME_MAX);
  if (!id || !name) return null;
  const ageGroups = stringList(raw.ageGroups, 20);
  const focusTags = normalizeFocusTags(raw.focusTags);
  return {
    id,
    name,
    category: oneOf(DRILL_CATEGORIES, raw.category) ?? 'other',
    durationMinutes: minutes(raw.durationMinutes) ?? 0,
    description: str(raw.description, TRAINING_LIMITS.TEXT_MAX) ?? '',
    coachingPoints: stringList(raw.coachingPoints),
    equipment: normalizeEquipment(raw.equipment),
    diagram: normalizeDrillDiagram(raw.diagram),
    gameType: raw.gameType === 'futsal' ? 'futsal' : 'soccer',
    isFavorite: raw.isFavorite === true,
    source: normalizeSource(raw.source),
    ...(ageGroups.length > 0 ? { ageGroups } : {}),
    ...normalizePlayerRange(raw.playersMin, raw.playersMax),
    ...(focusTags.length > 0 ? { focusTags } : {}),
    createdAt: timestamp(raw.createdAt),
    updatedAt: timestamp(raw.updatedAt),
  };
}

function normalizeDrillCopy(raw: Raw): DrillCopy {
  const coachingPoints = stringList(raw.coachingPoints);
  return {
    drillId: str(raw.drillId, 200) ?? null,
    ...optional('title', str(raw.title, TRAINING_LIMITS.NAME_MAX)),
    ...(raw.diagram !== undefined ? { diagram: normalizeDrillDiagram(raw.diagram) } : {}),
    ...(coachingPoints.length > 0 ? { coachingPoints } : {}),
  };
}

/**
 * A station's coaches: none, one or more (owner 2026-12-04). Older data may
 * hold a single coach (`coachId`, or `coachIds` as a plain string); it is
 * read as a one-item list.
 */
function stationCoachIds(raw: Raw): string[] {
  const list = typeof raw.coachIds === 'string' ? [raw.coachIds] : Array.isArray(raw.coachIds) ? raw.coachIds : [];
  return idList(typeof raw.coachId === 'string' ? [raw.coachId, ...list] : list);
}

/** Station groups: at most groupCount lists of player ids, each id in one group only. */
function normalizeGroups(raw: unknown, groupCount: number): string[][] | undefined {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set<string>();
  const groups: string[][] = [];
  for (const group of raw.slice(0, groupCount)) {
    const ids: string[] = [];
    for (const item of Array.isArray(group) ? group : []) {
      const id = str(item, 200);
      if (!id || seen.has(id) || seen.size >= TRAINING_LIMITS.ATTENDANCE_MAX) continue;
      seen.add(id);
      ids.push(id);
    }
    groups.push(ids);
  }
  while (groups.length < groupCount) groups.push([]);
  return groups;
}

function normalizeBlock(raw: unknown): TrainingBlock | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id, 200);
  if (!id) return null;
  const base: TrainingBlockBase = {
    id,
    phase: oneOf(TRAINING_BLOCK_PHASES, raw.phase) ?? 'main',
    minutes: minutes(raw.minutes) ?? 0,
    ...optional('focus', str(raw.focus, TRAINING_LIMITS.SHORT_TEXT_MAX)),
  };
  switch (raw.type) {
    case 'activity':
      return { ...base, type: 'activity', ...normalizeDrillCopy(raw) };
    case 'stations': {
      const stations: Station[] = [];
      for (const s of Array.isArray(raw.stations) ? raw.stations.slice(0, TRAINING_LIMITS.STATIONS_MAX) : []) {
        if (!isObject(s)) continue;
        const stationId = str(s.id, 200);
        if (!stationId) continue;
        stations.push({
          id: stationId,
          label: str(s.label, 64) ?? '',
          coachIds: stationCoachIds(s),
          ...optional('focus', str(s.focus, TRAINING_LIMITS.SHORT_TEXT_MAX)),
          ...normalizeDrillCopy(s),
        });
      }
      const rotationMinutes = minutes(raw.rotationMinutes) ?? 0;
      const groupCount = typeof raw.groupCount === 'number' && Number.isInteger(raw.groupCount) && raw.groupCount > 0
        ? Math.min(raw.groupCount, TRAINING_LIMITS.STATIONS_MAX)
        : Math.max(stations.length, 1);
      const groups = normalizeGroups(raw.groups, groupCount);
      return {
        ...base,
        minutes: stations.length * rotationMinutes,
        type: 'stations',
        stations,
        rotationMinutes,
        groupCount,
        ...(groups ? { groups } : {}),
      };
    }
    case 'warmup': {
      const sections: WarmupBlock['sections'] = [];
      for (const s of Array.isArray(raw.sections) ? raw.sections.slice(0, TRAINING_LIMITS.LIST_MAX) : []) {
        if (!isObject(s)) continue;
        const title = typeof s.title === 'string' ? s.title.slice(0, TRAINING_LIMITS.NAME_MAX) : '';
        const content = typeof s.content === 'string' ? s.content.slice(0, TRAINING_LIMITS.TEXT_MAX) : '';
        if (title || content) sections.push({ title, content });
      }
      return { ...base, type: 'warmup', sections };
    }
    default:
      return null;
  }
}

function normalizeAttendance(raw: unknown): AttendanceEntry[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const out: AttendanceEntry[] = [];
  for (const entry of raw.slice(0, TRAINING_LIMITS.ATTENDANCE_MAX)) {
    if (!isObject(entry)) continue;
    const playerId = str(entry.playerId, 200);
    const status = oneOf(ATTENDANCE_STATUSES, entry.status);
    if (!playerId || !status || seen.has(playerId)) continue;
    seen.add(playerId);
    out.push({ playerId, status });
  }
  return out;
}

/** A stored session, or null when it has no id, team or valid date. */
export function normalizeTrainingSession(raw: unknown): TrainingSession | null {
  if (!isObject(raw)) return null;
  const id = str(raw.id, 200);
  const teamId = str(raw.teamId, 200);
  if (!id || !teamId || !isTrainingDate(raw.date)) return null;
  const blocks = (Array.isArray(raw.blocks) ? raw.blocks.slice(0, TRAINING_LIMITS.BLOCKS_MAX) : [])
    .map(normalizeBlock)
    .filter((block): block is TrainingBlock => block !== null);
  return {
    id,
    teamId,
    ...optional('seasonId', str(raw.seasonId, 200)),
    date: raw.date,
    startTime: typeof raw.startTime === 'string' && TIME_RE.test(raw.startTime) ? raw.startTime : '',
    ...optional('durationMinutes', minutes(raw.durationMinutes)),
    ...optional('location', str(raw.location, TRAINING_LIMITS.SHORT_TEXT_MAX)),
    ...optional('theme', str(raw.theme, TRAINING_LIMITS.SHORT_TEXT_MAX)),
    coachIds: idList(raw.coachIds),
    status: oneOf(TRAINING_SESSION_STATUSES, raw.status) ?? 'planned',
    blocks,
    attendance: normalizeAttendance(raw.attendance),
    ...optional('nextNote', str(raw.nextNote, TRAINING_LIMITS.TEXT_MAX)),
    ...optional('linkedGameId', str(raw.linkedGameId, 200)),
    createdAt: timestamp(raw.createdAt),
    updatedAt: timestamp(raw.updatedAt),
  };
}

// ---------------------------------------------------------------------------
// Validation on save (both stores): a clear error instead of a silent drop.
// ---------------------------------------------------------------------------

export function validateDrillForSave(drill: Drill): void {
  if (!drill.id?.trim()) throw new ValidationError('Drill id is required', 'id', drill.id);
  const name = drill.name?.trim();
  if (!name) throw new ValidationError('Drill name cannot be empty', 'name', drill.name);
  if (name.length > TRAINING_LIMITS.NAME_MAX) {
    throw new ValidationError(`Drill name cannot exceed ${TRAINING_LIMITS.NAME_MAX} characters`, 'name', drill.name);
  }
  if (drill.source === 'starter') {
    // Starter drills ship with the app; "Kopioi omaksi" saves an OWN copy.
    throw new ValidationError('Starter drills are read-only', 'source', drill.source);
  }
}

export function validateTrainingSessionForSave(session: TrainingSession): void {
  if (!session.id?.trim()) throw new ValidationError('Training session id is required', 'id', session.id);
  if (!session.teamId?.trim()) throw new ValidationError('Training session needs a team', 'teamId', session.teamId);
  if (!isTrainingDate(session.date)) throw new ValidationError('Training session date must be YYYY-MM-DD', 'date', session.date);
  if ((session.blocks?.length ?? 0) > TRAINING_LIMITS.BLOCKS_MAX) {
    throw new ValidationError(`A training session can have at most ${TRAINING_LIMITS.BLOCKS_MAX} blocks`, 'blocks');
  }
}

/** Whether a session's date falls inside the range (both ends inclusive). */
export function isInTrainingRange(date: string, range?: TrainingSessionRange): boolean {
  if (!range) return true;
  if (range.from && date < range.from) return false;
  if (range.to && date > range.to) return false;
  return true;
}

/** Sessions in calendar order: date, then start time ('' last within a day). */
export function compareTrainingSessions(a: TrainingSession, b: TrainingSession): number {
  if (a.date !== b.date) return a.date < b.date ? -1 : 1;
  const at = a.startTime || '99:99';
  const bt = b.startTime || '99:99';
  return at === bt ? a.id.localeCompare(b.id) : at < bt ? -1 : 1;
}

// ---------------------------------------------------------------------------
// Cascades (plan section 4.2): a deleted player / personnel member leaves the
// sessions that mention them. Deleting a team keeps its sessions ("no team").
// ---------------------------------------------------------------------------

/**
 * The session without a deleted player: out of the attendance (children's
 * personal data) and out of every station group. Null when the player is not
 * in it, so callers write only what changed.
 */
export function sessionWithoutPlayer(session: TrainingSession, playerId: string): TrainingSession | null {
  let changed = false;
  const attendance = session.attendance.filter((a) => a.playerId !== playerId);
  if (attendance.length !== session.attendance.length) changed = true;
  const blocks = session.blocks.map((block) => {
    if (block.type !== 'stations' || !block.groups?.some((g) => g.includes(playerId))) return block;
    changed = true;
    return { ...block, groups: block.groups.map((g) => g.filter((id) => id !== playerId)) };
  });
  return changed ? { ...session, attendance, blocks } : null;
}

/**
 * The session without a deleted personnel member: out of the session's coaches
 * and every station's coaches. Null when they are not in it.
 */
export function sessionWithoutCoach(session: TrainingSession, personnelId: string): TrainingSession | null {
  let changed = false;
  const coachIds = session.coachIds.filter((id) => id !== personnelId);
  if (coachIds.length !== session.coachIds.length) changed = true;
  const blocks = session.blocks.map((block) => {
    if (block.type !== 'stations' || !block.stations.some((s) => s.coachIds.includes(personnelId))) return block;
    changed = true;
    return {
      ...block,
      stations: block.stations.map((s) => ({ ...s, coachIds: s.coachIds.filter((id) => id !== personnelId) })),
    };
  });
  return changed ? { ...session, coachIds, blocks } : null;
}
