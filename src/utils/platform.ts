/**
 * Platform detection utilities for billing
 *
 * Used to determine which billing/subscription UI to show:
 * - Android: Can use Play Billing for subscriptions
 * - Desktop/iOS: Sign-in only, subscriptions require Android app
 *
 * @see docs/03-active-plans/billing-implementation-plan.md
 */

/**
 * Detect if running on Android device
 */
export function isAndroid(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /Android/i.test(navigator.userAgent);
}

/**
 * Detect if running on iOS device
 */
export function isIOS(): boolean {
  if (typeof navigator === 'undefined') return false;
  return /iPhone|iPad|iPod/i.test(navigator.userAgent);
}

/**
 * Detect if running on desktop (not mobile)
 */
export function isDesktop(): boolean {
  return !isAndroid() && !isIOS();
}

/**
 * Check if Play Billing is potentially available
 * Actual availability is confirmed via Digital Goods API
 */
export function canUsePlayBilling(): boolean {
  return isAndroid();
}

export type NativePlatform = 'android' | 'ios';

/** User-agent token appended by the Capacitor shells (native/capacitor.config.ts). */
const NATIVE_SHELL_UA = /MatchOpsShell\/(android|ios)\b/;

/**
 * Which Capacitor native shell (native/) this page runs in, or null in a
 * browser, an installed PWA or the Play Store TWA.
 *
 * The shell injects `window.Capacitor` before the page's scripts run; the
 * user-agent token is the fallback for an older Android WebView where the
 * bridge is injected later (or not into a service-worker-served page). A
 * browser faking the token only makes itself cloud-only (isPlayStoreContext),
 * which is harmless. Reads globals only - Capacitor is never imported into
 * the web bundle.
 */
export function getNativePlatform(): NativePlatform | null {
  if (typeof window === 'undefined') return null;
  const cap = (window as unknown as {
    Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
  }).Capacitor;
  try {
    if (cap?.isNativePlatform?.()) {
      const platform = cap.getPlatform?.();
      if (platform === 'android' || platform === 'ios') return platform;
    }
  } catch {
    // A broken bridge object must not break the app; fall through to the UA.
  }
  if (typeof navigator === 'undefined') return null;
  const match = NATIVE_SHELL_UA.exec(navigator.userAgent);
  return match ? (match[1] as NativePlatform) : null;
}

/** True inside a MatchOps Capacitor native shell (Android or iOS). */
export function isNativeShell(): boolean {
  return getNativePlatform() !== null;
}

/**
 * Synchronous check for Play Store context: the Play TWA, or the Capacitor
 * Android shell (the planned Play build, see native/).
 * The TWA is detected by the Digital Goods API on window, without calling it.
 * Used for UI gating (hide local-mode options in Play Store builds; cloud is
 * required there).
 *
 * Requires Android: Desktop Chrome may expose getDigitalGoodsService for
 * installed PWAs, but desktop users must retain local-mode access.
 */
export function isPlayStoreContext(): boolean {
  if (typeof window === 'undefined') return false;
  if (!isAndroid()) return false;
  return 'getDigitalGoodsService' in window || getNativePlatform() === 'android';
}

/**
 * Check if Digital Goods API is available (TWA context)
 * This API is only available when running as a Trusted Web Activity
 * installed from Google Play Store
 */
export async function isDigitalGoodsAvailable(): Promise<boolean> {
  if (!isAndroid()) return false;

  try {
    // Digital Goods API only available in TWA context
    if ('getDigitalGoodsService' in window) {
      const service = await (window as unknown as { getDigitalGoodsService: (url: string) => Promise<unknown> })
        .getDigitalGoodsService('https://play.google.com/billing');
      return service !== null;
    }
    return false;
  } catch {
    return false;
  }
}
