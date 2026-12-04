/**
 * Club layer part 5 (migration 077): linking an own team to a club team.
 * - the matching the app suggests (players by name + shirt number, games by
 *   date + opponent), including the edge cases the coach must decide;
 * - the RPC contract of club_link_own_team (arguments, every answer);
 * - the reads of the Taso roster and the stored fixtures;
 * - this device's copy after the move.
 * The server side (scope, validation, one transaction, idempotency, logging,
 * deletion rules) runs against staging: scripts/supabase-staging-smoke.sh 15.
 */
import {
  applyLinkLocally,
  duplicateSelections,
  gameInScope,
  helsinkiToday,
  linkArgs,
  linkOwnTeam,
  loadAllClubTeamFixtures,
  loadClubTeamRoster,
  parseLinkAnswer,
  parseRosterRow,
  personKey,
  shirtKey,
  suggestGameMatches,
  suggestPlayerMatches,
  teamGames,
  type LinkRequest,
  type OwnPlayer,
  type TasoRosterPlayer,
} from '@/club/linkTeam';
import { ClubReadError } from '@/club/clubActions';
import type { ClubFixture } from '@/types/club';
import type { AppState, SavedGamesCollection } from '@/types/game';
import type { Team } from '@/types';

const mockRpc = jest.fn();
const mockQuery: Record<string, jest.Mock> = {};
let mockQueryResult: { data: unknown; error: unknown } = { data: [], error: null };
for (const m of ['select', 'eq', 'is', 'order']) {
  mockQuery[m] = jest.fn(() => mockChain);
}
const mockChain = Object.assign(Object.create(null), mockQuery, {
  then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => Promise.resolve(mockQueryResult).then(resolve, reject),
});
const mockFrom = jest.fn(() => mockChain);
jest.mock('@/datastore/supabase/client', () => ({
  getSupabaseClient: () => ({
    rpc: (...args: unknown[]) => mockRpc(...args),
    from: (...args: unknown[]) => mockFrom(...(args as [])),
  }),
}));
jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), debug: jest.fn(), error: jest.fn() } }));

const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });

beforeEach(() => {
  mockRpc.mockReset();
  mockFrom.mockClear();
  Object.values(mockQuery).forEach((m) => m.mockClear());
  mockQueryResult = { data: [], error: null };
  setOnline(true);
});

const taso = (tasoPlayerId: string, firstName: string, lastName: string, shirtNumber: string | null): TasoRosterPlayer => ({
  tasoPlayerId, firstName, lastName, shirtNumber,
});
const own = (id: string, name: string, jerseyNumber?: string, nickname?: string): OwnPlayer => ({ id, name, jerseyNumber, nickname });
const byPlayer = (list: ReturnType<typeof suggestPlayerMatches>) => Object.fromEntries(list.map((s) => [s.playerId, s]));

describe('name and number keys', () => {
  it('ignore case, extra spaces and dots', () => {
    expect(personKey('  Aada   AALTO ')).toBe('aada aalto');
    expect(personKey('Aada A.')).toBe('aada a');
  });
  it('read 07, #7 and 7 as the same shirt; empty as none', () => {
    expect(shirtKey('07')).toBe('7');
    expect(shirtKey('#7')).toBe('7');
    expect(shirtKey(' ')).toBeNull();
    expect(shirtKey(null)).toBeNull();
    expect(shirtKey(undefined)).toBeNull();
  });
});

