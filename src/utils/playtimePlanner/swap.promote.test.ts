/**
 * promoteSubToStarter (audit bug 4): promoting a planned incomer to the
 * kickoff starter of their position never opens a "?" gap and never puts a
 * player in two places at once. Entries keep their slot and time.
 * @edge-case
 */
import { promoteSubToStarter } from './swap';
import { findSimultaneityConflicts } from './conflicts';
import { toEngineGame } from './adapter';
import { computeSlotSegments } from './minutes';
import type { PlanGame } from './types';

const game = (over: Partial<PlanGame> = {}): PlanGame => ({
  id: 'g1',
  label: 'Game 1',
  formationId: '5v5-2-2', // gk + s0..s3
  numberOfPeriods: 2,
  periodMinutes: 20,
  included: true,
  startingSlots: [
    { slotId: 'gk', playerId: 'gk' },
    { slotId: 's0', playerId: null },
    { slotId: 's1', playerId: 'b' },
    { slotId: 's2', playerId: 'c' },
    { slotId: 's3', playerId: 'd' },
  ],
  subs: [{ id: 'sT', slotId: 's0', timeSeconds: 20 * 60, inPlayerId: 'toor' }],
  ...over,
});

const emptySeconds = (g: PlanGame) => {
  const e = toEngineGame(g);
  return e.slots
    .flatMap((s) => computeSlotSegments(e, s.slotId))
    .filter((s) => s.playerId === null)
    .reduce((sum, s) => sum + s.endSeconds - s.startSeconds, 0);
};

describe('promoteSubToStarter', () => {
  it('empty kickoff spot: the incomer starts there and the stint row goes', () => {
    const out = promoteSubToStarter(game(), 'sT');
    expect(out?.startingSlots.find((s) => s.slotId === 's0')?.playerId).toBe('toor');
    expect(out?.subs).toEqual([]);
    expect(emptySeconds(out!)).toBe(0);
  });

  it('kickoff spot held by someone else: the two trade those entries (no gap)', () => {
    const g = game({
      startingSlots: game().startingSlots.map((s) => (s.slotId === 's0' ? { ...s, playerId: 'roope' } : s)),
    });
    const out = promoteSubToStarter(g, 'sT')!;
    expect(out.startingSlots.find((s) => s.slotId === 's0')?.playerId).toBe('toor');
    expect(out.subs).toEqual([{ id: 'sT', slotId: 's0', timeSeconds: 20 * 60, inPlayerId: 'roope' }]);
    expect(emptySeconds(out)).toBe(0);
  });

  it('refuses when the incomer already starts in another position (would leave a kickoff gap)', () => {
    // Audit repro: Toor starts #3 and comes off at 10' for Dan; he also comes
    // on at #0 at 20'. Promoting him at #0 used to empty #3's kickoff spot.
    const g = game({
      startingSlots: game().startingSlots.map((s) => (s.slotId === 's3' ? { ...s, playerId: 'toor' } : s)),
      subs: [...game().subs, { id: 'sD', slotId: 's3', timeSeconds: 10 * 60, inPlayerId: 'dan' }],
    });
    expect(promoteSubToStarter(g, 'sT')).toBeNull();
  });

  it('refuses when the incomer is planned on elsewhere while they would now be on here', () => {
    const g = game({
      subs: [...game().subs, { id: 'sX', slotId: 's2', timeSeconds: 5 * 60, inPlayerId: 'toor' }, { id: 'sY', slotId: 's2', timeSeconds: 15 * 60, inPlayerId: 'c' }],
    });
    expect(findSimultaneityConflicts(g)).toHaveLength(0);
    expect(promoteSubToStarter(g, 'sT')).toBeNull();
  });

  it('is a no-op (null) for an unknown stint or a stint that brings nobody on', () => {
    expect(promoteSubToStarter(game(), 'nope')).toBeNull();
    expect(promoteSubToStarter(game({ subs: [{ id: 'sT', slotId: 's0', timeSeconds: 600, inPlayerId: null }] }), 'sT')).toBeNull();
  });
});
