/**
 * Contract tests for the taso-sync Edge Function (Taso read trial, migration 069).
 *
 * They run the REAL function logic (supabase/functions/taso-sync/taso.ts and
 * mock.ts are dependency-free so Jest can import them) against FICTIONAL data:
 * the edge-case fixtures in tests/fixtures/taso/ and the mock-mode fixtures
 * (mock.ts), both shaped like the real responses of the 2026-12-03 structure
 * probe (docs/10-analysis/taso-torneopal-api.md section 14). No network: fetch
 * is a stub that serves the fixtures and records every URL.
 *
 * @critical - the club key must never leave the server, and only the
 * allow-listed fields may ever be read (the club key also returns other clubs'
 * players and adults' contact details).
 */

import {
  createHandler,
  createResponseCache,
  createTasoClient,
  normalizeMatches,
  normalizeTeam,
  normalizeTeams,
  normalizeTournaments,
  teamCategoryIds,
  TASO_ALLOWED_FIELDS,
  TASO_BASE_URL,
  TASO_CACHE_TTL_MS,
  TASO_TRIAL_FEATURE,
  TasoError,
  type FetchLike,
  type HandlerDeps,
  type HandlerRequest,
  type TasoStore,
} from '../../../supabase/functions/taso-sync/taso';
import {
  createMockTasoFetch,
  MOCK_TEAM_ID,
  MOCK_TOURNAMENT_ID,
} from '../../../supabase/functions/taso-sync/mock';
import type { TasoPreviewPayload, TasoStatus, TasoTeamSummary, TasoTournamentPayload, TasoTournamentSummary } from '../types';
import { TASO_TRIAL_FEATURE as CLIENT_FLAG } from '../feature';
import getClubFixture from '../../../tests/fixtures/taso/getClub.json';
import getTeamFixture from '../../../tests/fixtures/taso/getTeam.json';
import getMatchesFixture from '../../../tests/fixtures/taso/getMatches.json';

const KEY = 'SYNTHETIC-CLUB-KEY-123';
const TEAM = '50011';
// 2026-12-01 12:00 UTC
const NOW = Date.UTC(2026, 11, 1, 12);

const FIXTURES: Record<string, unknown> = {
  getClub: getClubFixture,
  getTeam: getTeamFixture,
  getMatches: getMatchesFixture,
};

interface StubFetch {
  fetch: FetchLike;
  urls: string[];
}

function stubFetch(overrides: Partial<Record<string, { status: number; body?: unknown } | 'throw'>> = {}): StubFetch {
  const urls: string[] = [];
  const fetch: FetchLike = async (input) => {
    urls.push(input);
    const method = new URL(input).pathname.split('/').pop() ?? '';
    const o = overrides[method];
    if (o === 'throw') throw new Error(`network down for ${input}`);
    const status = o?.status ?? 200;
    const body = o && 'body' in o ? o.body : FIXTURES[method];
    return { ok: status >= 200 && status < 300, status, json: async () => body };
  };
  return { fetch, urls };
}

interface StoreState {
  userId: string | null;
  allowed: boolean | 'throw';
  feature: boolean;
  key: string | null;
  team: string | null;
}

function makeStore(state: Partial<StoreState> = {}): TasoStore & { state: StoreState; rateKeys: string[] } {
  const s: StoreState = { userId: 'user-1', allowed: true, feature: true, key: KEY, team: TEAM, ...state };
  const rateKeys: string[] = [];
  return {
    state: s,
    rateKeys,
    getUserId: async (jwt) => (jwt === 'good-jwt' ? s.userId : null),
    rateLimit: async (key) => {
      rateKeys.push(key);
      if (s.allowed === 'throw') throw new Error('db down');
      return s.allowed;
    },
    hasFeature: async (_u, feature) => s.feature && feature === TASO_TRIAL_FEATURE,
    getKey: async () => s.key,
    getSelectedTeam: async () => s.team,
    setSelectedTeam: async (_u, teamId) => {
      s.team = teamId;
    },
  };
}

