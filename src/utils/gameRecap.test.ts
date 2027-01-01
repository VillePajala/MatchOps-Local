import { buildGameRecap, dropEmptyHeadings, REPORT_TEMPLATE_HEADINGS, type RecapGame } from './gameRecap';
import en from '../../public/locales/en/common.json';
import fi from '../../public/locales/fi/common.json';
import type { Player } from '@/types';
import type { GameEvent } from '@/types/game';
import { scoreText } from '../../tests/utils/scoreText';

// English-fallback translate (mirrors t(key, fallback)).
const t = (_key: string, fallback: string) => fallback;

const players: Player[] = [
  { id: 'p1', name: 'Liam Smith', nickname: 'Liam' },
  { id: 'p2', name: 'Emma Jones' }, // no nickname -> first name
  { id: 'p3', name: 'Noah Brown', nickname: 'Noah' },
];

const goal = (scorerId?: string, assisterId?: string, time = 0): GameEvent => ({
  id: `e${Math.random()}`,
  type: 'goal',
  time,
  scorerId,
  assisterId,
});

const opp = (time: number): GameEvent => ({ id: `o${time}`, type: 'opponentGoal', time });

const base: RecapGame = {
  teamName: 'Tigers',
  opponentName: 'Lions',
  gameDate: '2026-06-26',
  gameLocation: 'Central Park',
  homeScore: 3,
  awayScore: 2,
  homeOrAway: 'home',
  gameEvents: [],
  gameNotes: '',
};

