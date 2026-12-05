/**
 * club-sync - the request logic of the club's Taso sync (club layer part 4,
 * migration 075; club-layer-plan.md sections 3.1, 3.5, 6 and 8).
 *
 * ONE server sync per club: the club user stores the club's Taso key once
 * (validated against the club's own Taso club id, kept in Vault, never
 * returned), and the sync reads ONLY the allow-list (part 1 below) for the club's
 * teams that are in use and writes the club tables (club_fixtures,
 * club_team_players, club_team_obstacles). Coaches' apps read those tables;
 * they never reach Taso.
 *
 * Actions (POST JSON {action, ...}; the caller's JWT in Authorization):
 * - `set_key`   {club_id, key}  club user of a pilot/active club: validate the
 *                               key with getClub (its club_id must equal the
 *                               club's taso_club_id), then store it.
 * - `remove_key`{club_id}       club user: delete the key (synced data stays).
 * - `sync`      {club_id}       club user ("Hae nyt"): one run now, at most
 *                               once per 10 minutes per club.
 * - `officials` {club_team_id}  club user: the Taso officials of one of the
 *                               club's teams, name + role only, as an invite
 *                               suggestion. Read for this answer only; never
 *                               stored, never logged.
 * Business refusals answer 200 {ok: false, error: <code>}; auth, flag, rate
 * limit and server failures answer 401 / 403 / 429 / 5xx with {error}.
 *
 * The daily schedule (plan 6.1) is not wired yet: runClubSync is the one
 * entry point a scheduled caller will use (trigger 'schedule').
 *
 * Rules it keeps:
 * - The key goes only into the Taso request URL (createTasoClient). It is never
 *   returned, never logged, never part of an error or a cache key. Validating
 *   a NEW key uses a fresh cache, so an earlier answer can never vouch for it.
 * - Raw Taso responses are processed in memory and never stored or logged;
 *   only the normalised allow-listed rows are written.
 * - Requests to Taso are sequential with a minimum gap (plan 6.4), shared
 *   1-minute cache within the instance.
 * - A team whose calls failed keeps its previous data (nothing is marked
 *   removed from a partial answer); a rejected key stops the run and marks the
 *   connection `key_rejected`.
 *
 * Deliberately dependency-free (no imports at all): Deno runs it through
 * index.ts, and Jest imports it directly (src/club/__tests__), so the contract
 * tests exercise THIS code, not a copy. Part 1 below is the Taso side (the
 * allow-list, normalisers, REST client), part 2 the club sync and the handler.
 */

/* eslint-disable no-console */
// Console logging is appropriate for Edge Functions (server-side Deno runtime).

// ===========================================================================
// PART 1 - Taso
// ===========================================================================

/**
 * PART 1 - the Taso side: the allow-list, the normalisers and the REST client.
 *
 * Ported from the read trial's taso-sync/taso.ts (PR #1134, staging only, never
 * merged): the same allow-list discipline, normalisers, response cache and
 * error vocabulary, extended with what the club sync needs (plan 6.2):
 * - getClub `club_id`, to validate a key against the club's own Taso club;
 * - getTeam `obstacles[]` (date range + short description) for the training
 *   calendar;
 * - getTeam `officials[]` names and roles ONLY, as an invite suggestion that is
 *   never stored (plan 3.2, owner decision Q8). No official's email or phone is
 *   ever read.
 *
 * STRICT ALLOW-LIST (taso-torneopal-api.md section 14: the club key also
 * returns other clubs' players, adults' contact details and children's birth
 * years, heights and weights). The normalisers read only the Taso fields named
 * in TASO_ALLOWED_FIELDS and build new objects from them; nothing is spread or
 * copied wholesale. getMatch (lineups, goals, events) and getGroup
 * (player_statistics) are never called. A test feeds responses full of the
 * forbidden fields and checks, by recording every property read, that the
 * normalisers never even look at them.
 */

export const TASO_BASE_URL = 'https://spl.torneopal.net/taso/rest';
/** Taso's own cache floor: asking more often than this gets the same answer. */
export const TASO_CACHE_TTL_MS = 60_000;
export const TASO_TIMEOUT_MS = 10_000;
/** Fixture window around today. */
export const FIXTURES_PAST_DAYS = 60;
export const FIXTURES_FUTURE_DAYS = 240;
/** A tournament preview reads at most this many of the team's categories. */
export const MAX_TOURNAMENT_CATEGORIES = 4;
/** The tournament list is cut to this many. */
export const MAX_TOURNAMENTS = 30;

/**
 * The ONLY Taso fields the normalisers read, per record type (section 12 NEED
 * + a few WANT items, section 14). Everything else Taso sends is never read.
 * Exported so the allow-list test can check every property access against it.
 */
export const TASO_ALLOWED_FIELDS = {
  /** getClub: the envelope, the club's own id (key validation) and its team list. */
  club: ['club', 'club_id', 'teams'],
  /** getClub teams[] */
  clubTeam: ['team_id', 'team_name', 'primary_category'],
  /** teams[].primary_category */
  primaryCategory: ['category_name'],
  /** getTeam: the team record (players, obstacles and officials read separately below). */
  team: ['team', 'team_id', 'team_name', 'kit_1_primary_color', 'crest', 'players', 'obstacles', 'officials'],
  /** getTeam players[] - never birthyear, height, weight, nationality, position, stats. */
  player: ['player_id', 'first_name', 'last_name', 'shirt_number'],
  /** getMatches matches[] - never lineups, goals, events, referees, officials. */
  match: [
    'matches',
    'match_id',
    'date',
    'time',
    'status',
    'team_A_id',
    'team_A_name',
    'team_B_id',
    'team_B_name',
    'venue_name',
    'venue_lat',
    'venue_lon',
    'venue_city_name',
    'competition_name',
    'category_name',
    'group_name',
    'period_count',
    'period_min',
    'fs_A',
    'fs_B',
    'hts_A',
    'hts_B',
  ],
  /** getCompetitions competitions[] */
  competition: ['competitions', 'competition_id', 'competition_name', 'competition_type', 'competition_start_date', 'competition_end_date'],
  /** getCategories categories[] and their teams[] (team ids only, to find the own team). */
  category: ['categories', 'category_id', 'teams'],
  categoryTeam: ['team_id'],
  /** getTeam obstacles[]: the team's unavailable dates (club sync, plan 6.2). */
  obstacle: ['team_obstacle_id', 'date', 'date_end', 'description'],
  /**
   * getTeam officials[]: name and role ONLY, for the invite suggestion (plan
   * 3.2, Q8); never stored. Never email, phone, official_id or any contact.
   */
  official: ['first_name', 'last_name', 'official_role'],
} as const;

