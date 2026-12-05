/**
 * Contract tests for the club-sync Edge Function (club layer part 4,
 * migration 075).
 *
 * They run the REAL function logic (supabase/functions/club-sync/sync.ts and
 * mock.ts are dependency-free so Jest can import them) against the FICTIONAL
 * mock club, whose responses carry the noise the real club key returns
 * (adults' contacts, officials' emails and phones, referees, other clubs'
 * lineups and scorers, birth years, heights, weights). No network: fetch is
 * the mock (or a stub) and every URL is recorded.
 *
 * @critical - the club key never leaves the server, only the allow-listed
 * fields are ever read, and nothing of other clubs' players, birth dates or
 * contact details is ever written.
 */

import {
  createHandler,
  createResponseCache,
  disabledTasoFetch,
  normalizeClubId,
  normalizeMatches,
  normalizeObstacles,
  normalizeOfficials,
  normalizeTeam,
  normalizeTeams,
  normalizeTournaments,
  pacedCall,
  runClubSync,
  tasoModeFromEnv,
  teamCategoryIds,
  toFixtureRow,
  toPlayerRow,
  CLUB_LAYER_FEATURE,
  CLUB_USER_SYNC_INTERVAL_S,
  SCHEDULED_SYNC_INTERVAL_S,
  TASO_ALLOWED_FIELDS,
  TASO_BASE_URL,
  TasoError,
  type ApplyTeamInput,
  type ClubSyncStore,
  type ClubTeamRef,
  type FetchLike,
  type HandlerRequest,
  type SyncResult,
  type TasoCall,
  type TasoTeamSummary,
} from '../../../supabase/functions/club-sync/sync';
import {
  createMockTasoFetch,
  MOCK_CLUB_ID,
  MOCK_TEAM_ID,
  MOCK_TEAM_P2015,
  MOCK_TOURNAMENT_ID,
  parseMockKey,
} from '../../../supabase/functions/club-sync/mock';
import { CLUB_LAYER_FEATURE as CLIENT_FLAG } from '../feature';

// 2026-12-01 12:00 UTC
const NOW = Date.UTC(2026, 11, 1, 12);
const KEY = 'SYNTHETIC-CLUB-KEY-123';
const CRON = 'synthetic-cron-secret-0123456789';
const CLUB = 'c1a00000-0000-4000-8000-000000000001';
const TEAM_P2015 = 'c1a00000-0000-4000-8000-000000000011';
const TEAM_T2014 = 'c1a00000-0000-4000-8000-000000000012';
const TEAM_P2017 = 'c1a00000-0000-4000-8000-000000000013';

async function mockBody(path: string): Promise<unknown> {
  const res = await createMockTasoFetch(() => NOW)(`${TASO_BASE_URL}/${path}`);
  return res.json();
}

// ---------------------------------------------------------------------------
// Mock scenario variants (club-layer-plan.md section 13, C15)
// ---------------------------------------------------------------------------

