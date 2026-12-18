import {
  addPauseAt,
  canStep,
  clockText,
  clockToMs,
  draftChanged,
  draftFromOriginal,
  draftFromRecord,
  draftStats,
  livePauses,
  moveSeam,
  originalPct,
  parseClock,
  pauseKindOf,
  pauseLabel,
  recordFromDraft,
  restorePause,
  seamBounds,
  setSeam,
  stepSeam,
  type MeasureDraft,
} from '../measureEdit';
import { activeStats, averagePct, normalizeActiveTimeRecord, type ActiveTimeRecord } from '../activeTime';
import { activeTimeRecordFromDb, activeTimeRecordToDb } from '../transforms';

/** Local clock time on the practice day (the editor reads and writes local hh.mm). */
const at = (h: number, m: number, s = 0) => new Date(2026, 11, 17, h, m, s).getTime();

/**
 * The owner's example (mock D): U10 18.00-18.58, rastit 3 × 8 min. "Rastit, vaihto 2" ran
 * 18.29.30-18.33.40 because "Aloita kierros 3" was pressed late. 77 % as measured.
 */
const RUN: ActiveTimeRecord = normalizeActiveTimeRecord({
  id: 'active_run',
  source: 'run',
  startedAt: at(18, 0),
  endedAt: at(18, 58),
  sessionId: 's1',
  ageGroup: 'U10',
  pauses: [
    { from: at(18, 4, 10), to: at(18, 5, 50), kind: 'coach' },
    { from: at(18, 10), to: at(18, 12, 20), kind: 'rastiStart' },
    { from: at(18, 20, 20), to: at(18, 21, 30), kind: 'rastiChange' },
    { from: at(18, 29, 30), to: at(18, 33, 40), kind: 'rastiChange' },
    { from: at(18, 41, 40), to: at(18, 44, 40), kind: 'break' },
    { from: at(18, 52), to: at(18, 53), kind: 'coach' },
  ],
  blocks: [
    { blockIndex: 0, at: at(18, 0), name: 'Kuljetusrutiinit', kind: 'drill' },
    { blockIndex: 1, at: at(18, 10), name: 'Rastit', kind: 'rasti', section: 'sec1' },
    { blockIndex: 2, at: at(18, 20, 20), name: 'Rastit', kind: 'rasti', section: 'sec1' },
    { blockIndex: 3, at: at(18, 29, 30), name: 'Rastit', kind: 'rasti', section: 'sec1' },
    { blockIndex: 4, at: at(18, 41, 40), name: 'Juomatauko', kind: 'break' },
    { blockIndex: 5, at: at(18, 44, 40), name: 'Päätyaluepeli', kind: 'drill' },
  ],
  createdAt: '2026-12-17T16:58:00.000Z',
  updatedAt: '2026-12-17T16:58:00.000Z',
})!;

/** A stand-alone clock: waited 3.20, two pauses, Lopeta forgotten until 19.12. */
const CLOCK: ActiveTimeRecord = normalizeActiveTimeRecord({
  id: 'active_clock',
  source: 'clock',
  plannedMinutes: 60,
  startedAt: at(18, 0),
  endedAt: at(19, 12),
  pauses: [
    { from: at(18, 0), to: at(18, 3, 20), kind: 'coach' },
    { from: at(18, 21), to: at(18, 23) },
    { from: at(18, 40), to: at(18, 43, 30) },
  ],
  createdAt: '2026-12-17T17:12:00.000Z',
  updatedAt: '2026-12-17T17:12:00.000Z',
})!;

const key = (d: MeasureDraft, i: number) => livePauses(d)[i].key;
const pct = (d: MeasureDraft) => draftStats(d).pct;

