# Angle: error handling and silent failures (MatchOps)

MatchOps is a local-first PWA used on phones at the side of a pitch, often with
a bad connection. A failure the coach never sees is worse than a crash: they
believe a match was saved when it was not. Hunt for errors that are swallowed,
misreported, or leave the app in a state the coach cannot recover from.

## Scope (pick one or two areas per night and go deep)
- **Swallowed errors on write paths:** `catch` blocks that log and continue
  (or return a default) in save/delete/sync code: `src/datastore/`,
  `src/sync/`, `src/hooks/useAutoSave*`, `src/utils/storage.ts`,
  `src/utils/fullBackup.ts`. The question: does the user, or a retry, ever
  learn that the write failed?
- **Promises nobody awaits or catches:** fire-and-forget calls without
  `.catch()` in hooks and contexts (`src/hooks/`, `src/contexts/`,
  `src/app/page.tsx`), React Query mutations without `onError`.
- **Wrong classification:** transient network errors (see
  `src/utils/transientErrors.ts`, AbortError on Chrome Android) treated as
  permanent and dropped, or permanent errors retried forever.
- **Misleading UI:** a success toast shown before the write resolved; an error
  message that leaks internals (stack, config, mock mode) - CLAUDE.md requires
  sanitized messages; a loading state that never ends after an error.
- **Error boundaries and Sentry:** `src/app/global-error.tsx`,
  `src/instrumentation-client.ts`. Errors filtered out of Sentry that indicate
  real failures; boundaries that lose unsaved game state.

## Do NOT flag
- `logger.debug` calls (suppressed in production) or logging style.
- Catch blocks with a comment explaining why the error is intentionally ignored,
  unless the explanation is demonstrably wrong.
- Read paths that fall back to a default and are retried later (React Query
  uses `retry: 3`; see CLAUDE.md, Issue #262).
- Generic "add more error handling" without a concrete failure scenario.
