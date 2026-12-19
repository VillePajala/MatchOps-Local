/**
 * Aktiivinen aika (active time, owner 2026-12-17 / 12-18): the coach's clock
 * that measures how much of a practice the harjoitteet were really running.
 * It never measures players: the coach presses Tauko when the practice stops
 * (instructions, transitions, drinks) and Jatka when it goes on.
 *
 * The decisions this follows (owner 2026-12-18):
 * - Q2: Tauko stops ONLY this clock. A drill's or a rasti's countdown runs on
 *   to its fixed end, so a pause shortens the drill; the planned end never moves.
 * - Q3: every pause counts against the percentage. Active time = the time the
 *   clock ran / the whole measured time. One Tauko button; the summary lists
 *   the breaks separately (count + minutes).
 * - The target line (Palloliitto, Valmennuslinja 2023: active at least 80 % of
 *   the practice time) is shown for U12 and younger and for a team with no age
 *   group; U13+ see the percentage only.
 *
 * A measurement is one record (migration 086, active_time_records): start,
 * end, the pause intervals, optionally the practice it belongs to, and the age
 * group it was measured for. A plan run's record also keeps when each block
 * started, for the per-drill rows of the run summary.
 *
 * The live measurement (still running) lives in localStorage like the run
 * timer (practiceRun.ts): leaving the screen or closing the app never loses it.
 * Pure helpers here; the hooks live in useActiveTime.ts.
 */

/**
 * Why a pause happened (the measurement editor's row names and locks, owner 2026-12-18):
 * the coach's own Tauko (or the stand-alone clock's wait before the first harjoite), a rasti
 * set's start or a round change (Q5: they stay paused until "Aloita kierros N"), a plan's break
 * block (locked in the editor: it ends by the plan), or a pause the coach added afterwards.
 * Records from before the kinds were stored have none; the editor derives one (pauseKindOf).
 */
export const ACTIVE_PAUSE_KINDS = ['coach', 'rastiStart', 'rastiChange', 'break', 'added'] as const;
export type ActivePauseKind = (typeof ACTIVE_PAUSE_KINDS)[number];

/** One pause (epoch ms). A live measurement's last pause may still be open (`to` absent). */
export interface ActiveTimePause {
  from: number;
  to?: number;
  kind?: ActivePauseKind;
}

/** A closed pause of a finished measurement. */
export interface ActiveTimeClosedPause {
  from: number;
  to: number;
  kind?: ActivePauseKind;
}

/**
 * The measurement as it was recorded, kept when the coach first edits it ("Muokkaa mittausta",
 * migration 087): the card's "Alkuperäinen mittaus N %" and "Palauta alkuperäinen mittaus".
 */
export interface ActiveTimeOriginal {
  startedAt: number;
  endedAt: number;
  pauses: ActiveTimeClosedPause[];
}

/** A plan run's block timeline: block `blockIndex` started at `at` (epoch ms). */
export interface ActiveTimeBlockMark {
  blockIndex: number;
  at: number;
  /** The block's name and kind when it ran (the plan may change later). */
  name: string;
  kind: ActiveTimeBlockKind;
  /** A rasti: its set's id, so two sets with the same name stay two summary rows (r35 rule 17). */
  section?: string;
}

export const ACTIVE_TIME_BLOCK_KINDS = ['drill', 'rasti', 'break'] as const;
export type ActiveTimeBlockKind = (typeof ACTIVE_TIME_BLOCK_KINDS)[number];

/** Where a measurement came from: the stand-alone clock, or a practice's run view. */
export const ACTIVE_TIME_SOURCES = ['clock', 'run'] as const;
export type ActiveTimeSource = (typeof ACTIVE_TIME_SOURCES)[number];

