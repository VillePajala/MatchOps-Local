import type { TFunction } from 'i18next';
import { buildPlanShareText } from '../planShareText';
import type { PlaytimePlan, PlanGame } from '../playtimePlanner/types';

/** Fallback-rendering t: the English default with {{vars}} filled in. */
const t = ((key: string, fallback?: string | Record<string, unknown>, opts?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = (typeof fallback === 'object' ? fallback : opts) ?? {};
  return text.replace(/\{\{(\w+)\}\}/g, (_, k: string) => String(vars[k] ?? ''));
}) as unknown as TFunction;

// 5v5-2-2: GK + 4 field slots, 2 x 15 min, two subs at half-time.
const game = (over: Partial<PlanGame> = {}): PlanGame => ({
  id: 'g1',
  label: 'Game 1',
  formationId: '5v5-2-2',
  numberOfPeriods: 2,
  periodMinutes: 15,
  included: true,
  startingSlots: [
    { slotId: 'gk', playerId: 'lumi' },
    { slotId: 's0', playerId: 'eetu' },
    { slotId: 's1', playerId: 'helmi' },
    { slotId: 's2', playerId: 'onni' },
    { slotId: 's3', playerId: 'siiri' },
  ],
  subs: [
    { id: 'x1', slotId: 's0', timeSeconds: 900, inPlayerId: 'aino' },
    { id: 'x2', slotId: 's1', timeSeconds: 900, inPlayerId: 'veeti' },
    { id: 'x3', slotId: 's2', timeSeconds: 900, inPlayerId: 'iida' },
    { id: 'x4', slotId: 's3', timeSeconds: 900, inPlayerId: 'leo' },
  ],
  absentIds: ['niilo'],
  ...over,
});

const names: Record<string, string> = {
  lumi: 'Lumi', eetu: 'Eetu', helmi: 'Helmi', onni: 'Onni', siiri: 'Siiri',
  aino: 'Aino', veeti: 'Veeti', iida: 'Iida', leo: 'Leo', niilo: 'Niilo',
};

const plan = (g: PlanGame): PlaytimePlan => ({
  id: 'p',
  name: 'Plan',
  version: 1,
  createdAt: 'x',
  updatedAt: 'x',
  players: Object.entries(names).map(([id, name]) => ({ id, name })),
  games: [g],
});

const meta = { teamName: 'Kotkat', opponent: 'Pallo-Veikot', date: '2027-01-09', time: '10:00', language: 'en' };

describe('buildPlanShareText', () => {
  /** @critical the share text a coach sends: match, starters, changes, absent (kept as is, owner review 2026-12-27) */
  it('lists the match, the starters with the keeper first, the changes and who is away', () => {
    const lines = buildPlanShareText(plan(game()), 'g1', meta, t)!.split('\n');
    expect(lines[0]).toBe('Kotkat – Pallo-Veikot');
    expect(lines).toContain('Starting: Lumi (GK), Eetu, Helmi, Onni, Siiri');
    expect(lines).toContain('Changes:');
    expect(lines).toContain('15:00 On: Aino, Veeti, Iida, Leo · Off: Eetu, Helmi, Onni, Siiri');
    expect(lines[lines.length - 1]).toBe('Away: Niilo');
  });

  it('never claims playing time', () => {
    const text = buildPlanShareText(plan(game()), 'g1', meta, t)!;
    expect(text).not.toMatch(/min\b|playing time/i);
  });

  it('returns null for a game the plan does not have', () => {
    expect(buildPlanShareText(plan(game()), 'nope', meta, t)).toBeNull();
  });
});
