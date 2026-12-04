import logger from '@/utils/logger';
import { getErrorMessage, isNetworkLikeMessage } from '@/utils/transientErrors';
import type { ClubEvent, ClubPendingItem, ClubSyncOutcome, JoinClub, JoinClubTeam, MyClubInvitation, MyTeamAccessRequest } from '@/types/club';

/**
 * Club layer part 3 (migration 074, club-layer-plan.md 3.2-3.4): invitations,
 * access requests and removal. Every write is a SECURITY DEFINER RPC that
 * checks the caller, the club's status (a paused club refuses writes) and that
 * the team belongs to the club; RLS stays read-only for clients.
 *
 * Writes never throw: they answer a ClubActionResult whose error is one of a
 * fixed set the UI has a message for. Reads throw (React Query shows the
 * error state), with server detail kept out of the message.
 *
 * Email: nothing is emailed yet (see the TODOs in migration 074). The
 * invitation reaches the coach in the app, on sign-in with the invited email.
 */

/** Why a club action did not happen (each has its own message in the UI). */
export type ClubActionError =
  | 'not_found'
  | 'paused'
  | 'invalid_email'
  | 'already_coach'
  | 'already_invited'
  | 'already_requested'
  | 'too_soon'
  | 'not_pending'
  | 'not_valid'
  | 'rate_limited'
  | 'offline'
  | 'failed';

export type ClubActionResult = { ok: true } | { ok: false; error: ClubActionError };

const SERVER_ERRORS: ReadonlySet<string> = new Set([
  'not_found',
  'paused',
  'invalid_email',
  'already_coach',
  'already_invited',
  'already_requested',
  'too_soon',
  'not_pending',
  'not_valid',
  'rate_limited',
]);

/** A light check before sending; the server checks again. */
export function isPlausibleEmail(raw: string): boolean {
  const v = raw.trim();
  return v.length <= 254 && /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(v);
}

export function parseActionAnswer(data: unknown): ClubActionResult {
  if (typeof data !== 'object' || data === null) return { ok: false, error: 'failed' };
  const d = data as Record<string, unknown>;
  if (d.ok === true) return { ok: true };
  if (d.ok === false && typeof d.error === 'string' && SERVER_ERRORS.has(d.error)) {
    return { ok: false, error: d.error as ClubActionError };
  }
  return { ok: false, error: 'failed' };
}

async function client() {
  const { getSupabaseClient } = await import('@/datastore/supabase/client');
  return getSupabaseClient();
}

type RpcName =
  | 'club_invite_coach'
  | 'club_cancel_invitation'
  | 'club_decide_request'
  | 'club_remove_coach'
  | 'respond_club_invitation'
  | 'request_team_access'
  | 'withdraw_team_access_request';

async function callAction(name: RpcName, args: Record<string, unknown>): Promise<ClubActionResult> {
  if (typeof navigator !== 'undefined' && navigator.onLine === false) return { ok: false, error: 'offline' };
  try {
    // The args are checked against the generated types at each call site below.
    const { data, error } = await (await client()).rpc(name as never, args as never);
    if (error) {
      const message = getErrorMessage(error);
      if (isNetworkLikeMessage(message)) return { ok: false, error: 'offline' };
      logger.warn(`[Club] ${name} failed`, message);
      return { ok: false, error: 'failed' };
    }
    const result = parseActionAnswer(data);
    if (!result.ok && result.error === 'failed') logger.warn(`[Club] Unexpected ${name} answer`);
    return result;
  } catch (error) {
    const message = getErrorMessage(error);
    if (isNetworkLikeMessage(message)) return { ok: false, error: 'offline' };
    logger.warn(`[Club] ${name} failed`, message);
    return { ok: false, error: 'failed' };
  }
}

/** A read failed; the message never carries server detail. */
export class ClubReadError extends Error {
  constructor(public readonly offline: boolean) {
    super(offline ? 'Club data unavailable offline' : 'Club data could not be loaded');
    this.name = 'ClubReadError';
  }
}

async function callRead<T>(name: string, run: () => PromiseLike<{ data: T[] | null; error: unknown }>): Promise<T[]> {
  const { data, error } = await run();
  if (error) {
    const message = getErrorMessage(error);
    logger.warn(`[Club] ${name} failed`, message);
    throw new ClubReadError(isNetworkLikeMessage(message));
  }
  return data ?? [];
}

// ---------------------------------------------------------------------------
// Club user
// ---------------------------------------------------------------------------

export const inviteCoach = (clubTeamId: string, email: string, name: string | null): Promise<ClubActionResult> =>
  callAction('club_invite_coach', {
    p_club_team_id: clubTeamId,
    p_email: email.trim().toLowerCase(),
    p_name: name?.trim() ? name.trim() : null,
  });

export const cancelInvitation = (invitationId: string) =>
  callAction('club_cancel_invitation', { p_invitation_id: invitationId });

export const decideRequest = (requestId: string, approve: boolean) =>
  callAction('club_decide_request', { p_request_id: requestId, p_approve: approve });

export const removeCoach = (clubTeamId: string, userId: string) =>
  callAction('club_remove_coach', { p_club_team_id: clubTeamId, p_user_id: userId });

export async function loadClubPending(clubId: string): Promise<ClubPendingItem[]> {
  const c = await client();
  const rows = await callRead('get_club_pending', () => c.rpc('get_club_pending', { p_club_id: clubId }));
  return rows
    .filter((r) => r.kind === 'invitation' || r.kind === 'request')
    .map((r) => ({
      kind: r.kind as ClubPendingItem['kind'],
      id: r.id,
      clubTeamId: r.club_team_id,
      email: r.email ?? null,
      name: r.name?.trim() ? r.name.trim() : null,
      createdAt: r.created_at,
      expiresAt: r.expires_at ?? null,
    }));
}