describe('mock variants (key mock:<club>:<variant>)', () => {
  const call = async (key: string, path: string) => {
    const res = await createMockTasoFetch(() => NOW)(`${TASO_BASE_URL}/${path}${path.includes('?') ? '&' : '?'}api_key=${encodeURIComponent(key)}`);
    return { status: res.status, body: (await res.json()) as Record<string, unknown> };
  };
  type Row = { match_id: string; time: string; status: string };
  const p2015Matches = async (key: string) =>
    ((await call(key, `getMatches?team=${MOCK_TEAM_P2015}`)).body.matches as Row[]);
  const roster = async (key: string) =>
    (((await call(key, `getTeam?team_id=${MOCK_TEAM_P2015}`)).body.team as { players: { first_name: string }[] }).players).map((p) => p.first_name);

  it('parses only mock keys; the suffix picks the variant', () => {
    expect(parseMockKey('mock:123')).toEqual({ clubId: '123', variant: 'base' });
    expect(parseMockKey('mock:123:changed')).toEqual({ clubId: '123', variant: 'changed' });
    expect(parseMockKey('mock:123:failing')).toEqual({ clubId: '123', variant: 'failing' });
    expect(parseMockKey('mock:123:other')).toBeNull();
    expect(parseMockKey('real-key')).toBeNull();
    expect(parseMockKey(null)).toBeNull();
  });

  it('changed: one new, one moved 18:00 -> 18:30, one cancelled, one gone; one new player', async () => {
    const base = await p2015Matches('mock:1');
    const changed = await p2015Matches('mock:1:changed');
    const byId = new Map(base.map((m) => [m.match_id, m]));
    const added = changed.filter((m) => !byId.has(m.match_id));
    const gone = base.filter((m) => !changed.some((c) => c.match_id === m.match_id));
    const moved = changed.filter((m) => byId.has(m.match_id) && byId.get(m.match_id)!.time !== m.time);
    const cancelled = changed.filter((m) => byId.has(m.match_id) && byId.get(m.match_id)!.status !== m.status);
    expect(added).toHaveLength(1);
    expect(gone).toHaveLength(1);
    expect(moved.map((m) => [byId.get(m.match_id)!.time, m.time])).toEqual([['18:00:00', '18:30:00']]);
    expect(cancelled.map((m) => m.status)).toEqual(['Canceled']);
    expect((await roster('mock:1:changed')).length).toBe((await roster('mock:1')).length + 1);
    // Other teams do not change.
    const t2014 = `getMatches?team=880014`;
    expect((await call('mock:1:changed', t2014)).body).toEqual((await call('mock:1', t2014)).body);
  });

  it('failing: every call for T2014 fails; the other teams answer', async () => {
    expect((await call('mock:1:failing', 'getTeam?team_id=880014')).status).toBe(500);
    expect((await call('mock:1:failing', 'getMatches?team=880014')).status).toBe(500);
    expect((await call('mock:1:failing', `getTeam?team_id=${MOCK_TEAM_P2015}`)).status).toBe(200);
  });

  it('the club id of the key still answers getClub', async () => {
    const club = (await call('mock:4242:changed', 'getClub?club_id=4242')).body.club as { club_id: string };
    expect(club.club_id).toBe('4242');
  });
});

// ---------------------------------------------------------------------------
// Normalisers
// ---------------------------------------------------------------------------

describe('club-sync normalisers', () => {
  it('the flag name matches the app', () => {
    expect(CLUB_LAYER_FEATURE).toBe(CLIENT_FLAG);
  });

  it('getClub: the own club id and its teams', async () => {
    const raw = await mockBody('getClub');
    expect(normalizeClubId(raw)).toBe(MOCK_CLUB_ID);
    const teams = normalizeTeams(raw);
    expect(teams.map((t) => t.taso_team_id).sort()).toEqual(['880014', '880015', '880016', '880017']);
    expect(Object.keys(teams[0]).sort()).toEqual(['category_name', 'name', 'taso_team_id']);
    expect(normalizeClubId({ club: { club_id: 'not an id!' } })).toBeNull();
    expect(normalizeClubId(null)).toBeNull();
  });

  it('getTeam: players minimised to name + shirt number, obstacles kept', async () => {
    const t = normalizeTeam(await mockBody(`getTeam?team_id=${MOCK_TEAM_P2015}`));
    expect(t?.team.taso_team_id).toBe(MOCK_TEAM_P2015);
    expect(t?.players.length).toBe(12);
    for (const p of t?.players ?? []) {
      expect(Object.keys(p).sort()).toEqual(['first_name', 'last_name', 'shirt_number', 'taso_player_id']);
    }
    expect(t?.obstacles.length).toBeGreaterThan(0);
  });

  it('obstacles: invalid ids and dates are dropped, an end before the start is cleared, text is capped', () => {
    const out = normalizeObstacles([
      { team_obstacle_id: 'o2', date: '2026-12-20', date_end: '2026-12-19', description: 'x'.repeat(300), email: 'a@example.invalid' },
      { team_obstacle_id: 'o1', date: '2026-12-10', date_end: '2026-12-12', description: 'Leiri' },
      { team_obstacle_id: 'o1', date: '2026-12-11' },
      { team_obstacle_id: 'bad id!', date: '2026-12-10' },
      { team_obstacle_id: 'o3', date: 'someday' },
    ]);
    expect(out).toEqual([
      { taso_obstacle_id: 'o1', date: '2026-12-10', date_end: '2026-12-12', description: 'Leiri' },
      { taso_obstacle_id: 'o2', date: '2026-12-20', date_end: null, description: 'x'.repeat(200) },
    ]);
  });

  it('officials: "First Last" + role only, deduplicated; never email, phone or id', async () => {
    const out = normalizeOfficials(await mockBody(`getTeam?team_id=${MOCK_TEAM_P2015}`));
    expect(out.length).toBeGreaterThan(0);
    for (const o of out) expect(Object.keys(o).sort()).toEqual(['name', 'role']);
    expect(JSON.stringify(out)).not.toMatch(/@|\+358|official_id/);
    expect(
      normalizeOfficials({ team: { officials: [
        { first_name: 'Aino', last_name: 'V', official_role: 'Valmentaja' },
        { first_name: 'aino', last_name: 'v', official_role: 'valmentaja' },
        { first_name: '', last_name: '', official_role: 'Huoltaja' },
      ] } }),
    ).toEqual([{ name: 'Aino V', role: 'Valmentaja' }]);
  });

  it('fixture and player rows are the stored allow-list (field by field, capped)', async () => {
    const [f] = normalizeMatches(await mockBody(`getMatches?team=${MOCK_TEAM_P2015}`), MOCK_TEAM_P2015);
    const row = toFixtureRow(f, null);
    expect(Object.keys(row).sort()).toEqual([
      'category_name', 'competition_name', 'competition_type', 'date', 'fs_opp', 'fs_own', 'group_name', 'hts_opp', 'hts_own',
      'is_home', 'opponent_name', 'period_count', 'period_min', 'status', 'taso_competition_id', 'taso_match_id', 'time',
      'venue_city', 'venue_lat', 'venue_lon', 'venue_name',
    ]);
    expect(row.competition_type).toBe('league');
    expect(toFixtureRow(f, MOCK_TOURNAMENT_ID)).toEqual(expect.objectContaining({ competition_type: 'tournament', taso_competition_id: MOCK_TOURNAMENT_ID }));
    expect(toPlayerRow({ taso_player_id: 'p', first_name: 'A'.repeat(100), last_name: 'B', shirt_number: '12345' })).toEqual({
      taso_player_id: 'p', first_name: 'A'.repeat(80), last_name: 'B', shirt_number: null,
    });
  });
});