/** A finished measurement, as stored and synced. */
export interface ActiveTimeRecord {
  id: string;
  source: ActiveTimeSource;
  /** Epoch ms: the clock started. */
  startedAt: number;
  /** Epoch ms: Lopeta (or the practice's run ended). */
  endedAt: number;
  /** Every pause, closed, in order, inside [startedAt, endedAt]. After an edit: the edited times. */
  pauses: ActiveTimeClosedPause[];
  /** The stand-alone clock: the practice length the coach set (minutes). */
  plannedMinutes?: number;
  /** The practice (training session) it is attached to. A deleted practice detaches it. */
  sessionId?: string;
  /** Snapshot of who it was measured for (the target rule reads ageGroup). */
  teamId?: string;
  ageGroup?: string;
  /** Plan runs: when each block started (the per-drill rows). */
  blocks?: ActiveTimeBlockMark[];
  /**
   * Set once, on the coach's first edit: the raw measurement (pauses / endedAt then hold the
   * edited times, so every reader shows the edited figures). Absent = not edited. Never
   * rewritten by later edits; "Palauta alkuperäinen mittaus" puts it back and clears it.
   */
  original?: ActiveTimeOriginal;
  /** When the coach last saved an edit (ISO). Absent when not edited. */
  measureEditedAt?: string;
  createdAt: string;
  updatedAt: string;
}

export const ACTIVE_TIME_LIMITS = {
  PAUSES_MAX: 500,
  BLOCK_MARKS_MAX: 120,
  NAME_MAX: 200,
  AGE_GROUP_MAX: 50,
  MINUTES_MAX: 600,
  /** A live measurement older than this is dropped on read (a forgotten clock must not run for days). */
  LIVE_STALE_MS: 12 * 60 * 60 * 1000,
  /** The stand-alone clock's length choices (minutes). */
  LENGTHS: [45, 60, 75, 90] as readonly number[],
  /**
   * A rasti change or a set start: the cue ("VAIHTO!" / the new-set cue) shows only when the
   * change happened less than this ago (a phone that slept catches up silently, r35 rule 14).
   * The pause itself never ends by itself (Q5, owner 2026-12-18).
   */
  RASTI_CHANGE_MS: 60 * 1000,
  /**
   * ONE reminder (r36 T32, owner 2026-12-19): any pause that waits for the coach (their own Tauko,
   * a rasti set start or change, the clock's wait) gives one short buzz and the orange status line
   * once it has lasted this long. A plan break gets none (it ends by itself).
   */
  PAUSE_REMIND_MS: 3 * 60 * 1000,
  /** The history's average and the trend: the newest N. */
  HISTORY_N: 6,
} as const;

/** The recommendation's percentage (Palloliitto, Valmennuslinja 2023). */
export const ACTIVE_TARGET_PCT = 80;

// ---------------------------------------------------------------------------
// The target rule
// ---------------------------------------------------------------------------

/**
 * Whether the 80 % target line (and the Palloliitto sentence) is shown: for U12
 * and younger, and for a team with no age group or one that is not an age
 * ("Edustus"). U13 and older see the percentage only (owner 2026-12-18).
 */
export function showsActiveTarget(ageGroup: string | undefined | null): boolean {
  // The same reading as drillLibrary.teamAgeRange: "U12" / "P12" / "T12" / "12" = up to 12 years.
  const m = /^\s*[UuPpTt]?\s*(\d{1,2})\s*$/.exec(ageGroup ?? '');
  return !m || Number(m[1]) <= 12;
}

// ---------------------------------------------------------------------------
// The figures
// ---------------------------------------------------------------------------

export interface ActiveStats {
  /** The whole measured time (ms). */
  totalMs: number;
  activeMs: number;
  pausedMs: number;
  /** Active share, 0..100, rounded; null before any time has passed. */
  pct: number | null;
  pauseCount: number;
  longestPauseMs: number;
}

const clip = (from: number, to: number, lo: number, hi: number): number => Math.max(0, Math.min(to, hi) - Math.max(from, lo));

