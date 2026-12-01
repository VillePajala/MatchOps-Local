/**
 * Contract tests for the taso-sync Edge Function (Taso read trial, migration 069).
 *
 * They run the REAL function logic (supabase/functions/taso-sync/taso.ts is
 * dependency-free so Jest can import it) against SYNTHETIC fixtures in
 * tests/fixtures/taso/ - invented data shaped like the documented Taso REST
 * responses (docs/10-analysis/taso-torneopal-api.md section 2). No network:
 * fetch is a stub that serves the fixtures and records every URL.
 *
 * @critical - the club key must never leave the server, and player data must
 * be minimised before anything is returned.
 */

import {
  createHandler,
  createResponseCache,
  createTasoClient,
  normalizeMatches,
  normalizeTeam,
  normalizeTeams,
  TASO_BASE_URL,
  TASO_CACHE_TTL_MS,
  TASO_TRIAL_FEATURE,
  TasoError,
  type FetchLike,
  type HandlerDeps,
  type HandlerRequest,
  type TasoStore,
} from '../../../supabase/functions/taso-sync/taso';
import type { TasoPreviewPayload, TasoStatus, TasoTeamSummary } from '../types';
import { TASO_TRIAL_FEATURE as CLIENT_FLAG } from '../feature';
import getTeamsFixture from '../../../tests/fixtures/taso/getTeams.json';
import getTeamFixture from '../../../tests/fixtures/taso/getTeam.json';
import getMatchesFixture from '../../../tests/fixtures/taso/getMatches.json';
import getMatchFixture from '../../../tests/fixtures/taso/getMatch.json';

const KEY = 'SYNTHETIC-CLUB-KEY-123';
const TEAM = '50011';
// 2026-12-01 12:00 UTC
const NOW = Date.UTC(2026, 11, 1, 12);

const FIXTURES: Record<string, unknown> = {
  getTeams: getTeamsFixture,
  getTeam: getTeamFixture,
  getMatches: getMatchesFixture,
  getMatch: getMatchFixture,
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

function setup(opts: { store?: ReturnType<typeof makeStore> | null; fetch?: StubFetch; now?: () => number } = {}) {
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
  it('lists the club teams: id, name, category; skips broken and duplicate rows, numeric ids become strings', () => {
    const teams = normalizeTeams(getTeamsFixture);
    expect(teams).toEqual<TasoTeamSummary[]>([
      { taso_team_id: '50011', name: 'Testiseura P12 Sininen', category_name: 'P12 Etelä-Karjala' },
      { taso_team_id: '50012', name: 'Testiseura P12 Valkoinen', category_name: 'P12 Etelä-Karjala' },
      { taso_team_id: '50013', name: 'Testiseura T11', category_name: 'T11' },
    ]);
  });

  it('reduces players to id, first name, last name and shirt number - nothing else survives', () => {
    const team = normalizeTeam(getTeamFixture);
    expect(team?.team).toEqual({ taso_team_id: '50011', name: 'Testiseura P12 Sininen' });
    expect(team?.players).toEqual([
      { taso_player_id: '800001', first_name: 'Aatu', last_name: 'Esimerkki', shirt_number: '7' },
      { taso_player_id: '800002', first_name: 'Bertta', last_name: 'Kokeilu', shirt_number: '10' },
      { taso_player_id: '800003', first_name: 'Cecilia', last_name: 'Malli', shirt_number: null },
    ]);
    for (const p of team?.players ?? []) {
      expect(Object.keys(p).sort()).toEqual(['first_name', 'last_name', 'shirt_number', 'taso_player_id']);
    }
    const serialised = JSON.stringify(team);
    for (const banned of ['2014-03-02', 'birth', 'height', 'weight', 'nationality', 'FI', 'coach@example.invalid', 'officials', 'goals']) {
      expect(serialised).not.toContain(banned);
    }
  });

  it('turns matches into fixtures from the team side: opponent, home/away, time, venue, names, status, score', () => {
    const fixtures = normalizeMatches(getMatchesFixture, TEAM);
    expect(fixtures.map((f) => f.taso_match_id)).toEqual(['3000101', '3000102', '3000103', '3000105', '3000104']);
    expect(fixtures[0]).toEqual({
      taso_match_id: '3000101',
      date: '2026-10-10',
      time: '17:30',
      venue: 'Testikenttä TN',
      opponent: 'Vierasseura P12',
      home_or_away: 'home',
      competition_name: 'Etelä-Karjalan aluesarjat 2026',
      category_name: 'P12',
      group_name: 'Lohko A',
      status: 'played',
      score: { ours: 3, theirs: 1 },
    });
    // Away game: the opponent is team A; no score in the listing.
    expect(fixtures[1]).toMatchObject({ opponent: 'Toinen Seura', home_or_away: 'away', status: 'played', score: null });
    // Not played yet: never a score, even with null fs fields.
    expect(fixtures[2]).toMatchObject({ status: 'fixture', score: null, time: '10:00', venue: 'Halli 2' });
    // Midnight = no kick-off time yet; empty venue = none; numeric team id matches.
    expect(fixtures[4]).toMatchObject({ taso_match_id: '3000104', time: null, venue: null, home_or_away: 'away', status: 'planned' });
    expect(fixtures[3]).toMatchObject({ status: 'canceled', time: '12:15' });
  });

  it('drops matches of other teams and rows with an invalid date', () => {
    const ids = normalizeMatches(getMatchesFixture, TEAM).map((f) => f.taso_match_id);
    expect(ids).not.toContain('3000199');
    expect(ids).not.toContain('3000106');
  });

  it('is tolerant of a missing envelope and of junk', () => {
    expect(normalizeTeams(getTeamsFixture.teams)).toHaveLength(3);
    expect(normalizeTeams(null)).toEqual([]);
    expect(normalizeTeams({ teams: 'nope' })).toEqual([]);
    expect(normalizeTeam({ team: { team_name: 'no id' } })).toBeNull();
    expect(normalizeMatches(42, TEAM)).toEqual([]);
  });
});

