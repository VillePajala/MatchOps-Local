/**
 * club-sync Edge Function - entrypoint (club layer part 4, migration 075)
 *
 * Wires Supabase, fetch and CORS into the handler in sync.ts, where all the
 * request logic lives (and where the Jest contract tests exercise it). See
 * docs/03-active-plans/club-layer-plan.md, sections 3.1, 3.5 and 6.
 *
 * JWT verification: deploy with verify_jwt=false, like delete-account and the
 * read trial (the gateway check does not support the asymmetric JWT signing
 * keys); the handler verifies the JWT itself through auth.getUser.
 *
 * Scheduled runs (076): pg_cron calls this function daily through pg_net with
 * the header X-Club-Sync-Cron = the CLUB_SYNC_CRON_SECRET function secret
 * (kept in Vault as club_sync_cron_secret for the cron job).
 *
 * STAGING ONLY while the club layer is in Phase 1, and only in MOCK MODE:
 * with the secret TASO_MOCK=1 every Taso call is answered by the fictional
 * fixtures in mock.ts and nothing reaches Taso. Real club keys are not stored
 * before the legal gate (plan section 9).
 */

import { createClient } from 'https://esm.sh/@supabase/supabase-js@2';
import { getCorsHeaders } from '../_shared/cors.ts';
import {
  createHandler,
  createResponseCache,
  disabledTasoFetch,
  tasoModeFromEnv,
  type ClubSyncStore,
  type FetchLike,
} from './sync.ts';
import { createMockTasoFetch } from './mock.ts';

// One cache per function instance: Taso's own 1-minute floor, kept here too.
const cache = createResponseCache(() => Date.now());