describe('measureEdit - the seam editor (owner 2026-12-18, mock D, minute precision)', () => {
  /**
   * The owner's use case: the change pause 18.29-18.33 ends at 18.31 - by −, by typing, by a drag.
   * @critical
   */
  it('moves the forgotten change pause end to 18.31 with −, typing and a drag; the % recomputes', () => {
    const d = draftFromRecord(RUN);
    expect(pct(d)).toBe(77);
    const seam = { key: key(d, 3), edge: 'to' as const };
    // − twice: 18.33(.40) shows 18.33 -> 18.32 -> 18.31, whole minutes.
    const minus = stepSeam(stepSeam(d, seam, -1), seam, -1);
    expect(clockText(livePauses(minus)[3].to)).toBe('18.31');
    expect(livePauses(minus)[3].to).toBe(at(18, 31));
    expect(pct(minus)).toBe(82);
    // Typed 18.31.
    const typed = parseClock('18.31')!;
    const set = setSeam(d, seam, clockToMs(typed.h, typed.m, at(18, 33, 40)));
    expect(set.clamped).toBe(false);
    expect(livePauses(set.draft)[3].to).toBe(at(18, 31));
    // A drag lands on a whole minute too (the editor rounds the pointer to the minute).
    expect(livePauses(moveSeam(d, seam, at(18, 31)))[3].to).toBe(at(18, 31));
    // The untouched seams keep their seconds.
    expect(livePauses(minus)[3].from).toBe(at(18, 29, 30));
    expect(livePauses(minus)[2].to).toBe(at(18, 21, 30));
  });

  it('+ moves to the next whole minute from the shown one', () => {
    const d = draftFromRecord(RUN);
    const seam = { key: key(d, 3), edge: 'to' as const };
    expect(livePauses(stepSeam(d, seam, 1))[3].to).toBe(at(18, 34));
  });

  /** @edge-case a seam never passes its neighbours, nor the start / end */
  it('keeps every seam between its neighbours and inside the measurement', () => {
    const d = draftFromRecord(RUN);
    const k = key(d, 3);
    // The end cannot pass the next pause's start (the locked Juomatauko at 18.41.40).
    const late = setSeam(d, { key: k, edge: 'to' }, at(18, 50));
    expect(late.clamped).toBe(true);
    expect(livePauses(late.draft)[3].to).toBe(at(18, 41, 40));
    // The start cannot pass the previous pause's end (18.21.30).
    const early = setSeam(d, { key: k, edge: 'from' }, at(18, 15));
    expect(early.clamped).toBe(true);
    expect(livePauses(early.draft)[3].from).toBe(at(18, 21, 30));
    // The first pause's start stops at the measurement's start; the last pause's end at its end.
    expect(livePauses(moveSeam(d, { key: key(d, 0), edge: 'from' }, at(17, 50)))[0].from).toBe(at(18, 0));
    expect(livePauses(moveSeam(d, { key: key(d, 5), edge: 'to' }, at(19, 30)))[5].to).toBe(at(18, 58));
    // Active time never exceeds the whole time, whatever the moves.
    let x = d;
    for (const p of livePauses(d)) x = moveSeam(moveSeam(x, { key: p.key, edge: 'from' }, 0), { key: p.key, edge: 'to' }, Number.MAX_SAFE_INTEGER);
    const s = draftStats(x);
    expect(s.activeMs).toBeGreaterThanOrEqual(0);
    expect(s.activeMs).toBeLessThanOrEqual(s.totalMs);
    expect(s.pausedMs).toBeLessThanOrEqual(s.totalMs);
  });

  it('reports the limits and whether −/+ can still move', () => {
    const d = draftFromRecord(RUN);
    const k = key(d, 3);
    expect(seamBounds(d, { key: k, edge: 'to' })).toEqual({ min: at(18, 29, 30), max: at(18, 41, 40) });
    const atLimit = moveSeam(d, { key: k, edge: 'to' }, at(18, 41, 40));
    expect(canStep(atLimit, { key: k, edge: 'to' }, 1)).toBe(false);
    expect(canStep(atLimit, { key: k, edge: 'to' }, -1)).toBe(true);
  });

  /** @critical a pause shrunk to 0 is removed; Palauta brings it back */
  it('removes a pause shrunk to 0 and Palauta restores it', () => {
    const d = draftFromRecord(RUN);
    const k = key(d, 2); // 18.20.20-18.21.30
    const gone = moveSeam(d, { key: k, edge: 'to' }, at(18, 20));
    expect(gone.pauses.find((p) => p.key === k)!.removed).toBe(true);
    expect(livePauses(gone)).toHaveLength(5);
    expect(draftStats(gone).pauseCount).toBe(5);
    const back = restorePause(gone, k)!;
    expect(livePauses(back)).toHaveLength(6);
    expect(livePauses(back)[2]).toMatchObject({ from: at(18, 20, 20), to: at(18, 21, 30), removed: false });
    expect(pct(back)).toBe(77);
  });

  it('Palauta fits a removed pause into the gap its neighbours left', () => {
    const d = draftFromRecord(RUN);
    const k = key(d, 2);
    let x = moveSeam(d, { key: k, edge: 'to' }, at(18, 20)); // removed
    x = moveSeam(x, { key: key(x, 1), edge: 'to' }, at(18, 21)); // the previous pause now ends 18.21
    const back = restorePause(x, k)!;
    expect(back.pauses.find((p) => p.key === k)).toMatchObject({ from: at(18, 21), to: at(18, 21, 30) });
    // Filled completely: nothing to restore.
    const full = moveSeam(x, { key: key(x, 1), edge: 'to' }, at(18, 29, 30));
    expect(restorePause(full, k)).toBeNull();
  });

  /** @critical a forgotten pause added on a running stretch */
  it('adds a 1 min pause at the tapped minute of a running stretch', () => {
    const d = draftFromRecord(RUN);
    const added = addPauseAt(d, at(18, 47, 25))!;
    const p = added.pauses.find((x) => x.kind === 'added')!;
    expect(p).toMatchObject({ from: at(18, 47), to: at(18, 48) });
    expect(draftStats(added).pauseCount).toBe(7);
    // Not on a pause, not past the end.
    expect(addPauseAt(d, at(18, 30))).toBeNull();
    expect(addPauseAt(d, at(18, 58))).toBeNull();
    // Shortened when the next pause starts within the minute.
    expect(addPauseAt(d, at(18, 51, 40))!.pauses.find((x) => x.kind === 'added')).toMatchObject({ from: at(18, 51), to: at(18, 52) });
    // Its seams edit like any other.
    const longer = moveSeam(added, { key: p.key, edge: 'to' }, at(18, 50));
    expect(longer.pauses.find((x) => x.key === p.key)!.to).toBe(at(18, 50));
  });

  /** @critical the plan's break blocks are locked */
  it('locks the break block (Juomatauko) and the run end', () => {
    const d = draftFromRecord(RUN);
    const juoma = livePauses(d)[4];
    expect(juoma.kind).toBe('break');
    expect(seamBounds(d, { key: juoma.key, edge: 'from' })).toBeNull();
    expect(moveSeam(d, { key: juoma.key, edge: 'to' }, at(18, 42))).toBe(d);
    // The plan run's end is locked.
    expect(seamBounds(d, { edge: 'end' })).toBeNull();
    expect(moveSeam(d, { edge: 'end' }, at(18, 50))).toBe(d);
  });

  /** @critical the clock-only measurement's end moves earlier only, never past the last pause */
  it("moves the clock's end earlier only, never past the last pause", () => {
    const d = draftFromRecord(CLOCK);
    expect(pct(d)).toBe(88);
    const earlier = moveSeam(d, { edge: 'end' }, at(19, 0));
    expect(earlier.endedAt).toBe(at(19, 0));
    // The forgotten end counted as running time: the % goes DOWN (mock D9: 88 -> 85).
    expect(pct(earlier)).toBe(85);
    // Never later than recorded.
    expect(moveSeam(d, { edge: 'end' }, at(19, 30)).endedAt).toBe(at(19, 12));
    // Never past the last pause's end.
    expect(moveSeam(d, { edge: 'end' }, at(18, 30)).endedAt).toBe(at(18, 43, 30));
    // The clock's wait reads as the wait.
    expect(pauseLabel(CLOCK, livePauses(d)[0]).wait).toBe(true);
  });

  it('a re-edited clock may move its end back up to the recorded end', () => {
    const edited = recordFromDraft(CLOCK, moveSeam(draftFromRecord(CLOCK), { edge: 'end' }, at(19, 0)), '2026-12-18T10:00:00.000Z');
    const again = draftFromRecord(edited);
    expect(seamBounds(again, { edge: 'end' })!.max).toBe(at(19, 12));
  });

  /** @critical original is set once, never rewritten; Palauta alkuperäinen clears it */
  it('keeps the raw measurement once and resets to it', () => {
    const d = draftFromRecord(RUN);
    const seam = { key: key(d, 3), edge: 'to' as const };
    const first = recordFromDraft(RUN, stepSeam(d, seam, -1), '2026-12-18T10:00:00.000Z');
    expect(first.original).toEqual({ startedAt: RUN.startedAt, endedAt: RUN.endedAt, pauses: RUN.pauses });
    expect(first.measureEditedAt).toBe('2026-12-18T10:00:00.000Z');
    expect(originalPct(first)).toBe(77);
    expect(activeStats(first, first.endedAt).pct).toBe(80);
    // A second edit keeps the FIRST raw measurement.
    const d2 = draftFromRecord(first);
    const second = recordFromDraft(first, stepSeam(d2, { key: key(d2, 3), edge: 'to' }, -1), '2026-12-18T11:00:00.000Z');
    expect(second.original).toEqual(first.original);
    expect(second.measureEditedAt).toBe('2026-12-18T11:00:00.000Z');
    expect(activeStats(second, second.endedAt).pct).toBe(82);
    // Palauta alkuperäinen mittaus: the raw pauses back byte for byte, no longer edited.
    const reset = draftFromOriginal(second);
    expect(draftChanged(second, reset)).toBe(true);
    const restored = recordFromDraft(second, reset, '2026-12-18T12:00:00.000Z');
    expect(restored.pauses).toEqual(RUN.pauses);
    expect(restored.original).toBeUndefined();
    expect(restored.measureEditedAt).toBeUndefined();
    expect(originalPct(restored)).toBeNull();
    // Editing back onto the raw times by hand also clears it.
    const byHand = recordFromDraft(first, moveSeam(draftFromRecord(first), { key: key(d, 3), edge: 'to' }, at(18, 33, 40)));
    expect(byHand.original).toBeUndefined();
  });

  it('is unchanged until a seam moves', () => {
    const d = draftFromRecord(RUN);
    expect(draftChanged(RUN, d)).toBe(false);
    expect(draftChanged(RUN, stepSeam(d, { key: key(d, 3), edge: 'to' }, -1))).toBe(true);
    // Reset on a never-edited record: nothing to save.
    expect(draftChanged(RUN, draftFromOriginal(RUN))).toBe(false);
  });

  it('stores each pause with its kind, the added one as added', () => {
    const d = addPauseAt(draftFromRecord(RUN), at(18, 47))!;
    const next = recordFromDraft(RUN, d);
    expect(next.pauses.map((p) => p.kind)).toEqual(['coach', 'rastiStart', 'rastiChange', 'rastiChange', 'break', 'added', 'coach']);
  });

  it('reads the kinds of an older record (no kinds stored) from its block marks', () => {
    const legacy = normalizeActiveTimeRecord({ ...RUN, pauses: RUN.pauses.map(({ from, to }) => ({ from, to })) })!;
    expect(legacy.pauses.map((p) => pauseKindOf(legacy, p))).toEqual(['coach', 'rastiStart', 'rastiChange', 'rastiChange', 'break', 'coach']);
    const d = draftFromRecord(legacy);
    expect(pauseLabel(legacy, livePauses(d)[3])).toMatchObject({ kind: 'rastiChange', change: 2 });
    expect(pauseLabel(legacy, livePauses(d)[4])).toMatchObject({ kind: 'break', blockName: 'Juomatauko' });
  });

  it('parses hh.mm in its usual forms and finds the nearest day', () => {
    expect(parseClock('18.31')).toEqual({ h: 18, m: 31 });
    expect(parseClock('18:31')).toEqual({ h: 18, m: 31 });
    expect(parseClock('1831')).toEqual({ h: 18, m: 31 });
    expect(parseClock(' 8.05 ')).toEqual({ h: 8, m: 5 });
    expect(parseClock('18.3')).toBeNull();
    expect(parseClock('24.00')).toBeNull();
    expect(parseClock('18.60')).toBeNull();
    expect(parseClock('abc')).toBeNull();
    // A practice over midnight: 00.10 typed near 23.55 is the next day.
    const near = new Date(2026, 11, 17, 23, 55).getTime();
    expect(clockToMs(0, 10, near)).toBe(new Date(2026, 11, 18, 0, 10).getTime());
  });

  /** @critical the trend and the average read the edited value */
  it('uses the edited figures everywhere the record is read', () => {
    const d = draftFromRecord(RUN);
    const edited = recordFromDraft(RUN, moveSeam(d, { key: key(d, 3), edge: 'to' }, at(18, 31)));
    expect(averagePct([edited])).toBe(82);
    expect(activeStats(edited, edited.endedAt).pct).toBe(82);
  });
});

