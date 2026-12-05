# 15. Build & Deploy — Build Pipeline, Vercel, Environment Variables, CSP

> **Audience**: AI agent building the new app
> **Purpose**: How to configure the build pipeline and deploy to Vercel

---

## 1. Build Pipeline

### package.json Scripts

```json
{
  "scripts": {
    "dev": "next dev",
    "build": "node scripts/generate-changelog.mjs && node scripts/generate-manifest.mjs && next build",
    "start": "next start",
    "lint": "eslint .",
    "test": "jest",
    "generate:i18n-types": "ts-node scripts/generate-i18n-types.ts"
  }
}
```

**Key**: The `build` script runs changelog and manifest generation BEFORE `next build`. This ensures the PWA manifest and release notes are current. The `lint` script uses `eslint .` directly (not `next lint`) because the project uses ESLint flat config.

### Build Order

```
1. generate-changelog.mjs → public/release-notes.json (for in-app changelog)
2. generate-manifest.mjs  → public/manifest.json + public/sw.js (cache name)
3. next build             → .next/ output (pages, chunks, static assets)
4. Sentry source maps     → uploaded to Sentry (via @sentry/nextjs plugin)
```

---

## 2. Next.js Configuration

```typescript
// next.config.ts

import type { NextConfig } from 'next';
import { withSentryConfig } from '@sentry/nextjs';

const securityHeaders = [
  {
    key: 'Content-Security-Policy',
    value: [
      "default-src 'self'",
      "script-src 'self' 'unsafe-inline' 'unsafe-eval'",  // Required by Next.js
      "style-src 'self' 'unsafe-inline'",
      "connect-src 'self' https://*.supabase.co https://*.ingest.sentry.io https://*.sentry.io",
      "worker-src 'self'",           // Service worker
      "object-src 'none'",           // Block plugins
      "frame-ancestors 'none'",      // Prevent iframe embedding
      "form-action 'self'",          // Restrict form submissions
      "base-uri 'self'",
      "upgrade-insecure-requests",   // Force HTTPS for all resources
    ].join('; '),
  },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'Referrer-Policy', value: 'strict-origin-when-cross-origin' },
  { key: 'X-DNS-Prefetch-Control', value: 'on' },
  { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=()' },
  {
    key: 'Report-To',
    value: JSON.stringify({
      group: 'csp-endpoint',
      max_age: 10886400,
      endpoints: [{ url: '/api/csp-report' }],
    }),
  },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'Cross-Origin-Resource-Policy', value: 'same-origin' },
  { key: 'Strict-Transport-Security', value: 'max-age=31536000; includeSubDomains' },
];

const nextConfig: NextConfig = {
  reactStrictMode: true,

  // Security headers
  async headers() {
    return [
      {
        source: '/:path*',
        headers: securityHeaders,
      },
    ];
  },
};

// Sentry configuration
const sentryWebpackPluginOptions = {
  silent: true,
  dryRun: process.env.NODE_ENV !== 'production',
  org: process.env.SENTRY_ORG,
  project: process.env.SENTRY_PROJECT,
  authToken: process.env.SENTRY_AUTH_TOKEN,
};

const shouldUseSentry =
  process.env.NEXT_PUBLIC_SENTRY_DSN &&
  (process.env.NODE_ENV === 'production' || process.env.NEXT_PUBLIC_SENTRY_FORCE_ENABLE === 'true');

// Async export — supports lazy-loaded bundle analyzer and conditional Sentry
export default async function buildConfig(): Promise<NextConfig> {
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
```

---

## 3. Environment Variables

### `.env.example`

```bash
# === Required for Cloud Mode ===
NEXT_PUBLIC_SUPABASE_URL=https://your-project.supabase.co
NEXT_PUBLIC_SUPABASE_ANON_KEY=your-anon-key

# === Error Monitoring ===
NEXT_PUBLIC_SENTRY_DSN=https://xxx@xxx.ingest.sentry.io/xxx
SENTRY_AUTH_TOKEN=sntrys_xxx              # Server-side only
SENTRY_ORG=your-org
SENTRY_PROJECT=your-project

# === Optional ===
NEXT_PUBLIC_SENTRY_FORCE_ENABLE=false     # Force Sentry in dev
ANALYZE=false                              # Bundle analysis
```

### Security Rules

