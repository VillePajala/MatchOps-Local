import { edgeScrollStep } from '../useDragReorder';
import {
  endedSets,
  enteredBlocks,
  evenRoundMinutes,
  hasRastit,
  isRastiEligible,
  liveEnteredBlock,
  markRastit,
  markSelection,
  movePlan,
  rastiCue,
  rastiSectionAt,
  rastiSections,
  remarkRastit,
  replaceKeepingPlace,
  restoreRemoved,
  roundsText,
  setName,
  setsChanged,
  setTitle,
  tidyRastit,
  unmarkRastit,
  withRastiMinutes,
  withSetMinutes,
} from '../rasti';
import {
  ACTIVE_TIME_LIMITS,
  activeBlockRows,
  activeStats,
  finishActiveTime,
  isPaused,
  openPauseKind,
  pauseActive,
  pauseOverdue,
  parseLiveActiveTime,
  resumeActive,
  startActiveTime,
  waitingSince,
} from '../activeTime';
import { normalizeTrainingSession, type ActivityBlock, type TrainingBlock } from '../types';
import { startTimer, type PracticeTimer } from '../practiceCardLogic';
import { advanceTimer } from '../practiceRun';
import { session } from '../../../tests/fixtures/training';
import type { TFunction } from 'i18next';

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
    // C2: the group count follows the number of rastit.
    expect(rastiSections(tidyRastit(three.filter((b) => b.id !== 'b')))).toEqual([{ id: 'r1', first: 1, last: 2, groups: 2 }]);
  });

  it('the stored session normalises the marks (break phase never a rasti)', () => {
    const marked = markRastit(plan(), 1, 3, 'r1');
    const withBadBreak = marked.map((b) => (b.id === 'br' ? { ...b, rasti: { section: 'r1', groups: 3 } } : b));
    const normalized = normalizeTrainingSession({ ...session(), blocks: withBadBreak });
    expect(normalized && rastiSections(normalized.blocks)).toEqual([{ id: 'r1', first: 1, last: 3, groups: 3 }]);
  });
});

describe('Kumoa when the plan changed since (T28 "D")', () => {
  const ids = (bs: readonly TrainingBlock[]) => bs.map((b) => b.id);

  it('restoreRemoved puts each removed row back after the row it followed, keeping later edits', () => {
    const before = plan();
    // b and game removed; then "new" added at the top and the break moved up.
    const after = before.filter((b) => b.id !== 'b' && b.id !== 'game');
    const edited = [act('new', 5), after[0], after[1], after[3], after[2]];
    expect(ids(restoreRemoved(edited, before, ['b', 'game']))).toEqual(['new', 'warm', 'a', 'b', 'br', 'game', 'c']);
    // Nothing earlier left: to the top. Already back: not twice.
    expect(ids(restoreRemoved([act('x', 5)], before, ['warm']))).toEqual(['warm', 'x']);
    expect(ids(restoreRemoved(before, before, ['a']))).toEqual(ids(before));
  });

  it('restoreRemoved brings a set back whole while its rows are adjacent again', () => {
    const before = markRastit(plan(), 1, 2, 'r1');
    const after = tidyRastit(before.filter((b) => b.id !== 'a'));
    expect(hasRastit(after)).toBe(false);
    expect(rastiSections(restoreRemoved(after, before, ['a']))).toEqual([{ id: 'r1', first: 1, last: 2, groups: 2 }]);
  });

  it('remarkRastit marks the set again on the rows still adjacent; a split set stays ordinary', () => {
    const before = markRastit(plan(), 1, 3, 'r1');
    const unmarked = unmarkRastit(before, 'r1');
    const renamed = unmarked.map((b) => (b.id === 'game' ? { ...b, minutes: 25 } : b));
    const back = remarkRastit(renamed, before, 'r1');
    expect(rastiSections(back)).toEqual([{ id: 'r1', first: 1, last: 3, groups: 3 }]);
    expect(back[5].minutes).toBe(25);
    // The game moved between a and b: only b, c are still a run.
    const moved = [unmarked[0], unmarked[1], unmarked[5], unmarked[2], unmarked[3], unmarked[4]];
    expect(rastiSections(remarkRastit(moved, before, 'r1'))).toEqual([{ id: 'r1', first: 3, last: 4, groups: 2 }]);
  });
});

