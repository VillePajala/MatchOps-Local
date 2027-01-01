/**
 * The plan list tells plans apart by opponent and day, not by the coach's own
 * team, which every plan starts with (robot coach "returning").
 * @critical
 */
import { planListRow } from './planListRow';
import { createPlan, duplicatePlan } from './storage';
import type { PlaytimePlan } from './types';

jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});

const OWN = 'Koivuniemi Keltainen';
const plan = (name: string, labels: string[]): PlaytimePlan =>
  createPlan({ name, players: [], gameCount: labels.length, formationId: '8v8-2-1-2-1-1', numberOfPeriods: 2, periodMinutes: 20, gameLabel: (i) => labels[i] });
const match = (opponentName: string, gameDate: string) => ({ teamName: OWN, opponentName, gameDate });
const row = (p: PlaytimePlan, matches: ReturnType<typeof match>[] = [], teams = [OWN]) =>
  planListRow(
    p,
    Object.fromEntries(matches.map((m, i) => [`game_${i + 1}_x`, m])),
    Object.fromEntries(matches.map((_m, i) => [`game_${i + 1}_x`, { planId: p.id, planGameId: p.games[i].id }])),
    teams,
    'fi',
  );

describe('planListRow', () => {
  it('a plan the app named shows its opponent and day instead of our own team', () => {
    const p = plan(`${OWN} – Lammen Pallo`, ['Lammen Pallo']);
    expect(row(p, [match('Lammen Pallo', '2027-01-09')])).toEqual({ title: 'Lammen Pallo', copyMark: '', facts: ['La 9.1.'] });
    // The opponent was changed on the match afterwards: the match is right.
    expect(row(p, [match('Rannan Veikot', '2027-01-09')]).title).toBe('Rannan Veikot');
    expect(p.name).toBe(`${OWN} – Lammen Pallo`);
  });

  it('works without a match: the planned game or the name gives the opponent', () => {
    expect(row(plan(`${OWN} – Lammen Pallo`, ['Lammen Pallo']))).toEqual({ title: 'Lammen Pallo', copyMark: '', facts: [] });
    expect(row(plan(`${OWN} – Lammen Pallo`, ['Peli 1'])).title).toBe('Lammen Pallo');
  });

  it('a copy is marked apart from the name, a copy of a copy too', () => {
    const original = plan(`${OWN} – Lammen Pallo`, ['Lammen Pallo']);
    const copy = duplicatePlan(original, ' (kopio)');
    expect(row(copy)).toEqual({ title: 'Lammen Pallo', copyMark: '(kopio)', facts: [] });
    expect(row(duplicatePlan(copy, ' (copy)')).copyMark).toBe('(kopio) (copy)');
  });

  it('a name the coach typed stays, with the opponents and days under it', () => {
    expect(row(plan('Derby', ['Lammen Pallo']), [match('Lammen Pallo', '2027-01-09')])).toEqual({
      title: 'Derby', copyMark: '', facts: ['Lammen Pallo', 'La 9.1.'],
    });
    expect(
      row(plan(`${OWN} 9.1.`, ['Peli 1', 'Peli 2', 'Peli 3']), [match('Lammen Pallo', '2027-01-09'), match('Rannan Veikot', '2027-01-10')]),
    ).toEqual({ title: `${OWN} 9.1.`, copyMark: '', facts: ['Lammen Pallo, Rannan Veikot', 'La 9.1. – Su 10.1.'] });
  });

  /** @edge-case */
  it('our own team is never taken for the opponent, and a similar team name is not cut', () => {
    expect(row(plan('Harkka', [OWN])).facts).toEqual([]);
    expect(row(plan('Koivuniemi Keltainen Juniorit', ['Lammen Pallo']))).toMatchObject({ title: 'Koivuniemi Keltainen Juniorit' });
  });
});
