import type { NextConfig } from "next";
import { readFileSync } from 'fs';
import { withSentryConfig } from '@sentry/nextjs';

/**
 * Environment variable validation
 * Runs at build time to catch misconfigurations early
 */
function validateEnvironment(): void {
  // Block NEXT_PUBLIC_INTERNAL_TESTING in production deployments
  // Internal testing mode should only be used on Play Store internal testing track,
  // never on public production releases
  const isInternalTesting = process.env.NEXT_PUBLIC_INTERNAL_TESTING === 'true';
  const branch = process.env.VERCEL_GIT_COMMIT_REF;
  const vercelEnv = process.env.VERCEL_ENV;
  const isProductionBranch = branch === 'master' || branch === 'main';
  const isVercelProduction = vercelEnv === 'production';

  if (isInternalTesting && (isProductionBranch || isVercelProduction)) {
    throw new Error(
      'NEXT_PUBLIC_INTERNAL_TESTING must not be enabled in production.\n' +
      'This flag is for Play Store internal testing track only.\n' +
      `Current: VERCEL_ENV=${vercelEnv}, branch=${branch}`
    );
  }
}

// Run validation at config load time
validateEnvironment();

/**
 * Security headers for production deployment
 * CSP is configured for a local-first PWA with:
 * - Self-hosted scripts/styles
 * - Sentry for error reporting
 * - Play Store API for license validation (future)
 *
 * SECURITY NOTE: 'unsafe-inline' and 'unsafe-eval' in script-src
 * ----------------------------------------------------------------
 * These directives weaken CSP but are currently necessary because:
 * 1. Next.js injects inline scripts for hydration and routing
 * 2. Nonce-based CSP requires dynamic rendering (server-side on each request)
 * 3. For a local-first PWA, static/client rendering is critical for:
 *    - Offline-first capability (static assets cached by service worker)
 *    - Fast initial loads without server roundtrip
 *    - Lower hosting costs (no SSR compute needed)
 *
 * Alternative Approaches Evaluated:
 *
 * 1. Hash-Based CSP: NOT FEASIBLE
 *    Next.js generates dynamic inline scripts (RSC payloads, chunk hashes)
 *    that change every build. Pre-computing hashes would require post-build
 *    processing and regeneration on every build.
 *
 * 2. Nonce-Based CSP with Middleware: NOT SUITABLE FOR THIS APP
 *    Requires dynamic rendering (server generates fresh nonce per request).
 *    This breaks PWA offline capability - pages can't load without server.
 *    See: https://nextjs.org/docs/app/building-your-application/configuring/content-security-policy
 *
 * Risk Assessment (LOW for this app):
 * - No user-generated content that could contain scripts
 * - No third-party scripts (Sentry uses connect-src, not script-src)
 * - App data is local (IndexedDB) or the user's Supabase project; the only
 *   other outbound calls are user-connected AI providers, allow-listed
 *   explicitly in connect-src when that feature ships (Kirjuri plan)
 * - Single-page PWA with minimal attack surface
 * - XSS would require attacker to modify static files on hosting server
 *
 * ACCEPTED RISK: unsafe-inline/unsafe-eval are security trade-offs accepted
 * for PWA offline capability. This is documented and intentional.
 */
const supabaseConnectSrc = process.env.NEXT_PUBLIC_SUPABASE_URL || 'https://*.supabase.co';
if (!process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.NODE_ENV === 'production') {
  // eslint-disable-next-line no-console -- Build-time warning, logger not available in next.config.ts
  console.warn('WARNING: NEXT_PUBLIC_SUPABASE_URL not set — CSP connect-src using wildcard https://*.supabase.co');
}

/**
 * CSP directives without the reporting part. A device whose coach turned
 * error reporting off (Settings -> Data) gets exactly these, so its browser
 * sends no violation reports at all (legal review P6, 2026-12). See
 * `cspReportingDirectives` and `DIAGNOSTICS_OFF_COOKIE` below.
 */