describe('the run: Aktiivinen aika follows the plan', () => {
  const blocks = markRastit(plan(), 1, 3, 'r1');

  /**
   * Verifier r35 (a live run): the change pauses must start the moment the change happens on screen,
   * and a late "Aloita kierros" never skips a round. The run is stepped a second at a time exactly as
   * PracticeCard does it (advanceTimer -> enteredBlocks -> liveEnteredBlock; a press = resumeActive).
   * Owner rules: the countdown / end time never stops; the measurement pauses from the change until
   * "Aloita kierros N"; a round's active time starts at the press (so a late press shortens the round).
   * @critical
   */
  describe('a live run stepped second by second (no drift, no skipped round)', () => {
    const sec = (m: number, s = 0) => min(m) + s * 1000;
    const simulate = (presses: number[], until: number, jumps: { at: number; to: number }[] = []) => {
      let timer: PracticeTimer | null = startTimer(min(0));
      let live = liveEnteredBlock(startActiveTime(min(0), { source: 'run' }), blocks, 0, min(0), true, 'warm');
      const shown: { round: number | null; at: number }[] = [];
      const pending = [...presses];
      for (let now = min(0); now <= until && timer; now += 1000) {
        const jump = jumps.find((j) => j.at === now);
        if (jump) now = jump.to;
        const result = advanceTimer(timer, blocks, now);
        if (result.advanced > 0) {
          const next = result.finished ? null : result.timer;
          if (next) {
            let from = timer.blockIndex;
            for (const e of enteredBlocks(timer, next, blocks)) {
              live = liveEnteredBlock(live, blocks, e.index, e.at, true, `b${e.index}`, from);
              from = e.index;
            }
            shown.push({ round: next.blockIndex, at: now });
          }
          timer = next;
        }
        if (pending.length && now >= pending[0] && live.autoPause === 'rastiChange') {
          live = resumeActive(live, now);
          pending.shift();
        }
      }
      return { live, shown };
    };

    it('each change pause starts when its round ends on screen and ends at the press; a late press only shortens the round', () => {
      const { live, shown } = simulate([sec(12, 20), sec(19, 10), sec(30, 10)], min(40));
      // The screen moved on at the scheduled round ends (the countdown never stops).
      expect(shown.slice(0, 4)).toEqual([
        { round: 1, at: min(10) },
        { round: 2, at: min(18) },
        { round: 3, at: min(26) },
        { round: 4, at: min(34) },
      ]);
      expect(live.pauses).toEqual([
        { from: min(10), to: sec(12, 20), kind: 'rastiStart' },
        { from: min(18), to: sec(19, 10), kind: 'rastiChange' },
        // "Aloita kierros 3" 4:10 late: round 3 still runs, 18.30.10-18.34 (the rest of its 8 min).
        { from: min(26), to: sec(30, 10), kind: 'rastiChange' },
        { from: min(34), to: min(39), kind: 'break' },
      ]);
      // Every round is noted - none skipped.
      expect(live.blocks?.map((b) => [b.blockIndex, b.at])).toEqual([
        [0, min(0)],
        [1, min(10)],
        [2, min(18)],
        [3, min(26)],
        [4, min(34)],
        [5, min(39)],
      ]);
    });

    it('a phone that slept through rounds catches up: every round noted at its scheduled time, the unanswered change runs on', () => {
      // Round 1 answered at 18.12.20, then the screen is off from 18.15 to 18.40.
      const { live } = simulate([sec(12, 20)], min(41), [{ at: min(15), to: min(40) }]);
      expect(live.blocks?.map((b) => [b.blockIndex, b.at])).toEqual([
        [0, min(0)],
        [1, min(10)],
        [2, min(18)],
        [3, min(26)],
        [4, min(34)],
        [5, min(39)],
      ]);
      expect(live.pauses).toEqual([
        { from: min(10), to: sec(12, 20), kind: 'rastiStart' },
        // Change 1 was never answered: one pause, unbroken through round 3, ended by the set's end (rule 13).
        { from: min(18), to: min(34), kind: 'rastiChange' },
        { from: min(34), to: min(39), kind: 'break' },
      ]);
    });
  });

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
    // Each pause names why it happened (the measurement editor locks a break block's).
    expect(live.pauses).toEqual([{ from: min(34), to: min(39), kind: 'break' }]);
  });

  it('rasti mode (Q5): the set start and every change pause the clock; it never resumes by itself', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit');
    // Round 1 of a set: forming the groups is a pause (RASTI_SET_START_PAUSES).
    expect(live.autoPause).toBe('rastiChange');
    live = resumeActive(live, min(11)); // "Aloita kierros 1"
    live = liveEnteredBlock(live, blocks, 2, min(18), true, 'Rastit');
    expect(live.autoPause).toBe('rastiChange');
    // No auto-resume: the next round still finds the clock paused from the change before.
    live = liveEnteredBlock(live, blocks, 3, min(26), true, 'Rastit');
    expect(isPaused(live)).toBe(true);
    expect(live.pauses).toEqual([
      { from: min(10), to: min(11), kind: 'rastiStart' },
      { from: min(18), kind: 'rastiChange' },
    ]);
    expect(live.blocks?.map((b) => [b.kind, b.section])).toEqual([
      ['rasti', 'r1'],
      ['rasti', 'r1'],
      ['rasti', 'r1'],
    ]);
  });

  it('going back a round (⏮) neither pauses nor cues', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 2, min(18), true, 'Rastit');
    live = resumeActive(live, min(18));
    live = liveEnteredBlock(live, blocks, 1, min(19), true, 'Rastit');
    expect(isPaused(live)).toBe(false);
    const timer = (blockIndex: number, startedAt: number) => ({ sessionId: 's', blockIndex, startedAt, extraSeconds: 0 });
    expect(rastiCue(timer(2, min(18)), timer(1, min(19)), blocks, min(19))).toBeNull();
  });

  /** Rule 13 (verifier): a change pause the coach did not answer ends when the run leaves that change. */
  it('an open change pause ends on ⏮, at a break and on leaving the set; a coach Tauko stays', () => {
    // ⏭ into round 2 (VAIHTO + pause), then ⏮ without "Aloita kierros 2": the pause ends at the ⏮.
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit');
    live = resumeActive(live, min(11));
    live = liveEnteredBlock(live, blocks, 2, min(12), true, 'Rastit');
    expect(live.autoPause).toBe('rastiChange');
    live = liveEnteredBlock(live, blocks, 1, min(13), true, 'Rastit', 2);
    expect(isPaused(live)).toBe(false);
    expect(live.pauses).toEqual([
      { from: min(10), to: min(11), kind: 'rastiStart' },
      { from: min(12), to: min(13), kind: 'rastiChange' },
    ]);
    // From round 1 back into the warm-up: the set-start pause does not follow it.
    live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit', 0);
    live = liveEnteredBlock(live, blocks, 0, min(11), true, 'Lämmittely', 1);
    expect(isPaused(live)).toBe(false);
    // An unanswered change into the break: the break's own pause takes over, so the break's end resumes.
    live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 3, min(26), true, 'Rastit', 2);
    live = liveEnteredBlock(live, blocks, 4, min(34), true, 'Tauko', 3);
    expect(live.autoPause).toBe('break');
    live = liveEnteredBlock(live, blocks, 5, min(39), true, 'Peli', 4);
    expect(isPaused(live)).toBe(false);
    // A round after an unanswered change: one pause, unbroken (no new "from", no early reminder).
    live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 2, min(18), true, 'Rastit', 1);
    live = liveEnteredBlock(live, blocks, 3, min(26), true, 'Rastit', 2);
    expect(live.pauses).toEqual([{ from: min(18), kind: 'rastiChange' }]);
    // A pause the coach made (Tauko) is the coach's: going back keeps it.
    live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit', 0);
    live = resumeActive(live, min(11));
    live = pauseActive(live, min(12));
    live = liveEnteredBlock(live, blocks, 0, min(13), true, 'Lämmittely', 1);
    expect(isPaused(live)).toBe(true);
  });

  it('the 3-minute reminder for a rasti pause that has lasted 3 min', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit');
    expect(pauseOverdue(live, min(10) + ACTIVE_TIME_LIMITS.PAUSE_REMIND_MS - 1)).toBe(false);
    expect(pauseOverdue(live, min(10) + ACTIVE_TIME_LIMITS.PAUSE_REMIND_MS)).toBe(true);
    expect(pauseOverdue(resumeActive(live, min(11)), min(30))).toBe(false);
  });

  it('in flow mode the same blocks are drills and do not pause', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), false, 'a');
    live = liveEnteredBlock(live, blocks, 2, min(18), false, 'b');
    expect(isPaused(live)).toBe(false);
    expect(live.blocks?.map((b) => b.kind)).toEqual(['drill', 'drill']);
  });
});

