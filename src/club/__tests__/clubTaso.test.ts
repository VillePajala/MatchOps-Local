/**
 * Club layer part 4 (migration 075): the app side of the Taso key, the sync
 * and the fixture list - which call, which arguments, and how every answer
 * maps to a result the UI can explain. Who may read what (RLS) is covered
 * against staging by scripts/supabase-staging-smoke.sh section 13; the
 * function itself by clubSyncFunction.test.ts.
 */
import {
  coachFixtureWindow,
  loadClubFixtures,
  loadClubTasoStatus,
  loadOfficialSuggestions,
  parseFixtureRow,
  parseFunctionAnswer,
  parseTasoStatus,
  removeClubTasoKey,
  setClubTasoKey,
  syncClubNow,
} from '@/club/clubTaso';
import { ClubReadError } from '@/club/clubActions';

const mockRpc = jest.fn();
const mockInvoke = jest.fn();
const mockQuery: Record<string, jest.Mock> = {};
let mockQueryResult: { data: unknown; error: unknown } = { data: [], error: null };
for (const m of ['select', 'in', 'gte', 'lte', 'is', 'order']) {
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
    functions: { invoke: (...args: unknown[]) => mockInvoke(...args) },
  }),
}));
jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), debug: jest.fn(), error: jest.fn() } }));
const logger = jest.requireMock('@/utils/logger').default as { warn: jest.Mock };

const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });

const fixtureRow = (over: Record<string, unknown> = {}) => ({
  club_team_id: 't1',
  taso_match_id: '5101505',
  date: '2026-12-07',
  time: '17:30',
  status: 'fixture',
  is_home: true,
  opponent_name: 'Harjoitusjoen Jalkapallo',
  venue_name: 'Esimerkkikenttä TN',
  venue_city: 'Esimerkkilä',
  venue_lat: 61.2,
  venue_lon: 25.1,
  competition_type: 'league',
  taso_competition_id: null,
  competition_name: 'Esimerkkiliiga 2026',
  category_name: 'P11',
  group_name: 'Lohko 1',
  period_count: 2,
  period_min: 25,
  fs_own: null,
  fs_opp: null,
  ...over,
});

beforeEach(() => {
  jest.clearAllMocks();
  setOnline(true);
  mockQueryResult = { data: [], error: null };
  mockInvoke.mockResolvedValue({ data: { ok: true }, error: null });
});

describe('parsing', () => {
  it('maps a fixture row; an official score only for a played match', () => {
    expect(parseFixtureRow(fixtureRow())).toEqual(expect.objectContaining({
      clubTeamId: 't1', tasoMatchId: '5101505', date: '2026-12-07', time: '17:30', status: 'fixture', isHome: true,
      venueLat: 61.2, venueLon: 25.1, competitionType: 'league', periodCount: 2, periodMinutes: 25, officialScore: null,
    }));
    expect(parseFixtureRow(fixtureRow({ status: 'played', fs_own: 3, fs_opp: 1 }))?.officialScore).toEqual({ ours: 3, theirs: 1 });
    expect(parseFixtureRow(fixtureRow({ status: 'fixture', fs_own: 3, fs_opp: 1 }))?.officialScore).toBeNull();
  });

  it('drops a row missing what the list needs; an unknown status reads as unknown', () => {
    expect(parseFixtureRow(fixtureRow({ opponent_name: '' }))).toBeNull();
    expect(parseFixtureRow(fixtureRow({ date: 'soon' }))).toBeNull();
    expect(parseFixtureRow(null)).toBeNull();
    expect(parseFixtureRow(fixtureRow({ status: 'weird' }))?.status).toBe('unknown');
    expect(parseFixtureRow(fixtureRow({ competition_type: 'x' }))?.competitionType).toBe('league');
  });

  it('reads the club user and the coach answers of get_club_taso_status; anything else is "not yours"', () => {
    const admin = parseTasoStatus({
      role: 'admin', connected: true, state: 'ok', set_at: '2026-12-04T10:00:00Z', set_by: 'Demo', last_ok_at: '2026-12-04T10:01:00Z',
      linked: true, last_run: { started_at: '2026-12-04T10:00:30Z', finished_at: '2026-12-04T10:01:00Z', outcome: 'partial', teams: 2, fixtures_changed: 5, players_changed: 1, mock: true },
      fixtures: 25, players: 16,
    });
    expect(admin).toEqual(expect.objectContaining({ role: 'admin', connected: true, state: 'ok', setBy: 'Demo', linked: true, fixtures: 25 }));
    expect(admin?.lastRun).toEqual(expect.objectContaining({ outcome: 'partial', teams: 2, fixturesChanged: 5, mock: true }));
    const coach = parseTasoStatus({ role: 'coach', connected: true, state: 'key_rejected', last_ok_at: null });
    expect(coach).toEqual(expect.objectContaining({ role: 'coach', state: 'key_rejected', lastRun: null, setBy: null }));
    expect(parseTasoStatus(null)).toBeNull();
    expect(parseTasoStatus({ role: 'owner' })).toBeNull();
    expect(parseTasoStatus({ role: 'admin', state: 'bogus' })?.state).toBeNull();
  });

  it('maps function answers: ok, a known refusal, anything else = failed', () => {
    expect(parseFunctionAnswer({ ok: true, mock: false })).toEqual({ ok: true, body: { ok: true, mock: false } });
    expect(parseFunctionAnswer({ ok: false, error: 'wrong_club' })).toEqual({ ok: false, error: 'wrong_club' });
    expect(parseFunctionAnswer({ ok: false, error: 'server says: details' })).toEqual({ ok: false, error: 'failed' });
    expect(parseFunctionAnswer('html')).toEqual({ ok: false, error: 'failed' });
  });

  it('the coach window is 14 days back and 60 ahead', () => {
    expect(coachFixtureWindow(Date.UTC(2026, 11, 4, 12))).toEqual({ from: '2026-11-20', to: '2027-02-02' });
  });
});