const cspDirectives = [
  "default-src 'self'",
  "script-src 'self' 'unsafe-inline' 'unsafe-eval'", // Required by Next.js - see note above
  "style-src 'self' 'unsafe-inline'", // Required for CSS-in-JS and Next.js styles
  "img-src 'self' blob:", // blob: for local photo decoding (photoImage.ts <img> fallback); still no data: URIs
  "font-src 'self'",
  // api.openai.com: the coach's OWN AI provider (Kirjuri BYOK) - called only
  // with the coach's key, only on an explicit action. Allow-listed per provider.
  //
  // www-assets.palloliitto.fi serves the two official rulebooks. The app
  // fetches them ONLY when a coach opens a specific law, and only by byte
  // range, so it pulls a few pages rather than a 3MB book. Nothing is
  // uploaded and nothing is stored on our side; this is the app acting as
  // a reader against the publisher's own public URL.
  //
  // Deliberately NOT datocms-assets.com: the game-formats PDF there is only
  // ever NAVIGATED to via a link, never fetched, so granting it connect-src
  // would widen the policy for a capability nothing uses.
  //
  // photon.komoot.io looks up match venues while the coach types a location,
  // so a real place with coordinates can be attached to the game instead of
  // a string a map has to guess at. It is OpenStreetMap search, needs no key
  // and no account, and it is queried ONLY with what the coach typed into
  // that one field - never with anything about players or matches. Chosen
  // over Google Places specifically to avoid requiring a billing account.
  // Every failure path degrades to a plain text box (see utils/venueSearch).
  `connect-src 'self' ${supabaseConnectSrc} https://*.ingest.sentry.io https://*.sentry.io https://play.googleapis.com https://api.openai.com https://www-assets.palloliitto.fi https://photon.komoot.io`,
  "worker-src 'self' blob:",  // blob: required for Supabase realtime-js heartbeat workers
  "media-src 'self' blob:", // blob: replays locally recorded voice clips (Kirjuri); audio never leaves the device
  "object-src 'none'", // Block Flash, Java applets, and other plugins
  // The how-to videos play inside the app (r33 T10, src/components/VideoPlayerSheet.tsx) in
  // YouTube's privacy-enhanced player. Only that one host may be framed: no other embeds.
  "frame-src https://www.youtube-nocookie.com",
  "frame-ancestors 'none'",
  "form-action 'self'",
  "base-uri 'self'",
  "upgrade-insecure-requests", // Force HTTPS for all resources
];

const cspReportingDirectives = [
  "report-to csp-endpoint", // Modern browsers (Chrome 70+, Firefox 65+)
  "report-uri /api/csp-report", // Legacy browsers fallback (deprecated but needed for Safari, older browsers)
];

/**
 * Set by the app (src/utils/diagnosticsPreference.ts, same name) only while
 * error reporting is off on the device. Hard-coded here because this build
 * file cannot import app modules; csp-headers.test.ts keeps the two in step.
 */
const DIAGNOSTICS_OFF_COOKIE = 'matchops_diag_off';

const securityHeaders = [
  {
    // Content Security Policy
    // Note: unsafe-inline/unsafe-eval required for Next.js + PWA offline capability
    // See security documentation above for risk assessment and alternatives evaluated
    key: 'Content-Security-Policy',
    value: [...cspDirectives, ...cspReportingDirectives].join('; '),
  },
  {
    // Prevent clickjacking
    key: 'X-Frame-Options',
    value: 'DENY',
  },
  {
    // Prevent MIME type sniffing
    key: 'X-Content-Type-Options',
    value: 'nosniff',
  },
  {
    // Control referrer information
    key: 'Referrer-Policy',
    value: 'strict-origin-when-cross-origin',
  },
  {
    // DNS prefetch control
    key: 'X-DNS-Prefetch-Control',
    value: 'on',
  },
  {
    // Permissions Policy (formerly Feature-Policy)
    // Disable features we don't need. microphone=(self): same-origin only, for
    // Kirjuri voice notes (an empty allowlist blocks getUserMedia before any
    // user prompt - Kirjuri PR 0). Embedded frames still get nothing.
    key: 'Permissions-Policy',
    value: 'camera=(), microphone=(self), geolocation=()',
  },
  {
    // Preconnect hints for Sentry error reporting
    // preconnect includes DNS + TCP + TLS handshake for faster first request
    key: 'Link',
    value: '<https://sentry.io>; rel=preconnect, <https://ingest.sentry.io>; rel=preconnect',
  },
  {
    // Report-To header for modern CSP reporting (Chrome 70+, Firefox 65+)
    // Defines the endpoint group referenced by CSP's report-to directive
    key: 'Report-To',
    value: JSON.stringify({
      group: 'csp-endpoint',
      max_age: 10886400,
      endpoints: [{ url: '/api/csp-report' }],
    }),
  },
  {
    // Cross-Origin-Opener-Policy
    // Prevents other sites from opening this app in a popup and accessing window.opener
    // 'same-origin' is the strictest setting for a standalone PWA
    key: 'Cross-Origin-Opener-Policy',
    value: 'same-origin',
  },
  {
    // Cross-Origin-Resource-Policy
    // Prevents other origins from reading this app's resources
    // 'same-origin' blocks cross-origin resource requests
    key: 'Cross-Origin-Resource-Policy',
    value: 'same-origin',
  },
  {
    // HTTP Strict Transport Security
    // Tells browsers to always use HTTPS, preventing SSL stripping attacks
    // Note: Do NOT add 'preload' unless the domain is submitted to the HSTS preload list
    key: 'Strict-Transport-Security',
    value: 'max-age=31536000; includeSubDomains',
  },
];

/** "2026-11-20 (99dfbba)": newest release-notes date + short commit SHA. */
function buildAppVersion(): string {
  let date = '';
  try {
    const notes = JSON.parse(readFileSync('./release-notes.json', 'utf8')) as {
      releases?: Array<{ date?: string }>;
    };
    date = notes.releases?.[0]?.date ?? '';
  } catch {
    // release-notes.json missing or malformed: fall back to the commit only
  }
  const sha = (process.env.VERCEL_GIT_COMMIT_SHA ?? '').slice(0, 7);
  if (date && sha) return `${date} (${sha})`;
  return date || sha || 'dev';
}

