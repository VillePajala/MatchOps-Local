/**
 * Taso read trial - the whole request logic of the taso-sync Edge Function.
 *
 * Deliberately dependency-free (no imports at all): Deno runs it through
 * index.ts, and Jest imports it directly (src/taso/__tests__), so the contract
 * tests exercise THIS code, not a copy. Everything that touches the outside
 * world (Supabase, fetch, the clock, CORS) is injected.
 *
 * What it does, for the signed-in user only (docs/10-analysis/taso-torneopal-api.md, 10.4):
 * - `status`      : whether the account has a Taso key and which Taso team is picked.
 * - `teams`       : the club's teams (id, name, category) to pick from.
 * - `select_team` : stores the picked Taso team (must be one of the club's teams).
 * - `preview`     : the picked team, its players and its fixtures, normalised.
 *
 * Rules it keeps:
 * - The club key is read server-side (Vault, via the injected store) and goes
 *   only into the Taso request URL. It is never returned, never logged, and
 *   never part of an error message or a cache key.
 * - Data minimisation: players are reduced to Taso player id, first and last
 *   name and shirt number. Birthdays, heights, weights, nationality, stats and
 *   officials are dropped before anything leaves this file.
 * - Taso caches results for up to a minute; so does this function (per user,
 *   per call). Nothing polls: every Taso call is caused by one user request,
 *   and the user is rate limited.
 *
 * ASSUMPTIONS to verify with the first real key (the public help page lists
 * the methods but no response samples): the parameter names (team_id,
 * start_date, end_date, match_id), the response envelopes ({teams: [...]},
 * {team: {...}}, {matches: [...]}, {match: {...}}) and that a club key's
 * getTeams lists the club's own teams without further filters. The parsing is
 * tolerant (missing envelope, numbers as strings) and all of it is in this
 * file, so a correction is local.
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
/** At most this many getMatch calls per preview (played games without a score in the list). */
export const MAX_MATCH_DETAIL_CALLS = 10;
export const RATE_LIMIT_WINDOW_MS = 60_000;
export const RATE_LIMIT_MAX_REQUESTS = 20;
/** The account_features flag (064). Underscore: the table's CHECK allows [a-z0-9_]. */
export const TASO_TRIAL_FEATURE = 'taso_trial';

// ---------------------------------------------------------------------------
// The normalised payload (mirrored by src/taso/types.ts; a contract test keeps
// the two in step)
// ---------------------------------------------------------------------------

