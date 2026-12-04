/**
 * Club layer part 3 (migration 074): the RPC contract of the write and read
 * calls - which function, which arguments, and how every answer maps to a
 * result the UI can explain. The server side (who may do what) is covered
 * against staging by scripts/supabase-staging-smoke.sh section 12.
 */
import {
  cancelInvitation,
  ClubReadError,
  decideRequest,
  inviteCoach,
  isPlausibleEmail,
  loadClubEvents,
  loadClubPending,
  parseClubEvent,
  loadJoinClubTeams,
  loadMyInvitations,
  loadMyRequests,
  parseActionAnswer,
  removeCoach,
  requestTeamAccess,
  respondInvitation,
  searchJoinClubs,
  withdrawRequest,
} from '@/club/clubActions';

const mockRpc = jest.fn();
jest.mock('@/datastore/supabase/client', () => ({
  getSupabaseClient: () => ({ rpc: (...args: unknown[]) => mockRpc(...args) }),
}));
jest.mock('@/utils/logger', () => ({ __esModule: true, default: { warn: jest.fn(), debug: jest.fn(), error: jest.fn() } }));

const setOnline = (online: boolean) => Object.defineProperty(navigator, 'onLine', { configurable: true, get: () => online });

beforeEach(() => {
  mockRpc.mockReset();
  mockRpc.mockResolvedValue({ data: { ok: true }, error: null });
  setOnline(true);
});

describe('club write actions', () => {
  /** @critical every write goes through its own RPC with exactly these arguments. */
  it.each([
    ['inviteCoach', () => inviteCoach('t1', '  Coach@Example.COM ', '  Aino  '), 'club_invite_coach', { p_club_team_id: 't1', p_email: 'coach@example.com', p_name: 'Aino' }],
    ['inviteCoach without a name', () => inviteCoach('t1', 'c@example.com', '   '), 'club_invite_coach', { p_club_team_id: 't1', p_email: 'c@example.com', p_name: null }],
    ['cancelInvitation', () => cancelInvitation('i1'), 'club_cancel_invitation', { p_invitation_id: 'i1' }],
    ['decideRequest', () => decideRequest('r1', false), 'club_decide_request', { p_request_id: 'r1', p_approve: false }],
    ['removeCoach', () => removeCoach('t1', 'u1'), 'club_remove_coach', { p_club_team_id: 't1', p_user_id: 'u1' }],
    ['respondInvitation', () => respondInvitation('i1', true), 'respond_club_invitation', { p_invitation_id: 'i1', p_accept: true }],
    ['requestTeamAccess', () => requestTeamAccess('t1'), 'request_team_access', { p_club_team_id: 't1' }],
    ['withdrawRequest', () => withdrawRequest('r1'), 'withdraw_team_access_request', { p_request_id: 'r1' }],
  ])('%s calls its RPC', async (_label, run, fn, args) => {
    await expect(run()).resolves.toEqual({ ok: true });
    expect(mockRpc).toHaveBeenCalledWith(fn, args);
  });

  it.each(['not_found', 'paused', 'invalid_email', 'already_coach', 'already_invited', 'already_requested', 'too_soon', 'not_pending', 'not_valid', 'rate_limited'])(
    'passes the server reason %s on',
    async (error) => {
      mockRpc.mockResolvedValue({ data: { ok: false, error }, error: null });
      await expect(requestTeamAccess('t1')).resolves.toEqual({ ok: false, error });
    },
  );

  /** @edge-case nothing unknown from the server reaches the UI. */
  it('maps an unknown answer to failed', () => {
    expect(parseActionAnswer({ ok: false, error: 'SQL detail' })).toEqual({ ok: false, error: 'failed' });
    expect(parseActionAnswer(null)).toEqual({ ok: false, error: 'failed' });
    expect(parseActionAnswer('ok')).toEqual({ ok: false, error: 'failed' });
  });

  /** @edge-case */
  it('answers offline without calling when the device is offline', async () => {
    setOnline(false);
    await expect(inviteCoach('t1', 'c@example.com', null)).resolves.toEqual({ ok: false, error: 'offline' });
    expect(mockRpc).not.toHaveBeenCalled();
  });

  /** @edge-case */
  it('never throws: a network error is offline, any other error failed', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
    await expect(removeCoach('t1', 'u1')).resolves.toEqual({ ok: false, error: 'offline' });
    mockRpc.mockResolvedValue({ data: null, error: { message: 'permission denied for function' } });
    await expect(removeCoach('t1', 'u1')).resolves.toEqual({ ok: false, error: 'failed' });
    mockRpc.mockRejectedValue(new Error('boom'));
    await expect(removeCoach('t1', 'u1')).resolves.toEqual({ ok: false, error: 'failed' });
  });
});