/** The function logs server-side problems; capture them (and check they never carry the key). */
function captureConsole() {
  const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  const error = jest.spyOn(console, 'error').mockImplementation(() => {});
  return {
    text: () => JSON.stringify([...warn.mock.calls, ...error.mock.calls]),
    restore: () => {
      warn.mockRestore();
      error.mockRestore();
    },
  };
}

/** A minimal request (the handler reads method, headers and the JSON body only). */
function request(method: string, body?: unknown, jwt = 'good-jwt'): HandlerRequest {
  const headers: Record<string, string> = { authorization: `Bearer ${jwt}`, origin: 'https://app.match-ops.com' };
  return {
    method,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => (typeof body === 'string' ? JSON.parse(body) : body),
  };
}

function setup(opts: { store?: ReturnType<typeof makeStore> | null; fetch?: StubFetch; now?: () => number; mock?: boolean } = {}) {
  const store = opts.store === undefined ? makeStore() : opts.store;
  const f = opts.fetch ?? stubFetch();
  let clock = NOW;
  const now = opts.now ?? (() => clock);
  const deps: HandlerDeps = {
    corsHeaders: () => ({ 'Access-Control-Allow-Origin': 'https://app.match-ops.com' }),
    createStore: () => store,
    fetch: f.fetch,
    now,
    cache: createResponseCache(now),
    mock: opts.mock,
  };
  const handler = createHandler(deps);
  const post = async (body: unknown, jwt = 'good-jwt') => {
    const res = await handler(request('POST', body, jwt));
    return { status: res.status, text: res.body, body: JSON.parse(res.body) as Record<string, unknown> };
  };
  return { post, store, fetch: f, advance: (ms: number) => (clock += ms) };
}

// A failed assertion must not leave the console spies in place for the next test.
afterEach(() => jest.restoreAllMocks());