/** The figures of a measurement up to `end` (a finished record: its endedAt; a live one: now). */
export function activeStats(m: { startedAt: number; pauses: readonly ActiveTimePause[] }, end: number): ActiveStats {
  const totalMs = Math.max(0, end - m.startedAt);
  let pausedMs = 0;
  for (const p of m.pauses) {
    if (p.from > end) continue;
    pausedMs += clip(p.from, p.to ?? end, m.startedAt, end);
  }
  pausedMs = Math.min(pausedMs, totalMs);
  // The count and the longest: one real stop that a plan boundary split into touching pauses is ONE stop (r36).
  let longestPauseMs = 0;
  let pauseCount = 0;
  for (const s of pauseStops(m.pauses)) {
    if (s.from > end) continue;
    pauseCount += 1;
    longestPauseMs = Math.max(longestPauseMs, clip(s.from, s.to ?? end, m.startedAt, end));
  }
  const activeMs = totalMs - pausedMs;
  return { totalMs, activeMs, pausedMs, pct: totalMs >= 1000 ? Math.round((activeMs / totalMs) * 100) : null, pauseCount, longestPauseMs };
}

/** The paused time inside [from, to). */
export function pausedBetween(pauses: readonly ActiveTimePause[], from: number, to: number, now: number = to): number {
  let ms = 0;
  for (const p of pauses) ms += clip(p.from, p.to ?? now, from, to);
  return Math.min(ms, Math.max(0, to - from));
}

/**
 * The real stops of a measurement (r36 T32, logic review #2): pauses that touch (one ends where the
 * next starts: a plan boundary took the stop over - a coach Tauko into a rasti change, a break into
 * a set start) are ONE stop, of the later pause's kind. In time order; the last may be open.
 */
export function pauseStops<P extends ActiveTimePause>(pauses: readonly P[]): (ActiveTimePause & { parts: number })[] {
  const out: (ActiveTimePause & { parts: number })[] = [];
  for (const p of [...pauses].sort((a, b) => a.from - b.from)) {
    const last = out[out.length - 1];
    if (last && last.to !== undefined && last.to === p.from) {
      last.parts += 1;
      if (p.to === undefined) delete last.to;
      else last.to = p.to;
      if (p.kind) last.kind = p.kind;
      else delete last.kind;
    } else {
      out.push({ from: p.from, ...(p.to !== undefined ? { to: p.to } : {}), ...(p.kind ? { kind: p.kind } : {}), parts: 1 });
    }
  }
  return out;
}

/** One row of a plan run's summary: a block (several visits of the same block add up). */
export interface ActiveBlockRow {
  blockIndex: number;
  name: string;
  kind: ActiveTimeBlockKind;
  activeMs: number;
  pausedMs: number;
}

/**
 * The per-block rows of a plan run (the run summary): each block's time from
 * when it started to when the next one did (or the end), split into running
 * and paused. A rasti section is one row with all its rounds. In order of
 * first appearance.
 */
export function activeBlockRows(record: Pick<ActiveTimeRecord, 'blocks' | 'pauses' | 'endedAt'>): ActiveBlockRow[] {
  const marks = record.blocks ?? [];
  const rows: ActiveBlockRow[] = [];
  const byKey = new Map<string, ActiveBlockRow>();
  marks.forEach((mark, i) => {
    const to = i + 1 < marks.length ? marks[i + 1].at : record.endedAt;
    if (to <= mark.at) return;
    const paused = pausedBetween(record.pauses, mark.at, to);
    // The rounds of one rasti set share one row, keyed by the set's id (r35 rule 17); an older
    // record without it falls back to the name.
    const key = mark.kind === 'rasti' ? `rasti:${mark.section ?? mark.name}` : `block:${mark.blockIndex}`;
    let row = byKey.get(key);
    if (!row) {
      row = { blockIndex: mark.blockIndex, name: mark.name, kind: mark.kind, activeMs: 0, pausedMs: 0 };
      byKey.set(key, row);
      rows.push(row);
    }
    row.pausedMs += paused;
    row.activeMs += to - mark.at - paused;
  });
  return rows;
}

