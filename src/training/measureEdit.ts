/**
 * "Muokkaa mittausta" (owner 2026-12-18, mock D "the seam editor"): the coach
 * fixes an Aktiivinen aika measurement afterwards by moving its SEAMS - a
 * pause's start or end (and the stand-alone clock's end) - to another clock
 * time. The typical case: "Aloita kierros 3" was pressed late, so the change
 * pause ran on; its end moves a few minutes earlier.
 *
 * The decisions this follows:
 * - Minute precision only (owner): times read hh.mm, −/+ moves 1 min, a typed
 *   time is hh.mm, a drag snaps to whole minutes. A seam the coach has not
 *   touched keeps its recorded value (seconds and all); a moved seam lands on
 *   a whole minute (or on its neighbour, when the limit stops it).
 * - A seam never passes its neighbours: a pause's start stays between the
 *   previous pause's end and its own end; its end between its own start and
 *   the next pause's start (or the measurement's end).
 * - A pause shrunk to 0 is removed; "Palauta" brings it back.
 * - A plan's break block (Juomatauko) is locked: it starts and ends by the plan.
 * - The plan run's start and end are locked (Aloita / the run's end). The
 *   stand-alone clock's end may move EARLIER only (a forgotten Lopeta), never
 *   past the last pause.
 * - A tap on a running stretch adds a forgotten pause there (1 min).
 * - The record keeps the raw measurement once (`original`, migration 087);
 *   "Palauta alkuperäinen mittaus" puts it back.
 *
 * Pure helpers: the editor (MeasureEditor.tsx) holds a MeasureDraft in state.
 */

import {
  activeStats,
  normalizeActiveTimeRecord,
  type ActivePauseKind,
  type ActiveStats,
  type ActiveTimeBlockMark,
  type ActiveTimeClosedPause,
  type ActiveTimeOriginal,
  type ActiveTimeRecord,
} from './activeTime';

export const MINUTE_MS = 60_000;

/** One pause in the editor. */
export interface EditPause {
  /** Stable while the editor is open ('p3' a recorded pause, 'a1' an added one). */
  key: string;
  from: number;
  to: number;
  kind: ActivePauseKind;
  /** Shrunk to 0: drawn dashed, "Palauta" brings `base` back. */
  removed: boolean;
  /** The times when the editor opened (an added pause: as added) - "oli hh.mm" and Palauta. */
  base: { from: number; to: number };
}

export interface MeasureDraft {
  source: ActiveTimeRecord['source'];
  startedAt: number;
  /** The (edited) end. Only the stand-alone clock's end moves. */
  endedAt: number;
  /** The latest the end may be: the end as recorded (the original's, when edited before). */
  endMax: number;
  /** The end when the editor opened ("oli hh.mm"). */
  endBase: number;
  /** In time order (by base start). */
  pauses: EditPause[];
  /** The next added pause's number. */
  added: number;
}

export type Seam = { key: string; edge: 'from' | 'to' } | { edge: 'end' };

export const floorMinute = (ms: number): number => Math.floor(ms / MINUTE_MS) * MINUTE_MS;

/** The plan's break block (Juomatauko): not editable. */
export const isLockedPause = (p: Pick<EditPause, 'kind'>): boolean => p.kind === 'break';

/** Whether the measurement's end may move (the stand-alone clock only). */
export const endEditable = (d: Pick<MeasureDraft, 'source'>): boolean => d.source === 'clock';

// ---------------------------------------------------------------------------
// The pause kinds of older records
// ---------------------------------------------------------------------------

/** The block noted last at or just before `at` (a mark is written a moment after its pause). */
function markAt(blocks: readonly ActiveTimeBlockMark[] | undefined, at: number): ActiveTimeBlockMark | undefined {
  let found: ActiveTimeBlockMark | undefined;
  for (const m of blocks ?? []) if (m.at <= at + 2000) found = m;
  return found;
}

/** The rounds of the rasti set `mark` belongs to (a set's id; an older mark: its name). */
const roundsOf = (blocks: readonly ActiveTimeBlockMark[], mark: ActiveTimeBlockMark) =>
  blocks.filter((m) => m.kind === 'rasti' && (m.section ?? m.name) === (mark.section ?? mark.name));

