/**
 * Staging-only helpers for the multi-user scenario suite
 * (club-layer-plan.md section 13, training-planner-plan.md section 12).
 *
 * Every helper here talks to the STAGING Supabase project and nothing else:
 * `assertStaging()` refuses to run when the app, the env file or any override
 * points anywhere else (production ref, production domains). It runs from the
 * Playwright config, from the global setup and from the cleanup script.
 *
 * Throwaway accounts: signed up through the auth API (staging auto-confirms),
 * named `e2e-<run>-<label>@example.com`. Clubs are named `e2e-<run> ...`.
 * Server-side setup and checks (club rows, flags, seeded dates, back-dated
 * rows) go through the Management API with the Supabase CLI's cached token,
 * exactly like scripts/supabase-staging-smoke.sh.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const STAGING_REF = 'uncyxrffqrloypgjalzz';
export const STAGING_URL = `https://${STAGING_REF}.supabase.co`;
/** Production: never touched. Listed only to refuse it. */
const PRODUCTION_REF = 'aybjmnxxtgspqesdiqxd';
const PRODUCTION_HOSTS = ['app.match-ops.com', 'match-ops.com', 'www.match-ops.com'];

/** Every throwaway account and club of the suite starts with this. */
export const RUN_PREFIX_ROOT = 'e2e-';

function envFile(): Record<string, string> {
  const file = path.join(process.cwd(), '.env.development');
  const out: Record<string, string> = {};
  if (!fs.existsSync(file)) return out;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = /^([A-Z0-9_]+)=(.*)$/.exec(line);
    if (m) out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

/** The app under test (local dev pointing at staging, or a staging preview). */
export function baseUrl(): string {
  return process.env.E2E_BASE_URL || `http://localhost:${process.env.E2E_PORT || '3007'}`;
}

/**
 * Throws unless everything points at staging: .env.development's Supabase URL,
 * any SUPABASE override in the environment, and the base URL (never a
 * production host; a remote base URL must be a Vercel preview).
 */
export function assertStaging(): void {
  const env = envFile();
  const problems: string[] = [];
  const url = env.NEXT_PUBLIC_SUPABASE_URL;
  if (url !== STAGING_URL) problems.push(`.env.development points at ${url ?? '(nothing)'}, not staging`);
  for (const [k, v] of Object.entries(process.env)) {
    if (v && v.includes(PRODUCTION_REF)) problems.push(`environment variable ${k} names the production project`);
  }
  if (process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NEXT_PUBLIC_SUPABASE_URL !== STAGING_URL) {
    problems.push('NEXT_PUBLIC_SUPABASE_URL is set to something other than staging');
  }
  if (process.env.SCENARIO_PROJECT_REF && process.env.SCENARIO_PROJECT_REF !== STAGING_REF) {
    problems.push('SCENARIO_PROJECT_REF is not the staging project');
  }
  const host = new URL(baseUrl()).hostname;
  if (PRODUCTION_HOSTS.includes(host)) problems.push(`base URL ${host} is production`);
  if (!['localhost', '127.0.0.1'].includes(host) && !host.endsWith('.vercel.app')) {
    problems.push(`base URL ${host} is neither local dev nor a Vercel preview`);
  }
  if (problems.length) {
    throw new Error(`Refusing to run the staging scenarios:\n - ${problems.join('\n - ')}`);
  }
}

export function anonKey(): string {
  const key = envFile().NEXT_PUBLIC_SUPABASE_ANON_KEY;
  if (!key) throw new Error('.env.development has no NEXT_PUBLIC_SUPABASE_ANON_KEY');
  return key;
}

function managementToken(): string {
  const fromEnv = process.env.SUPABASE_ACCESS_TOKEN;
  if (fromEnv) return fromEnv.trim();
  const file = path.join(os.homedir(), '.supabase', 'access-token');
  if (!fs.existsSync(file)) throw new Error('No Supabase access token (run: supabase login, or set SUPABASE_ACCESS_TOKEN)');
  return fs.readFileSync(file, 'utf8').trim();
}

/** Runs SQL on staging (Management API, one transaction). Returns the rows. */
export async function sql<T = Record<string, unknown>>(query: string): Promise<T[]> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(`https://api.supabase.com/v1/projects/${STAGING_REF}/database/query`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${managementToken()}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ query }),
    });
    const body = await res.json().catch(() => null);
    if (Array.isArray(body)) return body as T[];
    // The Management API rate-limits bursts; back off and retry a few times.
    if ((res.status === 429 || res.status >= 500) && attempt < 4) {
      await new Promise((r) => setTimeout(r, 1500 * (attempt + 1)));
      continue;
    }
    throw new Error(`SQL failed (${res.status}): ${JSON.stringify(body)}`);
  }
}

/** Quotes a value for SQL (the suite only passes its own ids and names). */
export const q = (v: string | null | undefined): string => (v == null ? 'null' : `'${String(v).replace(/'/g, "''")}'`);

export interface Account {
  label: string;
  email: string;
  password: string;
  id: string;
  jwt: string;
}

/** A new run prefix: e2e-<yyyymmddhhmm>-<random>. */
export function newRunPrefix(): string {
  const d = new Date().toISOString().replace(/[-:T]/g, '').slice(0, 12);
  return `${RUN_PREFIX_ROOT}${d}-${Math.random().toString(36).slice(2, 7)}`;
}

