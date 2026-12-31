/**
 * The timer's change card and the clock's colour, from the open groups.
 * @critical a coach reads names and times off this card on the touchline.
 */
import { mostUrgentAlert, nameGroup, NO_PROMPT, planPrompt } from './planPrompt';
import type { PlanGroup, PlanTurnStatus } from './planLayer';
import type { Player } from '@/types';

const players: Player[] = [
  { id: 'tq', name: 'Tomas Qvist' },
  { id: 'tv', name: 'Tomas Virta' },
  { id: 'mt', name: 'Muhammed Toor', nickname: 'Mukke' },
  { id: 'jt', name: 'Jasper Tuulmägi' },
];
const group = (timeSeconds: number, status: PlanTurnStatus, ...pairs: Array<[string, string | null]>): PlanGroup => ({
  timeSeconds,
  status,
  changes: pairs.map(([inPlayerId, outPlayerId]) => ({
    id: `${timeSeconds}-${inPlayerId}`, inPlayerId, outPlayerId, pair: { inPlayerId, outPlayerId },
  })),
  along: [],
  pairs: pairs.map(([inPlayerId, outPlayerId]) => ({ inPlayerId, outPlayerId })),
});

describe('nameGroup', () => {
  it('names who comes on and goes off, by full and by disc name, unique in the squad', () => {
    expect(nameGroup(group(600, 'late', ['tq', 'jt'], ['mt', null]), players)).toEqual({
      timeSeconds: 600,
      status: 'late',
      inNames: ['Tomas Qvist', 'Muhammed Toor'],
      outNames: ['Jasper Tuulmägi'],
      inShortNames: ['Tomas Q.', 'Mukke'],
      outShortNames: ['Jasper'],
      swapNames: [],
      swapShortNames: [],
    });
  });

  it('a position swap is neither on nor off', () => {
    const named = nameGroup(group(600, 'next', ['tq', 'jt'], ['jt', 'tq']), players);
    expect(named).toMatchObject({ inNames: [], outNames: [], swapNames: ['Tomas Qvist', 'Jasper Tuulmägi'] });
  });

  it('in a chain only the middle player changes position', () => {
    const named = nameGroup(group(600, 'next', ['mt', 'tq'], ['tq', 'jt']), players);
    expect(named).toMatchObject({ inShortNames: ['Mukke'], outShortNames: ['Jasper'], swapShortNames: ['Tomas Q.'] });
  });

  it('leaves out a deleted player', () => {
    expect(nameGroup(group(600, 'late', ['tq', 'gone']), players).outNames).toEqual([]);
  });
});

describe('planPrompt', () => {
  it('has nothing to say without open changes', () => {
    expect(planPrompt([], players)).toBe(NO_PROMPT);
  });

  it('shows the first group ahead, quiet, then orange in its last minute', () => {
    expect(planPrompt([group(600, 'planned', ['tq', 'jt']), group(900, 'planned', ['mt', 'tv'])], players)).toMatchObject({
      current: { timeSeconds: 600 }, subIds: ['600-tq'], earlier: 0, alertLevel: 'none',
    });
    expect(planPrompt([group(600, 'next', ['tq', 'jt'])], players).alertLevel).toBe('warning');
  });

  it('the latest late group goes first, the older ones are counted, and the clock is red', () => {
    const groups = [group(300, 'late', ['tq', 'jt']), group(600, 'late', ['mt', 'tv']), group(630, 'next', ['jt', 'tq'])];
    expect(planPrompt(groups, players)).toMatchObject({
      current: { timeSeconds: 600, status: 'late' }, subIds: ['600-mt'], earlier: 1, alertLevel: 'due',
    });
  });
});

it('the more urgent of two clock colours wins', () => {
  expect(mostUrgentAlert('none', 'warning')).toBe('warning');
  expect(mostUrgentAlert('due', 'warning')).toBe('due');
  expect(mostUrgentAlert('none', 'none')).toBe('none');
});
