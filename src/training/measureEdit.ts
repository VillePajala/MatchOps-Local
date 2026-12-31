/**
 * "Muokkaa mittausta" (owner 2026-12-18, mock D "the seam editor"): the coach
 * fixes an Aktiivinen aika measurement afterwards by moving its SEAMS - a
 * pause's start or end (and the stand-alone clock's end) - to another clock
 * time. The typical case: "Aloita kierros 3" was pressed late, so the change
 * pause ran on; its end moves a few minutes earlier.
 *
 * The decisions this follows:
 * - Seconds, nothing finer (owner, corrected 2026-12-18): times read
 *   hh.mm.ss, durations m:ss; −/+ moves 30 s from the current value, a typed
 *   time is hh.mm or hh.mm.ss, a drag snaps to 30 s. A seam the coach has not
 *   touched keeps its recorded value (milliseconds and all); a moved seam is
 *   stored in whole seconds (or lands on its neighbour, when the limit stops it).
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
/** −/+ and the drag's snap. */
export const STEP_MS = 30_000;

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
/** A moved seam is stored in whole seconds. */
export const roundSecond = (ms: number): number => Math.round(ms / 1000) * 1000;
/** The drag's snap (wall clock :00 / :30). */
export const snapStep = (ms: number): number => Math.round(ms / STEP_MS) * STEP_MS;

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

/** What a pause's row says: its kind (a plan break stays a plan block) and the block it fell in. */
export interface PauseLabel {
  kind: ActivePauseKind;
  /** The block it fell in (a run), e.g. "Juomatauko", "Päätyaluepeli". */
  blockName?: string;
  /** The block is a rasti round: its name is the set's ("Rastit 1 · 3 × 8 min"). */
  rasti?: boolean;
}