describe('Taso REST client', () => {
  it('calls the documented base URL with api_key as a query parameter', async () => {
    const f = stubFetch();
    const call = createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'u', cache: createResponseCache(() => NOW) });
    await call('getMatches', { team_id: TEAM, start_date: '2026-10-02', end_date: '2027-07-29' });
    const url = new URL(f.urls[0]);
    expect(`${url.origin}${url.pathname}`).toBe(`${TASO_BASE_URL}/getMatches`);
    expect(url.searchParams.get('api_key')).toBe(KEY);
    expect(url.searchParams.get('team_id')).toBe(TEAM);
    expect(url.searchParams.get('start_date')).toBe('2026-10-02');
    expect(url.searchParams.get('end_date')).toBe('2027-07-29');
  });

  it('keeps answers for the 1-minute cache floor, then asks again', async () => {
    let clock = NOW;
    const f = stubFetch();
    const cache = createResponseCache(() => clock);
    const call = createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'u', cache });
    await call('getTeams');
    clock += TASO_CACHE_TTL_MS - 1;
    await call('getTeams');
    expect(f.urls).toHaveLength(1);
    clock += 1;
    await call('getTeams');
    expect(f.urls).toHaveLength(2);
  });

  it('scopes the cache per user, never by key', async () => {
    const f = stubFetch();
    const cache = createResponseCache(() => NOW);
    const set = jest.spyOn(cache, 'set');
    await createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'user-a', cache })('getTeams');
    await createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'user-b', cache })('getTeams');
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
    const f = stubFetch({ getTeams: override });
    const call = createTasoClient({ fetch: f.fetch, apiKey: KEY, cacheScope: 'u', cache: createResponseCache(() => NOW) });
    const error = await call('getTeams').catch((e: unknown) => e);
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
    expect(res.body).toEqual<TasoStatus>({ configured: true, taso_team_id: TEAM });
    expect(fetch.urls).toHaveLength(0);
    expect(res.text).not.toContain(KEY);
  });

  it('status without a key: configured false', async () => {
    const { post } = setup({ store: makeStore({ key: null }) });
    expect((await post({ action: 'status' })).body).toEqual({ configured: false, taso_team_id: null });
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

  it('preview: team, minimised players and fixtures; fills a missing score from getMatch', async () => {
    const { post, fetch } = setup();
    const res = await post({ action: 'preview' });
    expect(res.status).toBe(200);
    // Contract: the server output is assignable to the client's type.
    const payload: TasoPreviewPayload = res.body as unknown as TasoPreviewPayload;
    expect(payload.team).toEqual({ taso_team_id: TEAM, name: 'Testiseura P12 Sininen' });
    expect(payload.players).toHaveLength(3);
    expect(payload.range).toEqual({ start: '2026-10-02', end: '2027-07-29' });
    expect(payload.fixtures.find((f) => f.taso_match_id === '3000102')?.score).toEqual({ ours: 2, theirs: 2 });
    const methods = fetch.urls.map((u) => new URL(u).pathname.split('/').pop());
    expect(methods.sort()).toEqual(['getMatch', 'getMatches', 'getTeam']);
    for (const banned of [KEY, 'SYNTHETIC-KEY-ECHO', 'birthday', '2014-03-02', 'height', 'weight', 'nationality', 'referees', 'lineups']) {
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
    const refused = setup({ fetch: stubFetch({ getTeams: { status: 401 } }) });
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