// ---------------------------------------------------------------------------
// The normalised payload (mirrored by src/taso/types.ts; a contract test keeps
// the two in step)
// ---------------------------------------------------------------------------

export interface TasoTeamSummary {
  taso_team_id: string;
  name: string;
  category_name: string | null;
}

/** The picked team, with the two club-theming extras (section 14). */
export interface TasoTeamInfo {
  taso_team_id: string;
  name: string;
  /** kit_1_primary_color as #rrggbb, when Taso has a valid one. */
  kit_color: string | null;
  /** The team crest, https only. */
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
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM, or null when Taso has no kick-off time yet */
  time: string | null;
  venue: string | null;
  venue_city: string | null;
  /** The venue pin, when Taso has valid coordinates. */
  venue_lat: number | null;
  venue_lon: number | null;
  opponent: string;
  home_or_away: 'home' | 'away';
  competition_name: string | null;
  category_name: string | null;
  group_name: string | null;
  status: TasoFixtureStatus;
  /** The match format, when Taso has it. */
  period_count: number | null;
  period_min: number | null;
  /** Final score from the team's point of view; only for played games with a score. */
  score: TasoScore | null;
  half_time_score: TasoScore | null;
}

export interface TasoObstacle {
  taso_obstacle_id: string;
  /** YYYY-MM-DD */
  date: string;
  date_end: string | null;
  description: string | null;
}

/** A Taso team official as an invite suggestion: name and role, nothing else. */
export interface TasoOfficialSuggestion {
  name: string;
  role: string | null;
}

/** One team's data from getTeam + getMatches(team) (the window in YYYY-MM-DD). */
export interface TasoTeamData {
  team: TasoTeamInfo;
  players: TasoPlayerLite[];
  obstacles: TasoObstacle[];
  fixtures: TasoFixture[];
  range: { start: string; end: string };
}

export interface TasoTournamentSummary {
  competition_id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
}


// ---------------------------------------------------------------------------
// Tolerant field readers
// ---------------------------------------------------------------------------

type Raw = Record<string, unknown>;

const isRecord = (v: unknown): v is Raw => !!v && typeof v === 'object' && !Array.isArray(v);

/** A string or number id as a trimmed string; null for anything else or empty. */
function str(v: unknown): string | null {
  if (typeof v === 'number' && Number.isFinite(v)) return String(v);
  if (typeof v !== 'string') return null;
  const t = v.trim();
  return t === '' ? null : t;
}

function int(v: unknown): number | null {
  if (typeof v === 'number' && Number.isInteger(v)) return v;
  if (typeof v === 'string' && /^\d{1,3}$/.test(v.trim())) return Number(v.trim());
  return null;
}

/** An integer within [min, max], or null. */
function intIn(v: unknown, min: number, max: number): number | null {
  const n = int(v);
  return n !== null && n >= min && n <= max ? n : null;
}

/** A decimal coordinate within [-limit, limit] (Taso sends them as text). */
function coord(v: unknown, limit: number): number | null {
  const s = typeof v === 'number' ? String(v) : str(v);
  if (!s || !/^-?\d{1,3}(\.\d{1,10})?$/.test(s)) return null;
  const n = Number(s);
  return Number.isFinite(n) && Math.abs(n) <= limit ? n : null;
}

const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;
const date = (v: unknown): string | null => {
  const s = str(v)?.slice(0, 10) ?? null;
  return s && DATE_PATTERN.test(s) ? s : null;
};

/** The array under one of the envelope keys (or the value itself when it is an array). */
function listFrom(raw: unknown, ...keys: string[]): Raw[] {
  if (Array.isArray(raw)) return raw.filter(isRecord);
  if (!isRecord(raw)) return [];
  for (const k of keys) {
    const v = raw[k];
    if (Array.isArray(v)) return v.filter(isRecord);
  }
  return [];
}

/** A single object found under one of the envelope keys, or the value itself. */
function objectFrom(raw: unknown, ...keys: string[]): Raw | null {
  if (!isRecord(raw)) return null;
  for (const k of keys) {
    const v = raw[k];
    if (isRecord(v)) return v;
  }
  return raw;
}

const ID_PATTERN = /^[0-9A-Za-z_-]{1,32}$/;
export const isTasoId = (v: unknown): v is string => typeof v === 'string' && ID_PATTERN.test(v);

// ---------------------------------------------------------------------------
// Normalisers (pure; each builds new objects from allow-listed fields only)
// ---------------------------------------------------------------------------

/** getClub -> the club's own teams. */
export function normalizeTeams(raw: unknown): TasoTeamSummary[] {
  const club = objectFrom(raw, 'club');
  const out: TasoTeamSummary[] = [];
  const seen = new Set<string>();
  for (const t of listFrom(club?.teams, 'teams')) {
    const id = str(t.team_id);
    const name = str(t.team_name);
    if (!id || !isTasoId(id) || !name || seen.has(id)) continue;
    seen.add(id);
    const primary = isRecord(t.primary_category) ? t.primary_category : null;
    out.push({ taso_team_id: id, name, category_name: primary ? str(primary.category_name) : null });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'fi'));
}

function kitColor(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const m = /^#?([0-9A-Fa-f]{6})$/.exec(s);
  return m ? `#${m[1].toLowerCase()}` : null;
}

function httpsUrl(v: unknown): string | null {
  const s = str(v);
  if (!s || s.length > 500) return null;
  try {
    return new URL(s).protocol === 'https:' ? s : null;
  } catch {
    return null;
  }
}

/**
 * getTeam -> the team and its players, minimised. Only the four allow-listed
 * player fields are read; everything else in Taso's player record (birth year,
 * height, weight, nationality, position, stats ...) is never touched.
 */
