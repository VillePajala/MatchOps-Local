/**
 * Taso read trial - the whole request logic of the taso-sync Edge Function.
 *
 * Deliberately dependency-free (no imports at all): Deno runs it through
 * index.ts, and Jest imports it directly (src/taso/__tests__), so the contract
 * tests exercise THIS code, not a copy. Everything that touches the outside
 * world (Supabase, fetch, the clock, CORS) is injected - including, in mock
 * mode, a fetch that answers from fictional fixtures (mock.ts) and never
 * reaches the network.
 *
 * What it does, for the signed-in user only (docs/10-analysis/taso-torneopal-api.md, 10.4 and 14):
 * - `status`             : whether the account has a Taso key, which Taso team is picked, mock mode.
 * - `teams`              : the club's teams (getClub) to pick from.
 * - `select_team`        : stores the picked Taso team (must be one of the club's teams).
 * - `preview`            : the picked team (getTeam: players) and its fixtures (getMatches by team).
 * - `tournaments`        : current tournaments (getCompetitions, competition_type=tournament).
 * - `tournament_preview` : one tournament's games of the picked team
 *                          (getCategories -> getMatches per category, filtered to the team).
 *
 * Rules it keeps:
 * - The club key is read server-side (Vault, via the injected store) and goes
 *   only into the Taso request URL. It is never returned, never logged, and
 *   never part of an error message or a cache key.
 * - STRICT ALLOW-LIST (section 14: the club key also returns other clubs'
 *   players, adults' contact details and children's birth years, heights and
 *   weights). The normalisers read only the Taso fields named in
 *   TASO_ALLOWED_FIELDS and build new objects from them; nothing is spread or
 *   copied wholesale. getMatch (lineups, goals, events) and getGroup
 *   (player_statistics) are never called. A test feeds responses full of the
 *   forbidden fields and checks, by recording every property read, that the
 *   normalisers never even look at them.
 * - Taso caches results for up to a minute; so does this function (per user,
 *   per call). Nothing polls: every Taso call is caused by one user request,
 *   and the user is rate limited.
 *
 * Request parameters and envelopes are those of the structure probe of
 * 2026-12-03 (section 14): getClub -> {club: {teams: [...]}}, getTeam(team_id)
 * -> {team: {players: [...]}}, getMatches(team, start_date, end_date) and
 * getMatches(competition_id, category_id) -> {matches: [...]},
 * getCompetitions(current, competition_type) -> {competitions: [...]},
 * getCategories(competition_id, extra_fields=teams) -> {categories: [{teams: [...]}]}.
 */

/* eslint-disable no-console */
// Console logging is appropriate for Edge Functions (server-side Deno runtime).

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
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 20;
/** The account_features flag (064). Underscore: the table's CHECK allows [a-z0-9_]. */
export const TASO_TRIAL_FEATURE = 'taso_trial';

/**
 * The ONLY Taso fields the normalisers read, per record type (section 12 NEED
 * + a few WANT items, section 14). Everything else Taso sends is never read.
 * Exported so the allow-list test can check every property access against it.
 */
