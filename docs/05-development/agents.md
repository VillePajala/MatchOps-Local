# AGENTS Instructions

This repository uses Node.js 20, Next.js 16 and React 19 with TypeScript. Follow these guidelines when using Codex with this code base.

## Repository Context
- Dual-mode architecture: local (IndexedDB) + cloud (Supabase PostgreSQL). Auth via Supabase email/password. State managed through DataStore abstraction (`src/datastore/factory.ts`).
- Data scale is tiny (hundreds of records). Optimize for responsiveness and reliability, not for enterprise throughput.
- Never suggest heavy SaaS patterns (RBAC, audit logs, JWT, encryption layers). Focus on PWA resiliency, offline UX, and modal/timer correctness instead.

## Project Status (updated 2026-11-20)
- ✅ **Live on Google Play since 2026-06-09**: free, distributed as a cloud-only TWA (sign-in required); the web app keeps local and cloud modes
- ✅ **2026-11 redesign ("Syke Refined") + onboarding v3 live**: basic/full app layouts, Home tabs Pelit/Seura/Kilpailut/Tilastot
- ✅ **Refactoring done**: HomePage.tsx (~96 lines) + page.tsx (~2,270 lines) with hooks in `src/components/HomePage/hooks/`; ~7,700 tests (`npm test` is the source)
- ✅ **Codebase healthy**: Next.js 16 + React 19
- ✅ **Cloud backend complete**: Supabase (PostgreSQL, Auth, Edge Functions), PRs 1-12 merged
- ✅ **Major features**: Personnel, Game Type, Gender, Tournament Series, Cloud Sync all shipped
- **Next**: see `docs/03-active-plans/UNIFIED-ROADMAP.md`