// ---------------------------------------------------------------------------
// Allow-list enforced at the point of reading
// ---------------------------------------------------------------------------

/**
 * Every plain object of a Taso response is wrapped in a Proxy that records
 * each property read. Fed the noisiest fictional responses, the normalisers
 * must read nothing outside TASO_ALLOWED_FIELDS - not just leave it out.
 *
 * @critical
 */
describe('allow-list (no forbidden field is ever read)', () => {
  const ALLOWED = new Set<string>(Object.values(TASO_ALLOWED_FIELDS).flat());
  const FORBIDDEN = [
    'lineups', 'lineup_officials', 'goals', 'events', 'player_statistics', 'live_standings', 'officials_valmentaja',
    'officials_jojo', 'contact_info', 'contact_person', 'contact_name', 'contact_email', 'contact_phone', 'contact_address',
    'email', 'phone', 'official_id', 'birthyear', 'yob', 'height', 'weight', 'nationality', 'position', 'captain',
    'removed_players', 'referee_1_name', 'secretary_name', 'club_A_name', 'club_B_name', 'created_by', 'call',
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

  it('the mock responses do carry the forbidden fields (so this test means something)', async () => {
    const text = JSON.stringify([
      await mockBody('getClub'),
      await mockBody(`getTeam?team_id=${MOCK_TEAM_P2015}`),
      await mockBody(`getMatches?competition_id=${MOCK_TOURNAMENT_ID}&category_id=P11T`),
    ]);
    for (const f of ['lineups', 'goals', 'contact_email', 'email', 'phone', 'birthyear', 'height', 'weight', 'referee_1_name', 'created_by']) {
      expect(text).toContain(`"${f}"`);
    }
  });

  it('normalisers read only allow-listed fields, from every kind of response', async () => {
    const reads = new Set<string>();
    const team = `getTeam?team_id=${MOCK_TEAM_P2015}`;
    normalizeClubId(recording(await mockBody('getClub'), reads));
    normalizeTeams(recording(await mockBody('getClub'), reads));
    normalizeTeam(recording(await mockBody(team), reads));
    normalizeOfficials(recording(await mockBody(team), reads));
    normalizeMatches(recording(await mockBody(`getMatches?team=${MOCK_TEAM_P2015}`), reads), MOCK_TEAM_P2015);
    normalizeMatches(recording(await mockBody(`getMatches?competition_id=${MOCK_TOURNAMENT_ID}&category_id=P11T`), reads), MOCK_TEAM_P2015);
    normalizeTournaments(recording(await mockBody('getCompetitions?current=1&competition_type=tournament'), reads), '2026-12-01');
    teamCategoryIds(recording(await mockBody(`getCategories?competition_id=${MOCK_TOURNAMENT_ID}`), reads), MOCK_TEAM_P2015);
    // Even handed a getMatch / getGroup response (never requested), nothing forbidden is read.
    normalizeMatches(recording({ matches: [((await mockBody('getMatch?match_id=5101501')) as { match: unknown }).match] }, reads), MOCK_TEAM_P2015);
    normalizeTeam(recording(await mockBody('getGroup'), reads));

    expect(reads.size).toBeGreaterThan(10);
    expect([...reads].filter((k) => !ALLOWED.has(k))).toEqual([]);
    for (const f of FORBIDDEN) expect(reads.has(f)).toBe(false);
  });
});

// ---------------------------------------------------------------------------
// A run against the mock club, with an in-memory store
// ---------------------------------------------------------------------------

interface FakeState {
  userId: string | null;
  allowed: boolean | 'throw';
  feature: boolean;
  club: { tasoClubId: string | null; paused: boolean } | null;
  teams: ClubTeamRef[];
  key: string | null;
  busy: 'busy' | 'too_soon' | null;
  scheduled: { clubId: string; tasoClubId: string }[];
}

function fakeStore(state: Partial<FakeState> = {}) {
  const s: FakeState = {
    userId: 'user-1',
    allowed: true,
    feature: true,
    club: { tasoClubId: MOCK_CLUB_ID, paused: false },
    teams: [
      { id: TEAM_P2015, taso_team_id: MOCK_TEAM_P2015, enabled: true },
      { id: TEAM_T2014, taso_team_id: '880014', enabled: true },
      { id: TEAM_P2017, taso_team_id: '880017', enabled: false },
    ],
    key: KEY,
    busy: null,
    scheduled: [{ clubId: CLUB, tasoClubId: MOCK_CLUB_ID }],
    ...state,
  };
  const applied: ApplyTeamInput[] = [];
  const upserted: TasoTeamSummary[][] = [];
  const finished: SyncResult[] = [];
  const keysSet: string[] = [];
  const removedBy: string[] = [];
  const begun: { clubId: string; trigger: string; userId: string | null; minIntervalS: number }[] = [];
  const store: ClubSyncStore = {
    getUserId: async (jwt) => (jwt === 'good-jwt' ? s.userId : null),
    rateLimit: async () => {
      if (s.allowed === 'throw') throw new Error('db down');
      return s.allowed;
    },
    hasFeature: async (_u, f) => s.feature && f === CLUB_LAYER_FEATURE,
    getManagedClub: async (_u, clubId) => (clubId === CLUB ? s.club : null),
    getManagedClubTeam: async (_u, id) => {
      const t = s.teams.find((x) => x.id === id);
      return t && s.club ? { clubId: CLUB, tasoTeamId: t.taso_team_id, paused: s.club.paused } : null;
    },
    getKey: async () => s.key,
    setKey: async (_c, key) => {
      keysSet.push(key);
      s.key = key;
    },
    removeKey: async (_c, userId) => {
      removedBy.push(userId);
      s.key = null;
      return true;
    },
    getScheduledClubs: async () => s.scheduled,
    beginRun: async (clubId, trigger, userId, minIntervalS) => {
      begun.push({ clubId, trigger, userId, minIntervalS });
      return s.busy ? { ok: false, error: s.busy } : { ok: true, runId: 'run-1' };
    },
    finishRun: async (_id, r) => {
      finished.push(r);
    },
    upsertTeams: async (_c, teams) => {
      upserted.push(teams);
    },
    getClubTeams: async () => s.teams,
    applyTeam: async (input) => {
      applied.push(input);
      return { fixturesChanged: input.fixtures.length, playersChanged: input.players.length };
    },
  };
  return { s, store, applied, upserted, finished, keysSet, removedBy, begun };
}

function recordingFetch(base: FetchLike = createMockTasoFetch(() => NOW)) {
  const urls: string[] = [];
  const fetch: FetchLike = async (u, i) => {
    urls.push(u);
    return base(u, i);
  };
  return { fetch, urls, methods: () => urls.map((u) => new URL(u).pathname.split('/').pop()) };
}

function mockCall(fetch: FetchLike): TasoCall {
  return async (method, params = {}) => {
    const url = new URL(`${TASO_BASE_URL}/${method}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    url.searchParams.set('api_key', KEY);
    const res = await fetch(url.toString());
    if (res.status === 401) throw new TasoError('rejected_key', 401);
    if (!res.ok) throw new TasoError('unavailable', res.status);
    return res.json();
  };
}

describe('runClubSync (mock club)', () => {
  it('writes the enabled teams only, with league and tournament fixtures, players and obstacles', async () => {
    const { store, applied, upserted } = fakeStore();
    const f = recordingFetch();
    const r = await runClubSync(mockCall(f.fetch), store, CLUB, MOCK_CLUB_ID, NOW);
    expect(r.outcome).toBe('ok');
    expect(r.teams).toBe(2);
    expect(upserted[0].length).toBe(4);
    expect(applied.map((a) => a.clubTeamId).sort()).toEqual([TEAM_P2015, TEAM_T2014].sort());
    const p2015 = applied.find((a) => a.clubTeamId === TEAM_P2015) as ApplyTeamInput;
    expect(p2015.complete).toBe(true);
    expect(p2015.fixtures.filter((x) => x.competition_type === 'tournament').length).toBe(3);
    expect(p2015.fixtures.some((x) => x.competition_type === 'league')).toBe(true);
    expect(p2015.players.length).toBe(12);
    expect(p2015.obstacles.length).toBeGreaterThan(0);
    // The disabled team is never asked about; getMatch / getGroup never called.
    expect(f.urls.some((u) => u.includes('880017'))).toBe(false);
    expect(f.methods()).not.toContain('getMatch');
    expect(f.methods()).not.toContain('getGroup');
  });

  /** @critical other clubs' players, birth dates and contacts are never written. */
  it('nothing forbidden reaches the stored rows', async () => {
    const { store, applied } = fakeStore();
    await runClubSync(mockCall(recordingFetch().fetch), store, CLUB, MOCK_CLUB_ID, NOW);
    const text = JSON.stringify(applied);
    for (const noise of ['@example.invalid', '+358', 'birthyear', '2015-', 'height', 'weight', 'lineup', 'goals', 'referee', 'contact', 'NOISE', 'Keksitty Joukkueenjohtaja', 'Keksitty Puheenjohtaja', 'Valmentaja', KEY]) {
      expect(text).not.toContain(noise);
    }
    // Every stored player is one of the own team's roster (not an opponent's lineup).
    const own = new Set((normalizeTeam(await mockBody(`getTeam?team_id=${MOCK_TEAM_P2015}`))?.players ?? []).map((p) => p.taso_player_id));
    const p2015 = applied.find((a) => a.clubTeamId === TEAM_P2015) as ApplyTeamInput;
    for (const p of p2015.players) expect(own.has(p.taso_player_id)).toBe(true);
  });

  it('a key that answers for another club writes nothing (wrong club)', async () => {
    const { store, applied, upserted } = fakeStore();
    const r = await runClubSync(mockCall(recordingFetch().fetch), store, CLUB, '123456', NOW);
    expect(r).toEqual(expect.objectContaining({ outcome: 'key_rejected', errorKind: 'wrong_club' }));
    expect(applied).toEqual([]);
    expect(upserted).toEqual([]);
  });

  it('a rejected key ends the run; tournaments unavailable marks every team incomplete (no removals)', async () => {
    const rejected = await runClubSync(
      async () => {
        throw new TasoError('rejected_key', 401);
      },
      fakeStore().store,
      CLUB,
      MOCK_CLUB_ID,
      NOW,
    );
    expect(rejected.outcome).toBe('key_rejected');

    const { store, applied } = fakeStore();
    const base = mockCall(createMockTasoFetch(() => NOW));
    const r = await runClubSync(
      async (method, params) => {
        if (method === 'getCompetitions') throw new TasoError('unavailable', 503);
        return base(method, params);
      },
      store,
      CLUB,
      MOCK_CLUB_ID,
      NOW,
    );
    expect(r.outcome).toBe('unavailable');
    expect(applied.every((a) => a.complete === false)).toBe(true);
  });

  it('one team failing leaves the others written (partial)', async () => {
    const { store, applied } = fakeStore();
    const base = mockCall(createMockTasoFetch(() => NOW));
    const r = await runClubSync(
      async (method, params) => {
        if (method === 'getTeam' && params?.team_id === '880014') throw new TasoError('unavailable', 500);
        return base(method, params);
      },
      store,
      CLUB,
      MOCK_CLUB_ID,
      NOW,
    );
    expect(r.outcome).toBe('partial');
    expect(applied.map((a) => a.clubTeamId)).toEqual([TEAM_P2015]);
  });

  it('pacedCall keeps a minimum gap between requests and counts them', async () => {
    let clock = 0;
    const waits: number[] = [];
    const paced = pacedCall(async () => ({}), {
      minGapMs: 1000,
      now: () => clock,
      sleep: async (ms) => {
        waits.push(ms);
        clock += ms;
      },
    });
    await Promise.all([paced.call('a'), paced.call('b'), paced.call('c')]);
    expect(paced.count()).toBe(3);
    expect(waits).toEqual([1000, 1000]);
  });
});

// ---------------------------------------------------------------------------
// The HTTP handler
// ---------------------------------------------------------------------------

function request(method: string, body?: unknown, jwt = 'good-jwt', extra: Record<string, string> = {}): HandlerRequest {
  const headers: Record<string, string> = { authorization: `Bearer ${jwt}`, origin: 'https://app.match-ops.com', ...extra };
  return {
    method,
    headers: { get: (name) => headers[name.toLowerCase()] ?? null },
    json: async () => {
      if (body === 'not json') throw new SyntaxError('bad');
      return body;
    },
  };
}

function setup(opts: { state?: Partial<FakeState>; fetch?: FetchLike; mock?: boolean; cronSecret?: string | null } = {}) {
  const fake = fakeStore(opts.state);
  const f = recordingFetch(opts.fetch);
  const handler = createHandler({
    corsHeaders: () => ({ 'Access-Control-Allow-Origin': 'https://app.match-ops.com' }),
    createStore: () => fake.store,
    fetch: f.fetch,
    now: () => NOW,
    sleep: async () => {},
    cache: createResponseCache(() => NOW),
    mock: opts.mock ?? true,
    minGapMs: 0,
    cronSecret: opts.cronSecret === undefined ? CRON : opts.cronSecret,
  });
  const cron = async (secret: string) => {
    const res = await handler(request('POST', { action: 'scheduled' }, 'no-user', { 'x-club-sync-cron': secret }));
    return { status: res.status, json: JSON.parse(res.body) as Record<string, unknown>, text: res.body };
  };
  const post = async (body: unknown, jwt?: string) => {
    const res = await handler(request('POST', body, jwt));
    return { status: res.status, json: JSON.parse(res.body) as Record<string, unknown>, text: res.body, headers: res.headers };
  };
  return { ...fake, post, cron, urls: f.urls };
}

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

describe('club-sync handler', () => {
  let con: ReturnType<typeof captureConsole>;
  beforeEach(() => {
    con = captureConsole();
  });
  afterEach(() => {
    con.restore();
  });

  describe('gates', () => {
    it('401 without a valid session, 429 when limited, 503 when the limit check fails, 403 without the flag', async () => {
      expect((await setup().post({ action: 'sync', club_id: CLUB }, 'bad')).status).toBe(401);
      const limited = await setup({ state: { allowed: false } }).post({ action: 'sync', club_id: CLUB });
      expect(limited.status).toBe(429);
      expect(limited.headers['Retry-After']).toBe('60');
      expect((await setup({ state: { allowed: 'throw' } }).post({ action: 'sync', club_id: CLUB })).status).toBe(503);
      expect((await setup({ state: { feature: false } }).post({ action: 'sync', club_id: CLUB })).status).toBe(403);
    });

    it('400 for a bad body, an unknown action or a malformed id', async () => {
      const { post } = setup();
      expect((await post('not json')).status).toBe(400);
      expect((await post({ action: 'drop_tables' })).status).toBe(400);
      expect((await post({ action: 'sync', club_id: 'x' })).status).toBe(400);
      expect((await post({ action: 'officials', club_team_id: 'x' })).status).toBe(400);
    });

    it('not the club user -> not_found; a paused club -> paused; never touches Taso', async () => {
      const a = setup({ state: { club: null } });
      expect((await a.post({ action: 'sync', club_id: CLUB })).json).toEqual({ ok: false, error: 'not_found' });
      const b = setup({ state: { club: { tasoClubId: MOCK_CLUB_ID, paused: true } } });
      expect((await b.post({ action: 'set_key', club_id: CLUB, key: KEY })).json).toEqual({ ok: false, error: 'paused' });
      expect([...a.urls, ...b.urls]).toEqual([]);
    });
  });

  describe('set_key', () => {
    it('checks the key against Taso, stores it, and never answers it back', async () => {
      const { post, keysSet } = setup();
      const r = await post({ action: 'set_key', club_id: CLUB, key: `  ${KEY}  ` });
      expect(r.json).toEqual({ ok: true, mock: true });
      expect(keysSet).toEqual([KEY]);
      expect(r.text).not.toContain(KEY);
    });

    it('refuses a malformed key, an unlinked club and a key of another club', async () => {
      expect((await setup().post({ action: 'set_key', club_id: CLUB, key: 'has space' })).json.error).toBe('invalid_key');
      expect((await setup().post({ action: 'set_key', club_id: CLUB, key: 'x'.repeat(513) })).json.error).toBe('invalid_key');
      expect(
        (await setup({ state: { club: { tasoClubId: null, paused: false } } }).post({ action: 'set_key', club_id: CLUB, key: KEY })).json.error,
      ).toBe('not_linked');
      const other = setup();
      // The mock answers `mock:<digits>` keys as that club.
      expect((await other.post({ action: 'set_key', club_id: CLUB, key: 'mock:123456' })).json.error).toBe('wrong_club');
      expect(other.keysSet).toEqual([]);
    });

    it('a key Taso rejects is not stored, and the key never reaches a log', async () => {
      const fetch: FetchLike = async () => ({ ok: false, status: 401, json: async () => ({}) });
      const { post, keysSet } = setup({ fetch });
      expect((await post({ action: 'set_key', club_id: CLUB, key: KEY })).json.error).toBe('taso_rejected_key');
      expect(keysSet).toEqual([]);
      expect(con.text()).not.toContain(KEY);
    });

    it('a network error quoting the URL (and so the key) is dropped', async () => {
      const fetch: FetchLike = async (u) => {
        throw new Error(`failed: ${u}`);
      };
      const { post } = setup({ fetch });
      const r = await post({ action: 'set_key', club_id: CLUB, key: KEY });
      expect(r.json.error).toBe('taso_unavailable');
      expect(r.text + con.text()).not.toContain(KEY);
    });
  });

  /**
   * A lost or mistyped TASO_MOCK must never fall through to the real Taso.
   * @critical
   */
  describe('Taso mode is fail-closed', () => {
    it('mock only for TASO_MOCK=1, live only for an explicit TASO_LIVE=1, otherwise off', () => {
      const env = (vars: Record<string, string>) => (name: string) => vars[name];
      expect(tasoModeFromEnv(env({ TASO_MOCK: '1' }))).toBe('mock');
      expect(tasoModeFromEnv(env({ TASO_MOCK: '1', TASO_LIVE: '1' }))).toBe('mock');
      expect(tasoModeFromEnv(env({ TASO_LIVE: '1' }))).toBe('live');
      expect(tasoModeFromEnv(env({}))).toBe('off');
      expect(tasoModeFromEnv(env({ TASO_MOCK: 'true' }))).toBe('off');
      expect(tasoModeFromEnv(env({ TASO_MOCK: '0' }))).toBe('off');
      expect(tasoModeFromEnv(env({ TASO_LIVE: 'yes' }))).toBe('off');
    });

    it('off mode refuses every Taso call: no key is stored and the answer is taso_unavailable', async () => {
      const { post, keysSet } = setup({ fetch: disabledTasoFetch });
      const r = await post({ action: 'set_key', club_id: CLUB, key: KEY });
      expect(r.json).toEqual({ ok: false, error: 'taso_unavailable' });
      expect(keysSet).toEqual([]);
      expect(r.text + con.text()).not.toContain(KEY);
    });
  });

  describe('sync', () => {
    it('runs once and answers counts only (never rows, names or the key)', async () => {
      const { post, finished, urls } = setup();
      const r = await post({ action: 'sync', club_id: CLUB });
      expect(r.json).toEqual(expect.objectContaining({ ok: true, outcome: 'ok', teams: 2, mock: true }));
      expect(Object.keys(r.json).sort()).toEqual(['fixtures_changed', 'mock', 'ok', 'outcome', 'players_changed', 'teams']);
      expect(finished[0]).toEqual(expect.objectContaining({ outcome: 'ok', tasoCalls: urls.length }));
      expect(r.text).not.toContain(KEY);
      expect(r.text).not.toMatch(/Esimerkki|Mallinen/);
    });

    it('refuses without a key, while one runs, and within the interval', async () => {
      expect((await setup({ state: { key: null } }).post({ action: 'sync', club_id: CLUB })).json.error).toBe('not_configured');
      expect((await setup({ state: { busy: 'busy' } }).post({ action: 'sync', club_id: CLUB })).json.error).toBe('busy');
      expect((await setup({ state: { busy: 'too_soon' } }).post({ action: 'sync', club_id: CLUB })).json.error).toBe('too_soon');
      expect(CLUB_USER_SYNC_INTERVAL_S).toBe(600);
    });

    it('a rejected key is recorded and answered as taso_rejected_key', async () => {
      const fetch: FetchLike = async () => ({ ok: false, status: 403, json: async () => ({}) });
      const { post, finished } = setup({ fetch });
      const r = await post({ action: 'sync', club_id: CLUB });
      expect(r.json).toEqual(expect.objectContaining({ ok: false, outcome: 'key_rejected', error: 'taso_rejected_key' }));
      expect(finished[0].outcome).toBe('key_rejected');
    });
  });

  describe('officials', () => {
    it('answers names + roles of the team for the invite suggestion; nothing else', async () => {
      const { post } = setup();
      const r = await post({ action: 'officials', club_team_id: TEAM_P2015 });
      expect(r.json.ok).toBe(true);
      const officials = r.json.officials as { name: string; role: string | null }[];
      expect(officials.length).toBeGreaterThan(0);
      expect(r.text).not.toMatch(/@|\+358|official_id|birthyear/);
    });

    it('refuses a team without a Taso link, and without a key', async () => {
      const noLink = setup({ state: { teams: [{ id: TEAM_P2015, taso_team_id: null, enabled: true }] } });
      expect((await noLink.post({ action: 'officials', club_team_id: TEAM_P2015 })).json.error).toBe('no_taso_team');
      expect((await setup({ state: { key: null } }).post({ action: 'officials', club_team_id: TEAM_P2015 })).json.error).toBe('not_configured');
      expect((await setup().post({ action: 'officials', club_team_id: 'c1a00000-0000-4000-8000-0000000000ff' })).json.error).toBe('not_found');
    });
  });

  it('remove_key removes it, recording who did (club event log, 076)', async () => {
    const { post, s, removedBy } = setup();
    expect((await post({ action: 'remove_key', club_id: CLUB })).json).toEqual({ ok: true });
    expect(s.key).toBeNull();
    expect(removedBy).toEqual(['user-1']);
  });

  /** @critical the daily job: only with the shared secret, and it never answers rows or keys. */
  describe('scheduled run (pg_cron, 076)', () => {
    it('runs every club with a key as a scheduled run', async () => {
      const { cron, finished, begun } = setup();
      const r = await cron(CRON);
      expect(r.json).toEqual({ ok: true, clubs: 1, ran: 1, skipped: 0, failed: 0 });
      expect(begun).toEqual([{ clubId: CLUB, trigger: 'schedule', userId: null, minIntervalS: SCHEDULED_SYNC_INTERVAL_S }]);
      expect(finished[0].outcome).toBe('ok');
      expect(r.text).not.toContain(KEY);
    });

    it('refuses a wrong or missing secret, and everything when no secret is configured', async () => {
      const a = setup();
      expect((await a.cron('wrong')).status).toBe(401);
      expect((await a.cron('')).status).toBe(401);
      expect(a.begun).toEqual([]);
      expect((await setup({ cronSecret: null }).cron(CRON)).status).toBe(401);
    });

    it('a club without a key, or one synced recently, is skipped; a failing club does not stop the rest', async () => {
      const noKey = setup({ state: { key: null } });
      expect((await noKey.cron(CRON)).json).toEqual(expect.objectContaining({ ran: 0, skipped: 1 }));
      const recent = setup({ state: { busy: 'too_soon' } });
      expect((await recent.cron(CRON)).json).toEqual(expect.objectContaining({ ran: 0, skipped: 1 }));
      const fetch: FetchLike = async () => ({ ok: false, status: 401, json: async () => ({}) });
      const two = setup({ fetch, state: { scheduled: [{ clubId: CLUB, tasoClubId: MOCK_CLUB_ID }, { clubId: CLUB, tasoClubId: MOCK_CLUB_ID }] } });
      expect((await two.cron(CRON)).json).toEqual(expect.objectContaining({ clubs: 2, ran: 0, failed: 2 }));
      expect(two.finished.map((f) => f.outcome)).toEqual(['key_rejected', 'key_rejected']);
    });
  });

  it('uses the mock team constant (fixtures cover the T2016 team too)', () => {
    expect(MOCK_TEAM_ID).toBe('880016');
  });
});
