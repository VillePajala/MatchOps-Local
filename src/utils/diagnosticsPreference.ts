/**
 * Settings -> Data "Error reporting and usage statistics" (privacy 2026-11).
 *
 * ONE switch, per account (`AppSettings.diagnosticsEnabled`, cloud column
 * `diagnostics_enabled`, migration 063), ON by default. When it is off:
 * - Sentry sends nothing for this user from the next event on
 *   (instrumentation-client.ts gates beforeSend / beforeSendTransaction /
 *   tracesSampler on `isDiagnosticsEnabled()`, stops the replay buffer and
 *   closes the client through `onDiagnosticsPreferenceChange`);
 * - the onboarding milestones are not written (onboardingMilestones.ts reads
 *   the setting itself on every write, so it never depends on this cache).
 *
 * The account setting is the source of truth. This module keeps the
 * in-memory value Sentry reads synchronously, plus a per-device cache of the
 * last known choice so a coach who turned it off is not reported in the
 * moments before their settings load at the next start.
 *
 * The choice is also mirrored into a cookie (`DIAGNOSTICS_OFF_COOKIE`, set
 * only while the switch is off) because the browser's CSP violation reports
 * are sent without any app code running: the server leaves the reporting
 * directives out of the CSP for such a device (next.config.ts) and
 * /api/csp-report drops reports that carry the cookie (legal review P6).
 *
 * Session replays (legal review P7, 2026-12) are a SEPARATE, per-device
 * opt-in ("Allow session replays on errors"), OFF by default and stored only
 * in this device's localStorage - no account column. They are sent only
 * while error reporting is on as well.
 */

import type { AppSettings } from '@/types/settings';

const CACHE_KEY = 'matchops_diagnostics_enabled';
const REPLAY_KEY = 'matchops_session_replay_enabled';

/**
 * Present (value "1") only while error reporting is off on this device. The
 * same name is hard-coded in next.config.ts (a build-time file that cannot
 * import app modules); src/__tests__/security/csp-headers.test.ts keeps the
 * two in step.
 */
export const DIAGNOSTICS_OFF_COOKIE = 'matchops_diag_off';

type Listener = (enabled: boolean) => void;

function readCache(): boolean {
  try {
    return globalThis.localStorage?.getItem(CACHE_KEY) !== 'false';
  } catch {
    return true;
  }
}

function readReplay(): boolean {
  try {
    return globalThis.localStorage?.getItem(REPLAY_KEY) === 'true';
  } catch {
    return false;
  }
}

/** Mirror the switch into the cookie the server reads (see file comment). */
function writeOffCookie(isEnabled: boolean): void {
  try {
    const doc = globalThis.document;
    if (!doc) return;
    const secure = globalThis.location?.protocol === 'https:' ? '; Secure' : '';
    doc.cookie = isEnabled
      ? `${DIAGNOSTICS_OFF_COOKIE}=; Path=/; Max-Age=0; SameSite=Lax${secure}`
      : `${DIAGNOSTICS_OFF_COOKIE}=1; Path=/; Max-Age=31536000; SameSite=Lax${secure}`;
  } catch {
    // Cookies blocked: the app-side gates still apply.
  }
}

let enabled: boolean = readCache();
writeOffCookie(enabled);
const listeners = new Set<Listener>();
let replayEnabled: boolean = readReplay();
const replayListeners = new Set<Listener>();

/** The account's choice: anything but an explicit false is on. */
export function diagnosticsEnabledFromSettings(
  settings: Pick<AppSettings, 'diagnosticsEnabled'> | null | undefined,
): boolean {
  return settings?.diagnosticsEnabled !== false;
}

/** Whether error reporting may send anything right now. */
export function isDiagnosticsEnabled(): boolean {
  return enabled;
}

/**
 * Apply the account's choice to this device: memory, the per-device cache,
 * and every listener (Sentry). A no-op when nothing changes.
 */
export function applyDiagnosticsPreference(value: boolean): void {
  if (value === enabled) return;
  enabled = value;
  try {
    globalThis.localStorage?.setItem(CACHE_KEY, value ? 'true' : 'false');
  } catch {
    // Storage blocked: the in-memory value still applies for this session.
  }
  writeOffCookie(value);
  listeners.forEach((listener) => {
    try {
      listener(value);
    } catch {
      // A listener must never break the switch itself.
    }
  });
}

/** Subscribe to changes; returns the unsubscribe function. */
export function onDiagnosticsPreferenceChange(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Whether this device has opted in to session replays on errors. Replays are
 * sent only when this AND `isDiagnosticsEnabled()` are true.
 */
export function isSessionReplayEnabled(): boolean {
  return replayEnabled;
}

/** Store this device's replay choice and tell every listener (Sentry). */
export function setSessionReplayEnabled(value: boolean): void {
  if (value === replayEnabled) return;
  replayEnabled = value;
  try {
    globalThis.localStorage?.setItem(REPLAY_KEY, value ? 'true' : 'false');
  } catch {
    // Storage blocked: the in-memory value still applies for this session.
  }
  replayListeners.forEach((listener) => {
    try {
      listener(value);
    } catch {
      // A listener must never break the switch itself.
    }
  });
}

/** Subscribe to replay-choice changes; returns the unsubscribe function. */
export function onSessionReplayPreferenceChange(listener: Listener): () => void {
  replayListeners.add(listener);
  return () => {
    replayListeners.delete(listener);
  };
}

/** Test seam: re-read the device cache and drop every listener. */
export function resetDiagnosticsPreferenceForTests(): void {
  enabled = readCache();
  writeOffCookie(enabled);
  listeners.clear();
  replayEnabled = readReplay();
  replayListeners.clear();
}