/** Signs up a throwaway account (staging auto-confirms) and returns its JWT. */
export async function signUp(prefix: string, label: string): Promise<Account> {
  const email = `${prefix}-${label}@example.com`.toLowerCase();
  const password = `E2e-${Math.random().toString(36).slice(2)}-${Date.now()}!`;
  let res: Response;
  for (let attempt = 0; ; attempt++) {
    res = await fetch(`${STAGING_URL}/auth/v1/signup`, {
      method: 'POST',
      headers: { apikey: anonKey(), 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password, data: { name: label } }),
    });
    // Supabase Auth rate-limits sign-ups per IP; a full run signs up ~40 accounts.
    if (res.status !== 429 || attempt >= 5) break;
    await new Promise((r) => setTimeout(r, 15_000 * (attempt + 1)));
  }
  const body = (await res.json()) as { access_token?: string; user?: { id?: string } };
  if (!body.access_token || !body.user?.id) {
    throw new Error(`Sign-up failed for ${label} (${res.status}); is auto-confirm on for staging?`);
  }
  return { label, email, password, id: body.user.id, jwt: body.access_token };
}

/** A fresh JWT for an existing account (password grant). */
export async function signIn(acc: Pick<Account, 'email' | 'password'>): Promise<string> {
  const res = await fetch(`${STAGING_URL}/auth/v1/token?grant_type=password`, {
    method: 'POST',
    headers: { apikey: anonKey(), 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: acc.email, password: acc.password }),
  });
  const body = (await res.json()) as { access_token?: string };
  if (!body.access_token) throw new Error(`Sign-in failed (${res.status})`);
  return body.access_token;
}

export interface RestAnswer<T = unknown> {
  status: number;
  body: T;
}

/** PostgREST as a user (or anon with jwt = null). */
export async function rest<T = unknown>(method: string, pathAndQuery: string, jwt: string | null, body?: unknown): Promise<RestAnswer<T>> {
  const res = await fetch(`${STAGING_URL}/rest/v1/${pathAndQuery}`, {
    method,
    headers: {
      apikey: anonKey(),
      Authorization: `Bearer ${jwt ?? anonKey()}`,
      'Content-Type': 'application/json',
      Prefer: 'return=representation',
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* plain text */
  }
  return { status: res.status, body: parsed as T };
}

export const rpc = <T = unknown>(fn: string, args: Record<string, unknown>, jwt: string | null) =>
  rest<T>('POST', `rpc/${fn}`, jwt, args);

/** Calls a staging Edge Function as a user. */
export async function edge<T = unknown>(fn: string, body: unknown, jwt: string): Promise<RestAnswer<T>> {
  const res = await fetch(`${STAGING_URL}/functions/v1/${fn}`, {
    method: 'POST',
    headers: { apikey: anonKey(), Authorization: `Bearer ${jwt}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const text = await res.text();
  let parsed: unknown = text;
  try {
    parsed = text ? JSON.parse(text) : null;
  } catch {
    /* plain text */
  }
  return { status: res.status, body: parsed as T };
}

/** Grants account flags (club_layer, training) through the service path. */
export async function grantFeatures(userId: string, features: string[]): Promise<void> {
  if (!features.length) return;
  await sql(
    `insert into public.account_features (user_id, feature, enabled) values ${features
      .map((f) => `(${q(userId)}, ${q(f)}, true)`)
      .join(', ')} on conflict (user_id, feature) do update set enabled = true`,
  );
}

/**
 * Deletes the suite's throwaway data on staging: accounts and clubs of the
 * given run prefix, or (sweep) every `e2e-` account / club older than a day.
 * Accounts go first: their rows cascade (and club-owned ones are kept by the
 * 077 trigger in club_team_kept_rows, which goes with the club).
 */
export async function cleanup(opts: { prefix?: string; sweepOlderThanHours?: number }): Promise<{ users: number; clubs: number }> {
  const conds: string[] = [];
  if (opts.prefix) {
    if (!opts.prefix.startsWith(RUN_PREFIX_ROOT)) throw new Error('cleanup: not an e2e prefix');
    conds.push(`email like ${q(`${opts.prefix}-%`)}`);
  }
  if (opts.sweepOlderThanHours !== undefined) {
    conds.push(`(email like 'e2e-%@example.com' and created_at < now() - interval '${Math.max(0, Math.floor(opts.sweepOlderThanHours))} hours')`);
  }
  if (!conds.length) throw new Error('cleanup: nothing selected');
  const users = await sql<{ id: string }>(`select id from auth.users where ${conds.join(' or ')}`);
  for (const u of users) {
    await sql(
      `delete from public.sync_tombstones where user_id = ${q(u.id)};
       delete from public.rate_limits where key like ${q(`%${u.id}`)};
       delete from auth.users where id = ${q(u.id)};`,
    );
  }
  const clubConds: string[] = [];
  if (opts.prefix) clubConds.push(`name like ${q(`${opts.prefix}%`)}`);
  if (opts.sweepOlderThanHours !== undefined) {
    clubConds.push(`(name like 'e2e-%' and created_at < now() - interval '${Math.max(0, Math.floor(opts.sweepOlderThanHours))} hours')`);
  }
  // A club team may still be referenced by a row of an account outside the
  // selection (never in this suite); unlink teams first, as the seed script does.
  const clubs = await sql<{ id: string }>(`select id from public.clubs where ${clubConds.join(' or ')}`);
  for (const c of clubs) {
    await sql(
      `update public.teams set club_team_id = null where club_team_id in (select id from public.club_teams where club_id = ${q(c.id)});
       delete from public.clubs where id = ${q(c.id)};`,
    );
  }
  return { users: users.length, clubs: clubs.length };
}