describe('the key and the sync (club-sync function)', () => {
  /** @critical the key is sent once, trimmed, and never read back. */
  it('setClubTasoKey sends the trimmed key once and answers only ok + mock', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, mock: true }, error: null });
    await expect(setClubTasoKey('c1', '  ABC-123  ')).resolves.toEqual({ ok: true, mock: true });
    expect(mockInvoke).toHaveBeenCalledWith('club-sync', { body: { action: 'set_key', club_id: 'c1', key: 'ABC-123' } });
  });

  it('refuses a malformed key without calling the server', async () => {
    await expect(setClubTasoKey('c1', '   ')).resolves.toEqual({ ok: false, error: 'invalid_key' });
    await expect(setClubTasoKey('c1', 'two words')).resolves.toEqual({ ok: false, error: 'invalid_key' });
    await expect(setClubTasoKey('c1', 'x'.repeat(513))).resolves.toEqual({ ok: false, error: 'invalid_key' });
    expect(mockInvoke).not.toHaveBeenCalled();
  });

  it.each(['not_found', 'paused', 'not_linked', 'wrong_club', 'taso_rejected_key', 'taso_unavailable'])('passes the refusal %s on', async (error) => {
    mockInvoke.mockResolvedValue({ data: { ok: false, error }, error: null });
    await expect(setClubTasoKey('c1', 'KEY')).resolves.toEqual({ ok: false, error });
  });

  it('offline, rate limited and a failed call map to fixed codes; the key is never logged', async () => {
    setOnline(false);
    await expect(setClubTasoKey('c1', 'SECRET-KEY')).resolves.toEqual({ ok: false, error: 'offline' });
    setOnline(true);
    mockInvoke.mockResolvedValue({ data: null, error: { message: 'Edge Function returned a non-2xx status code', context: { status: 429 } } });
    await expect(setClubTasoKey('c1', 'SECRET-KEY')).resolves.toEqual({ ok: false, error: 'rate_limited' });
    mockInvoke.mockResolvedValue({ data: null, error: { message: 'Edge Function returned a non-2xx status code', context: { status: 500 } } });
    await expect(setClubTasoKey('c1', 'SECRET-KEY')).resolves.toEqual({ ok: false, error: 'failed' });
    mockInvoke.mockRejectedValue(new TypeError('Failed to fetch'));
    await expect(setClubTasoKey('c1', 'SECRET-KEY')).resolves.toEqual({ ok: false, error: 'offline' });
    expect(JSON.stringify(logger.warn.mock.calls)).not.toContain('SECRET-KEY');
  });

  it('removeClubTasoKey', async () => {
    await expect(removeClubTasoKey('c1')).resolves.toEqual({ ok: true });
    expect(mockInvoke).toHaveBeenCalledWith('club-sync', { body: { action: 'remove_key', club_id: 'c1' } });
  });

  it('syncClubNow answers the run summary; a failed run answers why', async () => {
    mockInvoke.mockResolvedValue({ data: { ok: true, outcome: 'ok', teams: 2, fixtures_changed: 25, players_changed: 16, mock: true }, error: null });
    await expect(syncClubNow('c1')).resolves.toEqual({
      ok: true,
      summary: { outcome: 'ok', teams: 2, fixturesChanged: 25, playersChanged: 16, mock: true },
    });
    mockInvoke.mockResolvedValue({ data: { ok: true, outcome: 'partial', teams: 2, fixtures_changed: 1, players_changed: 0, mock: false }, error: null });
    expect((await syncClubNow('c1')).ok).toBe(true);
    mockInvoke.mockResolvedValue({ data: { ok: false, outcome: 'key_rejected', error: 'taso_rejected_key' }, error: null });
    await expect(syncClubNow('c1')).resolves.toEqual({ ok: false, error: 'taso_rejected_key' });
    mockInvoke.mockResolvedValue({ data: { ok: false, outcome: 'unavailable', error: 'taso_unavailable' }, error: null });
    await expect(syncClubNow('c1')).resolves.toEqual({ ok: false, error: 'taso_unavailable' });
    mockInvoke.mockResolvedValue({ data: { ok: false, error: 'too_soon' }, error: null });
    await expect(syncClubNow('c1')).resolves.toEqual({ ok: false, error: 'too_soon' });
  });

  it('officials suggestion: names + roles, capped; empty on any failure', async () => {
    mockInvoke.mockResolvedValue({
      data: { ok: true, officials: [{ name: ' Aino Valmentaja ', role: 'Valmentaja', email: 'x@example.invalid' }, { name: '', role: 'x' }, 'junk'] },
      error: null,
    });
    await expect(loadOfficialSuggestions('t1')).resolves.toEqual([{ name: 'Aino Valmentaja', role: 'Valmentaja' }]);
    expect(mockInvoke).toHaveBeenCalledWith('club-sync', { body: { action: 'officials', club_team_id: 't1' } });
    mockInvoke.mockResolvedValue({ data: { ok: false, error: 'not_configured' }, error: null });
    await expect(loadOfficialSuggestions('t1')).resolves.toEqual([]);
  });
});