describe('club reads', () => {
  it('maps the pending list and drops unknown kinds', async () => {
    mockRpc.mockResolvedValue({
      data: [
        { kind: 'invitation', id: 'i1', club_team_id: 't1', email: 'a@example.com', name: '  ', created_at: 'c', expires_at: 'e' },
        { kind: 'request', id: 'r1', club_team_id: 't2', email: 'b@example.com', name: 'Bea', created_at: 'c', expires_at: null },
        { kind: 'other', id: 'x', club_team_id: 't1', email: null, name: null, created_at: 'c', expires_at: null },
      ],
      error: null,
    });
    await expect(loadClubPending('club_1')).resolves.toEqual([
      { kind: 'invitation', id: 'i1', clubTeamId: 't1', email: 'a@example.com', name: null, createdAt: 'c', expiresAt: 'e' },
      { kind: 'request', id: 'r1', clubTeamId: 't2', email: 'b@example.com', name: 'Bea', createdAt: 'c', expiresAt: null },
    ]);
    expect(mockRpc).toHaveBeenCalledWith('get_club_pending', { p_club_id: 'club_1' });
  });

  it('maps the coach-side reads', async () => {
    mockRpc.mockResolvedValueOnce({
      data: [{ id: 'i1', club_id: 'c1', club_name: 'FC', club_team_id: 't1', team_name: 'P2015', created_at: 'c', expires_at: 'e' }],
      error: null,
    });
    await expect(loadMyInvitations()).resolves.toEqual([
      { id: 'i1', clubId: 'c1', clubName: 'FC', clubTeamId: 't1', teamName: 'P2015', createdAt: 'c', expiresAt: 'e' },
    ]);
    expect(mockRpc).toHaveBeenLastCalledWith('get_my_club_invitations');

    mockRpc.mockResolvedValueOnce({ data: [{ id: 'r1', club_name: 'FC', club_team_id: 't1', team_name: 'P2015', created_at: 'c' }], error: null });
    await expect(loadMyRequests()).resolves.toEqual([{ id: 'r1', clubName: 'FC', clubTeamId: 't1', teamName: 'P2015', createdAt: 'c' }]);

    mockRpc.mockResolvedValueOnce({
      data: [{ id: 't1', name: 'P2015', category_name: null, has_access: false, request_pending: true }],
      error: null,
    });
    await expect(loadJoinClubTeams('c1')).resolves.toEqual([
      { id: 't1', name: 'P2015', categoryName: null, hasAccess: false, requestPending: true },
    ]);
    expect(mockRpc).toHaveBeenLastCalledWith('get_join_club_teams', { p_club_id: 'c1' });
  });

  it('searches clubs only from 3 characters, trimmed', async () => {
    await expect(searchJoinClubs(' fc ')).resolves.toEqual([]);
    expect(mockRpc).not.toHaveBeenCalled();
    mockRpc.mockResolvedValue({ data: [{ id: 'c1', name: 'Esimerkkiseura FC' }], error: null });
    await expect(searchJoinClubs('  esim ')).resolves.toEqual([{ id: 'c1', name: 'Esimerkkiseura FC' }]);
    expect(mockRpc).toHaveBeenCalledWith('search_join_clubs', { p_query: 'esim' });
  });

  /** @edge-case a failed read throws without the server's detail. */
  it('throws a ClubReadError without server detail', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'relation "x" does not exist' } });
    const err = await loadMyRequests().catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ClubReadError);
    expect((err as Error).message).not.toContain('relation');
    expect((err as ClubReadError).offline).toBe(false);
    mockRpc.mockResolvedValue({ data: null, error: { message: 'Failed to fetch' } });
    await expect(loadMyRequests()).rejects.toMatchObject({ offline: true });
  });
});