/**
 * A pause's kind: the stored one, or (a record from before the kinds were
 * stored) read from the block marks: a pause that began with a break block is
 * the break, one that began with a rasti round is the set's start or a change.
 */
export function pauseKindOf(record: Pick<ActiveTimeRecord, 'blocks'>, p: Pick<ActiveTimeClosedPause, 'from' | 'kind'>): ActivePauseKind {
  if (p.kind) return p.kind;
  const mark = markAt(record.blocks, p.from);
  if (!mark || Math.abs(mark.at - p.from) >= 3000) return 'coach';
  if (mark.kind === 'break') return 'break';
  if (mark.kind === 'rasti') return roundsOf(record.blocks ?? [], mark).indexOf(mark) === 0 ? 'rastiStart' : 'rastiChange';
  return 'coach';
}

/** What a pause's row says: its kind, the block it fell in, and a rasti change's number. */
export interface PauseLabel {
  kind: ActivePauseKind;
  /** The stand-alone clock's wait before the first harjoite. */
  wait: boolean;
  /** The block it fell in (a run), e.g. "Juomatauko", "Päätyaluepeli". */
  blockName?: string;
  /** A rasti change: change N (before round N + 1). */
  change?: number;
}

export function pauseLabel(record: Pick<ActiveTimeRecord, 'blocks' | 'startedAt' | 'source'>, p: Pick<EditPause, 'base' | 'kind'>): PauseLabel {
  const mark = markAt(record.blocks, p.base.from);
  const label: PauseLabel = { kind: p.kind, wait: record.source === 'clock' && p.kind === 'coach' && p.base.from === record.startedAt };
  if (mark?.name) label.blockName = mark.name;
  if (p.kind === 'rastiChange' && mark?.kind === 'rasti') {
    const r = roundsOf(record.blocks ?? [], mark).indexOf(mark);
    if (r > 0) label.change = r;
  }
  return label;
}

// ---------------------------------------------------------------------------
// The draft
// ---------------------------------------------------------------------------

function toDraft(record: ActiveTimeRecord, src: { endedAt: number; pauses: readonly ActiveTimeClosedPause[] }): MeasureDraft {
  return {
    source: record.source,
    startedAt: record.startedAt,
    endedAt: src.endedAt,
    endMax: Math.max(record.endedAt, record.original?.endedAt ?? record.endedAt),
    endBase: record.endedAt,
    pauses: src.pauses.map((p, i) => ({
      key: `p${i}`,
      from: p.from,
      to: p.to,
      kind: pauseKindOf(record, p),
      removed: false,
      base: { from: p.from, to: p.to },
    })),
    added: 0,
  };
}

/** The editor opens on the record as it is now (the edited times, when edited before). */
export const draftFromRecord = (record: ActiveTimeRecord): MeasureDraft => toDraft(record, record);

/** "Palauta alkuperäinen mittaus": the raw measurement (the record itself when never edited). */
export function draftFromOriginal(record: ActiveTimeRecord): MeasureDraft {
  const raw = record.original ?? record;
  return { ...toDraft(record, raw), endBase: record.endedAt };
}

/** The pauses that count, in time order. */
export const livePauses = (d: MeasureDraft): EditPause[] => d.pauses.filter((p) => !p.removed).sort((a, b) => a.from - b.from || a.to - b.to);

export function draftStats(d: MeasureDraft): ActiveStats {
  return activeStats({ startedAt: d.startedAt, pauses: livePauses(d) }, d.endedAt);
}

export function seamValue(d: MeasureDraft, seam: Seam): number | null {
  if (seam.edge === 'end') return d.endedAt;
  const p = d.pauses.find((x) => x.key === seam.key);
  return p && !p.removed ? p[seam.edge] : null;
}

/** The value the seam had when the editor opened ("oli hh.mm"). */
export function seamBase(d: MeasureDraft, seam: Seam): number | null {
  if (seam.edge === 'end') return d.endBase;
  const p = d.pauses.find((x) => x.key === seam.key);
  return p ? p.base[seam.edge] : null;
}