const timer = (blockIndex: number, startedAt: number) => ({ sessionId: 's', blockIndex, startedAt, extraSeconds: 0 });

describe('the cues (rules 14-15)', () => {
  // Two sets in a row: a, b (set r1) then c, d (set r2).
  const two = (): TrainingBlock[] =>
    tidyRastit([act('w', 10), act('a', 8, { rasti: { section: 'r1', groups: 2 } }), act('b', 8, { rasti: { section: 'r1', groups: 2 } }), act('c', 6, { rasti: { section: 'r2', groups: 2 } }), act('d', 6, { rasti: { section: 'r2', groups: 2 } })]);

  it('the new-set cue on set 1 and straight from set 1 into set 2; VAIHTO inside a set', () => {
    const bs = two();
    expect(rastiCue(timer(0, min(0)), timer(1, min(10)), bs, min(10))?.kind).toBe('setStart');
    expect(rastiCue(timer(1, min(10)), timer(2, min(18)), bs, min(18))?.kind).toBe('change');
    const intoTwo = rastiCue(timer(2, min(18)), timer(3, min(26)), bs, min(26));
    expect(intoTwo?.kind).toBe('setStart');
    expect(intoTwo?.section.id).toBe('r2');
  });

  it('no cue for a change 60 s ago or more (a phone that slept catches up silently)', () => {
    const bs = two();
    expect(rastiCue(timer(1, min(10)), timer(2, min(18)), bs, min(18) + ACTIVE_TIME_LIMITS.RASTI_CHANGE_MS - 1)).not.toBeNull();
    expect(rastiCue(timer(1, min(10)), timer(2, min(18)), bs, min(18) + ACTIVE_TIME_LIMITS.RASTI_CHANGE_MS)).toBeNull();
  });

  it('summary rows: two 3 × 10 sets with the same name stay two rows (rule 17); old marks fall back to the name', () => {
    const name = 'Rastit · 3 × 10 min';
    const marks = [0, 1, 2, 4, 5, 6].map((blockIndex, i) => ({ blockIndex, at: min(i * 10), name, kind: 'rasti' as const, section: i < 3 ? 's1' : 's2' }));
    const record = { blocks: marks, pauses: [], endedAt: min(60) };
    expect(activeBlockRows(record)).toHaveLength(2);
    const old = { ...record, blocks: marks.map(({ section: _s, ...m }) => m) };
    expect(activeBlockRows(old)).toHaveLength(1);
    // The live measurement keeps the section on the stored record.
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, two(), 1, min(1), true, 'Rastit 1');
    expect(finishActiveTime(live, min(2)).blocks?.[0].section).toBe('r1');
  });
});