describe('isPlausibleEmail', () => {
  it.each([
    ['coach@example.com', true],
    [' coach@example.fi ', true],
    ['coach@example', false],
    ['coach example.com', false],
    ['', false],
    [`${'a'.repeat(250)}@b.fi`, false],
  ])('%s -> %s', (email, ok) => {
    expect(isPlausibleEmail(email)).toBe(ok);
  });
});

describe('club event log (076)', () => {
  it('loadClubEvents calls get_club_events and maps rows; unknown kinds are dropped', async () => {
    mockRpc.mockResolvedValue({
      data: [
        { id: 'e1', at: '2026-12-04T10:00:00Z', kind: 'sync_run', by_system: true, by_operator: false, actor_name: null, team_name: null, target_name: null,
          detail: { trigger: 'schedule', outcome: 'ok', error_kind: null, teams: 2, fixtures_changed: 3, players_changed: 1, mock: true } },
        { id: 'e2', at: '2026-12-04T09:00:00Z', kind: 'coach_invited', by_operator: false, by_system: false, actor_name: ' Demo ', team_name: 'P2015', target_name: 'a@example.com', detail: null },
        { id: 'e3', at: '2026-12-04T08:00:00Z', kind: 'from_the_future' },
      ],
      error: null,
    });
    const events = await loadClubEvents('c1');
    expect(mockRpc).toHaveBeenCalledWith('get_club_events', { p_club_id: 'c1', p_limit: 50 });
    expect(events.map((e) => e.id)).toEqual(['e1', 'e2']);
    expect(events[0].sync).toEqual({ trigger: 'schedule', outcome: 'ok', errorKind: null, fixturesChanged: 3, playersChanged: 1, mock: true });
    expect(events[1]).toEqual(expect.objectContaining({ actorName: 'Demo', teamName: 'P2015', targetName: 'a@example.com', sync: null }));
  });

  it('a sync detail with odd values is clamped to fixed codes and numbers', () => {
    const e = parseClubEvent({ id: 'x', at: 'now', kind: 'sync_run', detail: { trigger: 'hack', outcome: 'drop', error_kind: 'Bad Words!', fixtures_changed: 'many' } });
    expect(e?.sync).toEqual({ trigger: null, outcome: null, errorKind: null, fixturesChanged: 0, playersChanged: 0, mock: false });
  });

  it('team_linked (077) carries the mode and counts only; a sync detail never leaks into it', () => {
    const e = parseClubEvent({ id: 'l', at: 'now', kind: 'team_linked', detail: { mode: 'history', players: 12, games: 30, plans: 2, sessions: 4, fixture_links: 8, extra: 'x' } });
    expect(e?.link).toEqual({ mode: 'history', players: 12, games: 30, plans: 2, sessions: 4, fixtureLinks: 8 });
    expect(e?.sync).toBeNull();
    const odd = parseClubEvent({ id: 'l2', at: 'now', kind: 'team_linked', detail: { mode: 'drop table', games: 'many' } });
    expect(odd?.link).toEqual({ mode: 'forward', players: 0, games: 0, plans: 0, sessions: 0, fixtureLinks: 0 });
    expect(parseClubEvent({ id: 's', at: 'now', kind: 'sync_run', detail: { outcome: 'ok' } })?.link).toBeNull();
  });

  it('a failed read throws ClubReadError', async () => {
    mockRpc.mockResolvedValue({ data: null, error: { message: 'boom' } });
    await expect(loadClubEvents('c1')).rejects.toBeInstanceOf(ClubReadError);
  });
});