/** "Treenin kulku": the measured time as alternating running / paused stretches (ms each). */
export function activeTimeline(m: { startedAt: number; pauses: readonly ActiveTimePause[] }, end: number): { paused: boolean; ms: number }[] {
  const out: { paused: boolean; ms: number }[] = [];
  let at = m.startedAt;
  const push = (paused: boolean, ms: number) => {
    if (ms <= 0) return;
    const last = out[out.length - 1];
    if (last && last.paused === paused) last.ms += ms;
    else out.push({ paused, ms });
  };
  for (const p of [...m.pauses].sort((a, b) => a.from - b.from)) {
    const from = Math.max(at, Math.min(p.from, end));
    const to = Math.max(from, Math.min(p.to ?? end, end));
    push(false, from - at);
    push(true, to - from);
    at = Math.max(at, to);
  }
  push(false, end - at);
  return out;
}

/** The average active % of the newest records (null when none has time). */
export function averagePct(records: readonly ActiveTimeRecord[]): number | null {
  const pcts = records.map((r) => activeStats(r, r.endedAt).pct).filter((p): p is number => p !== null);
  return pcts.length > 0 ? Math.round(pcts.reduce((a, b) => a + b, 0) / pcts.length) : null;
}

// ---------------------------------------------------------------------------
// The live measurement
// ---------------------------------------------------------------------------

/** A measurement still running (localStorage only, never synced). */
export interface LiveActiveTime {
  id: string;
  source: ActiveTimeSource;
  startedAt: number;
  pauses: ActiveTimePause[];
  plannedMinutes?: number;
  sessionId?: string;
  teamId?: string;
  ageGroup?: string;
  blocks?: ActiveTimeBlockMark[];
  /**
   * Why the open pause was started by the app, not the coach: a break block
   * ('break') or a rasti change / set start ('rastiChange'). A break's pause
   * ends by itself when the break ends; a rasti pause only with "Aloita
   * kierros N" (Q5); a coach's own Tauko never ends by itself.
   */
  autoPause?: 'break' | 'rastiChange';
  /**
   * The open rasti pause took over a Tauko the coach had made (r36, logic review #3): when the run
   * leaves that change unanswered (⏮, out of the set), the coach's own pause comes back - it never
   * ends by itself. Only with autoPause 'rastiChange'.
   */
  heldCoach?: true;
}

export const isPaused = (live: Pick<LiveActiveTime, 'pauses'>): boolean => {
  const last = live.pauses[live.pauses.length - 1];
  return !!last && last.to === undefined;
};

/** The open pause's start (epoch ms), or null when the clock runs. */
export const pausedSince = (live: Pick<LiveActiveTime, 'pauses'>): number | null => {
  const last = live.pauses[live.pauses.length - 1];
  return last && last.to === undefined ? last.from : null;
};

export function newActiveId(now: number): string {
  const rand = typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID().slice(0, 8) : Math.random().toString(36).slice(2, 10);
  return `active_${now}_${rand}`;
}

/**
 * A new live measurement. `waiting`: the stand-alone clock starts paused ("Kello
 * käy. Paina, kun treenaaminen alkaa.") - the wait before the first harjoite
 * counts against the percentage like any pause.
 */
export function startActiveTime(
  now: number,
  init: Pick<LiveActiveTime, 'source'> & Partial<Pick<LiveActiveTime, 'plannedMinutes' | 'sessionId' | 'teamId' | 'ageGroup'>>,
  waiting = false,
): LiveActiveTime {
  return {
    id: newActiveId(now),
    startedAt: now,
    pauses: waiting ? [{ from: now, kind: 'coach' }] : [],
    ...init,
  };
}

/**
 * Tauko: the clock stops (no-op when already paused). `kind` names the pause for the editor;
 * by default the app's own pauses take their reason (a break block, a rasti change) and the
 * coach's Tauko is 'coach'.
 */
export function pauseActive(live: LiveActiveTime, now: number, auto?: LiveActiveTime['autoPause'], kind?: ActivePauseKind): LiveActiveTime {
  if (isPaused(live)) return live;
  const { autoPause: _old, heldCoach: _held, ...rest } = live;
  const k: ActivePauseKind = kind ?? (auto === 'break' ? 'break' : auto === 'rastiChange' ? 'rastiChange' : 'coach');
  return { ...rest, pauses: [...live.pauses, { from: Math.max(now, live.startedAt), kind: k }], ...(auto ? { autoPause: auto } : {}) };
}

