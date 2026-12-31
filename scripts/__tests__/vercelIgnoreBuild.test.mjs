/**
 * @critical - this list decides which pushes deploy. Too loose and a real app
 * change never reaches users; too tight and every docs edit prompts every
 * coach to update again.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isAppPath, appFiles, branchFiles, resolveRange } from '../vercel-ignore-build.mjs';

describe('isAppPath', () => {
  it.each([
    'src/components/HomeDashboard.tsx',
    'src/app/page.tsx',
    'public/sw.js',
    'public/locales/fi/common.json',
    'package.json',
    'package-lock.json',
    'next.config.ts',
    'vercel.json',
    'tsconfig.json',
    'scripts/generate-manifest.mjs',
    'scripts/generate-changelog.mjs',
    'sentry.server.config.ts',
    '.env.development',
    'tailwind.config.js',
  ])('%s changes the app', (file) => {
    expect(isAppPath(file)).toBe(true);
  });

  it.each([
    'docs/03-active-plans/UNIFIED-ROADMAP.md',
    'README.md',
    'CLAUDE.md',
    'AGENTS.md',
    '.github/workflows/ci.yml',
    '.claude/settings.json',
    'scripts/promo-video/scenes/hero.mjs',
    'scripts/promo-video/assets/Rajdhani-Bold.ttf',
    'scripts/__tests__/vercelIgnoreBuild.test.mjs',
    'scripts/vercel-ignore-build.mjs',
    'scripts/check-rule-links.mjs',
    'src/components/__tests__/ServiceWorkerRegistration.test.tsx',
    'src/utils/homeSummary.test.ts',
    'tests/e2e/onboarding.spec.ts',
    'tests/fixtures/games.ts',
    '__mocks__/fileMock.js',
    'supabase/migrations/052_user_settings_known_venues.sql',
    'supabase/functions/delete-account/index.ts',
    'site/components/Hero.tsx',
    'native/capacitor.config.ts',
    'native/package.json',
    'native/android/app/build.gradle',
    'native/ios/App/App/AppDelegate.swift',
    'infra/support-inbox/intake/src/worker.mjs',
    'infra/support-inbox/triage/package.json',
    'jest.config.js',
    'jest.config.leaks.js',
    'eslint.config.mjs',
    'eslint/rules/no-foo.js',
    'playwright.config.ts',
    'src/setupTests.mjs',
    'LICENSE',
    '.gitignore',
    'deno.lock',
    'temp/notes.txt',
    'release-notes.json',
  ])('%s does not change the app', (file) => {
    expect(isAppPath(file)).toBe(false);
  });

  /** A test-looking name outside a test folder is still app code. */
  it('does not confuse a component named after tests with a test', () => {
    expect(isAppPath('src/components/TestResultsPanel.tsx')).toBe(true);
    expect(isAppPath('src/utils/contest.ts')).toBe(true);
  });
});

describe('appFiles', () => {
  it('is empty for a docs-and-tooling push', () => {
    expect(appFiles(['docs/a.md', 'scripts/promo-video/run.sh', '.github/workflows/ci.yml'])).toEqual([]);
  });

  it('keeps only the files that deploy', () => {
    expect(appFiles(['docs/a.md', 'src/app/page.tsx', 'release-notes.json'])).toEqual(['src/app/page.tsx']);
  });
});

describe('resolveRange', () => {
  it('uses explicit arguments first', () => {
    expect(resolveRange(['abc', 'def'], { VERCEL_GIT_PREVIOUS_SHA: 'zzz' })).toEqual({ base: 'abc', head: 'def' });
  });

  it('falls back to the parent commit when the last deploy is not in the clone', () => {
    expect(resolveRange([], { VERCEL_GIT_PREVIOUS_SHA: 'not-a-commit-in-this-repo' })).toEqual({ base: 'HEAD^', head: 'HEAD' });
    expect(resolveRange([], {})).toEqual({ base: 'HEAD^', head: 'HEAD' });
  });
});

/** @edge-case - a skipped first preview leaves the owner nothing to test */
describe('branchFiles', () => {
  const start = process.cwd();
  let repo;
  const git = (...args) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', '-c', 'commit.gpgsign=false', ...args], { cwd: repo, stdio: 'pipe' });
  const commit = (file, message) => {
    writeFileSync(join(repo, file), message);
    git('add', file);
    git('commit', '-m', message);
  };

  beforeEach(() => {
    repo = mkdtempSync(join(tmpdir(), 'ignore-build-'));
    git('init', '-b', 'master');
    commit('old.ts', 'old app change');
    git('commit', '--allow-empty', '-m', 'Merge pull request #1 from x/y');
    git('checkout', '-b', 'fix');
    commit('app.ts', 'app change');
    process.chdir(repo);
  });

  afterEach(() => {
    process.chdir(start);
    rmSync(repo, { recursive: true, force: true });
  });

  it('sees the app change under a merge that only brought in master', () => {
    git('checkout', 'master');
    commit('site.md', 'site text');
    git('checkout', 'fix');
    git('merge', '--no-edit', 'master');
    expect(branchFiles()).toEqual(['app.ts']);
  });

  it('cannot tell (so it builds) when the branch holds nothing but merges', () => {
    git('commit', '--allow-empty', '-m', 'Merge pull request #2 from x/y');
    expect(branchFiles()).toBeNull();
  });

  it('sees the app change under a later docs commit, and nothing older than the branch', () => {
    commit('notes.md', 'docs');
    expect(branchFiles().sort()).toEqual(['app.ts', 'notes.md']);
  });
});
