/**
 * Club layer (Phase 1 foundation, migration 070). See
 * docs/03-active-plans/club-layer-plan.md, sections 2 and 4.
 *
 * Read-only, server-owned data: the operator creates clubs and club users, and
 * team access is granted by the club. The app only reads what RLS lets the
 * signed-in account see:
 * - a coach: the clubs and club teams they have access to, and their own
 *   access rows;
 * - a club user (role 'club_admin'): their club, all its teams, all access rows
 *   of those teams and the club's club users.
 *
 * Cloud-only and behind the `club_layer` account flag (src/club/feature.ts).
 */

/**
 * pilot / active: normal. suspended: visible to the club's club users and
 * coaches, read-only with a "club paused" notice (isClubPaused).
 * left: visible to nobody (RLS), so the app never receives it.
 */
export type ClubStatus = 'pilot' | 'active' | 'suspended' | 'left';

/** The club's look in the app (plan 7.7). Every field optional. */
export interface ClubTheme {
  displayName?: string;
  crestPath?: string;
  primaryColor?: string;
  accentColor?: string;
}

export interface Club {
  id: string;
  name: string;
  /** Taso club_id; null when the club has no Taso link. */
  tasoClubId: string | null;
  status: ClubStatus;
  theme: ClubTheme | null;
}

export interface ClubTeam {
  id: string;
  clubId: string;
  /** Taso team_id; null for a team created without Taso. */
  tasoTeamId: string | null;
  name: string;
  categoryName: string | null;
  kitColor: string | null;
  crestPath: string | null;
  /** Switched on by the club user; only enabled teams are synced from Taso. */
  enabled: boolean;
  lastSyncedAt: string | null;
}

export type ClubRole = 'club_admin';

/** One club user of a club (club_members). */
export interface ClubMember {
  clubId: string;
  userId: string;
  role: ClubRole;
}

export type TeamAccessSource = 'invite' | 'request' | 'operator';

/** One coach's access to one club team (team_access). */
export interface TeamAccess {
  clubTeamId: string;
  userId: string;
  source: TeamAccessSource;
  grantedAt: string;
}

/**
 * A coach of one of the club's teams as the club user sees them (migration
 * 072, get_club_coaches): the account id, its sign-in email and its profile
 * name. Only a club user of the club gets these; the per-team link is in
 * ClubAccess.teamAccess. Shown by name with the email under it, the email
 * alone when there is no name (owner decision 2026-12-04).
 */
export interface ClubCoach {
  userId: string;
  email: string;
  /** Profile name; null when the coach has not set one. */
  name: string | null;
}

/** Everything of the club layer the signed-in account may read. */
export interface ClubAccess {
  clubs: Club[];
  clubTeams: ClubTeam[];
  /** Club users of the clubs the account administers (includes the account itself). */
  clubMembers: ClubMember[];
  /** The account's own rows, plus every row of the teams of clubs it administers. */
  teamAccess: TeamAccess[];
}

/** A fresh "no club data" answer (a new object each call, safe to mutate). */
export function emptyClubAccess(): ClubAccess {
  return { clubs: [], clubTeams: [], clubMembers: [], teamAccess: [] };
}

// ============================================================================
// Part 3 (migration 074): invitations, access requests, removal.
// Every write goes through a server RPC; see src/club/clubActions.ts.
// ============================================================================

/** An open invitation or access request of a club, as its club user sees it. */
export interface ClubPendingItem {
  kind: 'invitation' | 'request';
  id: string;
  clubTeamId: string;
  /** Invitation: the invited email. Request: the coach's sign-in email. */
  email: string | null;
  /** Invitation: the name the club user gave. Request: the coach's profile name. */
  name: string | null;
  createdAt: string;
  /** Invitations only (14 days after sending). */
  expiresAt: string | null;
}

/** An invitation addressed to the signed-in account's verified email. */
export interface MyClubInvitation {
  id: string;
  clubId: string;
  clubName: string;
  clubTeamId: string;
  teamName: string;
  createdAt: string;
  expiresAt: string;
}

/** The signed-in coach's own pending access request. */
export interface MyTeamAccessRequest {
  id: string;
  clubName: string;
  clubTeamId: string;
  teamName: string;
  createdAt: string;
}

/** A club found by name for "Join a club team" (id + name only). */
export interface JoinClub {
  id: string;
  name: string;
}

