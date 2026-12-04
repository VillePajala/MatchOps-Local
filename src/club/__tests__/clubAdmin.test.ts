import { adminClubsOf, buildClubAdminOverview } from '@/club/clubAdmin';
import type { ClubAccess, ClubTeam } from '@/types/club';

const team = (id: string, name: string, enabled = true, clubId = 'club_1'): ClubTeam => ({
  id, clubId, tasoTeamId: null, name, categoryName: null, kitColor: null, crestPath: null, enabled, lastSyncedAt: null,
});

const access = (): ClubAccess => ({
  clubs: [
    { id: 'club_1', name: 'Esimerkkiseura FC', tasoClubId: null, status: 'active', theme: null },
    { id: 'club_2', name: 'Another', tasoClubId: null, status: 'suspended', theme: null },
    { id: 'club_3', name: 'Coached only', tasoClubId: null, status: 'active', theme: null },
  ],
  clubTeams: [team('t_b', 'P12', true), team('t_a', 'P10', false), team('t_c', 'T11', true), team('t_x', 'X', true, 'club_2')],
  clubMembers: [
    { clubId: 'club_1', userId: 'me', role: 'club_admin' },
    { clubId: 'club_2', userId: 'me', role: 'club_admin' },
  ],
  teamAccess: [
    { clubTeamId: 't_b', userId: 'coach_z', source: 'operator', grantedAt: '2026-12-04T10:00:00Z' },
    { clubTeamId: 't_b', userId: 'me', source: 'operator', grantedAt: '2026-12-04T10:00:00Z' },
    { clubTeamId: 't_b', userId: 'coach_a', source: 'invite', grantedAt: '2026-12-04T10:00:00Z' },
    { clubTeamId: 't_b', userId: 'coach_unknown', source: 'request', grantedAt: '2026-12-04T10:00:00Z' },
    { clubTeamId: 't_x', userId: 'coach_a', source: 'operator', grantedAt: '2026-12-04T10:00:00Z' },
  ],
});

describe('adminClubsOf', () => {
  it('lists only the clubs the account is a club user of, by name', () => {
    expect(adminClubsOf(access(), 'me').map((c) => c.id)).toEqual(['club_2', 'club_1']);
  });

  it('is empty for a coach who is no club user', () => {
    expect(adminClubsOf(access(), 'coach_a')).toEqual([]);
  });
});

describe('buildClubAdminOverview', () => {
  // Listed by name, the email when there is no name: "Aino" < "beta@" < "Zeta".
  const coaches = [
    { userId: 'coach_z', email: 'zeta@example.com', name: 'Zeta Valmentaja' },
    { userId: 'coach_a', email: 'beta@example.com', name: null },
    { userId: 'me', email: 'me@example.com', name: null },
  ];

  it('sorts coaches by name, falling back to the email', () => {
    const o = buildClubAdminOverview(access(), 'club_1', 'me', [
      { userId: 'coach_z', email: 'a-first-by-email@example.com', name: 'Zeta' },
      { userId: 'coach_a', email: 'zz@example.com', name: 'Aino' },
    ]);
    expect(o?.teams[0].coaches.map((c) => c.name ?? c.email)).toEqual([null, 'Aino', 'Zeta', null]);
  });

  it('lists the club teams in use first, then by name, with their coaches', () => {
    const o = buildClubAdminOverview(access(), 'club_1', 'me', coaches);
    expect(o?.club.name).toBe('Esimerkkiseura FC');
    expect(o?.paused).toBe(false);
    expect(o?.teams.map((t) => t.team.id)).toEqual(['t_b', 't_c', 't_a']);
    // Self first, then by name (email when no name), unknown last.
    expect(o?.teams[0].coaches).toEqual([
      { userId: 'me', email: 'me@example.com', name: null, isSelf: true },
      { userId: 'coach_a', email: 'beta@example.com', name: null, isSelf: false },
      { userId: 'coach_z', email: 'zeta@example.com', name: 'Zeta Valmentaja', isSelf: false },
      { userId: 'coach_unknown', email: null, name: null, isSelf: false },
    ]);
    expect(o?.teams[1].coaches).toEqual([]);
  });

  it('keeps another club\'s teams and access rows out', () => {
    const o = buildClubAdminOverview(access(), 'club_1', 'me', coaches);
    expect(o?.teams.some((t) => t.team.id === 't_x')).toBe(false);
  });

  /** @critical plan 3.8: a suspended club opens read-only with the notice. */
  it('marks a suspended club as paused', () => {
    expect(buildClubAdminOverview(access(), 'club_2', 'me', [])?.paused).toBe(true);
  });

  it('shows coaches without an email as unknown while the emails are missing', () => {
    const o = buildClubAdminOverview(access(), 'club_1', 'me', []);
    expect(o?.teams[0].coaches.every((c) => c.email === null && c.name === null)).toBe(true);
  });

  it('is null for a club the account does not administer or does not see', () => {
    expect(buildClubAdminOverview(access(), 'club_3', 'me', [])).toBeNull();
    expect(buildClubAdminOverview(access(), 'club_1', 'coach_a', [])).toBeNull();
    expect(buildClubAdminOverview(access(), 'missing', 'me', [])).toBeNull();
  });
});