describe('choosing the rastit (rules 3-6)', () => {
  it('eligibility: breaks, groups parts and empty rows have no circle; warm-up drills do', () => {
    expect(isRastiEligible(act('w', 10, { phase: 'warmup' }))).toBe(true);
    expect(isRastiEligible(brk('br'))).toBe(false);
    expect(isRastiEligible(act('e', 10, { title: undefined }))).toBe(false);
    expect(isRastiEligible(act('e', 10, { title: '  ' }))).toBe(false);
    expect(isRastiEligible(act('d', 10, { title: undefined, drillId: 'd1' }))).toBe(true);
  });

  it('non-adjacent picks with a break and a set between them move to the topmost pick, at their average minutes', () => {
    // a(8) br [s1: x, y] c(12) -> pick a and c.
    const bs = tidyRastit([act('a', 8), brk('br'), act('x', 6, { rasti: { section: 's1', groups: 2 } }), act('y', 6, { rasti: { section: 's1', groups: 2 } }), act('c', 12)]);
    const out = markSelection(bs, ['c', 'a'], 'new');
    expect(out.map((b) => b.id)).toEqual(['a', 'c', 'br', 'x', 'y']);
    // r38 A16: (8 + 12) / 2 = 10 - the set lasts as long as the drills it replaced.
    expect(out.slice(0, 2).map((b) => b.minutes)).toEqual([10, 10]);
    expect(rastiSections(out).map((s) => [s.id, s.first, s.last, s.groups])).toEqual([
      ['new', 0, 1, 2],
      ['s1', 3, 4, 2],
    ]);
  });

  it('picks inside an existing set: the picks leave it; it keeps 2+ or ends; a 4th rasti joins by ticking all four', () => {
    const three = tidyRastit([act('x', 6, { rasti: { section: 's1', groups: 3 } }), act('y', 6, { rasti: { section: 's1', groups: 3 } }), act('z', 6, { rasti: { section: 's1', groups: 3 } }), act('n', 9)]);
    // Split: pick y and n. x and z keep their set; the new set's place (inside it) moves to just after it.
    const split = markSelection(three, ['y', 'n'], 'new');
    expect(split.map((b) => b.id)).toEqual(['x', 'z', 'y', 'n']);
    expect(rastiSections(split).map((s) => [s.id, s.groups])).toEqual([
      ['s1', 2],
      ['new', 2],
    ]);
    expect(split.slice(2).map((b) => b.minutes)).toEqual([8, 8]); // (6 + 9) / 2 = 7.5 -> 8
    // Merge: tick the three and the new drill -> one set of four.
    const merged = markSelection(three, ['x', 'y', 'z', 'n'], 'big');
    expect(rastiSections(merged)).toEqual([{ id: 'big', first: 0, last: 3, groups: 4 }]);
    // Ends: a pick leaves a 2-set, whose one rasti left loses its mark.
    const two = tidyRastit([act('p', 6, { rasti: { section: 's2', groups: 2 } }), act('q', 6, { rasti: { section: 's2', groups: 2 } }), act('m', 7)]);
    const ended = markSelection(two, ['q', 'm'], 'new');
    expect(rastiSections(ended).map((s) => s.id)).toEqual(['new']);
    expect(ended[0]).not.toHaveProperty('rasti');
  });

  it('fewer than 2 or more than 6 picks change nothing; an ineligible pick does not count', () => {
    const bs = [act('a', 5), act('b', 5), brk('br'), act('c', 5), act('d', 5), act('e', 5), act('f', 5), act('g', 5)];
    expect(markSelection(bs, ['a'])).toBe(bs);
    expect(markSelection(bs, ['a', 'br'])).toBe(bs);
    expect(markSelection(bs, ['a', 'b', 'c', 'd', 'e', 'f', 'g'])).toBe(bs);
  });

  it('the 1-minute floor: 0-minute picks give every rasti 1 min; the set stepper never goes under 1', () => {
    expect(markSelection([act('a', 0), act('b', 10)], ['a', 'b'], 's').map((b) => b.minutes)).toEqual([5, 5]);
    const out = markSelection([act('a', 0), act('b', 0)], ['a', 'b'], 's');
    expect(out.map((b) => b.minutes)).toEqual([1, 1]);
    expect(withSetMinutes(out, 's', 0).map((b) => b.minutes)).toEqual([1, 1]);
    expect(withRastiMinutes(out, 1, 7).map((b) => b.minutes)).toEqual([7, 7]);
  });
});