export function normalizeTeam(raw: unknown): { team: TasoTeamInfo; players: TasoPlayerLite[]; obstacles: TasoObstacle[] } | null {
  const team = objectFrom(raw, 'team');
  if (!team) return null;
  const id = str(team.team_id);
  const name = str(team.team_name);
  if (!id || !name) return null;
  const players: TasoPlayerLite[] = [];
  const seen = new Set<string>();
  for (const p of listFrom(team.players, 'players')) {
    const pid = str(p.player_id);
    const first = str(p.first_name);
    const last = str(p.last_name);
    if (!pid || seen.has(pid) || (!first && !last)) continue;
    seen.add(pid);
    players.push({
      taso_player_id: pid,
      first_name: first ?? '',
      last_name: last ?? '',
      shirt_number: str(p.shirt_number),
    });
  }
  players.sort((a, b) => `${a.last_name} ${a.first_name}`.localeCompare(`${b.last_name} ${b.first_name}`, 'fi'));
  return {
    team: { taso_team_id: id, name, kit_color: kitColor(team.kit_1_primary_color), crest_url: httpsUrl(team.crest) },
    players,
    obstacles: normalizeObstacles(team.obstacles),
  };
}

/** getTeam obstacles[] -> date ranges with a short description. */
export function normalizeObstacles(raw: unknown): TasoObstacle[] {
  const out: TasoObstacle[] = [];
  const seen = new Set<string>();
  for (const o of listFrom(raw)) {
    const id = str(o.team_obstacle_id);
    const start = date(o.date);
    if (!id || !isTasoId(id) || !start || seen.has(id)) continue;
    seen.add(id);
    const end = date(o.date_end);
    const description = str(o.description);
    out.push({
      taso_obstacle_id: id,
      date: start,
      date_end: end && end >= start ? end : null,
      description: description ? description.slice(0, 200) : null,
    });
  }
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

/**
 * getTeam officials[] -> "First Last" + role, for the club user's invite
 * suggestion only. Reads first_name, last_name and official_role; an
 * official's email, phone or id is never looked at.
 */
export function normalizeOfficials(raw: unknown): TasoOfficialSuggestion[] {
  const team = objectFrom(raw, 'team');
  if (!team) return [];
  const out: TasoOfficialSuggestion[] = [];
  const seen = new Set<string>();
  for (const o of listFrom(team.officials)) {
    const name = [str(o.first_name), str(o.last_name)].filter(Boolean).join(' ').slice(0, 80);
    const role = str(o.official_role);
    const key = `${name}|${role ?? ''}`.toLocaleLowerCase('fi');
    if (!name || seen.has(key)) continue;
    seen.add(key);
    out.push({ name, role: role ? role.slice(0, 60) : null });
  }
  return out;
}

/** getClub -> the key's own Taso club id (key validation, plan 3.1 step 4). */
export function normalizeClubId(raw: unknown): string | null {
  const club = objectFrom(raw, 'club');
  const id = club ? str(club.club_id) : null;
  return id && isTasoId(id) ? id : null;
}

const STATUS: Record<string, TasoFixtureStatus> = {
  fixture: 'fixture',
  planned: 'planned',
  live: 'live',
  break: 'live',
  played: 'played',
  canceled: 'canceled',
  cancelled: 'canceled',
  suspended: 'suspended',
  abandoned: 'abandoned',
  reschedule: 'reschedule',
};

function normalizeTime(v: unknown): string | null {
  const s = str(v);
  if (!s) return null;
  const m = /^(\d{1,2}):(\d{2})/.exec(s);
  if (!m) return null;
  const h = Number(m[1]);
  const min = Number(m[2]);
  if (h > 23 || min > 59) return null;
  // Taso marks "no time yet" as midnight in some listings; treat it as unknown.
  if (h === 0 && min === 0) return null;
  return `${String(h).padStart(2, '0')}:${m[2]}`;
}

function scoreOf(m: Raw, prefix: 'fs' | 'hts', side: 'A' | 'B'): TasoScore | null {
  const other = side === 'A' ? 'B' : 'A';
  const ours = int(m[`${prefix}_${side}`]);
  const theirs = int(m[`${prefix}_${other}`]);
  return ours !== null && theirs !== null ? { ours, theirs } : null;
}

/** One match from the team's point of view; null when it does not involve the team or lacks basics. */
export function normalizeMatch(m: Raw, teamId: string): TasoFixture | null {
  const id = str(m.match_id);
  const day = date(m.date);
  if (!id || !isTasoId(id) || !day) return null;
  let side: 'A' | 'B';
  if (str(m.team_A_id) === teamId) side = 'A';
  else if (str(m.team_B_id) === teamId) side = 'B';
  else return null;
  // Opponent: the name only (never the opponent's club, crest or players).
  const opponent = str(side === 'A' ? m.team_B_name : m.team_A_name);
  if (!opponent) return null;
  const status = STATUS[(str(m.status) ?? '').toLowerCase()] ?? 'unknown';
  const lat = coord(m.venue_lat, 90);
  const lon = coord(m.venue_lon, 180);
  const pinned = lat !== null && lon !== null && !(lat === 0 && lon === 0);
  const played = status === 'played';
  return {
    taso_match_id: id,
    date: day,
    time: normalizeTime(m.time),
    venue: str(m.venue_name),
    venue_city: str(m.venue_city_name),
    venue_lat: pinned ? lat : null,
    venue_lon: pinned ? lon : null,
    opponent,
    home_or_away: side === 'A' ? 'home' : 'away',
    competition_name: str(m.competition_name),
    category_name: str(m.category_name),
    group_name: str(m.group_name),
    status,
    period_count: intIn(m.period_count, 1, 9),
    period_min: intIn(m.period_min, 1, 120),
    score: played ? scoreOf(m, 'fs', side) : null,
    half_time_score: played ? scoreOf(m, 'hts', side) : null,
  };
}

export function normalizeMatches(raw: unknown, teamId: string): TasoFixture[] {
  const seen = new Set<string>();
  const out: TasoFixture[] = [];
  for (const m of listFrom(raw, 'matches')) {
    const f = normalizeMatch(m, teamId);
    if (!f || seen.has(f.taso_match_id)) continue;
    seen.add(f.taso_match_id);
    out.push(f);
  }
  return out.sort((a, b) => `${a.date} ${a.time ?? ''}`.localeCompare(`${b.date} ${b.time ?? ''}`));
}

/** getCompetitions -> current tournaments not yet over (today = YYYY-MM-DD). */
export function normalizeTournaments(raw: unknown, today: string): TasoTournamentSummary[] {
  const out: TasoTournamentSummary[] = [];
  const seen = new Set<string>();
  for (const c of listFrom(raw, 'competitions')) {
    const id = str(c.competition_id);
    const name = str(c.competition_name);
    if (!id || !isTasoId(id) || !name || seen.has(id)) continue;
    // The probe's call echo did not list competition_type, so filter here too.
    const type = str(c.competition_type);
    if (type && type.toLowerCase() !== 'tournament') continue;
    const end = date(c.competition_end_date);
    if (end && end < today) continue;
    seen.add(id);
    out.push({ competition_id: id, name, start_date: date(c.competition_start_date), end_date: end });
  }
  out.sort((a, b) => `${a.start_date ?? '9999'} ${a.name}`.localeCompare(`${b.start_date ?? '9999'} ${b.name}`, 'fi'));
  return out.slice(0, MAX_TOURNAMENTS);
}

/**
 * getCategories -> the ids of the categories the team plays in. When no
 * category carries a team list at all, every category is a candidate (the
 * match filter on team_A_id / team_B_id still keeps only the team's games).
 */
export function teamCategoryIds(raw: unknown, teamId: string): string[] {
  const cats = listFrom(raw, 'categories');
  const withTeams = cats.filter((c) => Array.isArray(c.teams));
  const pick = withTeams.length > 0
    ? withTeams.filter((c) => listFrom(c.teams).some((t) => str(t.team_id) === teamId))
    : cats;
  const ids: string[] = [];
  for (const c of pick) {
    const id = str(c.category_id);
    if (id && isTasoId(id) && !ids.includes(id)) ids.push(id);
  }
  return ids.slice(0, MAX_TOURNAMENT_CATEGORIES);
}

// ---------------------------------------------------------------------------
// Taso REST client
// ---------------------------------------------------------------------------

export type TasoErrorKind = 'rejected_key' | 'unavailable' | 'bad_response';

/** Carries only a kind and a status: no URL, no key, no upstream body. */
export class TasoError extends Error {
  constructor(public readonly kind: TasoErrorKind, public readonly status?: number) {
    super(`Taso request failed (${kind}${status ? ` ${status}` : ''})`);
    this.name = 'TasoError';
  }
}

export type FetchLike = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

/**
 * Which Taso the function talks to, decided from its secrets and FAIL-CLOSED:
 * - `mock`: TASO_MOCK is exactly '1' (staging): the fictional fixtures answer.
 * - `live`: TASO_LIVE is exactly '1' and TASO_MOCK is not: the real Taso. Set
 *   only after the legal gate (club-layer-plan.md section 9).
 * - `off`: anything else (a missing or mistyped TASO_MOCK included). Every Taso
 *   call is refused without any network request, so a lost mock secret can
 *   never silently fall through to the real Taso.
 */
export type TasoMode = 'mock' | 'live' | 'off';

export function tasoModeFromEnv(get: (name: string) => string | undefined): TasoMode {
  if (get('TASO_MOCK') === '1') return 'mock';
  if (get('TASO_LIVE') === '1') return 'live';
  return 'off';
}

/** The `off` mode's fetch: refuses every call, reaches nothing. */
export const disabledTasoFetch: FetchLike = () => Promise.reject(new Error('taso disabled'));

/** Per-instance response cache, keyed WITHOUT the key (club id + method + params). */
export interface ResponseCache {
  get(key: string): unknown | undefined;
  set(key: string, value: unknown): void;
}

export function createResponseCache(now: () => number, ttlMs = TASO_CACHE_TTL_MS, maxEntries = 200): ResponseCache {
  const entries = new Map<string, { at: number; value: unknown }>();
  return {
    get(key) {
      const e = entries.get(key);
      if (!e) return undefined;
      if (now() - e.at >= ttlMs) {
        entries.delete(key);
        return undefined;
      }
      return e.value;
    },
    set(key, value) {
      if (entries.size >= maxEntries) {
        const oldest = entries.keys().next().value;
        if (oldest !== undefined) entries.delete(oldest);
      }
      entries.set(key, { at: now(), value });
    },
  };
}

export interface TasoClientOptions {
  fetch: FetchLike;
  apiKey: string;
  /** Scopes the cache (never the key itself). */
  cacheScope: string;
  cache: ResponseCache;
  baseUrl?: string;
  timeoutMs?: number;
}

export function createTasoClient(opts: TasoClientOptions) {
  const base = opts.baseUrl ?? TASO_BASE_URL;
  const timeoutMs = opts.timeoutMs ?? TASO_TIMEOUT_MS;
  return async function call(method: string, params: Record<string, string> = {}): Promise<unknown> {
    const sorted = Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join('&');
    const cacheKey = `${opts.cacheScope}|${method}|${sorted}`;
    const cached = opts.cache.get(cacheKey);
    if (cached !== undefined) return cached;

    const url = new URL(`${base}/${method}`);
    for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);
    // Taso's documented way: the key as a query parameter, server to server only.
    url.searchParams.set('api_key', opts.apiKey);

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let res: Awaited<ReturnType<FetchLike>>;
    try {
      res = await opts.fetch(url.toString(), { signal: controller.signal, headers: { Accept: 'application/json' } });
    } catch {
      // The thrown error may quote the URL (and so the key): drop it.
      throw new TasoError('unavailable');
    } finally {
      clearTimeout(timer);
    }
    if (res.status === 401 || res.status === 403) throw new TasoError('rejected_key', res.status);
    if (!res.ok) throw new TasoError('unavailable', res.status);
    let body: unknown;
    try {
      body = await res.json();
    } catch {
      throw new TasoError('bad_response', res.status);
    }
    // Some APIs answer 200 with an error object; Taso's shape for that is
    // unknown, so treat an explicit error field as a refusal of the key.
    if (isRecord(body) && (typeof body.error === 'string' || isRecord(body.error))) {
      throw new TasoError('rejected_key', res.status);
    }
    opts.cache.set(cacheKey, body);
    return body;
  };
}

