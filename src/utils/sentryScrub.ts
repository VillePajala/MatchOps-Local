/**
 * Pure scrubbing helpers for the Sentry client config (kept out of
 * instrumentation-client.ts so they are unit-testable - Sentry.init runs on
 * import there).
 *
 * Two families of secrets must never reach Sentry:
 * - auth tokens/emails from the Supabase auth flow (URLs, headers), and
 * - the user's own AI provider key (Kirjuri BYOK). Fetch breadcrumbs carry no
 *   headers, but `logger.error(msg, err, extra)` ships `extra` verbatim and a
 *   provider error object can echo the request - so every string an event
 *   carries is scrubbed for key-shaped tokens.
 */

/** URL fragments that indicate auth-related data. */
export const AUTH_URL_PATTERNS = [
  '/auth/',
  '/token',
  '/callback',
  'access_token=',
  'refresh_token=',
  'type=recovery',
  'type=signup',
  'type=magiclink',
];

/**
 * Query params redacted from any URL. `user_id` (legal review P6, 2026-12):
 * PostgREST reads carry the account id as `?user_id=eq.<uuid>`, which would
 * link an error report to the account.
 */
export const SENSITIVE_QUERY_PARAMS = [
  'access_token', 'refresh_token', 'token', 'email', 'code', 'api_key', 'key', 'user_id',
];

/**
 * UUID-shaped ids anywhere in a string: the account id (auth.users) and other
 * row ids in REST paths, filters (`or=(user_id.eq.<uuid>)`) and messages.
 * A report must not carry the account's id (privacy policy, legal review P6).
 */
const UUID_PATTERN = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi;

/** Hosts of user-connected AI providers (Kirjuri). Grows with the provider field. */
export const AI_PROVIDER_HOSTS = ['api.openai.com'];

/**
 * Key-shaped tokens: OpenAI/Anthropic-style `sk-...` keys, Google `AIza...`
 * keys, and bearer tokens. Extend when the provider field grows - a provider
 * whose key matches none of these relies on nothing else.
 */
const SECRET_PATTERNS: RegExp[] = [
  /\bsk-[A-Za-z0-9_-]{8,}/g,
  /\bAIza[0-9A-Za-z_-]{20,}/g,
  /\bBearer\s+[A-Za-z0-9._-]{16,}/g,
  // Email addresses (privacy 2026-11): an account or staff email must never
  // ride along in a message, an error or a breadcrumb.
  /[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g,
  // Account and row ids (legal review P6).
  UUID_PATTERN,
];

/**
 * Quoted text in a free-form message: `"…"`, `“…”`, `„…”`. The app's own log
 * lines do not quote user content any more, but an error thrown elsewhere (a
 * library, the database) can echo a value the coach typed - a player or team
 * name - in quotes. Safety net only; call sites must not log user content.
 */
const QUOTED_TEXT_PATTERN = /"[^"\n]{1,200}"|“[^”\n]{1,200}”|„[^”“\n]{1,200}[”“]/g;

const MAX_DEPTH = 6;

/**
 * Redact sensitive query params, token-bearing hash fragments and every
 * UUID-shaped id (in the path, the query or the hash).
 */
export function scrubUrl(url: string): string {
  try {
    const parsed = new URL(url, 'https://placeholder.local');
    for (const param of SENSITIVE_QUERY_PARAMS) {
      if (parsed.searchParams.has(param)) {
        parsed.searchParams.set(param, '[REDACTED]');
      }
    }
    if (parsed.hash && AUTH_URL_PATTERNS.some((p) => parsed.hash.includes(p))) {
      parsed.hash = '#[REDACTED]';
    }
    return parsed.toString().replace('https://placeholder.local', '').replace(UUID_PATTERN, '[REDACTED]');
  } catch {
    // Not a URL: still never let an id through.
    return url.replace(UUID_PATTERN, '[REDACTED]');
  }
}

/**
 * A URL reported by the browser (CSP reports: document-uri, blocked-uri,
 * source-file). Those fields can also hold keywords such as `inline`, `eval`
 * or a bare scheme (`data`, `blob:`), which must pass through unchanged -
 * `scrubUrl` would resolve them against its placeholder base. A
 * protocol-relative `//host/...` keeps its form and only loses its ids.
 */
export function scrubReportedUrl(value: string | undefined): string | undefined {
  if (value === undefined) return undefined;
  const isAbsolute = /^[a-z][a-z0-9+.-]*:\/\//i.test(value);
  const isSameOriginPath = value.startsWith('/') && !value.startsWith('//');
  if (isAbsolute || isSameOriginPath) return scrubUrl(value);
  return value.replace(UUID_PATTERN, '[REDACTED]');
}

/** Hostname match, not substring - `api.openai.com.evil.example` must not count. */
export function isAiProviderUrl(url: string): boolean {
  try {
    const { hostname } = new URL(url);
    return AI_PROVIDER_HOSTS.some((host) => hostname === host || hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

/** Replace key-shaped tokens inside a string. */
export function scrubSecretsInString(value: string): string {
  return SECRET_PATTERNS.reduce((acc, pattern) => acc.replace(pattern, '[REDACTED]'), value);
}

/**
 * Scrub a free-form message (event message, exception value, log breadcrumb):
 * secrets and emails as in `scrubSecretsInString`, plus any quoted text, which
 * is where user content (names, notes) shows up in error messages.
 */
export function scrubMessageText(value: string): string {
  return scrubSecretsInString(value).replace(QUOTED_TEXT_PATTERN, '"[REDACTED]"');
}

/**
 * Walk any JSON-ish value and scrub every string in it. Returns a copy for
 * objects/arrays (Sentry event fields are plain data). Depth-capped so a
 * cyclic or huge `extra` cannot hang the SDK - and the cap FAILS CLOSED: a
 * subtree deeper than the cap is replaced by a placeholder, never passed
 * through unscrubbed (review #744).
 */
export function scrubSecretsDeep<T>(value: T, depth = 0): T {
  if (depth > MAX_DEPTH) {
    return (value && typeof value === 'object' ? '[TRUNCATED]' : scrubSecretsDeep(value, 0)) as T;
  }
  if (typeof value === 'string') return scrubSecretsInString(value) as T;
  if (Array.isArray(value)) return value.map((item) => scrubSecretsDeep(item, depth + 1)) as T;
  if (value && typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value as Record<string, unknown>)) {
      out[key] = scrubSecretsDeep(item, depth + 1);
    }
    return out as T;
  }
  return value;
}