| Pattern | Rule |
|---------|------|
| `NEXT_PUBLIC_*` | Visible to client. NEVER put secrets here. |
| No `NEXT_PUBLIC_` prefix | Server-side only. Safe for secrets. |
| `SENTRY_AUTH_TOKEN` | Server-side. Used for source map upload. |
| `SUPABASE_SERVICE_ROLE_KEY` | NEVER `NEXT_PUBLIC_`. Only in Edge Functions. |

### Per-Environment Configuration

```
Vercel Project Settings:
├── Preview    → Staging Supabase URL + key
├── Production → Production Supabase URL + key
└── Development → .env.local (git-ignored)
```

---

## 4. Vercel Deployment

### Project Setup

```bash
# Install Vercel CLI
npm i -g vercel

# Link project
vercel link

# Deploy to preview
vercel

# Deploy to production
vercel --prod
```

### Vercel Configuration

In Vercel Dashboard → Project Settings:

- **Framework Preset**: Next.js (auto-detected)
- **Build Command**: `npm run build` (uses the custom script with manifest generation)
- **Output Directory**: `.next` (default)
- **Node.js Version**: 20.x
- **Environment Variables**: Set per environment (preview, production)

### Branch Strategy

```
main/master → Production deployment
feature/*   → Preview deployment (auto)
```

---

## 5. Build Verification Checklist

Before deploying to production:

```bash
# 1. Lint passes
npm run lint

# 2. Tests pass
npm test

# 3. Build succeeds (catches ESLint errors, type errors, unused imports)
npm run build

# 4. No console errors in browser
npm start  # Then check browser console

# 5. PWA works
# - Install from browser
# - Works offline (disable network in DevTools)
# - Update notification shows after redeploy
```

### Common Build Failures

| Error | Fix |
|-------|-----|
| `@typescript-eslint/no-require-imports` | Use `import` not `require()` |
| `@typescript-eslint/no-explicit-any` | Use `unknown` + type assertions |
| `@typescript-eslint/no-unused-vars` | Prefix with `_` or remove |
| Hydration mismatch | Ensure `'use client'` on components using browser APIs |
| Module not found | Check path aliases in `tsconfig.json` |

---

## 6. Bundle Analysis

```bash
ANALYZE=true npm run build
```

Generates bundle visualization. Key things to check:
- Supabase SDK not in local-mode bundle (dynamic import)
- No duplicate dependencies
- Heavy libraries lazy-loaded (xlsx, etc.)

---

## 7. CI/CD Pipeline (GitHub Actions + Vercel)

### Architecture Overview

```
Developer pushes code
    │
    ▼
GitHub Actions (parallel checks)           Vercel (automatic)
├── ci.yml ─────────────────────┐          ├── Preview deploy (PRs)
│   ├── Lint                    │          └── Production deploy (master)
│   ├── Type Check              │
│   ├── Full Test Suite         │
│   ├── Production Build        │
│   └── Security Scan           │
│       └── all-checks gate ────┤
│                               │
├── test-guards.yml ────────────┤
│   ├── Critical integration    │
│   ├── Component smoke tests   │
│   ├── Performance tests       │
│   ├── Accessibility tests     │
│   └── Build + lint verify     │
│                               │
├── claude-code-review.yml ─────┤     (AI code review on PRs)
│                               │
├── full-test-suite.yml ────────┤     (master push only: integration + perf + a11y)
│                               │
└── update-test-badge.yml ──────┘     (master push only: auto-update README badge)

ALL checks must pass before merge.
Vercel auto-deploys on merge to master (production) and on PR push (preview). A push that changes nothing in the app (docs, CI, tests, tooling) is skipped by the ignore step in `vercel.json` (`scripts/vercel-ignore-build.mjs`), so it produces no new service worker and no update prompt; see `docs/04-features/pwa-updates.md`.
```

### Workflow 1: CI — The Main Gate (`ci.yml`)

Runs on every push to master and every PR. All jobs run in parallel for speed. A summary job (`all-checks`) gates merge by requiring all jobs to pass.