export type TasoCall = ReturnType<typeof createTasoClient>;

// ---------------------------------------------------------------------------
// Actions
// ---------------------------------------------------------------------------

const isoDay = (ms: number): string => new Date(ms).toISOString().slice(0, 10);


/** The sync window around today (YYYY-MM-DD). */
export function fixtureWindow(nowMs: number): { start: string; end: string } {
  return {
    start: isoDay(nowMs - FIXTURES_PAST_DAYS * 86_400_000),
    end: isoDay(nowMs + FIXTURES_FUTURE_DAYS * 86_400_000),
  };
}

export async function fetchTeamData(call: TasoCall, teamId: string, nowMs: number): Promise<TasoTeamData> {
  const { start, end } = fixtureWindow(nowMs);
  // Sequential, not parallel: the sync keeps to one request at a time per club (plan 6.4).
  const teamRaw = await call('getTeam', { team_id: teamId });
  // The probe's call echo names the team parameter `team` (not team_id).
  const matchesRaw = await call('getMatches', { team: teamId, start_date: start, end_date: end });
  const team = normalizeTeam(teamRaw);
  if (!team || team.team.taso_team_id !== teamId) throw new TasoError('bad_response');
  // The listing already carries fs_* / hts_*: getMatch (lineups, goals, events of
  // both teams) is never called.
  return {
    team: team.team,
    players: team.players,
    obstacles: team.obstacles,
    fixtures: normalizeMatches(matchesRaw, teamId),
    range: { start, end },
  };
}