function createStore(): ClubSyncStore | null {
  const url = Deno.env.get('SUPABASE_URL');
  const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (!url || !serviceRoleKey) return null;
  const admin = createClient(url, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const must = <T>(r: { data: T; error: unknown }, what: string): T => {
    if (r.error) throw new Error(`${what} failed`);
    return r.data;
  };
  // A club user of the club (club_members, role club_admin), status not 'left'.
  async function adminClub(userId: string, clubId: string) {
    const { data, error } = await admin
      .from('club_members')
      .select('club_id, clubs!inner(status, taso_club_id)')
      .eq('user_id', userId)
      .eq('club_id', clubId)
      .eq('role', 'club_admin')
      .maybeSingle();
    if (error) throw new Error('club lookup failed');
    const club = (data as { clubs?: { status: string; taso_club_id: string | null } } | null)?.clubs;
    if (!club || !['pilot', 'active', 'suspended'].includes(club.status)) return null;
    return { tasoClubId: club.taso_club_id, paused: club.status === 'suspended' };
  }
  return {
    async getUserId(jwt) {
      const { data, error } = await admin.auth.getUser(jwt);
      return error || !data.user ? null : data.user.id;
    },
    async rateLimit(key, windowMs, max) {
      const { data, error } = await admin.rpc('check_rate_limit', { p_key: key, p_window_ms: windowMs, p_max_requests: max });
      if (error) throw new Error('rate limit check failed');
      return data !== false;
    },
    async hasFeature(userId, feature) {
      const { data, error } = await admin
        .from('account_features')
        .select('feature')
        .eq('user_id', userId)
        .eq('feature', feature)
        .eq('enabled', true)
        .maybeSingle();
      if (error) throw new Error('feature check failed');
      return !!data;
    },
    getManagedClub: adminClub,
    async getManagedClubTeam(userId, clubTeamId) {
      const { data, error } = await admin.from('club_teams').select('club_id, taso_team_id').eq('id', clubTeamId).maybeSingle();
      if (error) throw new Error('team lookup failed');
      if (!data) return null;
      const club = await adminClub(userId, data.club_id as string);
      return club ? { clubId: data.club_id as string, tasoTeamId: (data.taso_team_id as string | null) ?? null, paused: club.paused } : null;
    },
    async getKey(clubId) {
      // club_taso_get_key is service-role only (075); the value never leaves this function.
      const { data, error } = await admin.rpc('club_taso_get_key', { p_club_id: clubId });
      if (error) throw new Error('key lookup failed');
      return typeof data === 'string' && data !== '' ? data : null;
    },
    async setKey(clubId, key, userId) {
      // Bound parameter: the key is never part of SQL text.
      must(await admin.rpc('club_taso_set_key', { p_club_id: clubId, p_api_key: key, p_set_by: userId }), 'key store');
    },
    async removeKey(clubId, userId) {
      // 076: the two-argument version records who removed it in the club event log.
      return must(await admin.rpc('club_taso_remove_key', { p_club_id: clubId, p_removed_by: userId }), 'key removal') === true;
    },
    async getScheduledClubs() {
      const data = must(await admin.rpc('club_sync_scheduled_clubs'), 'scheduled clubs') as { club_id: string; taso_club_id: string }[] | null;
      return (data ?? []).map((r) => ({ clubId: r.club_id, tasoClubId: r.taso_club_id }));
    },
    async beginRun(clubId, trigger, userId, minIntervalS, mock) {
      const data = must(
        await admin.rpc('club_sync_begin', {
          p_club_id: clubId,
          p_trigger: trigger,
          p_started_by: userId,
          p_min_interval_seconds: minIntervalS,
          p_mock: mock,
        }),
        'run start',
      ) as { ok: boolean; run_id?: string; error?: string };
      if (data.ok && data.run_id) return { ok: true, runId: data.run_id };
      return { ok: false, error: data.error === 'too_soon' ? 'too_soon' : 'busy' };
    },
    async finishRun(runId, r) {
      must(
        await admin.rpc('club_sync_finish', {
          p_run_id: runId,
          p_outcome: r.outcome,
          p_teams: r.teams,
          p_fixtures_changed: r.fixturesChanged,
          p_players_changed: r.playersChanged,
          p_taso_calls: r.tasoCalls,
          p_error_kind: r.errorKind,
        }),
        'run finish',
      );
    },
    async upsertTeams(clubId, teams) {
      must(await admin.rpc('club_sync_upsert_teams', { p_club_id: clubId, p_teams: teams }), 'team upsert');
    },
    async getClubTeams(clubId) {
      const { data, error } = await admin.from('club_teams').select('id, taso_team_id, enabled').eq('club_id', clubId);
      if (error) throw new Error('team list failed');
      return (data ?? []) as { id: string; taso_team_id: string | null; enabled: boolean }[];
    },
    async applyTeam(input) {
      const data = must(
        await admin.rpc('club_sync_apply_team', {
          p_club_team_id: input.clubTeamId,
          p_fixtures: input.fixtures,
          p_players: input.players,
          p_obstacles: input.obstacles,
          p_kit_color: input.kitColor,
          p_window_start: input.windowStart,
          p_window_end: input.windowEnd,
          p_complete: input.complete,
        }),
        'team apply',
      ) as { fixtures_changed?: number; players_changed?: number };
      return { fixturesChanged: data.fixtures_changed ?? 0, playersChanged: data.players_changed ?? 0 };
    },
  };
}

// Fail-closed (sync.ts tasoModeFromEnv): TASO_MOCK=1 is the mock, the real Taso
// needs an explicit TASO_LIVE=1, and anything else refuses every Taso call.
const MODE = tasoModeFromEnv((name) => Deno.env.get(name));
const MOCK = MODE === 'mock';
// eslint-disable-next-line no-console -- server-side Deno log, no request data
if (MOCK) console.log('[club-sync] mock mode: answers come from fictional fixtures, Taso is never called');
// eslint-disable-next-line no-console -- server-side Deno log, no request data
if (MODE === 'off') console.warn('[club-sync] Taso is off (neither TASO_MOCK=1 nor TASO_LIVE=1): every Taso call is refused');

const realFetch: FetchLike = (input, init) => fetch(input, init);

const handle = createHandler({
  corsHeaders: getCorsHeaders,
  createStore,
  fetch: MODE === 'mock' ? createMockTasoFetch(() => Date.now()) : MODE === 'live' ? realFetch : disabledTasoFetch,
  now: () => Date.now(),
  sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
  cache,
  mock: MOCK,
  // The daily job's secret (pg_cron sends it from Vault); unset = no scheduled runs.
  cronSecret: Deno.env.get('CLUB_SYNC_CRON_SECRET') ?? null,
});

Deno.serve(async (req) => {
  const res = await handle(req);
  return new Response(res.body, { status: res.status, headers: res.headers });
});