```yaml
name: CI

on:
  push:
    branches: [master]
  pull_request:
    branches: ['**']

jobs:
  lint:
    name: Lint
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: 'npm'
      - run: npm ci
      - run: npm run lint

  type-check:
    name: Type Check
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: 'npm'
      - run: npm ci
      - run: npx tsc --noEmit

  test:
    name: Test
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: 'npm'
      - run: npm ci
      - name: Run all tests
        run: CI=true npx jest --ci --maxWorkers=2 --testTimeout=30000
      - name: Upload coverage
        uses: codecov/codecov-action@v3
        if: always()
        with:
          fail_ci_if_error: false

  build:
    name: Build
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: 'npm'
      - run: npm ci
      - run: npm run build
      - name: Check build output
        run: |
          if [ -d ".next" ]; then
            echo "Build successful"
            du -sh .next/
          else
            echo "Build failed - no .next directory found"
            exit 1
          fi

  security-scan:
    name: Security Scan
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with:
          node-version: 20
          cache: 'npm'
      - run: npm ci
      - name: Run security audit
        run: npm audit --audit-level=moderate
        continue-on-error: true
      - name: Check for outdated packages
        run: npx npm-check-updates --errorLevel 2 || true

  # Summary job — requires ALL above to pass
  all-checks:
    name: All CI Checks Passed
    runs-on: ubuntu-latest
    needs: [lint, type-check, test, build, security-scan]
    if: always()
    steps:
      - name: Verify all checks passed
        if: contains(needs.*.result, 'failure') || contains(needs.*.result, 'cancelled')
        run: exit 1
      - name: Success
        run: echo "All CI checks passed"
```

**Key design decisions**:
- **Parallel jobs**: Lint, type-check, test, build, security-scan all run simultaneously
- **Summary gate**: `all-checks` job uses `needs: [...]` + `if: always()` to aggregate results — this is the single required status check in branch protection
- **`--maxWorkers=2`**: CI runners have limited CPU — too many workers causes OOM kills
- **`--testTimeout=30000`**: IndexedDB operations can be slow in CI
- **Security scan is `continue-on-error: true`**: Informational — don't block PRs on advisory warnings

### Workflow 2: Critical Path Guards (`test-guards.yml`)

Runs targeted test suites that are faster than the full suite. Comments on PR failures.

```yaml
name: Critical Path Guards
on:
  push:
    branches: [master, main, develop, feature/*]
  pull_request:
    branches: ['**']

jobs:
  critical-tests:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20', cache: 'npm' }
      - run: npm ci
      - run: npm run type-check
      - run: npm run test:critical       # Core user workflow tests
      - run: npm run test:smoke          # Component smoke tests
      - run: npm run test:performance    # Performance regression tests
      - run: npm run test:a11y           # Accessibility tests

      # Full coverage only on [full-test] commit tag or manual trigger
      - name: Full coverage (optional)
        if: contains(github.event.head_commit.message, '[full-test]') || github.event_name == 'workflow_dispatch'
        run: npm run test:ci

      # Comment on PR if tests fail
      - name: Comment on failure
        if: failure()
        uses: actions/github-script@v7
        with:
          script: |
            if (context.eventName === 'pull_request') {
              github.rest.issues.createComment({
                issue_number: context.issue.number,
                owner: context.repo.owner,
                repo: context.repo.repo,
                body: `CRITICAL TESTS FAILED — Core functionality may be broken!\n\nPlease review and fix before merging.`
              });
            }

  build-verification:
    runs-on: ubuntu-latest
    timeout-minutes: 10
    needs: critical-tests
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20', cache: 'npm' }
      - run: npm ci
      - run: npm run build
      - run: npm run lint

  # E2E tests — only when [e2e] tag in commit message
  e2e-tests:
    runs-on: ubuntu-latest
    timeout-minutes: 15
    needs: critical-tests
    if: github.event_name == 'pull_request' && contains(github.event.head_commit.message, '[e2e]')
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: '20', cache: 'npm' }
      - run: npm ci
      - run: npx playwright install --with-deps
      - run: npm run e2e
      - uses: actions/upload-artifact@v4
        if: always()
        with:
          name: e2e-report
          path: playwright-report/
          retention-days: 7
```