export async function fetchTournaments(call: TasoCall, nowMs: number): Promise<TasoTournamentSummary[]> {
  return normalizeTournaments(await call('getCompetitions', { current: '1', competition_type: 'tournament' }), isoDay(nowMs));
}

// ===========================================================================
// PART 2 - the club sync and the HTTP handler
// ===========================================================================


/** The account_features flag (064) the club layer runs behind (src/club/feature.ts). */
export const CLUB_LAYER_FEATURE = 'club_layer';
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 20;
/** "Hae nyt": at most once per this many seconds per club (plan 6.1). */
export const CLUB_USER_SYNC_INTERVAL_S = 600;
/** Minimum gap between two Taso requests of one run (plan 6.4: 1 per second). */
export const TASO_MIN_GAP_MS = 1_000;
export const MAX_KEY_LENGTH = 512;

// ---------------------------------------------------------------------------
// Rows written to the club tables (075). Built field by field from the
// normalised Taso objects: these ARE the stored allow-list.
// ---------------------------------------------------------------------------

export interface FixtureRow {
  taso_match_id: string;
  date: string;
  time: string | null;
  status: string;
  is_home: boolean;
  opponent_name: string;
  venue_name: string | null;
  venue_lat: number | null;
  venue_lon: number | null;
  venue_city: string | null;
  competition_type: 'league' | 'tournament';
  taso_competition_id: string | null;
  competition_name: string | null;
  category_name: string | null;
  group_name: string | null;
  period_count: number | null;
  period_min: number | null;
  fs_own: number | null;
  fs_opp: number | null;
  hts_own: number | null;
  hts_opp: number | null;
}

export interface PlayerRow {
  taso_player_id: string;
  first_name: string;
  last_name: string;
  shirt_number: string | null;
}

export interface ObstacleRow {
  taso_obstacle_id: string;
  date: string;
  date_end: string | null;
  description: string | null;
}

const cut = (s: string | null, n: number): string | null => (s === null ? null : s.slice(0, n));

export function toFixtureRow(f: TasoFixture, tournamentId: string | null): FixtureRow {
  return {
    taso_match_id: f.taso_match_id,
    date: f.date,
    time: f.time,
    status: f.status,
    is_home: f.home_or_away === 'home',
    opponent_name: f.opponent.slice(0, 120),
    venue_name: cut(f.venue, 160),
    venue_lat: f.venue_lat,
    venue_lon: f.venue_lon,
    venue_city: cut(f.venue_city, 120),
    competition_type: tournamentId ? 'tournament' : 'league',
    taso_competition_id: tournamentId,
    competition_name: cut(f.competition_name, 160),
    category_name: cut(f.category_name, 120),
    group_name: cut(f.group_name, 120),
    period_count: f.period_count,
    period_min: f.period_min,
    fs_own: f.score?.ours ?? null,
    fs_opp: f.score?.theirs ?? null,
    hts_own: f.half_time_score?.ours ?? null,
    hts_opp: f.half_time_score?.theirs ?? null,
  };
}

export function toPlayerRow(p: TasoPlayerLite): PlayerRow {
  return {
    taso_player_id: p.taso_player_id,
    first_name: p.first_name.slice(0, 80),
    last_name: p.last_name.slice(0, 80),
    shirt_number: p.shirt_number && p.shirt_number.length <= 4 ? p.shirt_number : null,
  };
}

export function toObstacleRow(o: TasoObstacle): ObstacleRow {
  return { taso_obstacle_id: o.taso_obstacle_id, date: o.date, date_end: o.date_end, description: o.description };
}

// ---------------------------------------------------------------------------
// The store (everything Supabase), narrowed to intent; index.ts implements it
// with the service role, the tests with an in-memory fake.
// ---------------------------------------------------------------------------

export type SyncTrigger = 'schedule' | 'club_user' | 'coach';
export type SyncOutcome = 'ok' | 'partial' | 'unavailable' | 'key_rejected' | 'error';

export interface ClubTeamRef {
  id: string;
  taso_team_id: string | null;
  enabled: boolean;
}

export interface ApplyTeamInput {
  clubTeamId: string;
  fixtures: FixtureRow[];
  players: PlayerRow[];
  obstacles: ObstacleRow[];
  kitColor: string | null;
  windowStart: string;
  windowEnd: string;
  /** Every Taso call for the team succeeded: what is missing is gone. */
  complete: boolean;
}

