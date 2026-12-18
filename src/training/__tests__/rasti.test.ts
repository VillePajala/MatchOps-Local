import {
  enteredBlocks,
  hasRastit,
  liveEnteredBlock,
  markRastit,
  rastiSectionAt,
  rastiSections,
  rastiSuggestion,
  settleRastiChange,
  suggestionKey,
  tidyRastit,
  unmarkRastit,
  withRastiMinutes,
} from '../rasti';
import { ACTIVE_TIME_LIMITS, isPaused, startActiveTime } from '../activeTime';
import { normalizeTrainingSession, type ActivityBlock, type TrainingBlock } from '../types';
import { session } from '../../../tests/fixtures/training';

const T = Date.UTC(2026, 11, 18, 16, 0, 0);
const min = (m: number) => T + m * 60_000;

const act = (id: string, minutes: number, extra: Partial<ActivityBlock> = {}): ActivityBlock => ({
  id,
  type: 'activity',
  phase: 'main',
  minutes,
  drillId: null,
  title: id,
  ...extra,
});
const brk = (id: string, minutes = 5): ActivityBlock => ({ id, type: 'activity', phase: 'break', minutes, drillId: null });

/** Warm-up, three 8-minute harjoitteet, a break, a game. */
const plan = (): TrainingBlock[] => [act('warm', 10, { phase: 'warmup' }), act('a', 8), act('b', 8), act('c', 8), brk('br'), act('game', 20)];

describe('rastiSuggestion (owner Q1: "Merkitse rasteiksi")', () => {
  it('finds equal-length harjoitteet in a row, not the warm-up or a break', () => {
    expect(rastiSuggestion(plan())).toEqual({ first: 1, last: 3, minutes: 8 });
  });

  it('none when the lengths differ, or the run is already marked', () => {
    expect(rastiSuggestion([act('a', 8), act('b', 10)])).toBeNull();
    expect(rastiSuggestion(markRastit(plan(), 1, 3, 'r1'))).toBeNull();
  });

  it('an empty row (no drill, no title) is not suggested', () => {
    expect(rastiSuggestion([act('a', 8, { title: undefined }), act('b', 8, { title: undefined })])).toBeNull();
  });

  it('the key follows the blocks ("Ei nyt" hides it until they change)', () => {
    const p = plan();
    expect(suggestionKey(p, { first: 1, last: 3 })).toBe('a|b|c');
  });
});

describe('marking and the editor', () => {
  it('marks one section with the group count = the number of rastit; unmarks it', () => {
    const marked = markRastit(plan(), 1, 3, 'r1');
    expect(rastiSections(marked)).toEqual([{ id: 'r1', first: 1, last: 3, groups: 3 }]);
    expect(hasRastit(marked)).toBe(true);
    expect(rastiSectionAt(marked, 2)?.id).toBe('r1');
    expect(rastiSectionAt(marked, 5)).toBeNull();
    expect(hasRastit(unmarkRastit(marked, 'r1'))).toBe(false);
  });

  it('a minutes change applies to every rasti of the section', () => {
    const marked = markRastit(plan(), 1, 3, 'r1');
    expect(withRastiMinutes(marked, 2, 10).map((b) => b.minutes)).toEqual([10, 10, 10, 10, 5, 20]);
    expect(withRastiMinutes(plan(), 0, 12)[0].minutes).toBe(12);
  });

  it('a section broken by a reorder or a delete keeps only its adjacent rastit; one left unmarks', () => {
    const marked = markRastit(plan(), 1, 2, 'r1');
    // The game moved between the two rastit: neither run is two long any more.
    const moved = [marked[0], marked[1], marked[5], marked[2], marked[3], marked[4]];
    expect(hasRastit(tidyRastit(moved))).toBe(false);
    // Delete one of three: two stay a section.
    const three = markRastit(plan(), 1, 3, 'r1');
    expect(rastiSections(tidyRastit(three.filter((b) => b.id !== 'b')))).toEqual([{ id: 'r1', first: 1, last: 2, groups: 3 }]);
  });

  it('the stored session normalises the marks (break phase never a rasti)', () => {
    const marked = markRastit(plan(), 1, 3, 'r1');
    const withBadBreak = marked.map((b) => (b.id === 'br' ? { ...b, rasti: { section: 'r1', groups: 3 } } : b));
    const normalized = normalizeTrainingSession({ ...session(), blocks: withBadBreak });
    expect(normalized && rastiSections(normalized.blocks)).toEqual([{ id: 'r1', first: 1, last: 3, groups: 3 }]);
  });
});

describe('the run: Aktiivinen aika follows the plan', () => {
  const blocks = markRastit(plan(), 1, 3, 'r1');

  it('enteredBlocks catches up the blocks a sleeping phone skipped', () => {
    const prev = { sessionId: 'ts_1', blockIndex: 0, startedAt: min(0), extraSeconds: 0 };
    const next = { ...prev, blockIndex: 3, startedAt: min(26) };
    expect(enteredBlocks(prev, next, blocks)).toEqual([
      { index: 1, at: min(10) },
      { index: 2, at: min(18) },
      { index: 3, at: min(26) },
    ]);
  });

  it('a break block pauses the clock and its end resumes it; the coach Tauko stays', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 4, min(34), false, 'Tauko');
    expect(live.autoPause).toBe('break');
    live = liveEnteredBlock(live, blocks, 5, min(39), false, 'Peli');
    expect(isPaused(live)).toBe(false);
    expect(live.pauses).toEqual([{ from: min(34), to: min(39) }]);
  });

  it('rasti mode: the next round pauses for the change; it resumes by itself after the change time', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit');
    expect(isPaused(live)).toBe(false);
    live = liveEnteredBlock(live, blocks, 2, min(18), true, 'Rastit');
    expect(live.autoPause).toBe('rastiChange');
    expect(settleRastiChange(live, min(18) + 30_000)).toBe(live);
    const settled = settleRastiChange(live, min(25));
    expect(settled.pauses).toEqual([{ from: min(18), to: min(18) + ACTIVE_TIME_LIMITS.RASTI_CHANGE_MS }]);
    expect(settled.blocks?.map((b) => b.kind)).toEqual(['rasti', 'rasti']);
  });

  it('in flow mode the same blocks are drills and do not pause', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), false, 'a');
    live = liveEnteredBlock(live, blocks, 2, min(18), false, 'b');
    expect(isPaused(live)).toBe(false);
    expect(live.blocks?.map((b) => b.kind)).toEqual(['drill', 'drill']);
  });
});