export function pauseLabel(record: Pick<ActiveTimeRecord, 'blocks'>, p: Pick<EditPause, 'base' | 'kind'>): PauseLabel {
  const mark = markAt(record.blocks, p.base.from);
  const label: PauseLabel = { kind: p.kind };
  if (mark?.name) label.blockName = mark.name;
  if (mark?.kind === 'rasti') label.rasti = true;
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

/** The seam set to `ms` (whole seconds, clamped to its limits). A pause shrunk to 0 is removed. */
export function moveSeam(d: MeasureDraft, seam: Seam, ms: number): MeasureDraft {
  const bounds = seamBounds(d, seam);
  if (!bounds) return d;
  const v = clampTo(roundSecond(ms), bounds);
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

/**
 * Where a TYPED value may put the seam: like seamBounds, but a pause keeps at
 * least a second - typing never removes a pause (a typo like 8.31 or 17.00
 * would otherwise delete it silently; −/+ and a drag still can, with Palauta).
 */
export function typedBounds(d: MeasureDraft, seam: Seam): { min: number; max: number } | null {
  const b = seamBounds(d, seam);
  if (!b || seam.edge === 'end') return b;
  return seam.edge === 'to' ? { min: Math.min(b.max, b.min + 1000), max: b.max } : { min: b.min, max: Math.max(b.min, b.max - 1000) };
}

/** The seam set to a typed `ms`, clamped to typedBounds (never removes a pause); `clamped` when the limits stopped it. */
export function setSeam(d: MeasureDraft, seam: Seam, ms: number): SetResult {
  const bounds = typedBounds(d, seam);
  if (!bounds) return { draft: d, clamped: false };
  const v = roundSecond(ms);
  const clamped = v < bounds.min || v > bounds.max;
  return { draft: moveSeam(d, seam, clampTo(v, bounds)), clamped };
}

/**
 * The lengths a typed length may give (the hint "Tauon pituus voi olla
 * 0:01–4:10"): the selected seam moves, the other end stays.
 */
export function lengthBounds(d: MeasureDraft, seam: Seam): { min: number; max: number } | null {
  const b = typedBounds(d, seam);
  if (!b) return null;
  if (seam.edge === 'end') return { min: b.min - d.startedAt, max: b.max - d.startedAt };
  const p = d.pauses.find((x) => x.key === seam.key);
  if (!p || p.removed) return null;
  return seam.edge === 'to' ? { min: b.min - p.from, max: b.max - p.from } : { min: p.to - b.max, max: p.to - b.min };
}

/**
 * The selected seam's length: a pause's length (its start or end moves, as
 * selected) or the measurement's (its end moves). Null for a locked seam.
 */
export function seamLength(d: MeasureDraft, seam: Seam): { now: number; base: number } | null {
  if (seam.edge === 'end') return { now: d.endedAt - d.startedAt, base: d.endBase - d.startedAt };
  const p = d.pauses.find((x) => x.key === seam.key);
  return p && !p.removed ? { now: p.to - p.from, base: p.base.to - p.base.from } : null;
}

/** A typed length: the selected seam moves to give it (clamped like a typed time; never removes a pause). */
export function setSeamLength(d: MeasureDraft, seam: Seam, lengthMs: number): SetResult {
  if (seam.edge === 'end') return setSeam(d, seam, d.startedAt + lengthMs);
  const p = d.pauses.find((x) => x.key === seam.key);
  if (!p || p.removed) return { draft: d, clamped: false };
  return setSeam(d, seam, seam.edge === 'to' ? p.from + lengthMs : p.to - lengthMs);
}

/** −/+: 30 s from the current value (18.33.40 -> 18.33.10 / 18.34.10). */
export function stepSeam(d: MeasureDraft, seam: Seam, dir: -1 | 1): MeasureDraft {
  const v = seamValue(d, seam);
  if (v === null) return d;
  return moveSeam(d, seam, v + dir * STEP_MS);
}

/** Whether −/+ can move the seam (the limit not reached). */
export function canStep(d: MeasureDraft, seam: Seam, dir: -1 | 1): boolean {
  const v = seamValue(d, seam);
  const b = seamBounds(d, seam);
  if (v === null || !b) return false;
  return dir < 0 ? v > b.min : v < b.max;
}

/**
 * A typed clock time -> hours, minutes, seconds, or null: "18.31" (= 18.31.00),
 * "18.31.40", "18:31:40", "1831", "183140". Nothing finer than a second.
 */
export function parseClock(text: string): { h: number; m: number; s: number } | null {
  const m = /^\s*(\d{1,2})\s*[.:,]?\s*(\d{2})(?:\s*[.:,]?\s*(\d{2}))?\s*$/.exec(text);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  const sec = m[3] === undefined ? 0 : Number(m[3]);
  return h <= 23 && min <= 59 && sec <= 59 ? { h, m: min, s: sec } : null;
}

/** hh.mm.ss on the day nearest to `near` (a practice may cross midnight). */
export function clockToMs(h: number, m: number, near: number, s = 0): number {
  const day = new Date(near);
  day.setHours(h, m, s, 0);
  const at = day.getTime();
  const DAY = 24 * 60 * MINUTE_MS;
  return [at - DAY, at, at + DAY].reduce((best, x) => (Math.abs(x - near) < Math.abs(best - near) ? x : best));
}

const pad2 = (n: number) => String(n).padStart(2, '0');

/** hh.mm.ss (local time; nothing finer than a second). `seconds: false`: hh.mm (the timeline's ticks). */
export function clockText(ms: number, seconds = true): string {
  const d = new Date(ms);
  const hm = `${pad2(d.getHours())}.${pad2(d.getMinutes())}`;
  return seconds ? `${hm}.${pad2(d.getSeconds())}` : hm;
}

/** The parts of hh.mm.ss, for showing the seconds apart (so ".40" never reads as hundredths). */
export function clockParts(ms: number): { hm: string; ss: string } {
  const d = new Date(ms);
  return { hm: `${pad2(d.getHours())}.${pad2(d.getMinutes())}`, ss: pad2(d.getSeconds()) };
}

/** A duration as m:ss (4:10); an hour or more as h:mm:ss (1:12:00). Nothing finer than a second. */
export function durationText(ms: number): string {
  const s = Math.max(0, Math.round(ms / 1000));
  if (s >= 3600) return `${Math.floor(s / 3600)}:${pad2(Math.floor((s % 3600) / 60))}:${pad2(s % 60)}`;
  return `${Math.floor(s / 60)}:${pad2(s % 60)}`;
}

/** A signed change as −2:30 / +1:00 (the bar's "Muutos"). */
export function changeText(ms: number): string {
  const r = Math.round(ms / 1000) * 1000;
  return `${r < 0 ? '−' : '+'}${durationText(Math.abs(r))}`;
}

/**
 * A typed length (owner 2026-12-19: coaches remember amounts of time, "it ran
 * about 2.5 min before I pressed"): "1:40" or "1.40" (m:ss), "2" or "2,5" / "2.5"
 * (minutes), "1:00:00" (h:mm:ss). Whole seconds; null when unreadable.
 */
export function parseDuration(text: string): number | null {
  const t = text.trim();
  let m = /^(\d{1,2}):(\d{2}):(\d{2})$/.exec(t);
  if (m) return Number(m[2]) <= 59 && Number(m[3]) <= 59 ? (Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3])) * 1000 : null;
  // m:ss - and m.ss with two digits after the dot, as Finns write it ("1.40" = 1:40, verifier B3).
  m = /^(\d{1,3})[:.](\d{2})$/.exec(t);
  if (m) return Number(m[2]) <= 59 ? (Number(m[1]) * 60 + Number(m[2])) * 1000 : null;
  // Minutes, the comma (or a dot + one digit) decimal: "2", "2,5", "2,50", "2.5" = 2:30.
  m = /^(\d{1,3})(?:,(\d{1,2})|\.(\d))?$/.exec(t);
  if (m) return Math.round(Number(`${m[1]}.${m[2] ?? m[3] ?? '0'}`) * 60) * 1000;
  return null;
}