describe('taso-sync normalisers (synthetic fixtures)', () => {
  it('getClub: lists the club teams with id, name and primary category; skips broken and duplicate rows', () => {
    const teams = normalizeTeams(getClubFixture);
    expect(teams).toEqual<TasoTeamSummary[]>([
      { taso_team_id: '50011', name: 'Testiseura P12 Sininen', category_name: 'P12 Etelä-Karjala' },
      { taso_team_id: '50012', name: 'Testiseura P12 Valkoinen', category_name: 'P12 Etelä-Karjala' },
      { taso_team_id: '50013', name: 'Testiseura T11', category_name: null },
    ]);
    expect(JSON.stringify(teams)).not.toMatch(/example\.invalid|Keksitty|\+358/);
  });

  it('getTeam: players reduced to id, first name, last name and shirt number; team gets kit colour and crest', () => {
    const team = normalizeTeam(getTeamFixture);
    expect(team?.team).toEqual({
      taso_team_id: '50011',
      name: 'Testiseura P12 Sininen',
      kit_color: '#1d4ed8',
      crest_url: 'https://example.invalid/crest.png',
    });
    expect(team?.players).toEqual([
      { taso_player_id: '800001', first_name: 'Aatu', last_name: 'Esimerkki', shirt_number: '7' },
      { taso_player_id: '800002', first_name: 'Bertta', last_name: 'Kokeilu', shirt_number: '10' },
      { taso_player_id: '800003', first_name: 'Cecilia', last_name: 'Malli', shirt_number: null },
    ]);
    for (const p of team?.players ?? []) {
      expect(Object.keys(p).sort()).toEqual(['first_name', 'last_name', 'shirt_number', 'taso_player_id']);
    }
    const serialised = JSON.stringify(team);
    for (const banned of ['2014-03-02', 'birth', 'height', 'weight', 'nationality', '"FI"', 'coach@example.invalid', 'contact', 'officials', 'goals', 'obstacle']) {
      expect(serialised).not.toContain(banned);
    }
  });

  it('getMatches: fixtures from the team side with venue pin, format and scores', () => {
    const fixtures = normalizeMatches(getMatchesFixture, TEAM);
    expect(fixtures.map((f) => f.taso_match_id)).toEqual(['3000101', '3000102', '3000103', '3000105', '3000104']);
    expect(fixtures[0]).toEqual({
      taso_match_id: '3000101',
      date: '2026-10-10',
      time: '17:30',
      venue: 'Testikenttä TN',
      venue_city: 'Testilä',
      venue_lat: 61.058,
      venue_lon: 28.189,
      opponent: 'Vierasseura P12',
      home_or_away: 'home',
      competition_name: 'Etelä-Karjalan aluesarjat 2026',
      category_name: 'P12',
      group_name: 'Lohko A',
      status: 'played',
      period_count: 2,
      period_min: 25,
      score: { ours: 3, theirs: 1 },
      half_time_score: { ours: 1, theirs: 0 },
    });
    // Away game: the opponent is team A, the score is turned to our side.
    expect(fixtures[1]).toMatchObject({ opponent: 'Toinen Seura', home_or_away: 'away', score: { ours: 2, theirs: 2 }, half_time_score: { ours: 1, theirs: 0 } });
    // Not played yet: never a score, even with null fs fields.
    expect(fixtures[2]).toMatchObject({ status: 'fixture', score: null, half_time_score: null, time: '10:00', venue: 'Halli 2', period_count: 2, period_min: 25 });
    // Midnight = no kick-off time; empty venue = none; 0,0 = no pin; numeric team id matches.
    expect(fixtures[4]).toMatchObject({ taso_match_id: '3000104', time: null, venue: null, venue_lat: null, venue_lon: null, home_or_away: 'away', status: 'planned', period_count: 3, period_min: 15 });
    expect(fixtures[3]).toMatchObject({ status: 'canceled', time: '12:15', venue_lat: null });
  });

  it('drops matches of other teams and rows with an invalid date', () => {
    const ids = normalizeMatches(getMatchesFixture, TEAM).map((f) => f.taso_match_id);
    expect(ids).not.toContain('3000199');
    expect(ids).not.toContain('3000106');
  });

  it('is tolerant of a missing envelope and of junk', () => {
    expect(normalizeTeams(getClubFixture.club)).toHaveLength(3);
    expect(normalizeTeams(null)).toEqual([]);
    expect(normalizeTeams({ club: { teams: 'nope' } })).toEqual([]);
    expect(normalizeTeam({ team: { team_name: 'no id' } })).toBeNull();
    expect(normalizeTeam({ team: { team_id: '1', team_name: 'x', kit_1_primary_color: 'blue', crest: 'http://insecure.invalid/c.png' } })?.team)
      .toEqual({ taso_team_id: '1', name: 'x', kit_color: null, crest_url: null });
    expect(normalizeMatches(42, TEAM)).toEqual([]);
    expect(normalizeMatches({ matches: [{ match_id: '1', date: '2026-12-12', team_A_id: TEAM, team_A_name: 'Us', team_B_name: 'Them', venue_lat: '95.0', venue_lon: '25.0' }] }, TEAM)[0])
      .toMatchObject({ venue_lat: null, venue_lon: null });
  });

  it('getCompetitions: tournaments only, not yet over; getCategories: the team\'s categories', () => {
    const raw = {
      competitions: [
        { competition_id: 'a1', competition_name: 'Cup', competition_type: 'tournament', competition_start_date: '2026-12-20', competition_end_date: '2026-12-21' },
        { competition_id: 'a2', competition_name: 'Old', competition_type: 'tournament', competition_end_date: '2026-11-01' },
        { competition_id: 'a3', competition_name: 'League', competition_type: 'league' },
        { competition_id: 'bad id!', competition_name: 'Broken', competition_type: 'tournament' },
      ],
    };
    expect(normalizeTournaments(raw, '2026-12-01')).toEqual<TasoTournamentSummary[]>([
      { competition_id: 'a1', name: 'Cup', start_date: '2026-12-20', end_date: '2026-12-21' },
    ]);
    const cats = { categories: [{ category_id: 'T10', teams: [{ team_id: TEAM }] }, { category_id: 'P11', teams: [{ team_id: '1' }] }] };
    expect(teamCategoryIds(cats, TEAM)).toEqual(['T10']);
    // No team lists at all: every category is a candidate (the match filter still applies).
    expect(teamCategoryIds({ categories: [{ category_id: 'A' }, { category_id: 'B' }] }, TEAM)).toEqual(['A', 'B']);
  });
});