describe('keeping sets whole (rule 9)', () => {
  // x [a b c] y
  const base = (): TrainingBlock[] =>
    tidyRastit([act('x', 5), act('a', 8, { rasti: { section: 's', groups: 3 } }), act('b', 8, { rasti: { section: 's', groups: 3 } }), act('c', 8, { rasti: { section: 's', groups: 3 } }), act('y', 9)]);
  const ids = (bs: TrainingBlock[]) => bs.map((b) => b.id + ((b as ActivityBlock).rasti ? '*' : ''));

  it('(a) a row dragged inside a set lands directly after it', () => {
    expect(ids(movePlan(base(), { kind: 'drag', from: 4, to: 2 }))).toEqual(['x', 'a*', 'b*', 'c*', 'y']);
    expect(ids(movePlan(base(), { kind: 'drag', from: 0, to: 2 }))).toEqual(['a*', 'b*', 'c*', 'x', 'y']);
  });

  it('(a) ↑ / ↓ steps over the whole set', () => {
    expect(ids(movePlan(base(), { kind: 'step', index: 4, direction: -1 }))).toEqual(['x', 'y', 'a*', 'b*', 'c*']);
    expect(ids(movePlan(base(), { kind: 'step', index: 0, direction: 1 }))).toEqual(['a*', 'b*', 'c*', 'x', 'y']);
  });

  it('(b) a rasti moved out of its set leaves it; (e) a 2-set then ends', () => {
    const out = movePlan(base(), { kind: 'drag', from: 1, to: 4 });
    expect(ids(out)).toEqual(['x', 'b*', 'c*', 'y', 'a']);
    const two = tidyRastit([act('a', 8, { rasti: { section: 's', groups: 2 } }), act('b', 8, { rasti: { section: 's', groups: 2 } }), act('y', 9)]);
    const gone = movePlan(two, { kind: 'drag', from: 0, to: 2 });
    expect(ids(gone)).toEqual(['b', 'y', 'a']);
    expect(endedSets(two, gone)).toEqual(['s']);
  });

  it('(c) reordering inside a set is allowed', () => {
    expect(ids(movePlan(base(), { kind: 'drag', from: 1, to: 3 }))).toEqual(['x', 'b*', 'c*', 'a*', 'y']);
    expect(ids(movePlan(base(), { kind: 'step', index: 2, direction: 1 }))).toEqual(['x', 'a*', 'c*', 'b*', 'y']);
  });

  it('(d) replacing a drill keeps the id, the minutes and the mark', () => {
    const old = base()[2] as ActivityBlock;
    const out = replaceKeepingPlace(old, act('new', 20, { title: 'New drill', drillId: 'd9' }));
    expect(out).toMatchObject({ id: 'b', minutes: 8, title: 'New drill', drillId: 'd9', rasti: old.rasti });
  });

  it('(f) setsChanged tells a removal that changed a set', () => {
    const bs = base();
    expect(setsChanged(bs, tidyRastit(bs.filter((b) => b.id !== 'b')))).toBe(true);
    expect(setsChanged(bs, tidyRastit(bs.filter((b) => b.id !== 'y')))).toBe(false);
  });
});