describe('measureEdit - storing and syncing original (migration 087)', () => {
  const edited = (() => {
    const d = draftFromRecord(RUN);
    return recordFromDraft(RUN, moveSeam(d, { key: key(d, 3), edge: 'to' }, at(18, 31)), '2026-12-18T10:00:00.000Z');
  })();

  /** @critical the sync round-trip keeps original */
  it('round-trips original and measureEditedAt through the cloud row', () => {
    const row = activeTimeRecordToDb(edited, 'user-1');
    expect(row.original).toEqual(edited.original);
    expect(row.measure_edited_at).toBe('2026-12-18T10:00:00.000Z');
    const back = activeTimeRecordFromDb({ ...row, edited_at: null } as never)!;
    expect(back.original).toEqual(edited.original);
    expect(back.measureEditedAt).toBe(edited.measureEditedAt);
    expect(back.pauses).toEqual(edited.pauses);
  });

  it('sends original as null when not edited (a reset clears the stored one)', () => {
    const row = activeTimeRecordToDb(RUN, 'user-1');
    expect(row).toHaveProperty('original', null);
    expect(row).toHaveProperty('measure_edited_at', null);
  });

  /**
   * @critical an older app version re-saving the record cannot wipe original: its normalize drops
   * the unknown fields (the record it holds has none), and its row has NO original key - PostgREST's
   * upsert updates only the payload's columns (checked on staging by supabase-staging-smoke.sh, 087).
   */
  it("an older version's re-save leaves original out of the payload", () => {
    const row = activeTimeRecordToDb(edited, 'user-1') as Record<string, unknown>;
    // The pre-087 row: the same transform without the two 087 keys.
    const { original: _o, measure_edited_at: _m, ...olderRow } = row;
    expect('original' in olderRow).toBe(false);
    expect('measure_edited_at' in olderRow).toBe(false);
    // A row read back without the columns (an older server / reader) still loads, unedited.
    const back = activeTimeRecordFromDb({ ...olderRow, edited_at: null } as never)!;
    expect(back.original).toBeUndefined();
    expect(back.pauses).toEqual(edited.pauses);
  });

  it('normalizes a malformed original away and ignores an edit time without one', () => {
    expect(normalizeActiveTimeRecord({ ...edited, original: 'x' })!.original).toBeUndefined();
    expect(normalizeActiveTimeRecord({ ...edited, original: { startedAt: 1, endedAt: 2, pauses: [] } })!.original).toBeUndefined();
    expect(normalizeActiveTimeRecord({ ...RUN, measureEditedAt: '2026-12-18T10:00:00.000Z' })!.measureEditedAt).toBeUndefined();
    expect(normalizeActiveTimeRecord({ ...edited, pauses: [{ from: at(18, 1), to: at(18, 2), kind: 'bogus' }] })!.pauses[0].kind).toBeUndefined();
  });
});