/** Where a seam may go: [min, max] (epoch ms). Null for a locked / unknown seam. */
export function seamBounds(d: MeasureDraft, seam: Seam): { min: number; max: number } | null {
  const live = livePauses(d);
  if (seam.edge === 'end') {
    if (!endEditable(d)) return null;
    const lastTo = live.reduce((a, p) => Math.max(a, p.to), d.startedAt);
    // Never past the last pause, and a measurement keeps at least a minute (or what it had).
    const min = Math.min(d.endMax, Math.max(lastTo, Math.min(d.startedAt + MINUTE_MS, d.endedAt)));
    return { min, max: d.endMax };
  }
  const i = live.findIndex((p) => p.key === seam.key);
  if (i < 0 || isLockedPause(live[i])) return null;
  const p = live[i];
  if (seam.edge === 'from') return { min: i > 0 ? live[i - 1].to : d.startedAt, max: p.to };
  return { min: p.from, max: i + 1 < live.length ? live[i + 1].from : d.endedAt };
}

const clampTo = (v: number, b: { min: number; max: number }) => Math.min(b.max, Math.max(b.min, v));

/** The seam set to `ms` (clamped to its limits). A pause shrunk to 0 is removed. */
export function moveSeam(d: MeasureDraft, seam: Seam, ms: number): MeasureDraft {
  const bounds = seamBounds(d, seam);
  if (!bounds) return d;
  const v = clampTo(ms, bounds);
  if (seam.edge === 'end') return v === d.endedAt ? d : { ...d, endedAt: v };
  return {
    ...d,
    pauses: d.pauses.map((p) => {
      if (p.key !== seam.key) return p;
      const next = { ...p, [seam.edge]: v };
      return next.to - next.from <= 0 ? { ...next, removed: true } : next;
    }),
  };
}

/** The result of a typed time: the draft, and whether the limits changed it. */
export interface SetResult {
  draft: MeasureDraft;
  /** The typed time was outside the seam's limits (the hint shows them). */
  clamped: boolean;
}

/** The seam set to `ms`; `clamped` when the limits stopped it. */
export function setSeam(d: MeasureDraft, seam: Seam, ms: number): SetResult {
  const bounds = seamBounds(d, seam);
  if (!bounds) return { draft: d, clamped: false };
  const clamped = ms < bounds.min || ms > bounds.max;
  return { draft: moveSeam(d, seam, ms), clamped };
}

/**
 * −/+ (1 min): the shown minute (hh.mm, the seconds dropped) one minute down
 * or up - 18.33.40 shows 18.33, so − lands on 18.32.00 and + on 18.34.00.
 */
export function stepSeam(d: MeasureDraft, seam: Seam, dir: -1 | 1): MeasureDraft {
  const v = seamValue(d, seam);
  if (v === null) return d;
  return moveSeam(d, seam, floorMinute(v) + dir * MINUTE_MS);
}

/** Whether −/+ can move the seam (the limit not reached). */
export function canStep(d: MeasureDraft, seam: Seam, dir: -1 | 1): boolean {
  const v = seamValue(d, seam);
  const b = seamBounds(d, seam);
  if (v === null || !b) return false;
  return dir < 0 ? v > b.min : v < b.max;
}

/** A typed clock time "18.31" / "18:31" / "1831" -> hours and minutes, or null. */
export function parseClock(text: string): { h: number; m: number } | null {
  const m = /^\s*(\d{1,2})\s*[.:,]?\s*(\d{2})\s*$/.exec(text);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  return h <= 23 && min <= 59 ? { h, m: min } : null;
}

/** hh.mm on the day nearest to `near` (a practice may cross midnight). */
export function clockToMs(h: number, m: number, near: number): number {
  const day = new Date(near);
  day.setHours(h, m, 0, 0);
  const at = day.getTime();
  const DAY = 24 * 60 * MINUTE_MS;
  return [at - DAY, at, at + DAY].reduce((best, x) => (Math.abs(x - near) < Math.abs(best - near) ? x : best));
}

/** hh.mm (local time, the seconds dropped). */
export function clockText(ms: number, sep = '.'): string {
  const d = new Date(ms);
  return `${String(d.getHours()).padStart(2, '0')}${sep}${String(d.getMinutes()).padStart(2, '0')}`;
}

/**
 * "Lisää tauko tähän": a 1 min pause at the tapped minute of a running
 * stretch (shorter when the next pause or the end comes first). Null when
 * `at` is not on a running stretch.
 */