**Key patterns**:
- **Tiered test strategy**: Critical tests run fast on every PR; full suite is opt-in via `[full-test]` commit tag
- **E2E is opt-in**: Playwright tests only run when `[e2e]` appears in the commit message (expensive, not needed for every PR)
- **Staging scenario suite (not in CI)**: `npm run e2e:scenarios:staging` runs the multi-user club / training scenarios (`tests/e2e/scenarios/`, config `playwright.staging.config.ts`) against STAGING only - it refuses any other Supabase project or a production URL. It needs the Supabase CLI token (`~/.supabase/access-token` or `SUPABASE_ACCESS_TOKEN`), starts `next dev` on port 3007 (inside the Edge Functions' CORS allowlist) (or uses `E2E_BASE_URL`, a Vercel preview), creates throwaway `e2e-` accounts and clubs and removes them at the end (`npm run e2e:scenarios:cleanup` after an interrupted run). Run it on demand before merging a PR that touches club / training migrations, RPCs, RLS or sync, after `scripts/supabase-staging-smoke.sh` is green. Scenario list and what stays manual: club-layer-plan.md section 13, training-planner-plan.md section 12.
- **PR failure comments**: Automatically notifies PR author when critical tests fail
- **Test scripts mapping**: Define `test:critical`, `test:smoke`, `test:performance`, `test:a11y` in `package.json` using Jest path patterns

### Workflow 3: Full Test Suite (`full-test-suite.yml`)

Runs comprehensive tests only on master pushes (not PRs). Covers tests too slow for PR feedback loops.

```yaml
name: Full Test Suite
on:
  push:
    branches: [master]
    paths: ['src/**', 'tests/**', 'package.json', 'package-lock.json']
  workflow_dispatch:

jobs:
  integration-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: 'npm' }
      - run: npm ci
      - run: npm run test:integration
        timeout-minutes: 10

  performance-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: 'npm' }
      - run: npm ci
      - run: npm run test:performance
        timeout-minutes: 5

  accessibility-tests:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: 'npm' }
      - run: npm ci
      - run: npm run test:a11y
        timeout-minutes: 5
```

### Workflow 4: AI Code Review (`claude-code-review.yml`)

Automatic AI code review on every PR using Claude Code Action.

```yaml
name: Claude Code Review
on:
  pull_request:
    types: [opened, synchronize]

jobs:
  claude-review:
    runs-on: ubuntu-latest
    permissions:
      contents: read
      pull-requests: read
      issues: read
      id-token: write
    steps:
      - uses: actions/checkout@v4
        with:
          fetch-depth: 1
      - uses: anthropics/claude-code-action@v1
        with:
          claude_code_oauth_token: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}
          prompt: |
            Review this PR for: code quality, potential bugs, performance,
            security concerns, and test coverage.
            Use the repository's CLAUDE.md for style and convention guidance.
            Use `gh pr comment` to leave your review.
          claude_args: '--allowed-tools "Bash(gh pr comment:*),Bash(gh pr diff:*),Bash(gh pr view:*)"'
```

**Setup**: Requires `CLAUDE_CODE_OAUTH_TOKEN` secret. See [Claude Code Action docs](https://github.com/anthropics/claude-code-action) for authentication setup.

### Workflow 5: Test Badge Auto-Update (`update-test-badge.yml`)

Keeps the README test count badge current. Runs after master pushes that touch source/test files.

```yaml
name: Update Test Badge
on:
  push:
    branches: [master]
    paths: ['src/**', 'tests/**', '*.config.*', 'package.json']

jobs:
  update-badge:
    runs-on: ubuntu-latest
    steps:
      - uses: actions/checkout@v4
        with:
          token: ${{ secrets.GITHUB_TOKEN }}
      - uses: actions/setup-node@v4
        with: { node-version: 20, cache: 'npm' }
      - run: npm ci
      - name: Run tests and extract count
        id: test-count
        run: |
          TEST_OUTPUT=$(CI=true npx jest --ci --maxWorkers=2 --testTimeout=10000 2>&1) || true
          PASSING=$(echo "$TEST_OUTPUT" | grep -oP 'Tests:\s+(\d+ failed, )?\K\d+(?= passed)' | tail -1)
          echo "passing=$PASSING" >> $GITHUB_OUTPUT
      - name: Update README badge
        run: |
          PASSING=${{ steps.test-count.outputs.passing }}
          BADGE_COUNT=$(( (PASSING / 5) * 5 ))
          sed -i "s/tests-[0-9]*+-/tests-${BADGE_COUNT}+-/" README.md
      - name: Commit changes
        run: |
          git config --local user.email "github-actions[bot]@users.noreply.github.com"
          git config --local user.name "github-actions[bot]"
          git diff --quiet README.md || (git add README.md && git commit -m "chore: update test count badge [skip ci]" && git push || true)
```

**Key**: Uses `[skip ci]` in the commit message to prevent infinite CI loops when the badge commit triggers another push.

### Vercel Automatic Deployment

Vercel handles deployment automatically — no GitHub Actions workflow needed for deploys.

```
Git Push
    │
    ├── Push to PR branch  → Vercel Preview Deployment (unique URL per commit)
    │                         └── URL posted as PR comment automatically
    │
    └── Merge to master    → Vercel Production Deployment
                              └── Deployed to production domain
```

**How it works**:
1. Connect your GitHub repo to Vercel (one-time setup via Vercel dashboard)
2. Vercel automatically builds and deploys on every push
3. Preview deployments for PRs, production deployments for master
4. Build command: `npm run build` (includes manifest + changelog generation)
5. Environment variables set per environment in Vercel dashboard (Preview, Production)

**No GitHub Actions workflow needed** — Vercel's GitHub integration handles this natively. This is separate from (and parallel to) CI checks.

### Recommended package.json Test Scripts

```json
{
  "scripts": {
    "test": "jest",
    "test:unit": "jest --ci --maxWorkers=1 --testTimeout=8000 src/",
    "test:critical": "jest --ci --testPathPatterns='critical|integration' --maxWorkers=2",
    "test:smoke": "jest --ci --testPathPatterns='smoke' --maxWorkers=2",
    "test:performance": "jest --ci --testPathPatterns='performance' --maxWorkers=1",
    "test:a11y": "jest --ci --testPathPatterns='a11y|accessibility' --maxWorkers=1",
    "test:integration": "jest --ci --testPathPatterns='integration' --maxWorkers=2",
    "test:ci": "jest --ci --maxWorkers=2 --testTimeout=30000",
    "type-check": "tsc --noEmit"
  }
}
```

**Key**: Jest 30 uses `--testPathPatterns` (plural). The singular `--testPathPattern` silently does nothing.

### Branch Protection Setup

In GitHub repo settings → Branches → Branch protection rules for `master`:

- **Require status checks to pass**: Enable
  - Required checks: `All CI Checks Passed` (the summary gate from ci.yml)
- **Require branches to be up to date**: Enable
- **Require pull request reviews**: Enable (at least 1 approval)
- **Do not allow bypassing**: Enable for safety

---

## 8. Native Shells (Capacitor, groundwork)

**Status (2026-12-01):** groundwork only. The Play Store app is still the TWA (built outside this repo), and there is no Apple developer account. Nothing here changes the web app or the TWA.

### What it is

`native/` is a separate Capacitor 8 project with its own `package.json` (exact versions) and committed `android/` and `ios/` platforms. The web app's dependencies, `npm run build` and Vercel never touch it: `tsconfig.json`, ESLint and Jest exclude `native/`, and `scripts/vercel-ignore-build.mjs` treats `native/**` as non-app, so a native-only change does not deploy.

The shell holds **no copy of the web app**. It opens the deployed web app at `server.url` in a WebView, so every Vercel deploy reaches the shell without a new APK. `native/www/` is only Capacitor's required local folder (`offline.html` is shown when the first load fails).

| Setting | Value |
|---|---|
| App id / name | `com.matchops.local` / MatchOps (same id as the Play TWA, so a future Play build can replace it) |
| Debug builds | `com.matchops.local.debug` / "MatchOps Test" - installs **next to** the Play app (the same id with a different signing key would refuse to install) |
| URL | `MATCHOPS_SHELL_URL` at build time (`npx cap sync`), default `https://app.match-ops.com`; https, origin only |
| Preview bypass | optional `VERCEL_BYPASS_SECRET` at build time (see below) |
| Detection | user agent ends with `MatchOpsShell/android` or `MatchOpsShell/ios`, and the shell injects `window.Capacitor` |
| Icons / splash | `native/assets/` (from `public/icons/`), generated with `npm run assets` in `native/` |

In the web app, `getNativePlatform()` / `isNativeShell()` in `src/utils/platform.ts` read those globals (Capacitor is never imported into the web bundle). `isPlayStoreContext()` is true for the TWA **and** for the Android shell, so the shell is cloud-only like the Play app (`isCloudRequiredForNewUsers`, `getBackendMode`, `canSwitchToLocalMode`, `disableCloudMode`). The iOS shell is not a Play context; decide its cloud rule before an App Store build.

### Building a test APK (GitHub Actions)

1. GitHub → Actions → **Native Android test APK** → **Run workflow** (`.github/workflows/native-android-debug.yml`, manual only).
2. `target_url`: `https://app.match-ops.com` (production data) or a Vercel preview origin such as `https://match-ops-local-git-<branch>-ville-pajalas-projects.vercel.app` (previews use the **staging** Supabase). Tick `protected_preview` for a preview.
3. When the run is green, open it and download the artifact `matchops-test-<host>-run<N>` (a zip with the `.apk`; kept 14 days). For a protected preview the artifact instead holds `…-encrypted.zip` (AES-256, password = the `NATIVE_APK_ZIP_PASSWORD` secret; kept 3 days), because the repository is public and anyone signed in to GitHub can download artifacts. Debug signing only: no keystore, no Play upload.

Local build (needs Node 22, JDK 21 and the Android SDK): `cd native && npm ci && MATCHOPS_SHELL_URL=<origin> npm run build:android:debug` → `native/android/app/build/outputs/apk/debug/app-debug.apk`.

### Installing it on an Android phone

1. Download the artifact zip on the phone (or move it there), unzip it, tap the `.apk`. An `-encrypted.zip` needs an unzip app that supports AES passwords (for example ZArchiver on the phone, or 7-Zip on a computer before moving the `.apk` over).
2. Android asks to allow installs from that app: **Settings → Apps → Special app access → Install unknown apps →** the browser or Files app → **Allow**. (Wording varies by phone maker.)
3. If Play Protect warns about an unknown developer, choose **Install anyway**. The app appears as **MatchOps Test** beside the Play app.
4. Every workflow run signs with a new debug key, so **uninstall MatchOps Test before installing a newer APK** (Android refuses the update otherwise). Its local data goes with it; cloud data stays in the account.

### Opening a protected Vercel preview

Previews are behind Vercel Deployment Protection. The shell passes it with Vercel's **Protection Bypass for Automation**: the first load opens `/?x-vercel-protection-bypass=<secret>&x-vercel-set-bypass-cookie=true`; Vercel sets a bypass cookie and redirects, so later requests pass too.

One-time setup by the owner (never commit the secret):

1. Vercel → project `match-ops-local` → **Settings → Deployment Protection → Protection Bypass for Automation** → **Add Secret** (let Vercel generate it), copy it.
2. GitHub → repo **Settings → Secrets and variables → Actions → New repository secret**: name `VERCEL_AUTOMATION_BYPASS_SECRET`, value the secret.
3. Add a second repository secret `NATIVE_APK_ZIP_PASSWORD`: a long password of your choice (keep it in your password manager; you type it when unzipping on the phone).
4. Run the workflow with `protected_preview` ticked. Without either secret the run stops early with an error.

The bypass secret is baked into that APK's `capacitor.config.json` and can be read from it, so the workflow uploads such an APK only inside the encrypted zip. Never share an unzipped protected APK, and regenerate the secret in Vercel if one leaks (it opens every preview, and previews use staging data). Builds without `protected_preview` never carry it.

### iOS

`native/ios/` was generated on Linux (Swift Package Manager, no CocoaPods) but builds only on macOS with Xcode. Steps for a later macOS CI runner (`runs-on: macos-latest`): checkout → Node 22 → `cd native && npm ci && MATCHOPS_SHELL_URL=<origin> npx cap sync ios` → `xcodebuild -project ios/App/App.xcodeproj -scheme App -configuration Debug -sdk iphonesimulator build` for a simulator check. A device or TestFlight build also needs an Apple Developer account (~99 €/yr), a signing certificate and provisioning profile stored as secrets, and must clear App Review guideline 4.2 (a plain web wrapper can be rejected) - the native plugins below are the answer to that.

### What's next

- Native plugins, each behind `isNativeShell()` so the browser and the TWA keep today's behaviour: **local notifications** for planned substitutions (they fire with the phone locked, which the web cannot do on iOS), **keep-awake** during a match, **haptics** on clock alerts, **share** for reports, **filesystem** for backups and exports.
- Each needs the plugin added in `native/` and a small lazy-loaded bridge in the web app (or calls through `window.Capacitor.Plugins`); the web bundle stays free of Capacitor until then.
- A Play release needs a release keystore (or a Play App Signing upload key), `versionCode` handling and an `assetlinks.json` check; iOS needs the macOS runner and the Apple account above.

---

## Traps

1. **Build errors ≠ dev errors**: Code that works in `npm run dev` can fail in `npm run build` due to stricter ESLint, tree-shaking, and static analysis. Always test `npm run build` before deploying.

2. **Environment variables must be set in Vercel**: `.env.local` doesn't deploy. Set all required vars in Vercel project settings.

3. **Source maps should be hidden**: `hideSourceMaps: true` in Sentry config prevents exposing source code to the client. Sentry still gets them for error deobfuscation.

4. **CSP must include Supabase URL**: Without `connect-src` including the Supabase URL, all cloud requests are blocked by the browser.

5. **Manifest generation before build**: If `generate-manifest.mjs` doesn't run, the PWA manifest will be stale.
