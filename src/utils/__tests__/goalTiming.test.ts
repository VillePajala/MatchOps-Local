import type { GameEvent } from '@/types';
import { isUntimedEvent, orderEventsByTime, hasUntimedGoal } from '../goalTiming';

const ev = (over: Partial<GameEvent>): GameEvent => ({ id: 'e', type: 'goal', time: 0, ...over });

describe('isUntimedEvent', () => {
  /** @critical a cloud round trip drops the flag and keeps time 0 - both must read the same */
  it('reads a flagged goal and a goal at time 0 as untimed', () => {
    expect(isUntimedEvent(ev({ time: 0, timeUnknown: true }))).toBe(true);
    expect(isUntimedEvent(ev({ time: 0 }))).toBe(true);
    expect(isUntimedEvent(ev({ type: 'opponentGoal', time: 0 }))).toBe(true);
  });

  it('reads a goal with clock time as timed', () => {
    expect(isUntimedEvent(ev({ time: 61 }))).toBe(false);
    expect(isUntimedEvent(ev({ type: 'opponentGoal', time: 600 }))).toBe(false);
  });

  it('never treats other event types as untimed', () => {
    expect(isUntimedEvent(ev({ type: 'note', time: 0 }))).toBe(false);
    expect(isUntimedEvent(ev({ type: 'substitution', time: 0 }))).toBe(false);
  });
});

describe('orderEventsByTime', () => {
  /** @critical one goal order for every output: timed by time, then untimed in event order */
  it('puts timed goals by time first, then untimed ones in their recorded order', () => {
    const events = [
      ev({ id: 'u1', time: 0, timeUnknown: true }),
      ev({ id: 't2', time: 900 }),
      ev({ id: 'u2', type: 'opponentGoal', time: 0 }),
      ev({ id: 't1', time: 120 }),
      ev({ id: 'u3', time: 0, timeUnknown: true }),
    ];
    expect(orderEventsByTime(events).map((e) => e.id)).toEqual(['t1', 't2', 'u1', 'u2', 'u3']);
  });

  it('does not mutate the input', () => {
    const events = [ev({ id: 'b', time: 20 }), ev({ id: 'a', time: 10 })];
    orderEventsByTime(events);
    expect(events.map((e) => e.id)).toEqual(['b', 'a']);
  });

  it('keeps equal times in their recorded order', () => {
    const events = [ev({ id: 'x', time: 30 }), ev({ id: 'y', time: 30 })];
    expect(orderEventsByTime(events).map((e) => e.id)).toEqual(['x', 'y']);
  });
});

describe('hasUntimedGoal', () => {
  it('is true only when some goal has no time', () => {
    expect(hasUntimedGoal([ev({ time: 30 }), ev({ type: 'note', time: 0 })])).toBe(false);
    expect(hasUntimedGoal([ev({ time: 30 }), ev({ type: 'opponentGoal', time: 0 })])).toBe(true);
  });
});
