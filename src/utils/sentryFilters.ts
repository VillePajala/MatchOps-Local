/**
 * Small pure helpers for the Sentry configs (client, server, edge), kept here so
 * they can be unit-tested without initialising Sentry.
 */

/**
 * The Sentry `environment` tag.
 *
 * Every Vercel build runs with NODE_ENV=production, so tagging by NODE_ENV alone
 * made preview deployments (which use STAGING Supabase) report as `production`
 * (Sentry triage 2026-12). Vercel's own environment (`production` | `preview` |
 * `development`) is preferred; NODE_ENV is the fallback off Vercel.
 *
 * The defaults reference `process.env.NEXT_PUBLIC_VERCEL_ENV` literally so that
 * Next.js inlines it into the client bundle (next.config.ts also passes it).
 */
export function resolveSentryEnvironment(
  vercelEnv: string | undefined = process.env.NEXT_PUBLIC_VERCEL_ENV,
  nodeEnv: string | undefined = process.env.NODE_ENV,
): string {
  return vercelEnv || nodeEnv || 'development';
}

/**
 * Exception values of a service worker script that could not be fetched: a network
 * blip (iOS Safari "Script …/sw.js load failed", Chrome "Failed to fetch",
 * Firefox "NetworkError …") or the generic "Rejected". Registration is retried on
 * the next launch, so these are not actionable.
 */
const SW_LOAD_FAILURE_PATTERN = /^Rejected$|load failed|failed to fetch|networkerror/i;

/**
 * Whether a Sentry event is a service worker registration that failed only because
 * the script could not be loaded. Other registration failures (e.g. a SecurityError
 * or a script error) still report.
 */
export function isServiceWorkerLoadFailure(exceptionValue: string, extraMessage: unknown): boolean {
  return (
    typeof extraMessage === 'string' &&
    extraMessage.includes('Service Worker registration failed') &&
    SW_LOAD_FAILURE_PATTERN.test(exceptionValue)
  );
}