/**
 * The allow-list, enforced at the point of reading: every plain object in a
 * Taso response is wrapped in a Proxy that records each property the
 * normalisers read. Fed the noisiest fictional responses (mock.ts: contacts,
 * officials, referees, other clubs' lineups and scorers, birth years, heights,
 * weights, group player statistics), the normalisers must read nothing outside
 * TASO_ALLOWED_FIELDS - not just leave it out of the output.
 *
 * @critical
 */
describe('allow-list (no forbidden field is ever read)', () => {
  const ALLOWED = new Set<string>(Object.values(TASO_ALLOWED_FIELDS).flat());
  const FORBIDDEN = [
    'lineups', 'lineup_officials', 'goals', 'events', 'player_statistics', 'live_standings', 'officials',
    'officials_valmentaja', 'officials_jojo', 'contact_info', 'contact_person', 'contact_name', 'contact_email',
    'contact_phone', 'contact_address', 'birthyear', 'height', 'weight', 'nationality', 'position', 'captain',
    'removed_players', 'referee_1_name', 'secretary_name', 'club_A_name', 'club_B_name', 'obstacles', 'call',
  ];

  function recording(value: unknown, reads: Set<string>): unknown {
    if (Array.isArray(value)) return value.map((v) => recording(v, reads));
    if (!value || typeof value !== 'object') return value;
    const inner = Object.fromEntries(Object.entries(value).map(([k, v]) => [k, recording(v, reads)]));
    return new Proxy(inner, {
      get(target, prop, receiver) {
        if (typeof prop === 'string') reads.add(prop);
        return Reflect.get(target, prop, receiver);
      },
      ownKeys(target) {
        reads.add('*ownKeys*');
        return Reflect.ownKeys(target);
      },
    });
  }

  async function mockBody(url: string): Promise<unknown> {
    const res = await createMockTasoFetch(() => NOW)(`${TASO_BASE_URL}/${url}`);
    return res.json();
  }

  it('the mock responses do carry the forbidden fields (so this test means something)', async () => {
    const text = JSON.stringify([
      await mockBody('getClub'),
      await mockBody(`getTeam?team_id=${MOCK_TEAM_ID}`),
      await mockBody(`getMatches?competition_id=${MOCK_TOURNAMENT_ID}&category_id=T10T`),
      await mockBody('getGroup'),
    ]);
    for (const f of ['lineups', 'goals', 'player_statistics', 'contact_info', 'contact_person', 'officials', 'birthyear', 'height', 'weight', 'nationality', 'referee_1_name']) {
      expect(text).toContain(`"${f}"`);
    }
  });

  it('normalisers read only allow-listed fields, from every kind of response', async () => {
    const reads = new Set<string>();
    normalizeTeams(recording(await mockBody('getClub'), reads));
    normalizeTeam(recording(await mockBody(`getTeam?team_id=${MOCK_TEAM_ID}`), reads));
    normalizeMatches(recording(await mockBody(`getMatches?team=${MOCK_TEAM_ID}`), reads), MOCK_TEAM_ID);
    normalizeMatches(recording(await mockBody(`getMatches?competition_id=${MOCK_TOURNAMENT_ID}&category_id=T10T`), reads), MOCK_TEAM_ID);
    normalizeTournaments(recording(await mockBody('getCompetitions?current=1&competition_type=tournament'), reads), '2026-12-01');
    teamCategoryIds(recording(await mockBody(`getCategories?competition_id=${MOCK_TOURNAMENT_ID}`), reads), MOCK_TEAM_ID);
    // Even handed a getMatch / getGroup response (never requested), nothing forbidden is read.
    normalizeMatches(recording({ matches: [(await mockBody('getMatch?match_id=5100001') as { match: unknown }).match] }, reads), MOCK_TEAM_ID);
    normalizeTeam(recording(await mockBody('getGroup'), reads));

    expect(reads.size).toBeGreaterThan(10);
    const outside = [...reads].filter((k) => !ALLOWED.has(k));
    expect(outside).toEqual([]);
    for (const f of FORBIDDEN) expect(reads.has(f)).toBe(false);
  });

  it('nothing from the noise reaches any answer of the function (mock mode, every action)', async () => {
    const fetch = createMockTasoFetch(() => NOW);
    const urls: string[] = [];
    const { post } = setup({
      store: makeStore({ team: MOCK_TEAM_ID }),
      fetch: {
        fetch: async (u, i) => {
          urls.push(u);
          return fetch(u, i);
        },
        urls,
      },
      mock: true,
    });
    const texts = [
      (await post({ action: 'teams' })).text,
      (await post({ action: 'preview' })).text,
      (await post({ action: 'tournaments' })).text,
      (await post({ action: 'tournament_preview', competition_id: MOCK_TOURNAMENT_ID })).text,
    ].join('\n');
    for (const noise of ['example.invalid/kit', '@example.invalid', '+358', 'Keksitty', 'Vieras', 'Poistettu', 'NOISE', 'birthyear', 'height', 'weight', 'nationality', 'lineups', 'goals', 'referee', 'contact', 'officials', 'player_statistics', 'Seura A', KEY]) {
      expect(texts).not.toContain(noise);
    }
    const methods = new Set(urls.map((u) => new URL(u).pathname.split('/').pop()));
    expect(methods.has('getMatch')).toBe(false);
    expect(methods.has('getGroup')).toBe(false);
  });
});