describe('suggestPlayerMatches', () => {
  const roster = [taso('t1', 'Aada', 'Aalto', '7'), taso('t2', 'Bea', 'Berg', '9'), taso('t3', 'Cecilia', 'Carlsson', null)];

  /** @critical the normal case: same name and number -> preselected. */
  it('name + number -> strong', () => {
    const s = byPlayer(suggestPlayerMatches([own('a', 'Aada Aalto', '7')], roster));
    expect(s.a).toEqual({ playerId: 'a', tasoPlayerId: 't1', confidence: 'strong', note: null });
  });

  it('name in the other order, or with a missing number on either side -> strong', () => {
    const s = byPlayer(suggestPlayerMatches([own('a', 'Aalto Aada'), own('c', 'Cecilia Carlsson', '4')], roster));
    expect(s.a.tasoPlayerId).toBe('t1');
    expect(s.a.confidence).toBe('strong');
    expect(s.c.tasoPlayerId).toBe('t3');
    expect(s.c.confidence).toBe('strong');
  });

  /** @edge-case same name, different number: suggested, never preselected. */
  it('same name, different number -> check (number_differs)', () => {
    const s = byPlayer(suggestPlayerMatches([own('b', 'Bea Berg', '10')], roster));
    expect(s.b).toEqual({ playerId: 'b', tasoPlayerId: 't2', confidence: 'check', note: 'number_differs' });
  });

  it('a first name alone (or with an initial) counts only with the same number', () => {
    const s = byPlayer(suggestPlayerMatches([own('a', 'Aada', '7'), own('b', 'Bea B.', '9'), own('x', 'Aada', '3')], roster));
    expect(s.a.tasoPlayerId).toBe('t1');
    expect(s.b.tasoPlayerId).toBe('t2');
    // "Aada" #3 vs Aada Aalto #7: different number and only a first name -> nothing.
    expect(byPlayer(suggestPlayerMatches([own('x', 'Aada', '3')], roster)).x.tasoPlayerId).toBeNull();
  });

  it('the nickname is matched too', () => {
    const s = byPlayer(suggestPlayerMatches([own('a', 'A. Aalto', '7', 'Aada')], roster));
    expect(s.a.tasoPlayerId).toBe('t1');
  });

  it('a number alone never matches (different name)', () => {
    const s = byPlayer(suggestPlayerMatches([own('z', 'Zelda Zorro', '7')], roster));
    expect(s.z).toEqual({ playerId: 'z', tasoPlayerId: null, confidence: null, note: null });
  });

  /** @edge-case duplicates in Taso: two Aada Aaltos without numbers. */
  it('two Taso players with the same name and no numbers -> no suggestion (ambiguous)', () => {
    const twins = [taso('t1', 'Aada', 'Aalto', null), taso('t9', 'Aada', 'Aalto', null)];
    expect(byPlayer(suggestPlayerMatches([own('a', 'Aada Aalto')], twins)).a).toEqual({ playerId: 'a', tasoPlayerId: null, confidence: null, note: 'ambiguous' });
  });

  it('... but their shirt numbers tell them apart', () => {
    const twins = [taso('t1', 'Aada', 'Aalto', '7'), taso('t9', 'Aada', 'Aalto', '15')];
    const s = byPlayer(suggestPlayerMatches([own('a', 'Aada Aalto', '15'), own('b', 'Aada Aalto', '7')], twins));
    expect(s.a.tasoPlayerId).toBe('t9');
    expect(s.b.tasoPlayerId).toBe('t1');
  });

  /** @edge-case duplicates among the coach's players: never one Taso player twice. */
  it('two own players with the same name and no numbers -> neither gets the Taso player', () => {
    const s = byPlayer(suggestPlayerMatches([own('a', 'Aada Aalto'), own('a2', 'Aada Aalto')], roster));
    expect(s.a.note).toBe('ambiguous');
    expect(s.a2.note).toBe('ambiguous');
    expect(s.a.tasoPlayerId).toBeNull();
    expect(s.a2.tasoPlayerId).toBeNull();
  });

  it('when two own players want one Taso player, the better match keeps it', () => {
    const s = byPlayer(suggestPlayerMatches([own('a', 'Aada Aalto', '7'), own('a2', 'Aada Aalto')], roster));
    expect(s.a.tasoPlayerId).toBe('t1');
    expect(s.a2.tasoPlayerId).toBeNull();
    expect(new Set(suggestPlayerMatches([own('a', 'Aada Aalto', '7'), own('a2', 'Aada Aalto')], roster).flatMap((x) => (x.tasoPlayerId ? [x.tasoPlayerId] : []))).size).toBe(1);
  });

  /** @edge-case missing numbers everywhere: names decide, still unique. */
  it('no numbers on either side: unique names still match', () => {
    const noNumbers = roster.map((p) => ({ ...p, shirtNumber: null }));
    const s = byPlayer(suggestPlayerMatches([own('a', 'Aada Aalto'), own('b', 'Bea Berg')], noNumbers));
    expect([s.a.tasoPlayerId, s.b.tasoPlayerId]).toEqual(['t1', 't2']);
    expect(s.a.confidence).toBe('strong');
  });

  it('an empty Taso roster gives no suggestions', () => {
    expect(suggestPlayerMatches([own('a', 'Aada Aalto', '7')], [])).toEqual([{ playerId: 'a', tasoPlayerId: null, confidence: null, note: null }]);
  });
});