/** A club team in use that a coach can ask to join (names only). */
export interface JoinClubTeam {
  id: string;
  name: string;
  categoryName: string | null;
  /** The coach already coaches it. */
  hasAccess: boolean;
  /** The coach has already asked and is waiting. */
  requestPending: boolean;
}

// ============================================================================
// Part 4 (migration 075): the club's Taso key, the server sync and the light
// fixture list. Server-written, read-only to the app (src/club/clubTaso.ts).
// ============================================================================

export type ClubFixtureStatus =
  | 'fixture'
  | 'planned'
  | 'live'
  | 'played'
  | 'canceled'
  | 'suspended'
  | 'abandoned'
  | 'reschedule'
  | 'unknown';

/** One Taso fixture of a club team, from the team's point of view (plan 7.3). */
export interface ClubFixture {
  clubTeamId: string;
  tasoMatchId: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM, null when Taso has no kick-off time yet. */
  time: string | null;
  status: ClubFixtureStatus;
  isHome: boolean;
  opponentName: string;
  venueName: string | null;
  venueCity: string | null;
  venueLat: number | null;
  venueLon: number | null;
  competitionType: 'league' | 'tournament';
  /** Taso competition id (tournaments only). */
  tasoCompetitionId: string | null;
  competitionName: string | null;
  categoryName: string | null;
  groupName: string | null;
  periodCount: number | null;
  periodMinutes: number | null;
  /** Official final score from the team's point of view (played games only). */
  officialScore: { ours: number; theirs: number } | null;
}

export type ClubTasoState = 'ok' | 'key_rejected' | 'unavailable';
export type ClubSyncOutcome = 'ok' | 'partial' | 'unavailable' | 'key_rejected' | 'error' | 'abandoned';

/** The club's Taso connection (get_club_taso_status). Never any part of the key. */
export interface ClubTasoStatus {
  /** 'admin' = the club user's full view; 'coach' = connected + state only. */
  role: 'admin' | 'coach';
  connected: boolean;
  state: ClubTasoState | null;
  lastOkAt: string | null;
  /** Club user only. */
  setAt: string | null;
  /** Club user only: who saved the key (name, else email). */
  setBy: string | null;
  /** Club user only: the club has a Taso club id (a key can be validated). */
  linked: boolean;
  lastRun: {
    startedAt: string;
    finishedAt: string | null;
    outcome: ClubSyncOutcome | null;
    teams: number;
    fixturesChanged: number;
    playersChanged: number;
    /** Answered by fictional data (staging mock mode), Taso was not called. */
    mock: boolean;
  } | null;
  /** Club user only: stored fixtures / players of the club. */
  fixtures: number;
  players: number;
}

/** A Taso team official offered as an invite suggestion: name and role only. */
export interface TasoOfficialSuggestion {
  name: string;
  role: string | null;
}

/** Club event log (migration 076): what happened in the club, for its club user. */
export type ClubEventKind =
  | 'key_added' | 'key_changed' | 'key_removed'
  | 'coach_invited' | 'invitation_accepted' | 'invitation_declined' | 'invitation_cancelled' | 'invitation_expired'
  | 'coach_added' | 'coach_removed' | 'coach_left'
  | 'request_made' | 'request_approved' | 'request_rejected' | 'request_withdrawn'
  | 'sync_run'
  | 'team_linked';

export interface ClubEvent {
  id: string;
  at: string;
  kind: ClubEventKind;
  /** Done by MatchOps (the operator / service), not a person in the app. */
  byOperator: boolean;
  /** Done by the system on its own (expiry, the daily sync). */
  bySystem: boolean;
  actorName: string | null;
  teamName: string | null;
  /** The coach concerned (name, else email; an invitation's email). */
  targetName: string | null;
  /** sync_run only: numbers and fixed codes. */
  sync: {
    trigger: 'schedule' | 'club_user' | 'coach' | null;
    outcome: ClubSyncOutcome | null;
    errorKind: string | null;
    fixturesChanged: number;
    playersChanged: number;
    mock: boolean;
  } | null;
  /** team_linked only (077): a coach linked an own team; numbers and the mode only. */
  link: {
    mode: 'forward' | 'history';
    players: number;
    games: number;
    plans: number;
    sessions: number;
    fixtureLinks: number;
  } | null;
}