export const TASO_ALLOWED_FIELDS = {
  /** getClub: the envelope and the club's team list. */
  club: ['club', 'teams'],
  /** getClub teams[] */
  clubTeam: ['team_id', 'team_name', 'primary_category'],
  /** teams[].primary_category */
  primaryCategory: ['category_name'],
  /** getTeam: the team record (players read separately below). */
  team: ['team', 'team_id', 'team_name', 'kit_1_primary_color', 'crest', 'players'],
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

export interface TasoPreviewPayload {
  team: TasoTeamInfo;
  players: TasoPlayerLite[];
  fixtures: TasoFixture[];
  /** The window the fixtures were asked for (YYYY-MM-DD). */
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
  /** The picked team's games in it (all its categories the team is in). */
  fixtures: TasoFixture[];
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
export function normalizeTeam(raw: unknown): { team: TasoTeamInfo; players: TasoPlayerLite[] } | null {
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
  };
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

/** Per-instance response cache, keyed WITHOUT the key (user id + method + params). */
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

export async function fetchTeams(call: TasoCall): Promise<TasoTeamSummary[]> {
  return normalizeTeams(await call('getClub'));
}

export async function fetchPreview(call: TasoCall, teamId: string, nowMs: number): Promise<TasoPreviewPayload> {
  const start = isoDay(nowMs - FIXTURES_PAST_DAYS * 86_400_000);
  const end = isoDay(nowMs + FIXTURES_FUTURE_DAYS * 86_400_000);
  const [teamRaw, matchesRaw] = await Promise.all([
    call('getTeam', { team_id: teamId }),
    // The probe's call echo names the team parameter `team` (not team_id).
    call('getMatches', { team: teamId, start_date: start, end_date: end }),
  ]);
  const team = normalizeTeam(teamRaw);
  if (!team || team.team.taso_team_id !== teamId) throw new TasoError('bad_response');
  // The listing already carries fs_* / hts_*: getMatch (lineups, goals, events of
  // both teams) is never called.
  return { team: team.team, players: team.players, fixtures: normalizeMatches(matchesRaw, teamId), range: { start, end } };
}

export async function fetchTournaments(call: TasoCall, nowMs: number): Promise<TasoTournamentSummary[]> {
  return normalizeTournaments(await call('getCompetitions', { current: '1', competition_type: 'tournament' }), isoDay(nowMs));
}

/** One tournament's games of the team; null when the tournament is not in the current list. */
export async function fetchTournamentPreview(
  call: TasoCall,
  teamId: string,
  competitionId: string,
  nowMs: number,
): Promise<TasoTournamentPayload | null> {
  // Only a tournament from the list: the function is not a general Taso proxy.
  const tournament = (await fetchTournaments(call, nowMs)).find((t) => t.competition_id === competitionId);
  if (!tournament) return null;
  const categories = teamCategoryIds(
    await call('getCategories', { competition_id: competitionId, extra_fields: 'teams' }),
    teamId,
  );
  const fixtures: TasoFixture[] = [];
  const seen = new Set<string>();
  for (const categoryId of categories) {
    const raw = await call('getMatches', { competition_id: competitionId, category_id: categoryId });
    for (const f of normalizeMatches(raw, teamId)) {
      if (seen.has(f.taso_match_id)) continue;
      seen.add(f.taso_match_id);
      fixtures.push(f);
    }
  }
  fixtures.sort((x, y) => `${x.date} ${x.time ?? ''}`.localeCompare(`${y.date} ${y.time ?? ''}`));
  return { tournament, fixtures };
}

// ---------------------------------------------------------------------------
// HTTP handler
// ---------------------------------------------------------------------------

/** Everything the handler needs from Supabase, already narrowed to intent. */
export interface TasoStore {
  /** The user id behind a JWT, or null when it is not valid. */
  getUserId(jwt: string): Promise<string | null>;
  /** true = allowed, false = limited; throws when the check itself fails. */
  rateLimit(key: string, windowMs: number, max: number): Promise<boolean>;
  hasFeature(userId: string, feature: string): Promise<boolean>;
  /** The decrypted key, or null when the account has none. */
  getKey(userId: string): Promise<string | null>;
  getSelectedTeam(userId: string): Promise<string | null>;
  setSelectedTeam(userId: string, tasoTeamId: string): Promise<void>;
}

export interface HandlerDeps {
  corsHeaders(origin: string | null): Record<string, string>;
  /** Null when the server is not configured (missing env). */
  createStore(): TasoStore | null;
  fetch: FetchLike;
  now(): number;
  cache: ResponseCache;
  baseUrl?: string;
  /**
   * Mock mode (TASO_MOCK=1, staging only): `fetch` is the fixture fetch from
   * mock.ts and never reaches Taso. Reported in `status` so the app can say so.
   */
  mock?: boolean;
}

export type TasoAction = 'status' | 'teams' | 'select_team' | 'preview' | 'tournaments' | 'tournament_preview';
const ACTIONS: readonly TasoAction[] = ['status', 'teams', 'select_team', 'preview', 'tournaments', 'tournament_preview'];

/** Client-facing error codes; the app maps them to its own texts. */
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
  | 'server_error';

/** The parts of a Request the handler reads (a Deno Request satisfies it). */
export interface HandlerRequest {
  method: string;
  headers: { get(name: string): string | null };
  json(): Promise<unknown>;
}

/** A plain response; index.ts turns it into a Response (keeps this file runtime-neutral). */
export interface HandlerResponse {
  status: number;
  headers: Record<string, string>;
  body: string;
}

export function createHandler(deps: HandlerDeps): (req: HandlerRequest) => Promise<HandlerResponse> {
  return async (req: HandlerRequest): Promise<HandlerResponse> => {
    const cors = deps.corsHeaders(req.headers.get('Origin'));
    const json = (status: number, body: unknown, extra: Record<string, string> = {}): HandlerResponse => ({
      status,
      headers: { ...cors, 'Content-Type': 'application/json', ...extra },
      body: JSON.stringify(body),
    });
    const fail = (status: number, error: TasoErrorCode, extra?: Record<string, string>) => json(status, { error }, extra);

    if (req.method === 'OPTIONS') return { status: 200, headers: cors, body: 'ok' };
    if (req.method !== 'POST') return fail(405, 'method_not_allowed');

    const auth = req.headers.get('Authorization');
    if (!auth || !auth.startsWith('Bearer ')) return fail(401, 'unauthorized');
    const jwt = auth.slice('Bearer '.length);

    try {
      const store = deps.createStore();
      if (!store) {
        console.error('[taso-sync] missing environment');
        return fail(500, 'server_error');
      }
      const userId = await store.getUserId(jwt);
      if (!userId) return fail(401, 'unauthorized');

      let allowed: boolean;
      try {
        allowed = await store.rateLimit(`taso-sync:${userId}`, RATE_LIMIT_WINDOW_MS, RATE_LIMIT_MAX_REQUESTS);
      } catch {
        // Fail closed: the limit is what keeps a client from hammering Taso with the club's key.
        console.error('[taso-sync] rate limit check failed');
        return fail(503, 'server_error');
      }
      if (!allowed) return fail(429, 'rate_limited', { 'Retry-After': '60' });

      if (!(await store.hasFeature(userId, TASO_TRIAL_FEATURE))) return fail(403, 'not_enabled');

      let body: unknown;
      try {
        body = await req.json();
      } catch {
        return fail(400, 'bad_request');
      }
      const action = isRecord(body) ? body.action : undefined;
      if (typeof action !== 'string' || !(ACTIONS as readonly string[]).includes(action)) return fail(400, 'bad_request');

      const key = await store.getKey(userId);
      const selected = key ? await store.getSelectedTeam(userId) : null;
      if (action === 'status') return json(200, { configured: !!key, taso_team_id: selected, mock: deps.mock === true });
      if (!key) return fail(404, 'not_configured');

      const call = createTasoClient({
        fetch: deps.fetch,
        apiKey: key,
        cacheScope: userId,
        cache: deps.cache,
        baseUrl: deps.baseUrl,
      });

      try {
        if (action === 'teams') return json(200, { teams: await fetchTeams(call) });

        if (action === 'select_team') {
          const teamId = isRecord(body) ? body.team_id : undefined;
          if (!isTasoId(teamId)) return fail(400, 'bad_request');
          const teams = await fetchTeams(call);
          if (!teams.some((t) => t.taso_team_id === teamId)) return fail(404, 'unknown_team');
          await store.setSelectedTeam(userId, teamId);
          return json(200, { taso_team_id: teamId });
        }

        // The rest read the picked team's data.
        if (!selected) return fail(409, 'no_team');
        if (action === 'preview') return json(200, await fetchPreview(call, selected, deps.now()));
        if (action === 'tournaments') return json(200, { tournaments: await fetchTournaments(call, deps.now()) });

        // tournament_preview
        const competitionId = isRecord(body) ? body.competition_id : undefined;
        if (!isTasoId(competitionId)) return fail(400, 'bad_request');
        const payload = await fetchTournamentPreview(call, selected, competitionId, deps.now());
        if (!payload) return fail(404, 'unknown_tournament');
        return json(200, payload);
      } catch (e) {
        if (e instanceof TasoError) {
          // Kind and status only - never the URL, the key or Taso's body.
          console.warn(`[taso-sync] ${e.message}`);
          return fail(502, e.kind === 'rejected_key' ? 'taso_rejected_key' : 'taso_unavailable');
        }
        throw e;
      }
    } catch {
      // Unexpected: log nothing that could carry request data.
      console.error('[taso-sync] unexpected error');
      return fail(500, 'server_error');
    }
  };
}