describe('buildGameRecap', () => {
  it('renders header, meta, goals, assists and coach notes', () => {
    const game: RecapGame = {
      ...base,
      gameEvents: [goal('p1', 'p3'), goal('p1'), goal('p2', 'p3')],
      gameNotes: 'Great pressing in the second half.',
    };
    const text = buildGameRecap(game, players, t);
    // Header: score line, then date and location each on their own line (no age group).
    expect(text).toContain(scoreText('Tigers–Lions 3–2\n26.6.2026\nCentral Park'));
    expect(text).not.toContain('U11');
    // One block, one line per player (goals+assists): Liam 2+0, Emma 1+0, then Noah 0+2 (sorted by goals, then assists).
    expect(text).toContain('Goals and assists:\nLiam 2+0\nEmma 1+0\nNoah 0+2');
    expect(text).toContain("Match report:");
    expect(text).toContain('Great pressing in the second half.');
  });

  it('puts the home team and its goals first when away', () => {
    // Away: we are awayScore=1, opponent homeScore=4.
    const text = buildGameRecap({ ...base, homeOrAway: 'away', homeScore: 4, awayScore: 1 }, players, t);
    expect(text).toContain(scoreText('Lions–Tigers 4–1'));
    // An away win is still written home team first.
    expect(buildGameRecap({ ...base, homeOrAway: 'away', homeScore: 1, awayScore: 3 }, players, t)).toContain(scoreText('Lions–Tigers 1–3'));
    // An old game without a side is a home game.
    expect(buildGameRecap({ ...base, homeOrAway: undefined as unknown as 'home', homeScore: 3, awayScore: 1 }, players, t)).toContain(scoreText('Tigers–Lions 3–1'));
  });

  it('marks a level score decided by a shootout as a penalty win', () => {
    const text = buildGameRecap(
      {
        ...base,
        homeScore: 2,
        awayScore: 2,
        homeOrAway: 'home',
        shootoutKicks: [
          { id: 'k1', team: 'home', scored: true, order: 1 },
          { id: 'k2', team: 'away', scored: false, order: 2 },
        ],
      },
      players,
      t,
    );
    expect(text).toContain(scoreText('Tigers–Lions 2–2 (Win, on penalties)'));
  });

  /** Review 11.1 (owner 2026-11-17): the extra-time score is shown beside the final one. */
  it('shows the extra-time score separately, and with a shootout after it', () => {
    const structure = { numberOfPeriods: 2, periodDurationMinutes: 25, extraTimePeriods: 2, extraTimeMinutes: 15 };
    const won = buildGameRecap({
      ...base, ...structure, homeScore: 3, awayScore: 2,
      gameEvents: [goal('p1', undefined, 600), opp(900), goal('p2', undefined, 2000), opp(2500), goal('p1', undefined, 3300)],
    }, players, t);
    expect(won).toContain(scoreText('Tigers–Lions 3–2 (extra time 1–0)'));
    // A score the goal log does not account for gets no extra-time score.
    const typedIn = buildGameRecap({ ...base, ...structure, homeScore: 3, awayScore: 2, gameEvents: [goal('p1', undefined, 3300)] }, players, t);
    expect(typedIn).toContain(scoreText('Tigers–Lions 3–2'));
    expect(typedIn).not.toContain('extra time');
    const shootout = buildGameRecap({
      ...base, ...structure, homeScore: 2, awayScore: 2,
      gameEvents: [goal('p1', undefined, 600), opp(900), goal('p2', undefined, 2000), opp(2500)],
      shootoutKicks: [
        { id: 'k1', team: 'home', scored: true, order: 1 },
        { id: 'k2', team: 'away', scored: false, order: 2 },
      ],
    }, players, t);
    expect(shootout).toContain(scoreText('Tigers–Lions 2–2 (extra time 0–0, Win, on penalties)'));
    // No extra time, no extra-time score.
    expect(buildGameRecap({ ...base, numberOfPeriods: 2, periodDurationMinutes: 25 }, players, t)).not.toContain('extra time');
  });

  it('renders a plain draw with no shootout', () => {
    const text = buildGameRecap({ ...base, homeScore: 1, awayScore: 1 }, players, t);
    expect(text).toContain(scoreText('Tigers–Lions 1–1'));
    expect(text).not.toContain('on penalties');
  });

  it('omits empty sections (no goals, no assists, no notes, missing venue/age)', () => {
    const text = buildGameRecap(
      { ...base, gameLocation: undefined, homeScore: 0, awayScore: 0, gameEvents: [] },
      players,
      t,
    );
    expect(text).toContain(scoreText('Tigers–Lions 0–0'));
    expect(text).not.toContain('Goals');
    expect(text).not.toContain("Match report:");
    expect(text).not.toContain('Central Park');
  });

  it('falls back to Unknown for a deleted scorer', () => {
    const text = buildGameRecap({ ...base, gameEvents: [goal('ghost')] }, players, t);
    expect(text).toContain('Goals and assists:\nUnknown 1+0');
  });

  it('renders a position-keyed lineup (back-to-front), multi-position and multi-player', () => {
    // Emma (p2) played CB and RB; Liam (p1) and Noah (p3) both up top at ST.
    const game: RecapGame = { ...base, playerPositions: { p1: ['st'], p2: ['cb', 'rb'], p3: ['st'] } };
    const text = buildGameRecap(game, players, t);
    // Order is back-to-front (RB before CB before ST); Emma appears under both her
    // positions; ST lists both players, sorted by name.
    expect(text).toContain('Lineup:\nRight back: Emma\nCentre back: Emma\nStriker: Liam, Noah');
  });

  it('omits the lineup block when no positions are assigned and no pitch is saved', () => {
    expect(buildGameRecap({ ...base, playerPositions: {} }, players, t)).not.toContain('Lineup');
    expect(buildGameRecap({ ...base }, players, t)).not.toContain('Lineup');
  });

  /**
   * Review R13: with no actual positions recorded, the shared report still
   * carries the line-up - the starting positions on the pitch, the same
   * fallback the match sheet uses.
   */
  describe('starting-position fallback', () => {
    const pitch = [
      { id: 'p1', relX: 0.5, relY: 0.2 }, // ST
      { id: 'p2', relX: 0.5, relY: 0.95 }, // GK
      { id: 'p3', relX: 0.5, relY: 0.8 }, // CB
    ];

    it('lists the starting positions back to front when none were recorded', () => {
      const text = buildGameRecap({ ...base, playerPositions: {}, playersOnField: pitch }, players, t);
      expect(text).toContain('Lineup:\nGoalkeeper: Emma\nCentre back: Noah\nStriker: Liam');
    });

    it('puts players whose pitch labels share a position name on one line', () => {
      // LDM, CDM and RDM on the pitch: one position in words.
      const line = [{ id: 'p1', relX: 0.2, relY: 0.6 }, { id: 'p2', relX: 0.5, relY: 0.65 }, { id: 'p3', relX: 0.8, relY: 0.6 }];
      expect(buildGameRecap({ ...base, playersOnField: line }, players, t)).toContain('Lineup:\nDefensive mid: Emma, Liam, Noah');
    });

    it('prefers recorded positions over the pitch', () => {
      const text = buildGameRecap({ ...base, playerPositions: { p1: ['cb'] }, playersOnField: pitch }, players, t);
      expect(text).toContain('Lineup:\nCentre back: Liam');
      expect(text).not.toContain('Emma');
    });

    it('leaves out sideline subs and players outside the squad', () => {
      const text = buildGameRecap(
        {
          ...base,
          playersOnField: [...pitch, { id: 'p4', relX: 0.99, relY: 0.5 }],
          selectedPlayerIds: ['p1', 'p2'],
        },
        [...players, { id: 'p4', name: 'Sub Player' }],
        t,
      );
      expect(text).toContain('Lineup:\nGoalkeeper: Emma\nStriker: Liam');
      expect(text).not.toContain('Noah');
      expect(text).not.toContain('Sub');
    });
  });

  /**
   * The pitch and the recorded positions never hold the whole squad: a child who came
   * on, and even scored, was missing from the report.
   * @critical
   */
  describe('the whole squad', () => {
    const more: Player[] = [...players, { id: 'p4', name: 'Olivia Green' }, { id: 'p5', name: 'Ava White' }];
    const pitch = [{ id: 'p2', relX: 0.5, relY: 0.95 }, { id: 'p4', relX: 0.99, relY: 0.5 }];
    const ids = ['p1', 'p2', 'p3', 'p4'];

    it('lists those without a position, and those on the sideline, on a line of their own', () => {
      const text = buildGameRecap({ ...base, playersOnField: pitch, selectedPlayerIds: ids, gameEvents: [goal('p1')] }, more, t);
      expect(text).toContain('Lineup:\nGoalkeeper: Emma\nAlso in the squad: Liam, Noah, Olivia');
      // Not in the squad of this match.
      expect(text).not.toContain('Ava');
    });

    it('does the same beside recorded positions, and adds no line when everyone has one', () => {
      const withPositions = (playerPositions: Record<string, string[]>) =>
        buildGameRecap({ ...base, playerPositions, playersOnField: pitch, selectedPlayerIds: ['p1', 'p2'] }, more, t);
      expect(withPositions({ p1: ['st'], p2: [] })).toContain('Lineup:\nStriker: Liam\nAlso in the squad: Emma');
      expect(withPositions({ p1: ['st'], p2: ['gk'] })).not.toContain('Also in the squad');
    });

    it('with no positions known, the heading is followed by the names alone', () => {
      const text = buildGameRecap({ ...base, selectedPlayerIds: ids }, more, t);
      expect(text).toContain('Lineup:\nEmma, Liam, Noah, Olivia');
      expect(text).not.toContain('Also in the squad');
    });

    it('never says who did not play, or how long anyone played', () => {
      expect(`${fi.recap.alsoInSquad} ${en.recap.alsoInSquad}`).not.toMatch(/vaihdo|vaihto|penk|ei pel|bench|sub|did not|min/i);
    });
  });

  describe('template headings with nothing under them', () => {
    const notes = 'Yleiskuva:\n\nPelin kulku:\nHyvä alku.\n\nMissä onnistuttiin:\n\nSeuraava askel:\n';

    it('are left out of the shared report; the written parts stay', () => {
      const text = buildGameRecap({ ...base, gameNotes: notes }, players, t);
      expect(text).toContain('Match report:\nPelin kulku:\nHyvä alku.');
      expect(text).not.toMatch(/Yleiskuva|Missä onnistuttiin|Seuraava askel/);
    });

    it('an untouched template leaves no report part at all', () => {
      expect(buildGameRecap({ ...base, gameNotes: 'Overview:\n\nWhat went well:\n\nNext step:\n' }, players, t)).not.toContain('Match report');
    });

    it("never touches the coach's own headings or a heading with text", () => {
      const own = 'Oma otsikko:\n\nYleiskuva: tiukka peli\n\nErityismaininnat:\nLumi';
      expect(dropEmptyHeadings(own)).toBe(own);
    });

    /** A renamed heading must be added to the list, or it would be shared empty. */
    it('knows every heading of the template in both languages', () => {
      for (const bundle of [fi, en]) {
        for (const label of Object.values(bundle.gameStatsModal.reportSections)) expect(REPORT_TEMPLATE_HEADINGS).toContain(label);
      }
    });
  });
});

describe('buildGameRecap – unknown scorers', () => {
  // Interpolating translate, so the plural fallbacks are checked as text.
  const tc = (_key: string, fallback: string, opts?: Record<string, unknown>) =>
    fallback.replace('{{count}}', String(opts?.count ?? ''));

  /** @critical a goal recorded afterwards with "Ei tiedossa" still shows in the report */
  it('adds one line for goals whose scorer is not known (singular)', () => {
    const text = buildGameRecap({ ...base, homeScore: 2, awayScore: 0, gameEvents: [goal('p1'), goal(undefined)] }, players, tc);
    expect(text).toContain('Goals and assists:\nLiam 1+0\nAlso 1 goal, scorer unknown');
  });

  it('uses the plural for several unknown scorers, even with no named scorer', () => {
    const text = buildGameRecap({ ...base, homeScore: 2, awayScore: 0, gameEvents: [goal(undefined), goal(undefined)] }, players, tc);
    expect(text).toContain('Goals and assists:\nAlso 2 goals, scorer unknown');
  });
});
