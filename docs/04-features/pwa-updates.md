# Progressive Web App (PWA) Updates

This document details how MatchOps-Local handles PWA updates, service worker management, and user notifications for new versions.

## Overview

MatchOps-Local is a Progressive Web App that can be installed on devices and run offline. A new version downloads in the background and the app **asks before applying it**: a "Päivitys saatavilla" card with what changed and the buttons "Päivitä nyt" / "Myöhemmin" (owner decision, 2026-12-17). **An update never reloads the app by itself** (the one automatic reload, after an hour in the background, is under "Background Resume Handling"). From 2026-12-02 to 2026-12-17 the app applied updates by itself at a "safe moment"; the owner saw it reload while browsing a list, so the prompt came back (keeping the 2026-12-02 fix for repeated prompts, see below). A coach who never answered a card gets the news once afterwards, as a "Päivitetty" note (owner, 2026-12-29).

## How an update reaches the coach (2026-12-17)

**Files**: `src/components/ServiceWorkerRegistration.tsx`, `src/components/UpdateBanner.tsx`, `src/utils/updateNotes.ts`, `public/sw.js`.

1. **Download.** The browser installs the new service worker in the background and it waits. Checks: at launch, hourly (every minute in dev), when the app comes back to the front (`visibilitychange`) and when the device comes back online. A failed or stalled check (no network yet when the phone wakes the app) is retried after 15 s and 60 s. Settings > About > "Check for updates" does the same check and says "Update downloaded. You can update the app on Home." A waiting worker with no release newer than the running one (the page already reloaded onto that version) is "The app is up to date", not a downloaded fix.
2. **Ask at a calm moment.** The "Päivitys saatavilla" / "Update available" card appears only when `isSafeToApplyUpdate()` is true: **Home is in front** (`isHomeShowing()`, published by `page.tsx`: no match view, no loading/sign-in/welcome screen), **no match or timer is live** (`isMatchLive()`), **no recording** is armed, **no dialog** is open on screen (back-stack surfaces or any visible `role="dialog"` / `aria-modal` element; a closed sheet left mounted does not count) and **nothing is being typed**. It is re-checked every 10 s while an update waits (a dialog closing has no event) and when Home comes to the front. Once up, the card stays while the coach is on Home; it hides when they leave Home or a match goes live, and comes back on Home. The card is `role="status"`, not a dialog, so it does not hold itself or other calm-moment prompts back.
3. **What the card says.** The merged notes of every non-internal release newer than the RUNNING one, up to the newest deploy (`changelog.json` is always the newest deploy's), built by `buildUpdateNotes` - see "Release Notes and release numbers" below. If every newer release is internal there is **no prompt**: the worker waits and the browser applies it at the next cold launch. **Vercel preview builds are the exception** (`NEXT_PUBLIC_VERCEL_ENV === 'preview'`): there every new version brings up the card, with "Uusi testiversio on ladattu." when no release is newer, and Settings says the update is ready. If `changelog.json` cannot be read the card still shows, with the generic "Uusia ominaisuuksia ja parannuksia." line.
4. **"Päivitä nyt" - always the newest, one reload.** The app checks the server once more (time-limited), waits for a newer worker that is still installing, then posts `SKIP_WAITING` to the NEWEST waiting worker, waits for `controllerchange`, runs the before-reload hooks (pending autosaves) and reloads at `/` once. While this runs the button says "Päivitetään…". If the worker does not take over within 10 s the page **reloads anyway** (owner, 2026-12-31). The browser keeps the old worker until every request it handles has ended, so one hung request on a weak connection can hold the takeover for minutes. Page loads are network-first also under the old worker, so the reload opens the new version and the new worker takes over later. `sessionStorage['matchops.reloadedForUpdate']` keeps the card silent about the version the page already runs until a newer one is downloaded; only a tap starts a reload, so there is no loop. Without a connection (`/changelog.json` does not answer within 3 s) the reload would only open the old version from the cache: the page stays, and the card returns to "Päivitä nyt" with "Päivitys ei ole vielä valmis. Yritä hetken päästä uudelleen." A missed `controllerchange` with the worker in control still reloads.
5. **One prompt per update.** A newer deploy arriving while the card is up only refreshes its notes. A worker waiting since an earlier session is offered with the newest notes, and "Päivitä nyt" jumps past it to the newest deploy, so the next launch has nothing left to ask about.
6. **"Myöhemmin".** Hides the card for the rest of this session, also for newer deploys. It asks again at the next launch, or when the app returns after at least 30 minutes in the background (`LATER_REARM_MS`); a quick switch to another app keeps it hidden.
7. **Another tab activated the new version.** The page is not reloaded; the card shows (at a calm moment) and "Päivitä nyt" only reloads.
8. **"Päivitetty" - once, only for missed news (2026-12-29).** The card only comes up while the OLD version is open on Home. A launch online loads the newest pages straight from the network (`sw.js` is network-first for navigation), so a coach who opens the app after a deploy is already on the new version and gets no card; a card still waiting for its calm moment is lost the same way. At launch, if the running release is newer than `localStorage.matchops_update_notes_seen`, the visible notes in between (never newer than the running release) show once on Home at the same calm moment, with "Selvä". Several updates combine into one note; internal releases add nothing.
   - **Seen = answered** (owner, 2027-01-01). The marker moves when the coach taps "Päivitä nyt", "Myöhemmin" or "Selvä": a card marks everything up to the newest deploy. Being on screen is not enough: after an hour in the background the card came up for a second, the app reloaded into the new version, and the news was lost. No card comes up in the moment before that reload (`isReloadPending`).
   - Closed without an answer or before a calm moment, or `changelog.json` unreadable: nothing is marked and the next launch tries again. There is never an empty note.
   - A missing marker (fresh install, or the first launch of the version that added it) starts from the running release without a note: earlier versions did not record whether the card was seen.
   - **One at a time:** the note, then a waiting card, then the "Uutta: Treenit" intro. The release that brings the intro also brings the marker, so its news comes only in the intro.
   - `matchops_update_seen_release` is separate: the last release the device has run. It advances at every launch and the Treenit intro reads it.

### Why "Päivitys saatavilla" used to appear several times in a row (fixed 2026-12-02)

Reported: after three production deploys, the app prompted three times in a row, each time with the same text. Cause, reproduced with Playwright against `next build && next start` and two-plus successive service-worker builds:

- A worker installed during an EARLIER session (an Android TWA stays alive in the background; an hourly or resume check downloads deploy 1) was still waiting at the next launch. `ServiceWorkerRegistration` saw `registration.waiting` and offered **that** worker straight away, returning before its launch-time update check.
- After the coach installed it and the page reloaded, the launch check found the newer deploy and prompted again - one prompt per deploy that had been picked up along the way.
- Every prompt showed the same text because the notes came from `/changelog.json`, which is always the NEWEST deploy's, whatever worker was being offered.

Not the cause: caching. `sw.js` and `changelog.json` are served `no-store` (`next.config.ts`, `vercel.json`), the registration uses `updateViaCache: 'none'`, and the production CDN served `sw.js` and `changelog.json` from the same (current) build.

The fix (kept when the prompt came back on 2026-12-17): a re-check right before applying so the NEWEST worker is activated (point 4 above), one card that only refreshes its notes (point 5), and notes keyed to release numbers instead of "whatever is newest".

## Which deploys update at all (2026-09-23)

1. **A push that changes nothing in the app does not deploy.** `vercel.json` runs `scripts/vercel-ignore-build.mjs` as the ignore step. It diffs the push against the last deploy (or the parent commit) and skips the build when every changed file is outside the app: docs, `.github`, tests, `supabase/`, `site/`, tooling under `scripts/promo-video`, config for lint/jest/playwright, Markdown, and `release-notes.json` itself. The Release Notes Guard runs the same script, so such a PR needs no release note. The list lives in that one file; extend it there and its test.
2. **An app change a coach cannot see updates silently.** Mark the entry in `release-notes.json` with `"internal": true` (deps, refactors). It adds nothing to the update card; when every release newer than the running one is internal, the app does not ask at all and the browser applies it at the next cold launch (preview builds always ask).

## Build-Time Version Stamping

### Timestamp Injection
**File**: `/scripts/generate-manifest.mjs` (lines 58-77)

During build, the service worker file is updated with a fresh timestamp:

```javascript
async function updateServiceWorker() {
  const swPath = path.join(process.cwd(), 'public', 'sw.js');
  const swContent = fs.readFileSync(swPath, 'utf8');
  const contentWithoutTimestamp = swContent.replace(/\/\/ Build Timestamp: .*/, '').trim();
  const newContent = `${contentWithoutTimestamp}\n// Build Timestamp: ${new Date().toISOString()}`;
  fs.writeFileSync(swPath, newContent);
}
```

**Build Command**: `/package.json`
```json
{
  "scripts": {
    "build": "node scripts/generate-release-notes.mjs && node scripts/generate-manifest.mjs && next build"
  }
}
```

The timestamp ensures that every build produces a unique service worker file, triggering browser update detection.

### Release Notes and release numbers
**Files**: `release-notes.json` (curated by hand, newest entry first), `scripts/generate-changelog.mjs`, `next.config.ts`

- Every entry has a **release number**: its position counted from the oldest entry (oldest = 1, newest = number of entries). `next.config.ts` stamps the newest number into the bundle as `NEXT_PUBLIC_RELEASE_SEQ`; `generate-changelog.mjs` writes the 30 newest entries with the same numbers into `public/changelog.json` (`releases[]`, newest first, plus the legacy top-level `notes`/`internal` of the newest entry). **Never delete entries from `release-notes.json`**, only add on top, or the numbers shift.
- When a new version waits, the app reads `changelog.json` (the newest deploy's) and `buildUpdateNotes` (`src/utils/updateNotes.ts`) merges the bullets of every non-internal release newer than the running one:
  - newest first; identical lines once ("Pieniä korjauksia ja parannuksia." from three releases is one line); the plain "small fixes" lines go after the specific ones;
  - **at most 3 lines**; with more distinct lines, the newest 2 plus "…ja muita parannuksia" / "…and other improvements";
  - each line at most 160 characters (a runaway guard; the Release Notes Guard keeps real notes shorter), cut at a word boundary with "…".
- If `changelog.json` cannot be read, the card still shows once, with the generic "Uusia ominaisuuksia ja parannuksia." line.
- The card's height is capped to the screen and its list scrolls inside it, so even a long translation cannot push the buttons off a small phone.

## Browser Update Detection

### How Browsers Detect SW Changes

1. **Byte-by-byte comparison**: Browser compares new `/sw.js` with cached version
2. **If different**: Installs new service worker in "waiting" state
3. **If identical**: No update detected

**Critical**: This is why build timestamp injection is essential - without it, functionally identical service workers would never trigger updates.

### Update Check Timing

**Before Fix (Pre-October 7, 2025)**:
- ❌ On page navigation only
- ❌ Every 24 hours (browser default)
- ❌ Installed PWAs staying open = no updates

**After Fix (October 7, 2025)**:
- ✅ On page navigation
- ✅ Periodically (originally every 60 seconds; now hourly in production) plus on tab visibility and reconnect
- ✅ Reliable update detection for all users

## Implementation Details

### Memory Management
```typescript
useEffect(() => {
  let updateInterval: NodeJS.Timeout | null = null;

  navigator.serviceWorker.register('/sw.js').then(registration => {
    // Set up periodic checks
    updateInterval = setInterval(() => {
      registration.update();
    }, 60000);
  });

  // Cleanup on unmount
  return () => {
    if (updateInterval) {
      clearInterval(updateInterval);
    }
  };
}, []);
```

Proper cleanup prevents:
- Memory leaks from orphaned intervals
- Multiple concurrent update checks
- Resource exhaustion in long-lived sessions

### Error Handling
```typescript
registration.update().catch(error => {
  logger.error('[PWA] Update check failed:', error);
});
```

Failed update checks are logged but don't block:
- Next check happens at the next interval, visibility change or reconnect
- User experience unaffected
- Offline scenarios handled gracefully

## Testing

### Test Coverage
- `src/components/__tests__/ServiceWorkerRegistration.test.tsx` (fake timers): the prompt appears on Home with the notes since the running release; nothing ever reloads or activates a worker by itself; two deploys -> one prompt, "Päivitä nyt" activates the newest with one reload; a newer deploy refreshes the open card; a stalled check or a worker that does not take over; "Myöhemmin" holds through a quick app switch and asks again after 30 min in the background and at the next launch; a newer worker still installing is awaited; deferral over the match view, a live match/timer, a recording or an open dialog; another tab's activation never reloads by itself; internal-only -> no prompt; unreadable changelog -> generic prompt; the seen-release marker advances with no "Updated" note.
- `src/utils/updateNotes.test.ts`: merge, dedupe, generic lines last, 3-line cap with the "more" line, truncation, internal-only -> null.
- `src/components/UpdateBanner.test.tsx`: title, notes or generic message, exactly the "Päivitä nyt" and "Myöhemmin" buttons, disabled while updating, a status card (not a dialog), height cap and scrolling list.

### Manual Testing Procedure

1. `npm run build && npx next start`, open the app and get to Home.
2. Change `CACHE_NAME` in `public/sw.js` two or three times ("deploys"), add a visible entry on top of `release-notes.json` and regenerate `public/changelog.json`, and trigger checks (`(await navigator.serviceWorker.getRegistration()).update()`).
3. Verify: ONE "Päivitys saatavilla" card; with a dialog open it waits until the dialog closes; in the match view it never shows.
4. Tap "Myöhemmin": the card is gone and a quick switch away and back keeps it gone; reopening the app asks again.
5. Tap "Päivitä nyt": ONE reload, `caches.keys()` shows only the newest cache, and no card or "Updated" note follows.

## Deployment Considerations

### Vercel Deployment
- Auto-deploys on git push to master
- Build process runs `generate-manifest.mjs` → injects timestamp
- Service worker uploaded with unique timestamp
- CDN invalidation triggers browser update checks

### Production Verification
After deployment, verify update detection:

```bash
# Check deployed service worker timestamp
curl -s https://your-domain.vercel.app/sw.js | tail -3