/** Jatka: the clock runs again (no-op when running). */
export function resumeActive(live: LiveActiveTime, now: number): LiveActiveTime {
  if (!isPaused(live)) return live;
  const pauses = live.pauses.slice();
  const last = pauses[pauses.length - 1];
  pauses[pauses.length - 1] = { ...last, to: Math.max(last.from, now) };
  const { autoPause: _old, heldCoach: _held, ...rest } = live;
  return { ...rest, pauses };
}

/**
 * What the open pause is (r36 T32, the status line): the coach's own Tauko, a rasti set start or
 * change, a plan break, or the stand-alone clock's wait before the first harjoite. Null: running.
 */
export type OpenPauseKind = 'coach' | 'rastiStart' | 'rastiChange' | 'break' | 'wait';

export function openPauseKind(live: Pick<LiveActiveTime, 'pauses' | 'autoPause' | 'source' | 'startedAt'>): OpenPauseKind | null {
  const last = live.pauses[live.pauses.length - 1];
  if (!last || last.to !== undefined) return null;
  if (live.autoPause === 'break' || last.kind === 'break') return 'break';
  if (live.autoPause === 'rastiChange') return last.kind === 'rastiStart' ? 'rastiStart' : 'rastiChange';
  if (live.source === 'clock' && last.from === live.startedAt) return 'wait';
  return 'coach';
}

/**
 * When the open stop began waiting for the coach (epoch ms), or null when the clock runs or the
 * open pause is a plan break (it ends by itself). A stop a plan boundary split into touching pauses
 * counts from its first part (a Tauko taken over by a change: the change's timer goes on from the
 * Tauko), but never from a plan break before it (a set start right after a break counts from the set).
 */
export function waitingSince(live: Pick<LiveActiveTime, 'pauses' | 'autoPause' | 'source' | 'startedAt'>): number | null {
  const kind = openPauseKind(live);
  if (kind === null || kind === 'break') return null;
  let i = live.pauses.length - 1;
  let since = live.pauses[i].from;
  while (i > 0) {
    const prev = live.pauses[i - 1];
    if (prev.to !== since || prev.kind === 'break') break;
    since = prev.from;
    i -= 1;
  }
  return since;
}

/** The one reminder rule: a pause waiting for the coach has lasted PAUSE_REMIND_MS (the buzz + the orange line). */
export function pauseOverdue(live: Pick<LiveActiveTime, 'pauses' | 'autoPause' | 'source' | 'startedAt'> | null, now: number): boolean {
  if (!live) return false;
  const since = waitingSince(live);
  return since !== null && now - since >= ACTIVE_TIME_LIMITS.PAUSE_REMIND_MS;
}

/**
 * The summary's split of "Taukojen määrä" (r36 T32): the coach's own (Tauko + added afterwards),
 * the rasti set starts and changes, and the plan's breaks - counted as real stops (pauseStops), each
 * of its later kind. The stand-alone clock's wait before the first harjoite is left out of the count
 * and shown on its own (`waitMs`). `kindOf` names a pause of an older record (measureEdit.pauseKindOf).
 */
export interface PauseSplit {
  own: number;
  changes: number;
  planned: number;
  /** The stops counted (own + changes + planned). */
  count: number;
  /** The longest counted stop (ms). */
  longestMs: number;
  /** The clock's wait before the first harjoite (ms), 0 when none. */
  waitMs: number;
}