export function addPauseAt(d: MeasureDraft, at: number): MeasureDraft | null {
  const live = livePauses(d);
  if (at < d.startedAt || at >= d.endedAt || live.some((p) => at >= p.from && at < p.to)) return null;
  const prevTo = live.filter((p) => p.to <= at).reduce((a, p) => Math.max(a, p.to), d.startedAt);
  const from = Math.max(floorMinute(at), prevTo);
  const nextFrom = live.filter((p) => p.from > at).reduce((a, p) => Math.min(a, p.from), d.endedAt);
  const to = Math.min(from + MINUTE_MS, nextFrom, d.endedAt);
  if (to <= from) return null;
  const n = d.added + 1;
  const pause: EditPause = { key: `a${n}`, from, to, kind: 'added', removed: false, base: { from, to } };
  return { ...d, added: n, pauses: [...d.pauses, pause].sort((a, b) => a.base.from - b.base.from) };
}

/** The pause where `addPauseAt` would put it (the bar shows "Lisää tauko tähän, klo hh.mm"). */
export function addPauseFrom(d: MeasureDraft, at: number): number | null {
  const next = addPauseAt(d, at);
  return next ? next.pauses.find((p) => p.key === `a${next.added}`)!.from : null;
}

/**
 * "Palauta": a removed pause back at its first times, inside the gap its
 * neighbours left. Null when they have filled the gap since.
 */
export function restorePause(d: MeasureDraft, key: string): MeasureDraft | null {
  const p = d.pauses.find((x) => x.key === key);
  if (!p || !p.removed) return null;
  const live = livePauses(d);
  const prevTo = live.filter((x) => x.from < p.base.from).reduce((a, x) => Math.max(a, x.to), d.startedAt);
  const nextFrom = live.filter((x) => x.from >= p.base.from).reduce((a, x) => Math.min(a, x.from), d.endedAt);
  const from = Math.max(p.base.from, prevTo);
  const to = Math.min(p.base.to, nextFrom, d.endedAt);
  if (to <= from) return null;
  return { ...d, pauses: d.pauses.map((x) => (x.key === key ? { ...x, from, to, removed: false } : x)) };
}

// ---------------------------------------------------------------------------
// Saving
// ---------------------------------------------------------------------------

const samePauses = (a: readonly { from: number; to: number }[], b: readonly { from: number; to: number }[]) =>
  a.length === b.length && a.every((p, i) => p.from === b[i].from && p.to === b[i].to);

/**
 * The record after the edit (normalized like a stored one): the edited
 * pauses and end, and the raw measurement in `original` - kept from the
 * first edit, never rewritten. An edit that lands back on the raw
 * measurement clears it ("Palauta alkuperäinen mittaus" + Tallenna).
 */
export function recordFromDraft(record: ActiveTimeRecord, d: MeasureDraft, nowIso: string = new Date().toISOString()): ActiveTimeRecord {
  const raw: ActiveTimeOriginal = record.original ?? { startedAt: record.startedAt, endedAt: record.endedAt, pauses: record.pauses };
  const pauses: ActiveTimeClosedPause[] = livePauses(d).map((p) => ({ from: p.from, to: p.to, kind: p.kind }));
  const { original: _o, measureEditedAt: _e, ...plain } = record;
  const candidate = normalizeActiveTimeRecord({ ...plain, endedAt: d.endedAt, pauses });
  // A back-to-raw edit: no longer edited (the raw pauses as they were, kinds and all).
  if (candidate && candidate.endedAt === raw.endedAt && samePauses(candidate.pauses, raw.pauses)) {
    return normalizeActiveTimeRecord({ ...plain, endedAt: raw.endedAt, pauses: raw.pauses }) ?? record;
  }
  return normalizeActiveTimeRecord({ ...plain, endedAt: d.endedAt, pauses, original: raw, measureEditedAt: nowIso }) ?? record;
}

/** Whether saving the draft would change the record. */
export function draftChanged(record: ActiveTimeRecord, d: MeasureDraft): boolean {
  const next = recordFromDraft(record, d, record.measureEditedAt);
  return next.endedAt !== record.endedAt || !samePauses(next.pauses, record.pauses) || !!next.original !== !!record.original;
}

/** The raw measurement's percentage ("Alkuperäinen mittaus N %"), or null when not edited. */
export function originalPct(record: Pick<ActiveTimeRecord, 'original'>): number | null {
  return record.original ? (activeStats(record.original, record.original.endedAt).pct ?? 0) : null;
}