## Allowed Scope
- ✅ **Full speed ahead**: Major features, new game modes, complex functionality all unblocked
- ✅ **Always safe**: Bug fixes, tests, documentation, instrumentation, performance investigations
- 🟡 **Consider**: GameSettingsModal refactoring (low priority, doesn't block work)

## Review Focus
- ✅ Prioritize IndexedDB integrity, PWA/service-worker flows, modal reducer adoption, and UX polish (error boundaries, offline messaging, a11y).
- ✅ Call out rendering issues, memory leaks, stale caches, or modal state races. Verify anti-flash guards stay intact.
- ⛔ Do **not** request enterprise/SaaS patterns (RBAC, audit trails, complex auth), network hardening, or encryption layers—none apply to this single-user PWA.

## Required Commands
- After modifying code, always run `npm run lint`, `npm test`, and for anything non-trivial, `npm run build` (build runs manifest + service-worker generation and catches extra ESLint issues that dev mode misses). Note: `--runInBand` is only needed for debugging test ordering issues; the default config uses `maxWorkers: '50%'` for parallel execution.
- Fix any reported issues before committing.
- If you touch translation files in `public/locales/`, run `npm run generate:i18n-types` before committing.

## Test Discipline
- Jest is configured with `detectOpenHandles` (detectLeaks is disabled due to false positives), console guards, and retry reporting. Any stray `console.warn`/`console.error` fails the suite—fix the root cause instead of muting logs.
- Annotate suites with tags from `CLAUDE.md` (`@critical`, `@integration`, `@edge-case`, `@performance`) so reviewers know the risk level.
- Tests must follow the async pattern: render → `waitFor` initial idle → interactions inside `act`/`userEvent` → `waitFor` assertions. Never rely on arbitrary delays.

## Forbidden Testing Anti-Patterns
- ❌ No `setTimeout`/fixed delays to wait for state—always `waitFor` real conditions.
- ❌ No interactions outside `act()` wrappers or without `await`.
- ❌ Never change Jest config to hide failures (`forceExit`, disabling leak detection, etc.).
- ❌ Console noise is forbidden; the global setup fails on unexpected warnings/errors.

## Build & ESLint Guardrails
- Production builds run additional checks (manifest/service worker generation + stricter ESLint). Always run `npm run build` locally before asking for a review.
- No `require()` in TypeScript/React code (use `import`/`await import`). No `any` types in production code—prefer `unknown` with a type guard.
- Unused parameters should be prefixed with `_`, and console noise must be removed (build fails on stray `console.warn`/`console.error`).

## Code Style
- Place React components inside `src/` and co-locate tests using the `.test.tsx` or `.test.ts` suffix.
- Follow the UI conventions in `docs/05-development/style-guide.md`.
- Use two space indentation and semicolons like the existing code.

## Git Rules
- Do **not** run `git add`, `git commit`, or `git push` unless the user explicitly requests it. Prepare the work, share the diff, and wait for their instruction.
- Keep diffs scoped and mention context in commit messages and PR descriptions.
- Never assume you can merge/push; always wait for explicit approval. Work locally, run the full CI commands, then report status with paths + line references.

## Pull Requests
- The PR description should summarize the changes and mention the results of `npm run lint` and `npm test`.
- Include references to relevant documentation or code lines when explaining changes.

## How development works (pipeline)

*Last updated 2026-12-28.* Three pictures of how a change gets from an idea to coaches' phones. Mint boxes are the owner's decisions; nothing passes them without the owner. The figures show who does what, what each step produces and which machine runs it. Times come from the agent run log (`~/matchops-design/workflow-metrics/runlog.jsonl`, outside the repo).

### 1. The detailed pipeline

![The detailed pipeline from an idea to production](./images/dev-pipeline-detailed.svg)

- Eight stages, in four columns: the owner, the main Claude Code session, the subagents, and what each stage leaves behind (Issue, `spec.md` + renders, review page + db, branch, PR, preview, production).
- Shape and mock run only in the feature lane. A separate logic reviewer and the Finnish chain (writer → `fi-lint.mjs` → native reader) check every mock before the owner sees it.
- **The lane rule** (a summary of "Lane weight" in `~/.claude/skills/feature/SKILL.md`). Each item gets a check lane before the build. Ask: (1) does it change what is saved, synced or deleted? (2) does it change what is counted (records, stats, reports, exports)? (3) does it change match-day taps (clock, subs, lineup) or sign-in? (4) is it a new feature, or money or legal text? Any yes, or unsure: **full lane**. All no: **light lane**. The owner can override with one word.
- Light lane: tests, screenshots of the changed screens at 360 px / 150 % and 412 px / 100 %, and the mock-vs-build diff. Full lane adds the data-impact check (read-only on prod, run by the main session with the owner's OK, before the build), a separate verifier against staging, and re-rounds that re-check only what failed or was fixed.
- Release order: the prod migration first, each with the owner's OK; then the merge (the owner-gate hook asks again); then Vercel deploys master.

### 2. The bigger loop

![The development loop: sources, plan, lanes, build and release, measure, learn](./images/dev-loop.svg)

- Work comes from the owner's ideas and phone tests, coach mail, Sentry, read-only funnel numbers from prod, multi-lens reviews and the Nightly Audit.
- It is planned in `docs/03-active-plans/UNIFIED-ROADMAP.md` and as labelled GitHub Issues, then sorted into a tweak, fix or feature lane by risk, not size.
- After the release, the onboarding milestones, the funnel re-run, Sentry and the run log (monthly workflow report) measure it.
- What was learned goes into memory files, skills, the estimate calibration, the Finnish guide and the ratchet (every bug gets a test), so the next turn starts better.

### 3. The system map

![The technical system map: laptop, hooks, GitHub, Vercel, Supabase, Play, Sentry](./images/dev-system-map.svg)

- The main session orchestrates; subagents work in their own git worktrees under `~/matchops-worktrees/`. Review pages (claude.ai artifacts + their db) are the owner's UI.
- `~/.claude/hooks/owner-gate.sh` checks every Bash and Supabase MCP call: a merge, a push to master, a force-push or anything on the prod Supabase project asks the owner in the main session and is denied to subagents.
- GitHub runs `ci.yml` (lint, types, 4 test shards, build, security, the report-only visual job), the Release Notes Guard on PRs to master, Claude Code Review, the Nightly Audit and the encrypted nightly DB backup.
- Vercel builds a preview per branch on the staging database and deploys master to production; `scripts/vercel-ignore-build.mjs` skips commits that change only docs, CI or tests. The Play app is a TWA of the production web app.

For more context on project architecture and commands see `CLAUDE.md` and `README.md`.