export function pauseSplit(
  record: Pick<ActiveTimeRecord, 'source' | 'startedAt' | 'endedAt' | 'pauses'>,
  kindOf: (p: ActiveTimeClosedPause) => ActivePauseKind = (p) => p.kind ?? 'coach',
): PauseSplit {
  const named = record.pauses.map((p) => ({ ...p, kind: kindOf(p) }));
  const split: PauseSplit = { own: 0, changes: 0, planned: 0, count: 0, longestMs: 0, waitMs: 0 };
  for (const s of pauseStops(named)) {
    const to = Math.min(s.to ?? record.endedAt, record.endedAt);
    const ms = Math.max(0, to - Math.max(s.from, record.startedAt));
    if (record.source === 'clock' && s.from === record.startedAt && s.kind === 'coach' && s.parts === 1) {
      split.waitMs = ms;
      continue;
    }
    if (s.kind === 'break') split.planned += 1;
    else if (s.kind === 'rastiStart' || s.kind === 'rastiChange') split.changes += 1;
    else split.own += 1;
    split.count += 1;
    split.longestMs = Math.max(split.longestMs, ms);
  }
  return split;
}

/** A plan run moved to another block: note when (a repeat of the same block is not noted twice in a row). */
export function markActiveBlock(live: LiveActiveTime, mark: ActiveTimeBlockMark): LiveActiveTime {
  const marks = live.blocks ?? [];
  const last = marks[marks.length - 1];
  if (last && last.blockIndex === mark.blockIndex && last.at === mark.at) return live;
  if (marks.length >= ACTIVE_TIME_LIMITS.BLOCK_MARKS_MAX) return live;
  return { ...live, blocks: [...marks, mark] };
}

/** Lopeta: the finished record (an open pause closes at the end). */
export function finishActiveTime(live: LiveActiveTime, end: number, nowIso: string = new Date(end).toISOString()): ActiveTimeRecord {
  const endedAt = Math.max(end, live.startedAt);
  const pauses = live.pauses
    .map((p) => ({ from: Math.max(p.from, live.startedAt), to: Math.min(p.to ?? endedAt, endedAt), ...(p.kind ? { kind: p.kind } : {}) }))
    .filter((p) => p.from < endedAt && p.to > p.from)
    .slice(0, ACTIVE_TIME_LIMITS.PAUSES_MAX);
  return normalizeActiveTimeRecord({
    id: live.id,
    source: live.source,
    startedAt: live.startedAt,
    endedAt,
    pauses,
    plannedMinutes: live.plannedMinutes,
    sessionId: live.sessionId,
    teamId: live.teamId,
    ageGroup: live.ageGroup,
    blocks: live.blocks?.filter((b) => b.at < endedAt),
    createdAt: nowIso,
    updatedAt: nowIso,
  })!;
}

// ---------------------------------------------------------------------------
// Normalisation (the stored / synced record is checked field by field)
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;
const isObject = (v: unknown): v is Raw => typeof v === 'object' && v !== null && !Array.isArray(v);
/** A sane epoch ms (2020 .. 2100). */
const epochMs = (v: unknown): number | undefined =>
  typeof v === 'number' && Number.isFinite(v) && v >= 1_577_836_800_000 && v <= 4_102_444_800_000 ? Math.round(v) : undefined;
const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const t = v.trim();
  return t.length > 0 ? t.slice(0, max) : undefined;
};
const iso = (v: unknown): string => (typeof v === 'string' && !Number.isNaN(Date.parse(v)) ? v : new Date(0).toISOString());

const pauseKind = (v: unknown): ActivePauseKind | undefined =>
  (ACTIVE_PAUSE_KINDS as readonly string[]).includes(v as string) ? (v as ActivePauseKind) : undefined;