describe('names and uneven rounds (rules 16, 21)', () => {
  const t = ((_key: string, fallback: string, o?: Record<string, unknown>) =>
    fallback.replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(o?.[k]))) as unknown as TFunction;
  const two = (): TrainingBlock[] =>
    tidyRastit([act('a', 8, { rasti: { section: 'r1', groups: 2 } }), act('b', 8, { rasti: { section: 'r1', groups: 2 } }), act('g', 5), act('c', 6, { rasti: { section: 'r2', groups: 2 } }), act('d', 9, { rasti: { section: 'r2', groups: 2 } })]);

  it('several sets are numbered; one set is just "Stations"', () => {
    const bs = two();
    const [s1, s2] = rastiSections(bs);
    expect(setTitle(t, bs, s1)).toBe('Station set 1 · 2 × 8 min');
    expect(setName(t, bs, s2.id)).toBe('Station set 2');
    const one = bs.slice(0, 3);
    expect(setTitle(t, one, rastiSections(one)[0])).toBe('Stations · 2 × 8 min');
  });

  it('uneven old rounds read as a total', () => {
    const bs = two();
    const s2 = rastiSections(bs)[1];
    expect(evenRoundMinutes(bs, s2)).toBeNull();
    expect(roundsText(t, bs, s2)).toBe('2 rounds · 15 min');
  });
});

/**
 * r36 T32 (owner 2026-12-19, variant A + the logic review): ONE takeover rule at plan boundaries,
 * ONE reminder for every pause that waits for the coach, the summary's split.
 * @critical
 */