export interface ClubSyncStore {
  /** The user id behind a JWT, or null when it is not valid. */
  getUserId(jwt: string): Promise<string | null>;
  /** true = allowed, false = limited; throws when the check itself fails. */
  rateLimit(key: string, windowMs: number, max: number): Promise<boolean>;
  hasFeature(userId: string, feature: string): Promise<boolean>;
  /**
   * The club as the user may manage it: null when the user is not its club
   * user (or it does not exist / has left); paused when suspended.
   */
  getManagedClub(userId: string, clubId: string): Promise<{ tasoClubId: string | null; paused: boolean } | null>;
  /** The club team's club, when the user is a club user of it. */
  getManagedClubTeam(userId: string, clubTeamId: string): Promise<{ clubId: string; tasoTeamId: string | null; paused: boolean } | null>;
  getKey(clubId: string): Promise<string | null>;
  setKey(clubId: string, key: string, userId: string): Promise<void>;
  /** Removes the key; `userId` is recorded as the actor in the club event log (076). */
  removeKey(clubId: string, userId: string): Promise<boolean>;
  /** The clubs the daily job syncs: a key, a Taso club id, pilot / active (076). */
  getScheduledClubs(): Promise<{ clubId: string; tasoClubId: string }[]>;
  beginRun(clubId: string, trigger: SyncTrigger, userId: string | null, minIntervalS: number, mock: boolean):
    Promise<{ ok: true; runId: string } | { ok: false; error: 'busy' | 'too_soon' }>;
  finishRun(runId: string, result: SyncResult): Promise<void>;
  upsertTeams(clubId: string, teams: TasoTeamSummary[]): Promise<void>;
  getClubTeams(clubId: string): Promise<ClubTeamRef[]>;
  applyTeam(input: ApplyTeamInput): Promise<{ fixturesChanged: number; playersChanged: number }>;
}

export interface SyncResult {
  outcome: SyncOutcome;
  teams: number;
  fixturesChanged: number;
  playersChanged: number;
  tasoCalls: number;
  errorKind: string | null;
}

/** Wraps a Taso call so requests go one at a time with a minimum gap, and counts them. */
export function pacedCall(
  call: TasoCall,
  opts: { minGapMs: number; now: () => number; sleep: (ms: number) => Promise<void> },
): { call: TasoCall; count: () => number } {
  let last = -Infinity;
  let n = 0;
  let chain: Promise<unknown> = Promise.resolve();
  const paced: TasoCall = (method, params) => {
    const run = async () => {
      const wait = last + opts.minGapMs - opts.now();
      if (wait > 0) await opts.sleep(wait);
      last = opts.now();
      n += 1;
      return call(method, params);
    };
    const p = chain.then(run, run);
    chain = p.catch(() => undefined);
    return p;
  };
  return { call: paced, count: () => n };
}

// ---------------------------------------------------------------------------
// One run for one club
// ---------------------------------------------------------------------------

/**
 * Reads the allow-list for the club's teams in use and writes the club tables.
 * Never throws for Taso trouble: the outcome says what happened. `expectedClubId`
 * is the club's taso_club_id; a key that now answers for another club is
 * treated as rejected (no data of another club is ever written).
 */
export async function runClubSync(
  call: TasoCall,
  store: Pick<ClubSyncStore, 'upsertTeams' | 'getClubTeams' | 'applyTeam'>,
  clubId: string,
  expectedClubId: string,
  nowMs: number,
): Promise<Omit<SyncResult, 'tasoCalls'>> {
  const result: Omit<SyncResult, 'tasoCalls'> = { outcome: 'ok', teams: 0, fixturesChanged: 0, playersChanged: 0, errorKind: null };
  let clubRaw: unknown;
  try {
    clubRaw = await call('getClub');
  } catch (e) {
    return { ...result, ...failure(e) };
  }
  if (normalizeClubId(clubRaw) !== expectedClubId) {
    return { ...result, outcome: 'key_rejected', errorKind: 'wrong_club' };
  }
  await store.upsertTeams(clubId, normalizeTeams(clubRaw));

  const enabled = (await store.getClubTeams(clubId)).filter(
    (t): t is ClubTeamRef & { taso_team_id: string } => t.enabled && isTasoId(t.taso_team_id),
  );
  result.teams = enabled.length;
  if (enabled.length === 0) return result;

  // Tournaments once per run: which of the current ones each team plays in.
  const tournamentFixtures = new Map<string, Map<string, FixtureRow>>(enabled.map((t) => [t.id, new Map()]));
  const tournamentFailed = new Set<string>();
  try {
    for (const tournament of await fetchTournaments(call, nowMs)) {
      const cats = await call('getCategories', { competition_id: tournament.competition_id, extra_fields: 'teams' });
      const perCategory = new Map<string, typeof enabled>();
      for (const team of enabled) {
        for (const categoryId of teamCategoryIds(cats, team.taso_team_id)) {
          perCategory.set(categoryId, [...(perCategory.get(categoryId) ?? []), team]);
        }
      }
      for (const [categoryId, teams] of perCategory) {
        const raw = await call('getMatches', { competition_id: tournament.competition_id, category_id: categoryId });
        for (const team of teams) {
          for (const f of normalizeMatches(raw, team.taso_team_id)) {
            tournamentFixtures.get(team.id)?.set(f.taso_match_id, toFixtureRow(f, tournament.competition_id));
          }
        }
      }
    }
  } catch (e) {
    if (e instanceof TasoError && e.kind === 'rejected_key') return { ...result, ...failure(e) };
    if (!(e instanceof TasoError)) throw e;
    // Tournaments unavailable: every team's answer is incomplete this run.
    for (const team of enabled) tournamentFailed.add(team.id);
  }

  let failedTeams = 0;
  for (const team of enabled) {
    try {
      const data = await fetchTeamData(call, team.taso_team_id, nowMs);
      const fixtures = new Map<string, FixtureRow>(data.fixtures.map((f) => [f.taso_match_id, toFixtureRow(f, null)]));
      // A tournament game also comes in the team's own listing: the tournament wins.
      for (const [id, row] of tournamentFixtures.get(team.id) ?? []) fixtures.set(id, row);
      const changed = await store.applyTeam({
        clubTeamId: team.id,
        fixtures: [...fixtures.values()],
        players: data.players.map(toPlayerRow),
        obstacles: data.obstacles.map(toObstacleRow),
        kitColor: data.team.kit_color,
        windowStart: data.range.start,
        windowEnd: data.range.end,
        complete: !tournamentFailed.has(team.id),
      });
      result.fixturesChanged += changed.fixturesChanged;
      result.playersChanged += changed.playersChanged;
      if (tournamentFailed.has(team.id)) failedTeams += 1;
    } catch (e) {
      if (e instanceof TasoError && e.kind === 'rejected_key') return { ...result, ...failure(e) };
      if (!(e instanceof TasoError)) throw e;
      // This team keeps its previous data; the others carry on.
      failedTeams += 1;
    }
  }
  if (failedTeams === enabled.length) return { ...result, outcome: 'unavailable', errorKind: 'taso_unavailable' };
  if (failedTeams > 0) return { ...result, outcome: 'partial', errorKind: 'taso_unavailable' };
  return result;
}

