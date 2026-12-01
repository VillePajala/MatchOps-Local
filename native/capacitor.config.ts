/**
 * Capacitor config for the MatchOps native shells (groundwork).
 *
 * The shell holds no copy of the web app: it opens the deployed web app at
 * `server.url` in a WebView, so every Vercel deploy reaches the shell without
 * a new APK. `www/` is only the offline fallback Capacitor requires.
 *
 * Build-time environment (read by `npx cap sync`, baked into the APK):
 *   MATCHOPS_SHELL_URL       web app origin to open. Default production
 *                            https://app.match-ops.com. Use a staging/preview
 *                            origin for test builds. https only, origin only.
 *   VERCEL_BYPASS_SECRET     optional "Protection Bypass for Automation"
 *                            secret, so a test build can open a protected
 *                            Vercel preview. Never commit it; in CI it comes
 *                            from a GitHub Actions secret. It is readable from
 *                            the APK, so share such APKs only privately.
 *
 * The web app detects the shell via window.Capacitor and the appended
 * user-agent token (src/utils/platform.ts getNativePlatform()).
 */
import type { CapacitorConfig } from '@capacitor/cli';

const DEFAULT_URL = 'https://app.match-ops.com';

function shellOrigin(raw: string | undefined): string {
  const value = (raw ?? '').trim() || DEFAULT_URL;
  let url: URL;
  try {
    url = new URL(value);
  } catch {
    throw new Error(`MATCHOPS_SHELL_URL is not a valid URL: ${value}`);
  }
  if (url.protocol !== 'https:') {
    throw new Error(`MATCHOPS_SHELL_URL must use https: ${value}`);
  }
  // Origin only: Capacitor uses server.url as an origin rule for its bridge.
  return url.origin;
}

const origin = shellOrigin(process.env.MATCHOPS_SHELL_URL);
const bypassSecret = (process.env.VERCEL_BYPASS_SECRET ?? '').trim();

// Vercel sets a bypass cookie on this first request and redirects to the
// clean URL, so later navigations and fetches pass the protection too.
// The secret travels in this one query string (Vercel's documented method);
// debug/test builds only - see the workflow for how the APK is protected.
const startPath = bypassSecret
  ? `/?x-vercel-protection-bypass=${encodeURIComponent(bypassSecret)}&x-vercel-set-bypass-cookie=true`
  : undefined;

const config: CapacitorConfig = {
  appId: 'com.matchops.local',
  appName: 'MatchOps',
  webDir: 'www',
  server: {
    url: origin,
    ...(startPath ? { appStartPath: startPath } : {}),
    cleartext: false,
    errorPath: 'offline.html',
  },
  android: {
    appendUserAgent: 'MatchOpsShell/android',
    allowMixedContent: false,
  },
  ios: {
    appendUserAgent: 'MatchOpsShell/ios',
    // The web app handles safe areas itself (env(safe-area-inset-*), the
    // iPhone readiness fixes); let it draw edge to edge as in the PWA.
    contentInset: 'never',
  },
};

export default config;