describe('r36: one measurement model across the run views', () => {
  const blocks = markRastit(plan(), 1, 3, 'r1');
  const REMIND = ACTIVE_TIME_LIMITS.PAUSE_REMIND_MS;

  it('a drink break takes over an open Tauko and resumes the measurement by itself at its end', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = pauseActive(live, min(32)); // the coach's Tauko 2 min before the break
    live = liveEnteredBlock(live, blocks, 4, min(34), false, 'Juomatauko', 3);
    expect(openPauseKind(live)).toBe('break');
    expect(live.autoPause).toBe('break');
    live = liveEnteredBlock(live, blocks, 5, min(39), false, 'Peli', 4);
    expect(isPaused(live)).toBe(false);
    expect(live.pauses).toEqual([
      { from: min(32), to: min(34), kind: 'coach' },
      { from: min(34), to: min(39), kind: 'break' },
    ]);
    // One real stop (touching pauses), of the later kind.
    const stats = activeStats(live, min(40));
    expect(stats.pauseCount).toBe(1);
    expect(stats.longestPauseMs).toBe(7 * 60_000);
  });

  it('a Tauko pressed inside a break is the coach\'s own: it runs on into the next drill', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 4, min(34), false, 'Juomatauko', 3);
    live = resumeActive(live, min(35)); // Seuraava / Jatka ends the break's pause early
    live = pauseActive(live, min(36)); // then the coach's own Tauko
    live = liveEnteredBlock(live, blocks, 5, min(39), false, 'Peli', 4);
    expect(openPauseKind(live)).toBe('coach');
  });

  it('a rasti change takes over an open Tauko; ⏮ out of the unanswered change gives the coach\'s pause back', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit', 0);
    live = resumeActive(live, min(11));
    live = pauseActive(live, min(17)); // Tauko 1 min before the change
    live = liveEnteredBlock(live, blocks, 2, min(18), true, 'Rastit', 1);
    expect(openPauseKind(live)).toBe('rastiChange');
    expect(live.heldCoach).toBe(true);
    // The status line's timer and the reminder count from the Tauko (one stop).
    expect(waitingSince(live)).toBe(min(17));
    expect(pauseOverdue(live, min(17) + REMIND)).toBe(true);
    // ⏮ back to round 1: the change ends, the coach's pause comes back (never ends by itself).
    live = liveEnteredBlock(live, blocks, 1, min(19), true, 'Rastit', 2);
    expect(openPauseKind(live)).toBe('coach');
    expect(live.heldCoach).toBeUndefined();
    expect(live.pauses.slice(1)).toEqual([
      { from: min(17), to: min(18), kind: 'coach' },
      { from: min(18), to: min(19), kind: 'rastiChange' },
      { from: min(19), kind: 'coach' },
    ]);
  });

  it('"Aloita kierros N" after a takeover ends the whole stop; it counts once', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit', 0);
    live = resumeActive(live, min(11));
    live = pauseActive(live, min(17));
    live = liveEnteredBlock(live, blocks, 2, min(18), true, 'Rastit', 1);
    live = resumeActive(live, min(19)); // "Aloita kierros 2"
    expect(isPaused(live)).toBe(false);
    expect(live.heldCoach).toBeUndefined();
    const record = finishActiveTime(live, min(20));
    expect(activeStats(record, record.endedAt).pauseCount).toBe(2); // the set start + the Tauko→change stop
  });

  it('an unanswered change running into the next set\'s start is cut and re-opened as the set start', () => {
    const two = markRastit(markRastit([act('a', 8), act('b', 8), act('c', 8), act('d', 8)], 0, 1, 's1'), 2, 3, 's2');
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, two, 0, min(0), true, 'Rastit 1');
    live = resumeActive(live, min(1));
    live = liveEnteredBlock(live, two, 1, min(8), true, 'Rastit 1', 0); // change, never answered
    live = liveEnteredBlock(live, two, 2, min(16), true, 'Rastit 2', 1); // set 2 starts
    expect(openPauseKind(live)).toBe('rastiStart');
    expect(live.pauses.slice(1)).toEqual([
      { from: min(8), to: min(16), kind: 'rastiChange' },
      { from: min(16), kind: 'rastiStart' },
    ]);
  });

  it('a break straight into a set start: one stop, and the reminder counts from the set start (the break was planned)', () => {
    const b = markRastit([act('w', 10), brk('br', 3), act('a', 8), act('b', 8)], 2, 3, 's');
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, b, 1, min(10), true, 'Juomatauko', 0);
    expect(pauseOverdue(live, min(10) + REMIND)).toBe(false); // a plan break never reminds
    live = liveEnteredBlock(live, b, 2, min(13), true, 'Rastit', 1);
    expect(openPauseKind(live)).toBe('rastiStart');
    expect(waitingSince(live)).toBe(min(13));
    expect(pauseOverdue(live, min(13) + REMIND - 1)).toBe(false);
    expect(pauseOverdue(live, min(13) + REMIND)).toBe(true);
    expect(activeStats(live, min(17)).pauseCount).toBe(1);
  });

  it('ONE reminder rule: the coach\'s own Tauko in an ordinary run reminds at 3 min too', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = pauseActive(live, min(5));
    expect(pauseOverdue(live, min(5) + REMIND - 1)).toBe(false);
    expect(pauseOverdue(live, min(5) + REMIND)).toBe(true);
  });

  it('the clock: its wait and its pauses remind at 3 min (was 2 min)', () => {
    let clock = startActiveTime(min(0), { source: 'clock', plannedMinutes: 60 }, true);
    expect(openPauseKind(clock)).toBe('wait');
    expect(pauseOverdue(clock, min(2))).toBe(false);
    expect(pauseOverdue(clock, min(3))).toBe(true);
    clock = resumeActive(clock, min(4));
    clock = pauseActive(clock, min(10));
    expect(openPauseKind(clock)).toBe('coach');
    expect(pauseOverdue(clock, min(12))).toBe(false);
    expect(pauseOverdue(clock, min(13))).toBe(true);
  });

  /** Owner 2026-12-19: only pauses - the summary counts stops (touching pauses are one), no reasons. */
  it('the summary counts the stops and the longest, whatever their reason', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = pauseActive(live, min(2));
    live = resumeActive(live, min(3));
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit', 0);
    live = resumeActive(live, min(11));
    live = liveEnteredBlock(live, blocks, 2, min(18), true, 'Rastit', 1);
    live = resumeActive(live, min(19));
    live = liveEnteredBlock(live, blocks, 3, min(26), true, 'Rastit', 2);
    live = resumeActive(live, min(27));
    live = liveEnteredBlock(live, blocks, 4, min(34), true, 'Juomatauko', 3);
    live = liveEnteredBlock(live, blocks, 5, min(39), true, 'Peli', 4);
    const record = finishActiveTime(live, min(59));
    expect(activeStats(record, record.endedAt)).toMatchObject({ pauseCount: 5, longestPauseMs: 5 * 60_000 });
    let clock = startActiveTime(min(0), { source: 'clock', plannedMinutes: 60 }, true);
    clock = resumeActive(clock, min(2));
    clock = pauseActive(clock, min(10));
    clock = resumeActive(clock, min(11));
    const done = finishActiveTime(clock, min(60));
    expect(activeStats(done, done.endedAt)).toMatchObject({ pauseCount: 2, longestPauseMs: 2 * 60_000 });
  });

  it('the live flag survives a reload (localStorage) only with an open change pause', () => {
    let live = startActiveTime(min(0), { source: 'run' });
    live = liveEnteredBlock(live, blocks, 1, min(10), true, 'Rastit', 0);
    live = resumeActive(live, min(11));
    live = pauseActive(live, min(17));
    live = liveEnteredBlock(live, blocks, 2, min(18), true, 'Rastit', 1);
    expect(parseLiveActiveTime(JSON.parse(JSON.stringify(live)))?.heldCoach).toBe(true);
    expect(parseLiveActiveTime({ ...JSON.parse(JSON.stringify(resumeActive(live, min(19)))), heldCoach: true })?.heldCoach).toBeUndefined();
  });
});

/** r38 A27: the edge scroll ramps with the depth into the edge zone and the time spent there, capped. */
describe('edgeScrollStep', () => {
  it('is 0 outside the zone, small at first, at most 7 px a frame', () => {
    expect(edgeScrollStep(0, 1000)).toBe(0);
    expect(edgeScrollStep(10, 0)).toBe(1);
    expect(edgeScrollStep(56, 100)).toBeLessThan(edgeScrollStep(56, 600));
    expect(edgeScrollStep(20, 600)).toBeLessThan(edgeScrollStep(56, 600));
    expect(edgeScrollStep(500, 5000)).toBe(7);
  });
});