function failure(e: unknown): Pick<SyncResult, 'outcome' | 'errorKind'> {
  if (e instanceof TasoError) {
    return e.kind === 'rejected_key'
      ? { outcome: 'key_rejected', errorKind: 'taso_rejected_key' }
      : { outcome: 'unavailable', errorKind: e.kind === 'bad_response' ? 'taso_bad_response' : 'taso_unavailable' };
  }
  throw e;
}


// ---------------------------------------------------------------------------
// HTTP handler
// ---------------------------------------------------------------------------

export interface HandlerDeps {
  corsHeaders(origin: string | null): Record<string, string>;
  /** Null when the server is not configured (missing env). */
  createStore(): ClubSyncStore | null;
  fetch: FetchLike;
  now(): number;
  sleep(ms: number): Promise<void>;
  cache: ResponseCache;
  baseUrl?: string;
  /** Mock mode (TASO_MOCK=1, staging only): `fetch` never reaches Taso. */
  mock?: boolean;
  /** Gap between Taso requests (default TASO_MIN_GAP_MS; mock mode needs none). */
  minGapMs?: number;
  /**
   * The daily job's shared secret (CLUB_SYNC_CRON_SECRET). A request carrying
   * the X-Club-Sync-Cron header with this value runs the scheduled sync of
   * every club; unset = scheduled runs are refused.
   */
  cronSecret?: string | null;
}

/** The scheduled run's minimum interval per club (a re-fired job does not run twice). */
export const SCHEDULED_SYNC_INTERVAL_S = 6 * 60 * 60;

/** Constant-time string compare (the cron secret). */
function sameSecret(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i += 1) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * The response cache is per club. In mock mode a scenario switches the mock's
 * variant (key suffix `:changed` / `:failing`, mock.ts) between runs a few
 * minutes apart, so the variant is part of the scope there; a real key never
 * changes the scope (and is never part of a cache key).
 */
function mockCacheScope(clubId: string, key: string): string {
  const variant = /^mock:\d{1,12}:(changed|failing)$/.exec(key)?.[1];
  return variant ? `${clubId}:mock-${variant}` : clubId;
}

export type ClubSyncAction = 'set_key' | 'remove_key' | 'sync' | 'officials';
const ACTIONS: readonly ClubSyncAction[] = ['set_key', 'remove_key', 'sync', 'officials'];

/** Refusals the app has a message for (200 {ok:false, error}). */
export type ClubSyncRefusal =
  | 'not_found'
  | 'paused'
  | 'not_linked'
  | 'invalid_key'
  | 'wrong_club'
  | 'not_configured'
  | 'busy'
  | 'too_soon'
  | 'no_taso_team'
  | 'taso_rejected_key'
  | 'taso_unavailable';