function normalizePauses(raw: unknown, startedAt: number, endedAt: number): ActiveTimeClosedPause[] {
  if (!Array.isArray(raw)) return [];
  const out: ActiveTimeClosedPause[] = [];
  for (const p of raw.slice(0, ACTIVE_TIME_LIMITS.PAUSES_MAX)) {
    if (!isObject(p)) continue;
    const from = epochMs(p.from);
    const to = epochMs(p.to);
    if (from === undefined || to === undefined) continue;
    const a = Math.max(from, startedAt);
    const b = Math.min(to, endedAt);
    const kind = pauseKind(p.kind);
    if (b > a) out.push({ from: a, to: b, ...(kind ? { kind } : {}) });
  }
  out.sort((x, y) => x.from - y.from);
  // A pause never counts twice: only a true overlap is resolved. Pauses that just touch stay apart
  // (an edit may set a pause's start exactly at the previous one's end - they keep their own kinds).
  // A plan's break never absorbs another pause: the other one is cut at the break's edge.
  const merged: ActiveTimeClosedPause[] = [];
  for (const p of out) {
    const last = merged[merged.length - 1];
    if (!last || p.from >= last.to) {
      merged.push({ ...p });
    } else if (last.kind === p.kind || (last.kind !== 'break' && p.kind !== 'break')) {
      // An edit dragged a pause over the next one: one pause, of the later one's kind (a coach
      // pause stretched over a rasti change stays the change, r36 logic review #13).
      last.to = Math.max(last.to, p.to);
      if (p.kind) last.kind = p.kind;
    } else if (last.kind === 'break') {
      // The later pause keeps only what is after the break.
      if (p.to > last.to) merged.push({ ...p, from: last.to });
    } else {
      // A break starting inside an earlier pause: that pause ends where the break starts and
      // resumes after it when it ran past the break's end.
      const tail = last.to > p.to ? { ...last, from: p.to, to: last.to } : null;
      last.to = p.from;
      if (last.to <= last.from) merged.pop();
      merged.push({ ...p });
      if (tail) merged.push(tail);
    }
  }
  return merged;
}

function normalizeBlockMarks(raw: unknown, startedAt: number, endedAt: number): ActiveTimeBlockMark[] {
  if (!Array.isArray(raw)) return [];
  const out: ActiveTimeBlockMark[] = [];
  for (const m of raw.slice(0, ACTIVE_TIME_LIMITS.BLOCK_MARKS_MAX)) {
    if (!isObject(m)) continue;
    const at = epochMs(m.at);
    const blockIndex = typeof m.blockIndex === 'number' && Number.isInteger(m.blockIndex) && m.blockIndex >= 0 && m.blockIndex < 100 ? m.blockIndex : undefined;
    const kind = (ACTIVE_TIME_BLOCK_KINDS as readonly string[]).includes(m.kind as string) ? (m.kind as ActiveTimeBlockKind) : undefined;
    if (at === undefined || blockIndex === undefined || !kind || at < startedAt || at > endedAt) continue;
    const section = kind === 'rasti' ? text(m.section, 64) : undefined;
    out.push({ blockIndex, at, kind, name: text(m.name, ACTIVE_TIME_LIMITS.NAME_MAX) ?? '', ...(section ? { section } : {}) });
  }
  return out.sort((a, b) => a.at - b.at);
}

/** The raw measurement kept by an edit, or undefined when absent / unusable. */
function normalizeOriginal(raw: unknown): ActiveTimeOriginal | undefined {
  if (!isObject(raw)) return undefined;
  const startedAt = epochMs(raw.startedAt);
  const endedAt = epochMs(raw.endedAt);
  if (startedAt === undefined || endedAt === undefined || endedAt < startedAt) return undefined;
  return { startedAt, endedAt, pauses: normalizePauses(raw.pauses, startedAt, endedAt) };
}

