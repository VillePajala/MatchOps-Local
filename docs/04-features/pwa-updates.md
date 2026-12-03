# Progressive Web App (PWA) Updates

This document details how MatchOps-Local handles PWA updates, service worker management, and user notifications for new versions.

## Overview

MatchOps-Local is a Progressive Web App that can be installed on devices and run offline. A new version downloads in the background and the app **applies it by itself at a safe moment** - there is no "install update?" prompt (owner decision, 2026-12-02). After the update a short "Updated" banner says, once, what changed.

## How an update reaches the coach (2026-12-02)

**Files**: `src/components/ServiceWorkerRegistration.tsx`, `src/components/UpdateBanner.tsx`, `src/utils/updateNotes.ts`, `public/sw.js`.

1. **Download.** The browser installs the new service worker in the background and it waits. Checks: at launch, hourly (every minute in dev), when the app comes back to the front (`visibilitychange`) and when the device comes back online. Settings > About > "Check for updates" does the same check and says "Update downloaded. It is applied when you are back on Home."
2. **Apply at a safe moment, with no question.** `isSafeToApplyUpdate()` is true only when **Home is in front** (`isHomeShowing()`, published by `page.tsx`: no match view, no loading/sign-in/welcome screen), **no match is live** (`isMatchLive()`), **no recording** is armed, **no dialog** is open (back-stack surfaces or any `role="dialog"` / `aria-modal` element) and **nothing is being typed**. It is checked when a new worker finishes installing, when Home comes to the front, on resume/online, and every 10 s while an update waits (a dialog closing has no event). **A match is never interrupted**: with a match open the update waits until the coach is back on Home. The app then posts `SKIP_WAITING`, waits for `controllerchange`, runs the before-reload hooks (pending autosaves) and reloads at `/` once.
3. **Always the newest version.** Right before applying, the app checks the server once more and waits for a newer worker that is still installing, so it activates the NEWEST deploy directly.
4. **"Updated" banner, once.** After the reload, the same `UpdateBanner` card shows "Päivitetty" / "Updated", what changed and a single "Selvä" / "OK" button (the X does the same). It shows only with Home in front. Acknowledging stores the release in `localStorage` (`matchops_update_seen_release`); a later update with new notes shows again. A fresh install (no stored value) shows nothing and starts counting from there.
5. **Nothing breaks if it fails.** If the new worker does not take over within 10 s, the app leaves it waiting and tries again at the next safe moment (poll retries stop after 3 failures; real triggers still retry). The next cold launch applies it anyway: the browser activates a waiting worker once the old one has no pages left. If another tab activated the new version, this page reloads at its next safe moment.

### Why "Päivitys saatavilla" used to appear several times in a row (fixed 2026-12-02)

Reported: after three production deploys, the app prompted three times in a row, each time with the same text. Cause, reproduced with Playwright against `next build && next start` and two-plus successive service-worker builds:

- A worker installed during an EARLIER session (an Android TWA stays alive in the background; an hourly or resume check downloads deploy 1) was still waiting at the next launch. `ServiceWorkerRegistration` saw `registration.waiting` and offered **that** worker straight away, returning before its launch-time update check.
- After the coach installed it and the page reloaded, the launch check found the newer deploy and prompted again - one prompt per deploy that had been picked up along the way.
- Every prompt showed the same text because the notes came from `/changelog.json`, which is always the NEWEST deploy's, whatever worker was being offered.

Not the cause: caching. `sw.js` and `changelog.json` are served `no-store` (`next.config.ts`, `vercel.json`), the registration uses `updateViaCache: 'none'`, and the production CDN served `sw.js` and `changelog.json` from the same (current) build.

The fix is points 2-4 above: no prompt, a re-check right before applying, and notes keyed to release numbers instead of "whatever is newest".

## Which deploys update at all (2026-09-23)

1. **A push that changes nothing in the app does not deploy.** `vercel.json` runs `scripts/vercel-ignore-build.mjs` as the ignore step. It diffs the push against the last deploy (or the parent commit) and skips the build when every changed file is outside the app: docs, `.github`, tests, `supabase/`, `site/`, tooling under `scripts/promo-video`, config for lint/jest/playwright, Markdown, and `release-notes.json` itself. The Release Notes Guard runs the same script, so such a PR needs no release note. The list lives in that one file; extend it there and its test.
2. **An app change a coach cannot see updates silently.** Mark the entry in `release-notes.json` with `"internal": true` (deps, refactors). It is applied like any update but adds nothing to the banner; when every release since the coach's previous version is internal, there is no banner at all.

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
- After an update the app reads `changelog.json` and `buildUpdateNotes` (`src/utils/updateNotes.ts`) merges the bullets of every non-internal release newer than the one the coach had, up to the running one:
  - newest first; identical lines once ("Pieniä korjauksia ja parannuksia." from three releases is one line); the plain "small fixes" lines go after the specific ones;
  - **at most 3 lines**; with more distinct lines, the newest 2 plus "…ja muita parannuksia" / "…and other improvements";
  - each line at most 70 characters, cut at a word boundary with "…".
- If `changelog.json` cannot be read, the banner still shows once, with the generic "Uusia ominaisuuksia ja parannuksia." line.
- The banner card's height is capped to the screen and its list scrolls inside it, so even a long translation cannot push the button off a small phone (checked at 320×568 and 360×640).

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
- `src/components/__tests__/ServiceWorkerRegistration.test.tsx` (fake timers): several deploys -> one reload straight to the newest worker; no reload while a match is open or live, or a dialog is open; applies at launch on Home and when a download finishes on Home; another tab's activation reloads once on Home; a first install never reloads; a worker that does not take over leaves no reload and is retried; the banner shows once with merged notes, waits for Home, stays silent for internal-only releases and still shows once when the changelog is unreadable.
- `src/utils/updateNotes.test.ts`: merge, dedupe, generic lines last, 3-line cap with the "more" line, truncation, internal-only -> no banner.
- `src/components/UpdateBanner.test.tsx`: title, notes or generic message, only the "Selvä" button and the X, height cap and scrolling list.

### Manual Testing Procedure

1. `npm run build && npx next start`, open the app and get to Home.
2. Open a dialog on Home (Asetukset sheet). Change `CACHE_NAME` in `public/sw.js` two or three times ("deploys") and trigger checks (`(await navigator.serviceWorker.getRegistration()).update()`).
3. Verify: no reload while the dialog is open.
4. Close the dialog: within ~10 s the app reloads ONCE and `caches.keys()` shows only the newest cache.
5. To see the banner, set `localStorage.matchops_update_seen_release` to a few releases back before step 4: the "Päivitetty" banner shows the merged notes once; after "Selvä" and a reload it does not come back.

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

When the PWA has been in the background for an extended period (5+ minutes by default), the app forces a full page reload on resume. This addresses potential state corruption issues that can occur on Android TWA and iOS Safari when the app is restored from background/bfcache.

**Thresholds (configurable in `useAppResume` hook):**
- **30 seconds** (`minBackgroundTime`): Triggers soft recovery (React Query cache invalidation, custom resume event)
- **5 minutes** (`forceReloadTime`): Forces full page reload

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

### Issue: Several update prompts in a row (FIXED 2026-12-02)
See "Why 'Päivitys saatavilla' used to appear several times in a row" above.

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

To adjust the update check frequency, change the `updateInterval` period in `ServiceWorkerRegistration.tsx` (currently `isDev ? 60_000 : 60 * 60_000`); the safe-moment poll is `PENDING_CHECK_MS`. Older examples:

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
