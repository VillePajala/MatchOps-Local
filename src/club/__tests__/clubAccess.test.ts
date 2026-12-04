import { __resetAccountFeaturesForTests } from '@/hooks/useAccountFeatures';
import { PLAYBOOK_FEATURE } from '@/playbook/feature';
import { CLUB_LAYER_FEATURE } from '../feature';
import { coachedClubTeamIds, isClubAdminOf, isClubPaused, loadClubAccess } from '../clubAccess';
import type { ClubAccess } from '@/types/club';

jest.mock('@/contexts/AuthProvider', () => ({ useAuth: jest.fn() }));

const USER = 'user_club_1';
const CACHE_KEY = `matchops_account_features_${USER}`;

const access: ClubAccess = {
  clubs: [{ id: 'club_1', name: 'FC Demo', tasoClubId: null, status: 'pilot', theme: null }],
  clubTeams: [
    { id: 'ct_1', clubId: 'club_1', tasoTeamId: null, name: 'P12', categoryName: null, kitColor: null, crestPath: null, enabled: true, lastSyncedAt: null },
    { id: 'ct_2', clubId: 'club_1', tasoTeamId: null, name: 'T11', categoryName: null, kitColor: null, crestPath: null, enabled: true, lastSyncedAt: null },
  ],
  clubMembers: [{ clubId: 'club_1', userId: 'admin_1', role: 'club_admin' }],
  teamAccess: [
    { clubTeamId: 'ct_1', userId: USER, source: 'invite', grantedAt: '2026-12-04T10:00:00Z' },
    { clubTeamId: 'ct_2', userId: 'other_coach', source: 'request', grantedAt: '2026-12-04T10:00:00Z' },
  ],
};

describe('loadClubAccess - the club_layer flag gate', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetAccountFeaturesForTests();
  });

  it('uses the server flag name club_layer', () => {
    expect(CLUB_LAYER_FEATURE).toBe('club_layer');
  });

  /** @critical Off by default: no network call, nothing changes for users. */
  it('without the flag answers "no club data" and never calls the store', async () => {
    const store = { getClubAccess: jest.fn().mockResolvedValue(access) };
    await expect(loadClubAccess(store, USER)).resolves.toEqual({ clubs: [], clubTeams: [], clubMembers: [], teamAccess: [] });
    expect(store.getClubAccess).not.toHaveBeenCalled();
  });

  it('another granted feature does not open the club layer', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify([PLAYBOOK_FEATURE]));
    const store = { getClubAccess: jest.fn().mockResolvedValue(access) };
    await expect(loadClubAccess(store, USER)).resolves.toEqual({ clubs: [], clubTeams: [], clubMembers: [], teamAccess: [] });
    expect(store.getClubAccess).not.toHaveBeenCalled();
  });

  it('signed out / local mode (no user) answers "no club data"', async () => {
    const store = { getClubAccess: jest.fn().mockResolvedValue(access) };
    await expect(loadClubAccess(store, null)).resolves.toEqual({ clubs: [], clubTeams: [], clubMembers: [], teamAccess: [] });
    expect(store.getClubAccess).not.toHaveBeenCalled();
  });

  it('with the flag reads from the store', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify([CLUB_LAYER_FEATURE]));
    const store = { getClubAccess: jest.fn().mockResolvedValue(access) };
    await expect(loadClubAccess(store, USER)).resolves.toBe(access);
    expect(store.getClubAccess).toHaveBeenCalledTimes(1);
  });

  it('a flag granted to another account does not count', async () => {
    localStorage.setItem('matchops_account_features_someone_else', JSON.stringify([CLUB_LAYER_FEATURE]));
    const store = { getClubAccess: jest.fn().mockResolvedValue(access) };
    await loadClubAccess(store, USER);
    expect(store.getClubAccess).not.toHaveBeenCalled();
  });

  /** @edge-case */
  it('passes a read failure to the caller', async () => {
    localStorage.setItem(CACHE_KEY, JSON.stringify([CLUB_LAYER_FEATURE]));
    const store = { getClubAccess: jest.fn().mockRejectedValue(new Error('Network error')) };
    await expect(loadClubAccess(store, USER)).rejects.toThrow('Network error');
  });
});

describe('club access helpers', () => {
  it('isClubAdminOf matches club and account', () => {
    expect(isClubAdminOf(access, 'admin_1', 'club_1')).toBe(true);
    expect(isClubAdminOf(access, USER, 'club_1')).toBe(false);
    expect(isClubAdminOf(access, 'admin_1', 'club_2')).toBe(false);
  });

  it('coachedClubTeamIds lists only the account\'s own access rows', () => {
    expect(coachedClubTeamIds(access, USER)).toEqual(['ct_1']);
    expect(coachedClubTeamIds(access, 'admin_1')).toEqual([]);
  });

  /** Owner decision 2026-12-04: a suspended club is read-only with a "club paused" notice. */
  it('isClubPaused is true only for a suspended club', () => {
    expect(isClubPaused({ status: 'suspended' })).toBe(true);
    expect(isClubPaused({ status: 'pilot' })).toBe(false);
    expect(isClubPaused({ status: 'active' })).toBe(false);
  });
});