describe('duplicateSelections', () => {
  it('finds a Taso player chosen twice and ignores "no match"', () => {
    expect([...duplicateSelections({ a: 't1', b: 't1', c: null, d: 't2' })]).toEqual(['t1']);
    expect(duplicateSelections({ a: null, b: null }).size).toBe(0);
  });
});

const fixture = (over: Partial<ClubFixture>): ClubFixture => ({
  clubTeamId: 'ct', tasoMatchId: 'm', date: '2026-10-01', time: null, status: 'played', isHome: true, opponentName: 'FC Kontu',
  venueName: null, venueCity: null, venueLat: null, venueLon: null, competitionType: 'league', tasoCompetitionId: null,
  competitionName: null, categoryName: null, groupName: null, periodCount: null, periodMinutes: null, officialScore: null, ...over,
});
const g = (id: string, gameDate: string, opponentName: string, gameTime?: string, tasoMatchId?: string) => ({ id, gameDate, opponentName, gameTime, tasoMatchId });

describe('game matching', () => {
  const today = '2026-12-05';

  it('the scope follows the mode (from now on = today or later)', () => {
    expect(gameInScope('2026-12-05', 'forward', today)).toBe(true);
    expect(gameInScope('2026-12-04', 'forward', today)).toBe(false);
    expect(gameInScope('2020-01-01', 'history', today)).toBe(true);
  });

  /** @critical same date + same opponent -> linked, not duplicated. */
  it('same date and opponent -> strong; a longer Taso name -> check', () => {
    const out = suggestGameMatches(
      [g('g1', '2026-10-01', 'fc kontu'), g('g2', '2026-10-08', 'Honka')],
      [fixture({ tasoMatchId: 'm1' }), fixture({ tasoMatchId: 'm2', date: '2026-10-08', opponentName: 'Honka Akatemia P11' })],
      'history', today, new Set(),
    );
    expect(out).toEqual([
      { gameId: 'g1', tasoMatchId: 'm1', confidence: 'strong' },
      { gameId: 'g2', tasoMatchId: 'm2', confidence: 'check' },
    ]);
  });

  it('another day, another opponent or a too-short name -> nothing', () => {
    expect(suggestGameMatches([g('g1', '2026-10-02', 'FC Kontu')], [fixture({ tasoMatchId: 'm1' })], 'history', today, new Set())).toEqual([]);
    expect(suggestGameMatches([g('g1', '2026-10-01', 'PK-35')], [fixture({ tasoMatchId: 'm1' })], 'history', today, new Set())).toEqual([]);
    expect(suggestGameMatches([g('g1', '2026-10-01', 'FC')], [fixture({ tasoMatchId: 'm1' })], 'history', today, new Set())).toEqual([]);
  });

  it('old games are not offered in "from now on"', () => {
    expect(suggestGameMatches([g('g1', '2026-10-01', 'FC Kontu')], [fixture({ tasoMatchId: 'm1' })], 'forward', today, new Set())).toEqual([]);
  });

  it('a game already linked, a fixture another game has, and a cancelled fixture are left out', () => {
    expect(suggestGameMatches([g('g1', '2026-10-01', 'FC Kontu', undefined, 'mX')], [fixture({ tasoMatchId: 'm1' })], 'history', today, new Set())).toEqual([]);
    expect(suggestGameMatches([g('g1', '2026-10-01', 'FC Kontu')], [fixture({ tasoMatchId: 'm1' })], 'history', today, new Set(['m1']))).toEqual([]);
    expect(suggestGameMatches([g('g1', '2026-10-01', 'FC Kontu')], [fixture({ tasoMatchId: 'm1', status: 'canceled' })], 'history', today, new Set())).toEqual([]);
  });

  /** @edge-case a tournament day with two games against the same team. */
  it('two candidates on one day: the kick-off time decides, or nobody is guessed', () => {
    const fx = [fixture({ tasoMatchId: 'm1', time: '10:00' }), fixture({ tasoMatchId: 'm2', time: '14:00' })];
    expect(suggestGameMatches([g('g1', '2026-10-01', 'FC Kontu', '14:00'), g('g2', '2026-10-01', 'FC Kontu', '10:00')], fx, 'history', today, new Set()))
      .toEqual([
        { gameId: 'g1', tasoMatchId: 'm2', confidence: 'strong' },
        { gameId: 'g2', tasoMatchId: 'm1', confidence: 'strong' },
      ]);
    expect(suggestGameMatches([g('g1', '2026-10-01', 'FC Kontu'), g('g2', '2026-10-01', 'FC Kontu')], fx, 'history', today, new Set())).toEqual([]);
    // Two own games for ONE fixture: neither is guessed (no duplicate link).
    expect(suggestGameMatches([g('g1', '2026-10-01', 'FC Kontu'), g('g2', '2026-10-01', 'FC Kontu')], [fx[0]], 'history', today, new Set())).toEqual([]);
  });

  it('teamGames picks the team\'s games as matching input', () => {
    const games = {
      a: { teamId: 't', gameDate: '2026-10-01', gameTime: '', opponentName: 'X', tasoMatchId: '' },
      b: { teamId: 'other', gameDate: '2026-10-01', opponentName: 'Y' },
    } as unknown as SavedGamesCollection;
    expect(teamGames(games, 't')).toEqual([{ id: 'a', gameDate: '2026-10-01', gameTime: undefined, opponentName: 'X', tasoMatchId: undefined }]);
  });

  it('helsinkiToday is the Finnish date (late evening UTC is already tomorrow)', () => {
    expect(helsinkiToday(new Date('2026-12-04T22:30:00Z'))).toBe('2026-12-05');
  });
});