const EVENT_KINDS: ReadonlySet<string> = new Set([
  'key_added', 'key_changed', 'key_removed', 'coach_invited', 'invitation_accepted', 'invitation_declined',
  'invitation_cancelled', 'invitation_expired', 'coach_added', 'coach_removed', 'coach_left', 'request_made',
  'request_approved', 'request_rejected', 'request_withdrawn', 'sync_run', 'team_linked',
]);
const SYNC_OUTCOMES: ReadonlySet<string> = new Set(['ok', 'partial', 'unavailable', 'key_rejected', 'error', 'abandoned']);
const SYNC_TRIGGERS: ReadonlySet<string> = new Set(['schedule', 'club_user', 'coach']);

interface ClubEventRow {
  id: string;
  at: string;
  kind: string;
  by_operator?: boolean | null;
  by_system?: boolean | null;
  actor_name?: string | null;
  team_name?: string | null;
  target_name?: string | null;
  detail?: unknown;
}

/** One get_club_events row; null for an unknown kind (a newer server). Exported for tests. */
export function parseClubEvent(r: ClubEventRow): ClubEvent | null {
  if (!r || typeof r.id !== 'string' || typeof r.at !== 'string' || !EVENT_KINDS.has(r.kind)) return null;
  const detail = r.detail && typeof r.detail === 'object' && !Array.isArray(r.detail) ? (r.detail as Record<string, unknown>) : null;
  const d = r.kind === 'sync_run' ? detail : null;
  const l = r.kind === 'team_linked' ? detail : null;
  const n = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) ? v : 0);
  return {
    id: r.id,
    at: r.at,
    kind: r.kind as ClubEvent['kind'],
    byOperator: r.by_operator === true,
    bySystem: r.by_system === true,
    actorName: r.actor_name?.trim() || null,
    teamName: r.team_name?.trim() || null,
    targetName: r.target_name?.trim() || null,
    sync: d
      ? {
          trigger: typeof d.trigger === 'string' && SYNC_TRIGGERS.has(d.trigger) ? (d.trigger as 'schedule' | 'club_user' | 'coach') : null,
          outcome: typeof d.outcome === 'string' && SYNC_OUTCOMES.has(d.outcome) ? (d.outcome as ClubSyncOutcome) : null,
          errorKind: typeof d.error_kind === 'string' && /^[a-z_]{1,40}$/.test(d.error_kind) ? d.error_kind : null,
          fixturesChanged: n(d.fixtures_changed),
          playersChanged: n(d.players_changed),
          mock: d.mock === true,
        }
      : null,
    link: l
      ? {
          mode: l.mode === 'history' ? 'history' : 'forward',
          players: n(l.players),
          games: n(l.games),
          plans: n(l.plans),
          sessions: n(l.sessions),
          fixtureLinks: n(l.fixture_links),
        }
      : null,
  };
}

/** The club event log (076), newest first; club users only. */
export async function loadClubEvents(clubId: string, limit = 50): Promise<ClubEvent[]> {
  const c = await client();
  const rows: ClubEventRow[] = await callRead('get_club_events', () => c.rpc('get_club_events', { p_club_id: clubId, p_limit: limit }));
  return rows.flatMap((r) => {
    const e = parseClubEvent(r);
    return e ? [e] : [];
  });
}

// ---------------------------------------------------------------------------
// Coach
// ---------------------------------------------------------------------------

export const respondInvitation = (invitationId: string, accept: boolean) =>
  callAction('respond_club_invitation', { p_invitation_id: invitationId, p_accept: accept });

export const requestTeamAccess = (clubTeamId: string) =>
  callAction('request_team_access', { p_club_team_id: clubTeamId });

export const withdrawRequest = (requestId: string) =>
  callAction('withdraw_team_access_request', { p_request_id: requestId });

export async function loadMyInvitations(): Promise<MyClubInvitation[]> {
  const c = await client();
  const rows = await callRead('get_my_club_invitations', () => c.rpc('get_my_club_invitations'));
  return rows.map((r) => ({
    id: r.id,
    clubId: r.club_id,
    clubName: r.club_name,
    clubTeamId: r.club_team_id,
    teamName: r.team_name,
    createdAt: r.created_at,
    expiresAt: r.expires_at,
  }));
}

export async function loadMyRequests(): Promise<MyTeamAccessRequest[]> {
  const c = await client();
  const rows = await callRead('get_my_team_access_requests', () => c.rpc('get_my_team_access_requests'));
  return rows.map((r) => ({
    id: r.id,
    clubName: r.club_name,
    clubTeamId: r.club_team_id,
    teamName: r.team_name,
    createdAt: r.created_at,
  }));
}

/** Shortest club-name query the server answers (fewer gives no hits). */
export const MIN_CLUB_QUERY = 3;

export async function searchJoinClubs(query: string): Promise<JoinClub[]> {
  const q = query.trim();
  if (q.length < MIN_CLUB_QUERY) return [];
  const c = await client();
  return callRead('search_join_clubs', () => c.rpc('search_join_clubs', { p_query: q }));
}

export async function loadJoinClubTeams(clubId: string): Promise<JoinClubTeam[]> {
  const c = await client();
  const rows = await callRead('get_join_club_teams', () => c.rpc('get_join_club_teams', { p_club_id: clubId }));
  return rows.map((r) => ({
    id: r.id,
    name: r.name,
    categoryName: r.category_name ?? null,
    hasAccess: r.has_access === true,
    requestPending: r.request_pending === true,
  }));
}