describe('mock mode (fictional fixtures, no Taso)', () => {
  function mockSetup(now = NOW, store = makeStore({ team: MOCK_TEAM_ID })) {
    return setup({ store, fetch: { fetch: createMockTasoFetch(() => now), urls: [] }, now: () => now, mock: true });
  }

  it('status says it is mock mode', async () => {
    const { post } = mockSetup();
    expect((await post({ action: 'status' })).body).toEqual<TasoStatus>({ configured: true, taso_team_id: MOCK_TEAM_ID, mock: true });
  });

  it('teams: the fictional club Esimerkkiseura FC', async () => {
    const { post } = mockSetup();
    const teams = (await post({ action: 'teams' })).body.teams as TasoTeamSummary[];
    expect(teams.map((t) => t.name)).toEqual(['Esimerkkiseura FC P2015', 'Esimerkkiseura FC T2014', 'Esimerkkiseura FC T2016']);
  });

  it('preview: 12 players with numbers, 10 league fixtures (played with scores, upcoming ahead)', async () => {
    const { post } = mockSetup();
    const p = (await post({ action: 'preview' })).body as unknown as TasoPreviewPayload;
    expect(p.team).toMatchObject({ taso_team_id: MOCK_TEAM_ID, kit_color: '#1d4ed8' });
    expect(p.team.crest_url).toMatch(/^https:/);
    expect(p.players).toHaveLength(12);
    expect(p.players.every((pl) => pl.shirt_number)).toBe(true);
    expect(p.fixtures).toHaveLength(10);
    const played = p.fixtures.filter((f) => f.status === 'played');
    expect(played).toHaveLength(4);
    expect(played.every((f) => f.score && f.half_time_score)).toBe(true);
    expect(p.fixtures.filter((f) => f.date >= '2026-12-01' && f.status === 'fixture').length).toBeGreaterThanOrEqual(4);
    expect(p.fixtures.find((f) => f.home_or_away === 'home')).toMatchObject({ venue: 'Esimerkkikenttä TN', venue_city: 'Esimerkkilä', venue_lat: 61.2041, period_count: 2, period_min: 25 });
  });

  it('dates follow the real clock, so there are always upcoming games', async () => {
    const now = Date.now();
    const { post } = mockSetup(now);
    const p = (await post({ action: 'preview' })).body as unknown as TasoPreviewPayload;
    const today = new Date(now).toISOString().slice(0, 10);
    expect(p.fixtures.some((f) => f.date > today && f.status === 'fixture')).toBe(true);
    expect(p.fixtures.some((f) => f.date < today && f.status === 'played')).toBe(true);
  });

  it('tournaments and one tournament\'s own games (two groups, the team in one)', async () => {
    const { post } = mockSetup();
    const list = (await post({ action: 'tournaments' })).body.tournaments as TasoTournamentSummary[];
    expect(list.map((t) => t.competition_id)).toEqual([MOCK_TOURNAMENT_ID, 'mkc2027']);
    const t = (await post({ action: 'tournament_preview', competition_id: MOCK_TOURNAMENT_ID })).body as unknown as TasoTournamentPayload;
    expect(t.tournament.name).toBe('Esimerkkiturnaus Talvi 2026');
    expect(t.fixtures).toHaveLength(3);
    expect(t.fixtures.every((f) => f.group_name === 'Lohko A' && f.period_count === 1 && f.period_min === 20)).toBe(true);
    const other = (await post({ action: 'tournament_preview', competition_id: 'mkc2027' })).body as unknown as TasoTournamentPayload;
    expect(other.fixtures).toEqual([]);
  });

  it('a tournament that is not in the list is refused (not a general Taso proxy)', async () => {
    const { post } = mockSetup();
    expect(await post({ action: 'tournament_preview', competition_id: 'old2026' })).toMatchObject({ status: 404, body: { error: 'unknown_tournament' } });
    expect((await post({ action: 'tournament_preview', competition_id: '../x' })).status).toBe(400);
  });
});