export interface HandlerRequest {
  method: string;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

export interface HandlerResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const isUuid = (v: unknown): v is string => typeof v === 'string' && UUID.test(v);

export function createHandler(deps: HandlerDeps): (req: HandlerRequest) => Promise<HandlerResponse> {
  const cacheScopeFor = (clubId: string, key: string) => (deps.mock ? mockCacheScope(clubId, key) : clubId);
  return async (req) => {
    const cors = deps.corsHeaders(req.headers.get('Origin'));
    const json = (status: number, body: unknown, extra: Record<string, string> = {}): HandlerResponse => ({
      status,
      headers: { ...cors, 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify(body),
    });
    const refuse = (error: ClubSyncRefusal) => json(200, { ok: false, error });
    const fail = (status: number, error: string, extra?: Record<string, string>) => json(status, { error }, extra);

    if (req.method === 'OPTIONS') return { status: 200, headers: cors, body: 'ok' };
    if (req.method !== 'POST') return fail(405, 'method_not_allowed');

    // The daily job (pg_cron + pg_net, plan 6.1): a shared secret, no user.
    const cronHeader = req.headers.get('X-Club-Sync-Cron');
    if (cronHeader !== null) {
      if (!deps.cronSecret || !sameSecret(cronHeader, deps.cronSecret)) return fail(401, 'unauthorized');
      try {
        const store = deps.createStore();
        if (!store) {
          console.error('[club-sync] missing environment');
          return fail(500, 'server_error');
        }
        return json(200, { ok: true, ...(await runScheduled(store)) });
      } catch {
        console.error('[club-sync] scheduled run failed');
        return fail(500, 'server_error');
      }
    }

    const auth = req.headers.get('Authorization');
    if (!auth || !auth.startsWith('Bearer ')) return fail(401, 'unauthorized');
    const jwt = auth.slice('Bearer '.length);

    try {
      const store = deps.createStore();
      if (!store) {
        console.error('[club-sync] missing environment');
        return fail(500, 'server_error');
      }
      const userId = await store.getUserId(jwt);
      if (!userId) return fail(401, 'unauthorized');

      let allowed: boolean;
      try {
        allowed = await store.rateLimit(`club-sync:${userId}`, RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX_REQUESTS);
      } catch {
        // Fail closed: the limit keeps a client from hammering Taso with the club's key.
        console.error('[club-sync] rate limit check failed');
        return fail(503, 'server_error');
      }
      if (!allowed) return fail(429, 'rate_limited', { 'Retry-After': '60' });
      if (!(await store.hasFeature(userId, CLUB_LAYER_FEATURE))) return fail(403, 'not_enabled');

      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return fail(400, 'bad_request');
      }
      if (!isRecord(body) || typeof body.action !== 'string' || !(ACTIONS as readonly string[]).includes(body.action)) {
        return fail(400, 'bad_request');
      }
      const action = body.action as ClubSyncAction;
      const minGapMs = deps.minGapMs ?? (deps.mock ? 0 : TASO_MIN_GAP_MS);

      if (action === 'officials') {
        if (!isUuid(body.club_team_id)) return fail(400, 'bad_request');
        const team = await store.getManagedClubTeam(userId, body.club_team_id);
        if (!team) return refuse('not_found');
        if (team.paused) return refuse('paused');
        if (!isTasoId(team.tasoTeamId)) return refuse('no_taso_team');
        const key = await store.getKey(team.clubId);
        if (!key) return refuse('not_configured');
        const call = createTasoClient({ fetch: deps.fetch, apiKey: key, cacheScope: cacheScopeFor(team.clubId, key), cache: deps.cache, baseUrl: deps.baseUrl });
        try {
          const officials: TasoOfficialSuggestion[] = normalizeOfficials(await call('getTeam', { team_id: team.tasoTeamId }));
          // Names are answered, never stored or logged.
          return json(200, { ok: true, officials });
        } catch (e) {
          return tasoRefusal(e, refuse);
        }
      }

      if (!isUuid(body.club_id)) return fail(400, 'bad_request');
      const clubId = body.club_id;
      const club = await store.getManagedClub(userId, clubId);
      if (!club) return refuse('not_found');
      if (club.paused) return refuse('paused');

      if (action === 'remove_key') {
        await store.removeKey(clubId, userId);
        return json(200, { ok: true });
      }

      if (action === 'set_key') {
        const key = typeof body.key === 'string' ? body.key.trim() : '';
        if (!key || key.length > MAX_KEY_LENGTH || /\s/.test(key)) return refuse('invalid_key');
        if (!club.tasoClubId) return refuse('not_linked');
        // A fresh cache: an earlier answer (with the old key) must never vouch for this one.
        const call = createTasoClient({
          fetch: deps.fetch,
          apiKey: key,
          cacheScope: `${clubId}:validate`,
          cache: createResponseCache(deps.now, 1),
          baseUrl: deps.baseUrl,
        });
        let answered: string | null;
        try {
          answered = normalizeClubId(await call('getClub'));
        } catch (e) {
          return tasoRefusal(e, refuse);
        }
        if (answered !== club.tasoClubId) return refuse('wrong_club');
        await store.setKey(clubId, key, userId);
        return json(200, { ok: true, mock: deps.mock === true });
      }

      // sync
      if (!club.tasoClubId) return refuse('not_linked');
      const key = await store.getKey(clubId);
      if (!key) return refuse('not_configured');
      const begun = await store.beginRun(clubId, 'club_user', userId, CLUB_USER_SYNC_INTERVAL_S, deps.mock === true);
      if (!begun.ok) return refuse(begun.error);
      const paced = pacedCall(
        createTasoClient({ fetch: deps.fetch, apiKey: key, cacheScope: cacheScopeFor(clubId, key), cache: deps.cache, baseUrl: deps.baseUrl }),
        { minGapMs, now: deps.now, sleep: deps.sleep },
      );
      let result: SyncResult;
      try {
        const r = await runClubSync(paced.call, store, clubId, club.tasoClubId, deps.now());
        result = { ...r, tasoCalls: paced.count() };
      } catch {
        // Our own error: kind only, no request data.
        console.error('[club-sync] sync failed');
        result = { outcome: 'error', teams: 0, fixturesChanged: 0, playersChanged: 0, tasoCalls: paced.count(), errorKind: 'server_error' };
      }
      await store.finishRun(begun.runId, result);
      if (result.outcome !== 'ok') console.warn(`[club-sync] run ended ${result.outcome} (${result.errorKind ?? '-'})`);
      return json(200, {
        ok: result.outcome === 'ok' || result.outcome === 'partial',
        outcome: result.outcome,
        teams: result.teams,
        fixtures_changed: result.fixturesChanged,
        players_changed: result.playersChanged,
        mock: deps.mock === true,
        ...(result.outcome === 'key_rejected' ? { error: 'taso_rejected_key' } : {}),
        ...(result.outcome === 'unavailable' || result.outcome === 'error' ? { error: 'taso_unavailable' } : {}),
      });
    } catch {
      console.error('[club-sync] unexpected error');
      return fail(500, 'server_error');
    }
  };

  /** One run per club with a key, one club at a time; a club's failure never stops the others. */
  async function runScheduled(store: ClubSyncStore): Promise<{ clubs: number; ran: number; skipped: number; failed: number }> {
    const minGapMs = deps.minGapMs ?? (deps.mock ? 0 : TASO_MIN_GAP_MS);
    const clubs = await store.getScheduledClubs();
    const counts = { clubs: clubs.length, ran: 0, skipped: 0, failed: 0 };
    for (const club of clubs) {
      try {
        const key = await store.getKey(club.clubId);
        if (!key) {
          counts.skipped += 1;
          continue;
        }
        const begun = await store.beginRun(club.clubId, 'schedule', null, SCHEDULED_SYNC_INTERVAL_S, deps.mock === true);
        if (!begun.ok) {
          counts.skipped += 1;
          continue;
        }
        const paced = pacedCall(
          createTasoClient({ fetch: deps.fetch, apiKey: key, cacheScope: cacheScopeFor(club.clubId, key), cache: deps.cache, baseUrl: deps.baseUrl }),
          { minGapMs, now: deps.now, sleep: deps.sleep },
        );
        let result: SyncResult;
        try {
          const r = await runClubSync(paced.call, store, club.clubId, club.tasoClubId, deps.now());
          result = { ...r, tasoCalls: paced.count() };
        } catch {
          result = { outcome: 'error', teams: 0, fixturesChanged: 0, playersChanged: 0, tasoCalls: paced.count(), errorKind: 'server_error' };
        }
        await store.finishRun(begun.runId, result);
        if (result.outcome === 'ok' || result.outcome === 'partial') counts.ran += 1;
        else counts.failed += 1;
      } catch {
        counts.failed += 1;
      }
    }
    if (counts.failed > 0) console.warn(`[club-sync] scheduled: ${counts.failed} of ${counts.clubs} clubs failed`);
    return counts;
  }

  function tasoRefusal(e: unknown, refuse: (error: ClubSyncRefusal) => HandlerResponse): HandlerResponse {
    if (e instanceof TasoError) {
      // Kind and status only - never the URL, the key or Taso's body.
      console.warn(`[club-sync] ${e.message}`);
      return refuse(e.kind === 'rejected_key' ? 'taso_rejected_key' : 'taso_unavailable');
    }
    throw e;
  }
}
