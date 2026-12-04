import { mapRows, toClub, toClubMember, toClubTeam, toClubTheme, toTeamAccess, type ClubRow } from '../transforms';

const clubRow = (overrides: Partial<ClubRow> = {}): ClubRow => ({
  id: 'club_1',
  name: 'FC Demo',
  taso_club_id: null,
  status: 'active',
  theme: null,
  dpa_signed_at: null,
  dpa_version: null,
  created_at: '2026-12-04T10:00:00Z',
  ...overrides,
});

describe('club layer transforms (migration 070 rows -> app types)', () => {
  it('maps a club and leaves out operator-only columns', () => {
    expect(toClub(clubRow({ taso_club_id: '4321', dpa_signed_at: '2026-12-01T00:00:00Z', dpa_version: 'v1' }))).toEqual({
      id: 'club_1',
      name: 'FC Demo',
      tasoClubId: '4321',
      status: 'active',
      theme: null,
    });
  });

  /** @edge-case */
  it('drops a club with an unknown status instead of passing a wrong type on', () => {
    expect(toClub(clubRow({ status: 'archived' }))).toBeNull();
  });

  describe('toClubTheme', () => {
    it('keeps the known non-empty string fields only', () => {
      expect(toClubTheme({ displayName: 'MatchOps · FC Demo', primaryColor: '#0a2540', accentColor: '', crestPath: 3, other: 'x' }))
        .toEqual({ displayName: 'MatchOps · FC Demo', primaryColor: '#0a2540' });
    });

    it.each([null, 'blue', 5, ['#fff'], {}])('answers null for %p', (raw) => {
      expect(toClubTheme(raw)).toBeNull();
    });
  });

  it('maps a club team, nulls kept as null', () => {
    expect(toClubTeam({
      id: 'ct_1', club_id: 'club_1', taso_team_id: '987', name: 'P12 Musta', category_name: null,
      kit_color: '#000000', crest_path: null, enabled: false, last_synced_at: null, created_at: '2026-12-04T10:00:00Z',
    })).toEqual({
      id: 'ct_1', clubId: 'club_1', tasoTeamId: '987', name: 'P12 Musta', categoryName: null,
      kitColor: '#000000', crestPath: null, enabled: false, lastSyncedAt: null,
    });
  });

  it('maps a club user and refuses an unknown role', () => {
    const row = { club_id: 'club_1', user_id: 'u1', role: 'club_admin', verified_by: null, verified_note: null, created_at: 'x' };
    expect(toClubMember(row)).toEqual({ clubId: 'club_1', userId: 'u1', role: 'club_admin' });
    expect(toClubMember({ ...row, role: 'owner' })).toBeNull();
  });

  it('maps team access and refuses an unknown source', () => {
    const row = { club_team_id: 'ct_1', user_id: 'u2', source: 'invite', granted_by: 'u1', granted_at: '2026-12-04T11:00:00Z' };
    expect(toTeamAccess(row)).toEqual({ clubTeamId: 'ct_1', userId: 'u2', source: 'invite', grantedAt: '2026-12-04T11:00:00Z' });
    expect(toTeamAccess({ ...row, source: 'self' })).toBeNull();
  });

  it('mapRows drops refused rows and accepts a null result', () => {
    expect(mapRows([clubRow(), clubRow({ id: 'club_2', status: '?' })], toClub).map((c) => c.id)).toEqual(['club_1']);
    expect(mapRows(null, toClub)).toEqual([]);
  });
});