/** A stored measurement, or null when it has no id or no sane start / end. */
export function normalizeActiveTimeRecord(raw: unknown): ActiveTimeRecord | null {
  if (!isObject(raw)) return null;
  const id = text(raw.id, 200);
  const startedAt = epochMs(raw.startedAt);
  const endedAt = epochMs(raw.endedAt);
  if (!id || startedAt === undefined || endedAt === undefined || endedAt < startedAt) return null;
  const source = (ACTIVE_TIME_SOURCES as readonly string[]).includes(raw.source as string) ? (raw.source as ActiveTimeSource) : 'clock';
  const planned =
    typeof raw.plannedMinutes === 'number' && Number.isInteger(raw.plannedMinutes) && raw.plannedMinutes >= 1 && raw.plannedMinutes <= ACTIVE_TIME_LIMITS.MINUTES_MAX
      ? raw.plannedMinutes
      : undefined;
  const sessionId = text(raw.sessionId, 200);
  const teamId = text(raw.teamId, 200);
  const ageGroup = text(raw.ageGroup, ACTIVE_TIME_LIMITS.AGE_GROUP_MAX);
  const blocks = normalizeBlockMarks(raw.blocks, startedAt, endedAt);
  const original = normalizeOriginal(raw.original);
  const measureEditedAt = original && typeof raw.measureEditedAt === 'string' && !Number.isNaN(Date.parse(raw.measureEditedAt)) ? raw.measureEditedAt : undefined;
  return {
    id,
    source,
    startedAt,
    endedAt,
    pauses: normalizePauses(raw.pauses, startedAt, endedAt),
    ...(planned !== undefined ? { plannedMinutes: planned } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(teamId ? { teamId } : {}),
    ...(ageGroup ? { ageGroup } : {}),
    ...(blocks.length > 0 ? { blocks } : {}),
    ...(original ? { original } : {}),
    ...(measureEditedAt ? { measureEditedAt } : {}),
    createdAt: iso(raw.createdAt),
    updatedAt: iso(raw.updatedAt),
  };
}

/** Newest first (by start). */
export const compareActiveTimeRecords = (a: ActiveTimeRecord, b: ActiveTimeRecord): number => b.startedAt - a.startedAt || a.id.localeCompare(b.id);

/** The record with the practice taken off (its practice was deleted: the measurement stays, T4). */
export function detachedFromSession(record: ActiveTimeRecord): ActiveTimeRecord {
  const { sessionId: _gone, ...rest } = record;
  return rest;
}

/** Parse a live measurement (localStorage); null when malformed. */
export function parseLiveActiveTime(raw: unknown): LiveActiveTime | null {
  if (!isObject(raw)) return null;
  const id = text(raw.id, 200);
  const startedAt = epochMs(raw.startedAt);
  if (!id || startedAt === undefined || !Array.isArray(raw.pauses)) return null;
  const pauses: ActiveTimePause[] = [];
  for (const p of raw.pauses.slice(0, ACTIVE_TIME_LIMITS.PAUSES_MAX)) {
    if (!isObject(p)) continue;
    const from = epochMs(p.from);
    const to = p.to === undefined ? undefined : epochMs(p.to);
    if (from === undefined || (p.to !== undefined && to === undefined)) continue;
    const kind = pauseKind(p.kind);
    pauses.push({ from, ...(to === undefined ? {} : { to }), ...(kind ? { kind } : {}) });
  }
  // Only the last pause may be open.
  const fixed = pauses.filter((p, i) => p.to !== undefined || i === pauses.length - 1);
  const source = (ACTIVE_TIME_SOURCES as readonly string[]).includes(raw.source as string) ? (raw.source as ActiveTimeSource) : 'clock';
  const planned = typeof raw.plannedMinutes === 'number' && Number.isInteger(raw.plannedMinutes) && raw.plannedMinutes > 0 ? raw.plannedMinutes : undefined;
  const blocks = normalizeBlockMarks(raw.blocks, startedAt, 4_102_444_800_000);
  const autoPause = raw.autoPause === 'break' || raw.autoPause === 'rastiChange' ? raw.autoPause : undefined;
  const sessionId = text(raw.sessionId, 200);
  const teamId = text(raw.teamId, 200);
  const ageGroup = text(raw.ageGroup, ACTIVE_TIME_LIMITS.AGE_GROUP_MAX);
  return {
    id,
    source,
    startedAt,
    pauses: fixed,
    ...(planned !== undefined ? { plannedMinutes: planned } : {}),
    ...(sessionId ? { sessionId } : {}),
    ...(teamId ? { teamId } : {}),
    ...(ageGroup ? { ageGroup } : {}),
    ...(blocks.length > 0 ? { blocks } : {}),
    ...(autoPause && isPaused({ pauses: fixed }) ? { autoPause } : {}),
    ...(autoPause === 'rastiChange' && raw.heldCoach === true && isPaused({ pauses: fixed }) ? { heldCoach: true as const } : {}),
  };
}
