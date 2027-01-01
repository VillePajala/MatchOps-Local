/**
 * @critical - the page a coach hands to a head coach about one child. Every
 * line must be a fact the app recorded, dated, and nothing else.
 */
import {
  buildPlayerEvidence,
  DEFAULT_EVIDENCE_SECTIONS,
  type EvidenceInput,
  type EvidenceSections,
} from './playerEvidence';
import { scoreText } from '../../tests/utils/scoreText';

// Mirrors i18next: a counted key resolves its own plural, so the fallback here
// is whichever form the caller asked for, with {{count}} filled in.
const t = (_key: string, fallback: string, options?: Record<string, unknown>) =>
  fallback.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(options?.[name] ?? ''));

const all: EvidenceSections = { totals: true, competitions: true, notes: true, games: true };

const input: EvidenceInput = {
  playerName: 'Onni Virtanen',
  periodLabel: 'Seurakausi 25/26',
  gamesPlayed: 3,
  captaincies: 0,
  games: [
    { gameId: 'g1', gameDate: '2026-09-14', teamName: 'Kotkat', opponentName: 'PaU', homeOrAway: 'home', homeScore: 1, awayScore: 6, positions: ['cm'] },
    { gameId: 'g2', gameDate: '2026-09-21', teamName: 'Kotkat', opponentName: 'MP', homeOrAway: 'away', homeScore: 2, awayScore: 1, positions: ['cm', 'rb'] },
  ],
  stats: [
    { gameId: 'g2', date: '2026-09-21', opponentName: 'MP', goals: 0, assists: 1, points: 1, result: 'L', receivedFairPlayCard: false },
    { gameId: 'g1', date: '2026-09-14', opponentName: 'PaU', goals: 2, assists: 0, points: 2, result: 'L', receivedFairPlayCard: false },
    { gameId: 'x1', date: '2026-09-28', opponentName: 'Kultsu', goals: 1, assists: 0, points: 1, result: 'W', receivedFairPlayCard: false, isExternal: true },
  ],
  competitions: [
    { name: 'Aluesarja U10 25/26', games: 2, goals: 2, assists: 1 },
    { name: 'Kesäcup', games: 1, goals: 1, assists: 0 },
  ],
  notes: [
    { gameDate: '2026-09-21', opponentName: 'MP', text: 'Organised the back line himself.' },
    { gameDate: '2026-09-14', opponentName: 'PaU', text: 'Won the ball back three times late on.' },
  ],
  sections: all,
};

describe('buildPlayerEvidence', () => {
  it('states totals, competitions, dated notes and the game list, oldest first', () => {
    expect(buildPlayerEvidence(input, t).split('\n')).toEqual([
      'Onni Virtanen – player summary',
      'Seurakausi 25/26',
      '',
      'Games: 3',
      'Goals 3, assists 1, points 4',
      'Positions: Central mid 2, Right back 1',
      '',
      'Leagues and tournaments:',
      'Aluesarja U10 25/26: 2 games, 2 goals, 1 assist',
      'Kesäcup: 1 game, 1 goal',
      '',
      'Coach notes from the games:',
      '14.9. PaU: Won the ball back three times late on.',
      '21.9. MP: Organised the back line himself.',
      '',
      'Games:',
      scoreText('14.9. Kotkat–PaU 1–6 L | Central mid | 2 g'),
      scoreText('21.9. MP–Kotkat 2–1 L | Central mid/Right back | 1 a'),
      '28.9. Kultsu W | 1 g',
    ]);
  });

  /**
   * A game the coach could not sit and track is still a game the player
   * played. Splitting the count only invited "which of the nine?".
   */
  it('counts an external game like any other, and marks it as nothing special', () => {
    const text = buildPlayerEvidence(input, t);
    expect(text).toContain('Games: 3');
    expect(text).not.toContain('external');
  });

  it("writes each game's result in the app's own letters", () => {
    const fi = (key: string, fallback: string, options?: Record<string, unknown>) =>
      ({ 'export.winShort': 'V', 'export.lossShort': 'H' } as Record<string, string>)[key] ?? t(key, fallback, options);
    const text = buildPlayerEvidence(input, fi);
    expect(text).toContain(scoreText('MP–Kotkat 2–1 H |'));
    expect(text).toContain('28.9. Kultsu V |');
  });

  it('writes only the blocks the coach asked for', () => {
    const short = buildPlayerEvidence({ ...input, sections: DEFAULT_EVIDENCE_SECTIONS }, t);
    // The game list is the long one, and it is off to begin with.
    expect(short).not.toContain('Kotkat–PaU');
    expect(short).toContain('Leagues and tournaments:');
    expect(short).toContain('Coach notes from the games:');

    const bare = buildPlayerEvidence(
      { ...input, sections: { totals: true, competitions: false, notes: false, games: false } },
      t,
    );
    expect(bare).toBe('Onni Virtanen – player summary\nSeurakausi 25/26\n\nGames: 3\nGoals 3, assists 1, points 4\nPositions: Central mid 2, Right back 1');
  });

  /**
   * @critical - one external entry can stand for five games or for none, so
   * counting the rows put a smaller number in the summary than the card above
   * it showed.
   */
  it('takes the game count as given, not as one per row', () => {
    // 3 rows, but the external one was logged as five games for another team.
    expect(buildPlayerEvidence({ ...input, gamesPlayed: 7 }, t)).toContain('Games: 7');
  });

  /**
   * The armband belongs on the page when it happened. "Captain: 0 games"
   * reads as a mark against a child rather than as a fact, so it is absent.
   */
  it('names the captaincies, and says nothing at all when there are none', () => {
    expect(buildPlayerEvidence({ ...input, captaincies: 2 }, t)).toContain('Captain: 2 games');
    expect(buildPlayerEvidence({ ...input, captaincies: 1 }, t)).toContain('Captain: 1 game');
    expect(buildPlayerEvidence(input, t)).not.toContain('Captain');
  });

  it('leaves out blocks that have nothing in them', () => {
    const text = buildPlayerEvidence(
      { ...input, gamesPlayed: 0, notes: [], stats: [], games: [], competitions: [], sections: all },
      t,
    );
    expect(text).toBe('Onni Virtanen – player summary\nSeurakausi 25/26\n\nGames: 0\nGoals 0, assists 0, points 0');
  });
});