describe('Taso REST client', () => {
  it('calls the documented base URL with api_key as a query parameter', async () => {
    const f = stubFetch();
    const call = createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'u', cache: createResponseCache(() => NOW) });
    await call('getMatches', { team: TEAM, start_date: '2026-10-02', end_date: '2027-07-29' });
    const url = new URL(f.urls[0]);
    expect(`${url.origin}${url.pathname}`).toBe(`${TASO_BASE_URL}/getMatches`);
    expect(url.searchParams.get('api_key')).toBe(KEY);
    expect(url.searchParams.get('team')).toBe(TEAM);
    expect(url.searchParams.get('start_date')).toBe('2026-10-02');
    expect(url.searchParams.get('end_date')).toBe('2027-07-29');
  });

  it('keeps answers for the 1-minute cache floor, then asks again', async () => {
    let clock = NOW;
    const f = stubFetch();
    const cache = createResponseCache(() => clock);
    const call = createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'u', cache });
    await call('getClub');
    clock += TASO_CACHE_TTL_MS - 1;
    await call('getClub');
    expect(f.urls).toHaveLength(1);
    clock += 1;
    await call('getClub');
    expect(f.urls).toHaveLength(2);
  });

  it('scopes the cache per user, never by key', async () => {
    const f = stubFetch();
    const cache = createResponseCache(() => NOW);
    const set = jest.spyOn(cache, 'set');
    await createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'user-a', cache })('getClub');
    await createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'user-b', cache })('getClub');
    expect(f.urls).toHaveLength(2);
    for (const [cacheKey] of set.mock.calls) expect(cacheKey).not.toContain(KEY);
  });

  it.each([
    [{ status: 401 }, 'rejected_key'],
    [{ status: 403 }, 'rejected_key'],
    [{ status: 500 }, 'unavailable'],
    [{ status: 200, body: { error: 'Invalid api_key' } }, 'rejected_key'],
    ['throw' as const, 'unavailable'],
  ])('maps %p to %s without quoting the URL or key', async (override, kind) => {
    const f = stubFetch({ getClub: override });
    const call = createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'u', cache: createResponseCache(() => NOW) });
    const error = await call('getClub').catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TasoError);
    expect((error as TasoError).kind).toBe(kind);
    expect(String((error as Error).message)).not.toContain(KEY);
    expect(String((error as Error).message)).not.toContain('torneopal');
  });
});