/**
 * The release this build is: the number of entries in release-notes.json
 * (oldest entry = 1). scripts/generate-changelog.mjs gives every entry the same
 * number as `seq` in public/changelog.json, so after an update the app can show
 * the notes of every release newer than the one the coach had before.
 */
function buildReleaseSeq(): string {
  try {
    const notes = JSON.parse(readFileSync('./release-notes.json', 'utf8')) as { releases?: unknown[] };
    return String(Array.isArray(notes.releases) ? notes.releases.length : 0);
  } catch {
    return '0';
  }
}

const nextConfig: NextConfig = {
  // Expose Git branch to client for preview/production indicators
  env: {
    NEXT_PUBLIC_GIT_BRANCH: process.env.VERCEL_GIT_COMMIT_REF || 'development',
    // Vercel environment (production / preview / development) for the Sentry
    // `environment` tag. Passed explicitly so it does not depend on the project's
    // "expose system environment variables" setting; empty off Vercel.
    NEXT_PUBLIC_VERCEL_ENV: process.env.NEXT_PUBLIC_VERCEL_ENV || process.env.VERCEL_ENV || '',
    // The app version shown to coaches (Settings, support email, start screen)
    // and used as the Sentry release. The web app ships on every merge, so a
    // hand-bumped package.json version never moved (it stayed 1.0.0). Derive it
    // at build time instead: the newest release-notes date plus the commit.
    NEXT_PUBLIC_APP_VERSION: buildAppVersion(),
    // Which release this build is, for the post-update notes (see buildReleaseSeq).
    NEXT_PUBLIC_RELEASE_SEQ: buildReleaseSeq(),
  },
  // No special experimental config needed - instrumentation.ts is auto-detected
  async headers() {
    return [
      // Apply security headers to all routes
      {
        source: '/:path*',
        headers: securityHeaders,
      },
      // Error reporting off on this device: the same CSP minus its reporting
      // directives (a later rule overrides the same header key).
      {
        source: '/:path*',
        has: [{ type: 'cookie', key: DIAGNOSTICS_OFF_COOKIE, value: '1' }],
        headers: [{ key: 'Content-Security-Policy', value: cspDirectives.join('; ') }],
      },
      // Cache control for specific files
      {
        source: '/sw.js',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' },
        ],
      },
      {
        source: '/manifest.json',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' },
        ],
      },
      {
        source: '/release-notes.json',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' },
        ],
      },
      {
        source: '/changelog.json',
        headers: [
          { key: 'Cache-Control', value: 'no-store, no-cache, must-revalidate, max-age=0' },
        ],
      },
      // Asset Links for TWA (Trusted Web Activity) verification
      // Google requires specific headers for Digital Asset Links
      {
        source: '/.well-known/assetlinks.json',
        headers: [
          { key: 'Content-Type', value: 'application/json' },
          // Short cache (1 hour) to ensure signing key updates propagate quickly
          // while still allowing reasonable caching for Google's verification
          { key: 'Cache-Control', value: 'public, max-age=3600, stale-while-revalidate=86400' },
          // CORS headers for Google verification
          { key: 'Access-Control-Allow-Origin', value: '*' },
        ],
      },
    ];
  },
};

// Sentry configuration options
const sentryWebpackPluginOptions = {
  // For all available options, see:
  // https://github.com/getsentry/sentry-webpack-plugin#options

  // Suppresses source map uploading logs during build
  silent: true,

  // Disable source map uploads in non-production builds
  sourcemaps: {
    disable: process.env.NODE_ENV !== 'production',
  },

  // Organization and project for source map uploads
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,

  // Authentication token for uploads
  authToken: process.env.SENTRY_AUTH_TOKEN,
};

// Only wrap with Sentry in production or when Sentry is force-enabled
const shouldUseSentry =
  process.env.NEXT_PUBLIC_SENTRY_DSN &&
  (process.env.NODE_ENV === 'production' || process.env.NEXT_PUBLIC_SENTRY_FORCE_ENABLE === 'true');

export default async function buildConfig(): Promise<NextConfig> {
  // Bundle analyzer - run with ANALYZE=true npm run build
  // Lazy-load to avoid requiring devDependencies when ANALYZE is not set
  let withBundleAnalyzer = (config: NextConfig) => config;
  if (process.env.ANALYZE === 'true') {
    const { default: bundleAnalyzer } = await import('@next/bundle-analyzer');
    withBundleAnalyzer = bundleAnalyzer({ enabled: true });
  }

  const configWithAnalyzer = withBundleAnalyzer(nextConfig);

  return shouldUseSentry
    ? withSentryConfig(configWithAnalyzer, sentryWebpackPluginOptions)
    : configWithAnalyzer;
}
