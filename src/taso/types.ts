/**
 * The Taso read trial's payload as the app receives it from the taso-sync
 * Edge Function (supabase/functions/taso-sync/taso.ts). Kept as its own copy so
 * the client bundle never imports server code; the contract test
 * (src/taso/__tests__/tasoSyncFunction.test.ts) assigns the server's output to
 * these types, so the two cannot drift apart unnoticed.
 *
 * Minimal on purpose: players are only a Taso id, a name and a shirt number;
 * fixtures carry no person at all (the opponent is a team name).
 */

export interface TasoTeamSummary {
  taso_team_id: string;
  name: string;
  category_name: string | null;
}

export interface TasoTeamInfo {
  taso_team_id: string;
  name: string;
  /** #rrggbb from Taso's kit_1_primary_color (club theming, later). */
  kit_color: string | null;
  crest_url: string | null;
}

export interface TasoPlayerLite {
  taso_player_id: string;
  first_name: string;
  last_name: string;
  shirt_number: string | null;
}

export type TasoFixtureStatus =
  | 'fixture'
  | 'planned'
  | 'live'
  | 'played'
  | 'canceled'
  | 'suspended'
  | 'abandoned'
  | 'reschedule'
  | 'unknown';

export interface TasoScore {
  ours: number;
  theirs: number;
}

export interface TasoFixture {
  taso_match_id: string;
  date: string;
  time: string | null;
  venue: string | null;
  venue_city: string | null;
  venue_lat: number | null;
  venue_lon: number | null;
  opponent: string;
  home_or_away: 'home' | 'away';
  competition_name: string | null;
  category_name: string | null;
  group_name: string | null;
  status: TasoFixtureStatus;
  period_count: number | null;
  period_min: number | null;
  score: TasoScore | null;
  half_time_score: TasoScore | null;
}

export interface TasoPreviewPayload {
  team: TasoTeamInfo;
  players: TasoPlayerLite[];
  fixtures: TasoFixture[];
  range: { start: string; end: string };
}

export interface TasoTournamentSummary {
  competition_id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
}

export interface TasoTournamentPayload {
  tournament: TasoTournamentSummary;
  fixtures: TasoFixture[];
}

export interface TasoStatus {
  configured: boolean;
  taso_team_id: string | null;
  /** The function answers from fictional fixtures (TASO_MOCK=1, staging). */
  mock: boolean;
}

export type TasoErrorCode =
  | 'method_not_allowed'
  | 'unauthorized'
  | 'not_enabled'
  | 'rate_limited'
  | 'bad_request'
  | 'not_configured'
  | 'no_team'
  | 'unknown_team'
  | 'unknown_tournament'
  | 'taso_rejected_key'
  | 'taso_unavailable'
  | 'server_error'
  /** Client side: no connection, or the function could not be reached. */
  | 'offline';