export interface TasoTeamSummary {
  taso_team_id: string;
  name: string;
  category_name: string | null;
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

export interface TasoFixture {
  taso_match_id: string;
  /** YYYY-MM-DD */
  date: string;
  /** HH:MM, or null when Taso has no kick-off time yet */
  time: string | null;
  venue: string | null;
  opponent: string;
  home_or_away: 'home' | 'away';
  competition_name: string | null;
  category_name: string | null;
  group_name: string | null;
  status: TasoFixtureStatus;
  /** Final score from the team's point of view; only for played games with a score. */
  score: { ours: number; theirs: number } | null;
}

export interface TasoPreviewPayload {
  team: { taso_team_id: string; name: string };
  players: TasoPlayerLite[];
  fixtures: TasoFixture[];
  /** The window the fixtures were asked for (YYYY-MM-DD). */
  range: { start: string; end: string };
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

/** An array found either at the top level or under one of the envelope keys. */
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
// Normalisers (pure)
// ---------------------------------------------------------------------------

export function normalizeTeams(raw: unknown): TasoTeamSummary[] {
  const out: TasoTeamSummary[] = [];
  const seen = new Set<string>();
  for (const t of listFrom(raw, 'teams')) {
    const id = str(t.team_id);
    const name = str(t.team_name) ?? str(t.name);
    if (!id || !isTasoId(id) || !name || seen.has(id)) continue;
    seen.add(id);
    out.push({ taso_team_id: id, name, category_name: str(t.category_name) });
  }
  return out.sort((a, b) => a.name.localeCompare(b.name, 'fi'));
}

/**
 * The team and its players, minimised. Only the four whitelisted player fields
 * are read; everything else in Taso's player record is never copied.
 */
export function normalizeTeam(raw: unknown): { team: { taso_team_id: string; name: string }; players: TasoPlayerLite[] } | null {
  const team = objectFrom(raw, 'team');
  if (!team) return null;
  const id = str(team.team_id);
  const name = str(team.team_name) ?? str(team.name);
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
  return { team: { taso_team_id: id, name }, players };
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

/** One match from the team's point of view; null when it does not involve the team or lacks basics. */
export function normalizeMatch(m: Raw, teamId: string): TasoFixture | null {
  const id = str(m.match_id);
  const date = str(m.date);
  if (!id || !isTasoId(id) || !date || !/^\d{4}-\d{2}-\d{2}$/.test(date)) return null;
  const aId = str(m.team_A_id);
  const bId = str(m.team_B_id);
  let side: 'A' | 'B';
  if (aId === teamId) side = 'A';
  else if (bId === teamId) side = 'B';
  else return null;
  const other = side === 'A' ? 'B' : 'A';
  const opponent = str(m[`team_${other}_name`]);
  if (!opponent) return null;
  const status = STATUS[(str(m.status) ?? '').toLowerCase()] ?? 'unknown';
  const ours = int(m[`fs_${side}`]);
  const theirs = int(m[`fs_${other}`]);
  return {
    taso_match_id: id,
    date,
    time: normalizeTime(m.time),
    venue: str(m.venue_name),
    opponent,
    home_or_away: side === 'A' ? 'home' : 'away',
    competition_name: str(m.competition_name),
    category_name: str(m.category_name),
    group_name: str(m.group_name),
    status,
    score: status === 'played' && ours !== null && theirs !== null ? { ours, theirs } : null,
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
  return normalizeTeams(await call('getTeams'));
}

export async function fetchPreview(call: TasoCall, teamId: string, nowMs: number): Promise<TasoPreviewPayload> {
  const start = isoDay(nowMs - FIXTURES_PAST_DAYS * 86_400_000);
  const end = isoDay(nowMs + FIXTURES_FUTURE_DAYS * 86_400_000);
  const [teamRaw, matchesRaw] = await Promise.all([
    call('getTeam', { team_id: teamId }),
    call('getMatches', { team_id: teamId, start_date: start, end_date: end }),
  ]);
  const team = normalizeTeam(teamRaw);
  if (!team || team.team.taso_team_id !== teamId) throw new TasoError('bad_response');
  const fixtures = normalizeMatches(matchesRaw, teamId);

  // A played game whose listing carries no final score: ask getMatch, a few at most.
  const missing = fixtures.filter((f) => f.status === 'played' && !f.score).slice(0, MAX_MATCH_DETAIL_CALLS);
  for (const f of missing) {
    try {
      const detail = objectFrom(await call('getMatch', { match_id: f.taso_match_id }), 'match');
      const full = detail ? normalizeMatch(detail, teamId) : null;
      if (full?.score) f.score = full.score;
    } catch (e) {
      // A detail call failing only leaves that score out; a refused key does not.
      if (e instanceof TasoError && e.kind === 'rejected_key') throw e;
    }
  }
  return { team: team.team, players: team.players, fixtures, range: { start, end } };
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
}

export type TasoAction = 'status' | 'teams' | 'select_team' | 'preview';
const ACTIONS: readonly TasoAction[] = ['status', 'teams', 'select_team', 'preview'];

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
      if (action === 'status') return json(200, { configured: !!key, taso_team_id: selected });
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

        // preview
        if (!selected) return fail(409, 'no_team');
        return json(200, await fetchPreview(call, selected, deps.now()));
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