const req: LinkRequest = {
  teamId: 'own',
  clubTeamId: 'ct1',
  mode: 'history',
  playerLinks: [{ playerId: 'pa', tasoPlayerId: 't1' }],
  gameLinks: [{ gameId: 'g1', tasoMatchId: 'm1' }],
};

describe('club_link_own_team contract', () => {
  /** @critical exactly what the server validates. */
  it('sends the team, club team, mode, matches and the dry-run flag', async () => {
    mockRpc.mockResolvedValue({ data: { ok: true, mode: 'history' }, error: null });
    await linkOwnTeam(req, true);
    expect(mockRpc).toHaveBeenCalledWith('club_link_own_team', {
      p_team_id: 'own',
      p_club_team_id: 'ct1',
      p_mode: 'history',
      p_player_links: [{ player_id: 'pa', taso_player_id: 't1' }],
      p_game_links: [{ game_id: 'g1', taso_match_id: 'm1' }],
      p_dry_run: true,
    });
    expect(linkArgs(req, false).p_dry_run).toBe(false);
  });

  it('maps the summary counts', () => {
    expect(parseLinkAnswer({
      ok: true, dry_run: true, mode: 'forward', players: 12, games: 1, plans: 0, sessions: 2, adjustments: 0, reports: 1,
      player_links: 10, fixture_links: 1, to_move: 15, team_linked: false,
    })).toEqual({
      ok: true,
      counts: { mode: 'forward', players: 12, games: 1, plans: 0, sessions: 2, adjustments: 0, reports: 1, playerLinks: 10, fixtureLinks: 1, toMove: 15, teamLinked: false, changed: 0, mergedPlayerIds: [], conflictGameIds: [] },
    });
  });

  /** A second coach (owner decision 2026-12-05): what joins and what stays the coach's own. */
  it('maps merged players and conflicting games; junk in the lists is dropped', () => {
    const r = parseLinkAnswer({
      ok: true, mode: 'history', merged_player_ids: ['qa', 7, null, 'qc'], conflict_game_ids: ['h1'],
    });
    expect(r.ok && r.counts.mergedPlayerIds).toEqual(['qa', 'qc']);
    expect(r.ok && r.counts.conflictGameIds).toEqual(['h1']);
    const old = parseLinkAnswer({ ok: true, mode: 'history', merged_player_ids: 'qa' });
    expect(old.ok && old.counts.mergedPlayerIds).toEqual([]);
  });

  it.each(['not_found', 'paused', 'invalid', 'already_linked', 'other_team_linked', 'bad_link', 'rate_limited'])('refusal %s is kept', (error) => {
    expect(parseLinkAnswer({ ok: false, error })).toEqual({ ok: false, error });
  });

  it('anything unexpected is "failed" (no server detail)', () => {
    expect(parseLinkAnswer({ ok: false, error: 'permission denied for table games' })).toEqual({ ok: false, error: 'failed' });
    expect(parseLinkAnswer({ ok: true, mode: 'everything' })).toEqual({ ok: false, error: 'failed' });
    expect(parseLinkAnswer(null)).toEqual({ ok: false, error: 'failed' });
    expect(parseLinkAnswer([])).toEqual({ ok: false, error: 'failed' });
  });

  it('offline: nothing is sent', async () => {
    setOnline(false);
    expect(await linkOwnTeam(req, false)).toEqual({ ok: false, error: 'offline' });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  it('a network error reads as offline, any other error as failed', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
    expect(await linkOwnTeam(req, false)).toEqual({ ok: false, error: 'offline' });
    mockRpc.mockResolvedValue({ data: null, error: { message: 'deadlock detected' } });
    expect(await linkOwnTeam(req, false)).toEqual({ ok: false, error: 'failed' });
    mockRpc.mockRejectedValue(new Error('boom'));
    expect(await linkOwnTeam(req, false)).toEqual({ ok: false, error: 'failed' });
  });
});

describe('reads', () => {
  it('the Taso roster: current players of the club team, name + number only', async () => {
    mockQueryResult = { data: [{ taso_player_id: 't1', first_name: ' Aada ', last_name: 'Aalto', shirt_number: '' }, { first_name: 'no id' }], error: null };
    expect(await loadClubTeamRoster('ct1')).toEqual([{ tasoPlayerId: 't1', firstName: 'Aada', lastName: 'Aalto', shirtNumber: null }]);
    expect(mockFrom).toHaveBeenCalledWith('club_team_players');
    expect(mockQuery.select).toHaveBeenCalledWith('taso_player_id, first_name, last_name, shirt_number');
    expect(mockQuery.eq).toHaveBeenCalledWith('club_team_id', 'ct1');
    expect(mockQuery.is).toHaveBeenCalledWith('removed_at', null);
    expect(parseRosterRow(null)).toBeNull();
  });

  it('every stored fixture of the club team (no date window)', async () => {
    mockQueryResult = { data: [{ club_team_id: 'ct1', taso_match_id: 'm1', date: '2026-10-01', status: 'played', opponent_name: 'FC Kontu' }, { bad: 1 }], error: null };
    const out = await loadAllClubTeamFixtures('ct1');
    expect(out.map((f) => f.tasoMatchId)).toEqual(['m1']);
    expect(mockFrom).toHaveBeenCalledWith('club_fixtures');
    expect(mockQuery.eq).toHaveBeenCalledWith('club_team_id', 'ct1');
  });

  it('a failed read throws ClubReadError', async () => {
    mockQueryResult = { data: null, error: { message: 'boom' } };
    await expect(loadClubTeamRoster('ct1')).rejects.toBeInstanceOf(ClubReadError);
    await expect(loadAllClubTeamFixtures('ct1')).rejects.toBeInstanceOf(ClubReadError);
  });
});

describe('applyLinkLocally', () => {
  const makeStore = (teams: Partial<Team>[], games: Record<string, Partial<AppState>>) => ({
    getTeams: jest.fn(async () => teams as Team[]),
    updateTeam: jest.fn(async () => null),
    getGames: jest.fn(async () => games as unknown as SavedGamesCollection),
    saveGame: jest.fn(async (_id: string, game: AppState) => game),
  });

  it('records the team link and each game\'s fixture on this device', async () => {
    const store = makeStore([{ id: 'own', name: 'Own' }], { g1: { opponentName: 'FC Kontu', homeScore: 3 } });
    expect(await applyLinkLocally(store, 'own', 'ct1', [{ gameId: 'g1', tasoMatchId: 'm1' }])).toEqual({ failed: 0 });
    expect(store.updateTeam).toHaveBeenCalledWith('own', { clubTeamId: 'ct1' });
    // The game is saved unchanged apart from the fixture id (stats stay the same).
    expect(store.saveGame).toHaveBeenCalledWith('g1', { opponentName: 'FC Kontu', homeScore: 3, tasoMatchId: 'm1' });
  });

  it('is idempotent: nothing is written again', async () => {
    const store = makeStore([{ id: 'own', name: 'Own', clubTeamId: 'ct1' }], { g1: { tasoMatchId: 'm1' } });
    await applyLinkLocally(store, 'own', 'ct1', [{ gameId: 'g1', tasoMatchId: 'm1' }]);
    expect(store.updateTeam).not.toHaveBeenCalled();
    expect(store.saveGame).not.toHaveBeenCalled();
  });

  it('counts failures instead of throwing', async () => {
    const store = makeStore([{ id: 'own', name: 'Own' }], { g1: {} });
    store.updateTeam.mockRejectedValue(new Error('idb'));
    store.saveGame.mockRejectedValue(new Error('idb'));
    expect(await applyLinkLocally(store, 'own', 'ct1', [{ gameId: 'g1', tasoMatchId: 'm1' }])).toEqual({ failed: 2 });
  });
});