/**
 * "Lisää tauko tähän": a 1 min pause from the tapped point (snapped down to
 * :00 / :30) of a running stretch - shorter when the next pause or the end
 * comes first. Null when `at` is not on a running stretch.
 */
export function addPauseAt(d: MeasureDraft, at: number): MeasureDraft | null {
  const live = livePauses(d);
  if (at < d.startedAt || at >= d.endedAt || live.some((p) => at >= p.from && at < p.to)) return null;
  const prevTo = live.filter((p) => p.to <= at).reduce((a, p) => Math.max(a, p.to), d.startedAt);
  const from = Math.max(Math.floor(at / STEP_MS) * STEP_MS, prevTo);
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

// --- The timeline's scale (T38, owner 2026-12-20).

/** Two moments on the timeline that must be at least `px` apart on the screen (`a` < `b`). */
export interface TimelineGap {
  a: number;
  b: number;
  px: number;
}

/** Time -> px on the timeline and back. */
export interface TimelineScale {
  /** px from the timeline's top for a moment (epoch ms). */
  y: (ms: number) => number;
  /** The moment (epoch ms) at px `y` from the top: the inverse of `y`. */
  ms: (y: number) => number;
  /** The timeline's height (px), start to end. */
  height: number;
  /** The plain time scale between the kept gaps (px a minute). */
  pxPerMin: number;
}

/**
 * The measurement editor's timeline scale (T38): a short session (3 min) drew 120 px in the corner
 * with the labels on top of each other, a long one scrolled. Now the whole time fills `room` px,
 * whatever its length, and `gaps` are kept on top of the time scale - every seam's 44 px handle
 * clear of the next on its side, every label clear of the next - so the scale is piecewise linear:
 * time runs evenly between the kept gaps, which take what they need. The plain scale is the largest
 * that still fits in `room` (never under `minPxPerMin`; past that the timeline is taller than the
 * room and scrolls). `room` 0 (not measured yet): `fallbackPxPerMin`, the gaps still kept.
 */
export function timelineScale(start: number, end: number, room: number, gaps: TimelineGap[], minPxPerMin = 2, fallbackPxPerMin = 13): TimelineScale {
  const lo = Math.min(start, end);
  const hi = Math.max(start, end, lo + 1);
  const clamp = (t: number) => Math.min(hi, Math.max(lo, t));
  const knots = [...new Set([lo, hi, ...gaps.flatMap((g) => [clamp(g.a), clamp(g.b)])])].sort((p, q) => p - q);
  const index = new Map(knots.map((k, i) => [k, i]));
  // The gaps by their later end, both ends as knot indexes (a gap of no time keeps nothing).
  const needs: { from: number; px: number }[][] = knots.map(() => []);
  for (const g of gaps) {
    const a = index.get(clamp(Math.min(g.a, g.b)))!;
    const b = index.get(clamp(Math.max(g.a, g.b)))!;
    if (b > a && g.px > 0) needs[b].push({ from: a, px: g.px });
  }
  const layout = (pxPerMin: number): number[] => {
    const ys = [0];
    for (let i = 1; i < knots.length; i++) {
      let yi = ys[i - 1] + ((knots[i] - knots[i - 1]) / MINUTE_MS) * pxPerMin;
      for (const n of needs[i]) yi = Math.max(yi, ys[n.from] + n.px);
      ys.push(yi);
    }
    return ys;
  };
  const minutes = (hi - lo) / MINUTE_MS;
  let pxPerMin = fallbackPxPerMin;
  if (room > 0) {
    pxPerMin = minPxPerMin;
    let top = Math.max(minPxPerMin, room / minutes);
    if (layout(minPxPerMin)[knots.length - 1] <= room) {
      // The plain scale that fills the room (the total grows with it): halve the bracket 40 times.
      let low = minPxPerMin;
      for (let i = 0; i < 40; i++) {
        const mid = (low + top) / 2;
        if (layout(mid)[knots.length - 1] <= room) low = mid;
        else top = mid;
      }
      pxPerMin = low;
    }
  }
  const ys = layout(pxPerMin);
  const perMs = pxPerMin / MINUTE_MS;
  const y = (ms: number): number => {
    if (ms <= lo) return (ms - lo) * perMs;
    if (ms >= hi) return ys[ys.length - 1] + (ms - hi) * perMs;
    let i = 1;
    while (knots[i] < ms) i++;
    const f = (ms - knots[i - 1]) / (knots[i] - knots[i - 1]);
    return ys[i - 1] + f * (ys[i] - ys[i - 1]);
  };
  const ms = (py: number): number => {
    if (py <= 0) return lo + py / perMs;
    const last = ys[ys.length - 1];
    if (py >= last) return hi + (py - last) / perMs;
    let i = 1;
    while (ys[i] < py) i++;
    const span = ys[i] - ys[i - 1];
    return span > 0 ? knots[i - 1] + ((py - ys[i - 1]) / span) * (knots[i] - knots[i - 1]) : knots[i];
  };
  return { y, ms, height: ys[ys.length - 1], pxPerMin };
}