# Check release notes
curl -s https://your-domain.vercel.app/release-notes.json

# Example output:
# // Build Timestamp: 2025-10-07T10:15:30.123Z
# {"version":"0.1.0","notes":"fix: add periodic service worker update checks for PWA"}
```

### Cache Invalidation
Service worker file caching:
- Browser checks for updates automatically
- `Cache-Control` headers set by Vercel
- Timestamp changes force browser to fetch new version
- No manual cache invalidation needed

## Background Resume Handling

### Force Reload Threshold

When the PWA has been in the background for an extended period (60+ minutes), the app forces a full page reload on resume. This addresses potential state corruption issues that can occur on Android TWA and iOS Safari when the app is restored from background/bfcache.

**Thresholds (configurable in `useAppResume` hook):**
- **30 seconds** (`minBackgroundTime`): Triggers soft recovery (React Query cache invalidation, custom resume event)
- **60 minutes** (`FORCE_RELOAD_AFTER_BACKGROUND_MS`): Forces full page reload. It opens a waiting new version too; its news then shows as "Päivitetty"

**User Notification:**
Before a force reload, users see an info toast: "Refreshing app after extended background period..." with a brief delay (800ms) to allow them to see the notification.

### Implementation Details

**Hook**: `/src/hooks/useAppResume.ts`

The `useAppResume` hook handles:
1. `visibilitychange` events (standard browser API)
2. `pageshow` events with `persisted` flag (bfcache restoration)
3. `pagehide` events with `persisted` flag (iOS Safari bfcache entry)
4. Debouncing rapid pageshow events (iOS Safari gesture navigation)

**Options:**
```typescript
interface UseAppResumeOptions {
  onResume?: () => void;                    // Callback for soft recovery
  onBeforeForceReload?: () => void | Promise<void>;  // Show notification before reload
  minBackgroundTime?: number;               // Default: 30000 (30 seconds)
  forceReloadTime?: number;                 // Default: 300000 (5 minutes)
}
```

**Usage in page.tsx:**
```typescript
useAppResume({
  onResume: () => {
    setRefreshTrigger((prev) => prev + 1);
  },
  onBeforeForceReload: () => {
    showToast('Refreshing app after extended background period...', 'info');
    return new Promise(resolve => setTimeout(resolve, 800));
  },
  minBackgroundTime: 30000,  // 30 seconds
  forceReloadTime: 300000,   // 5 minutes
});
```

### Recovery Mechanisms

1. **Soft Recovery** (30s - 5min background):
   - Invalidates React Query caches
   - Dispatches custom `app-resume` event for component-level recovery
   - Calls `onResume` callback

2. **Hard Recovery** (5+ min background):
   - Shows info toast notification
   - Forces full page reload
   - Falls back to soft recovery if reload fails

## Known Issues & Solutions

### Issue: Several update prompts in a row (FIXED 2026-12-02, kept 2026-12-17)
See "Why 'Päivitys saatavilla' used to appear several times in a row" above.

### Issue: The app reloaded by itself while a list was being browsed (FIXED 2026-12-17)
The 2026-12-02 self-applying update reloaded on Home whenever the moment looked "safe" (no dialog, nothing typed), which included scrolling a list. The prompt is back: nothing reloads without "Päivitä nyt".

### Issue: Update Prompts Not Appearing (FIXED)
**Symptom**: Installed PWAs not showing update banner after deployments

**Root Cause**:
- Service workers only checked on navigation or every 24 hours
- Users keeping PWA open continuously missed updates
- No active polling mechanism

**Solution (October 7, 2025)**:
- Added 60-second update polling interval
- Ensures detection within 1-2 minutes
- Proper cleanup prevents memory leaks

### Issue: Development Mode Update Errors
**Symptom**: HMR errors during rapid development changes

**Solution**:
- Errors are cosmetic in development only
- Production builds unaffected
- Use `npm run build && npm start` for production testing

## Configuration

### Update Check Interval

To adjust the update check frequency, change the `updateInterval` period in `ServiceWorkerRegistration.tsx` (currently `isDev ? 60_000 : 60 * 60_000`); the calm-moment poll for the prompt is `PENDING_CHECK_MS`. Older examples:

```typescript
// Default: 60 seconds (60000ms)
updateInterval = setInterval(() => {
  registration.update();
}, 60000);

// More aggressive: 30 seconds
updateInterval = setInterval(() => {
  registration.update();
}, 30000);

// Less aggressive: 5 minutes
updateInterval = setInterval(() => {
  registration.update();
}, 300000);
```

**Recommendations**:
- Development: 30-60 seconds (rapid feedback)
- Production: hourly (current setting; visibility/online checks cover app resume)
- Low-priority: 5 minutes (minimize resource usage)

### Disable Update Checks

For specific use cases (offline demos, kiosk mode), disable periodic checks:

```typescript
// Comment out the setInterval call
// updateInterval = setInterval(() => { ... }, 60000);

// Users will only receive updates on:
// - Page navigation
// - Manual reload
// - Browser's default 24-hour check
```

## Future Enhancements

- [ ] Push notifications for critical updates
- [ ] Version history and rollback capability

## References

- [Service Worker API](https://developer.mozilla.org/en-US/docs/Web/API/Service_Worker_API)
- [PWA Update Strategies](https://web.dev/service-worker-lifecycle/)
- [Workbox Update Patterns](https://developer.chrome.com/docs/workbox/handling-service-worker-updates/)