describe('reads', () => {
  it('loadClubTasoStatus calls the RPC; an error throws ClubReadError', async () => {
    mockRpc.mockResolvedValue({ data: { role: 'coach', connected: false }, error: null });
    await expect(loadClubTasoStatus('c1')).resolves.toEqual(expect.objectContaining({ role: 'coach' }));
    expect(mockRpc).toHaveBeenCalledWith('get_club_taso_status', { p_club_id: 'c1' });
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(loadClubTasoStatus('c1')).rejects.toBeInstanceOf(ClubReadError);
  });

  it('loadClubFixtures reads live rows of the given teams inside the window', async () => {
    mockQueryResult = { data: [fixtureRow(), fixtureRow({ opponent_name: null })], error: null };
    const out = await loadClubFixtures(['t1', 't2'], { from: '2026-11-20', to: '2027-02-02' });
    expect(out).toHaveLength(1);
    expect(mockFrom).toHaveBeenCalledWith('club_fixtures');
    expect(mockQuery.in).toHaveBeenCalledWith('club_team_id', ['t1', 't2']);
    expect(mockQuery.gte).toHaveBeenCalledWith('date', '2026-11-20');
    expect(mockQuery.lte).toHaveBeenCalledWith('date', '2027-02-02');
    expect(mockQuery.is).toHaveBeenCalledWith('removed_at', null);
    mockFrom.mockClear();
    await expect(loadClubFixtures([], { from: 'a', to: 'b' })).resolves.toEqual([]);
    expect(mockFrom).not.toHaveBeenCalled();
    mockQueryResult = { data: null, error: { message: 'Failed to fetch' } };
    await expect(loadClubFixtures(['t1'], { from: 'a', to: 'b' })).rejects.toBeInstanceOf(ClubReadError);
  });
});