describe('taso-sync handler', () => {
  it('status: tells whether a key exists and which team is picked, nothing more', async () => {
    const { post, fetch } = setup();
    const res = await post({ action: 'status' });
    expect(res.status).toBe(200);
    expect(res.body).toEqual<TasoStatus>({ configured: true, taso_team_id: TEAM, mock: false });
    expect(fetch.urls).toHaveLength(0);
    expect(res.text).not.toContain(KEY);
  });

  it('status without a key: configured false', async () => {
    const { post } = setup({ store: makeStore({ key: null }) });
    expect((await post({ action: 'status' })).body).toEqual({ configured: false, taso_team_id: null, mock: false });
  });

  it('teams: the normalised club team list', async () => {
    const { post } = setup();
    const res = await post({ action: 'teams' });
    expect(res.status).toBe(200);
    expect((res.body.teams as TasoTeamSummary[]).map((t) => t.taso_team_id)).toEqual(['50011', '50012', '50013']);
    expect(res.text).not.toContain(KEY);
    expect(res.text).not.toContain('SYNTHETIC-KEY-ECHO');
  });

  it('select_team: only one of the club teams, stored server-side', async () => {
    const store = makeStore({ team: null });
    const { post } = setup({ store });
    expect((await post({ action: 'select_team', team_id: '99999' })).body).toEqual({ error: 'unknown_team' });
    expect((await post({ action: 'select_team', team_id: '../etc' })).status).toBe(400);
    expect(store.state.team).toBeNull();
    const ok = await post({ action: 'select_team', team_id: '50012' });
    expect(ok.status).toBe(200);
    expect(store.state.team).toBe('50012');
  });

  it('preview: team, minimised players and fixtures, from getTeam + getMatches only', async () => {
    const { post, fetch } = setup();
    const res = await post({ action: 'preview' });
    expect(res.status).toBe(200);
    // Contract: the server output is assignable to the client's type.
    const payload: TasoPreviewPayload = res.body as unknown as TasoPreviewPayload;
    expect(payload.team).toEqual({ taso_team_id: TEAM, name: 'Testiseura P12 Sininen', kit_color: '#1d4ed8', crest_url: 'https://example.invalid/crest.png' });
    expect(payload.players).toHaveLength(3);
    expect(payload.range).toEqual({ start: '2026-10-02', end: '2027-07-29' });
    expect(payload.fixtures.find((f) => f.taso_match_id === '3000102')?.score).toEqual({ ours: 2, theirs: 2 });
    const methods = fetch.urls.map((u) => new URL(u).pathname.split('/').pop());
    expect(methods.sort()).toEqual(['getMatches', 'getTeam']);
    const matchesUrl = new URL(fetch.urls.find((u) => u.includes('getMatches'))!);
    expect(matchesUrl.searchParams.get('team')).toBe(TEAM);
    for (const banned of [KEY, 'SYNTHETIC-KEY-ECHO', 'birthday', '2014-03-02', 'height', 'weight', 'nationality', 'referee', 'lineups', 'Vieras Pelaaja', 'contact']) {
      expect(res.text).not.toContain(banned);
    }
  });

  it('preview twice within a minute reaches Taso once (cache floor, no polling)', async () => {
    const { post, fetch, advance } = setup();
    await post({ action: 'preview' });
    const first = fetch.urls.length;
    advance(30_000);
    await post({ action: 'preview' });
    expect(fetch.urls.length).toBe(first);
    advance(TASO_CACHE_TTL_MS);
    await post({ action: 'preview' });
    expect(fetch.urls.length).toBe(first * 2);
  });

  it('preview without a picked team: no_team, no Taso call', async () => {
    const { post, fetch } = setup({ store: makeStore({ team: null }) });
    const res = await post({ action: 'preview' });
    expect(res).toMatchObject({ status: 409, body: { error: 'no_team' } });
    expect(fetch.urls).toHaveLength(0);
  });

  it('no key: not_configured, no Taso call', async () => {
    const { post, fetch } = setup({ store: makeStore({ key: null }) });
    expect(await post({ action: 'teams' })).toMatchObject({ status: 404, body: { error: 'not_configured' } });
    expect(fetch.urls).toHaveLength(0);
  });

  it('a refused key and a Taso outage come back as codes, never with the key', async () => {
    const logs = captureConsole();
    const refused = setup({ fetch: stubFetch({ getClub: { status: 401 } }) });
    const r1 = await refused.post({ action: 'teams' });
    expect(r1).toMatchObject({ status: 502, body: { error: 'taso_rejected_key' } });
    const down = setup({ fetch: stubFetch({ getTeam: 'throw' }) });
    const r2 = await down.post({ action: 'preview' });
    expect(r2).toMatchObject({ status: 502, body: { error: 'taso_unavailable' } });
    expect(r1.text + r2.text).not.toContain(KEY);
    expect(logs.text()).toContain('rejected_key');
    expect(logs.text()).not.toContain(KEY);
    logs.restore();
  });

  describe('gates', () => {
    it('needs a valid JWT', async () => {
      const { post } = setup();
      expect((await post({ action: 'status' }, 'bad-jwt')).status).toBe(401);
    });

    it('checks the same flag the app reads', () => {
      expect(TASO_TRIAL_FEATURE).toBe(CLIENT_FLAG);
    });

    it('needs the taso_trial flag (off for everyone by default)', async () => {
      const { post, fetch } = setup({ store: makeStore({ feature: false }) });
      expect(await post({ action: 'teams' })).toMatchObject({ status: 403, body: { error: 'not_enabled' } });
      expect(fetch.urls).toHaveLength(0);
    });

    it('is rate limited per user and fails closed when the limiter is down', async () => {
      const logs = captureConsole();
      const limited = setup({ store: makeStore({ allowed: false }) });
      expect((await limited.post({ action: 'status' })).status).toBe(429);
      expect(limited.store?.rateKeys).toEqual(['taso-sync:user-1']);
      const broken = setup({ store: makeStore({ allowed: 'throw' }) });
      expect((await broken.post({ action: 'status' })).status).toBe(503);
      expect(logs.text()).toContain('rate limit check failed');
      logs.restore();
    });

    it('rejects unknown actions and bad bodies', async () => {
      const { post } = setup();
      expect((await post({ action: 'drop_tables' })).status).toBe(400);
      expect((await post('not json')).status).toBe(400);
    });

    it('answers a server without configuration with a generic error', async () => {
      const logs = captureConsole();
      const { post } = setup({ store: null });
      expect(await post({ action: 'status' })).toMatchObject({ status: 500, body: { error: 'server_error' } });
      expect(logs.text()).toContain('missing environment');
      logs.restore();
    });

    it('only POST (and the CORS preflight)', async () => {
      const handler = createHandler({
        corsHeaders: () => ({}),
        createStore: () => makeStore(),
        fetch: stubFetch().fetch,
        now: () => NOW,
        cache: createResponseCache(() => NOW),
      });
      expect((await handler(request('GET'))).status).toBe(405);
      expect((await handler(request('OPTIONS'))).status).toBe(200);
    });
  });
});
