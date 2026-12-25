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

/** Browsers on iOS that are not Safari (all WebKit, but their own share menus), and in-app browsers. */
const IOS_NON_SAFARI_UA = /CriOS|FxiOS|EdgiOS|OPiOS|OPT\/|YaBrowser|DuckDuckGo|GSA\/|FBAN|FBAV|Instagram|Line\/|Snapchat|LinkedInApp|Twitter/i;

/**
 * An iPhone, iPod or iPad. iPadOS Safari reports a Mac user agent by default,
 * so a "Macintosh" with a touch screen counts as an iPad.
 */
export function isIOSDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (isIOS()) return true;
  return /Macintosh/i.test(navigator.userAgent) && (navigator.maxTouchPoints ?? 0) > 1;
}

/** Already opened as an installed app (home-screen web app, installed PWA, TWA). */
export function isStandaloneDisplay(): boolean {
  if (typeof window === 'undefined') return false;
  if ((window.navigator as Navigator & { standalone?: boolean }).standalone === true) return true;
  try {
    return (
      window.matchMedia?.('(display-mode: standalone)').matches === true ||
      window.matchMedia?.('(display-mode: fullscreen)').matches === true
    );
  } catch {
    return false;
  }
}

/**
 * Whether to offer the "Add to Home Screen" guide: Safari on an iPhone or iPad,
 * in a browser tab (not already on the home screen), not inside a native shell.
 * Never true on Android (Play TWA, Chrome) or desktop. iOS has no
 * beforeinstallprompt, so InstallPrompt never shows there and this guide is
 * the only way to tell the coach how to install.
 */
export function shouldOfferIosHomeScreenGuide(): boolean {
  if (typeof navigator === 'undefined') return false;
  if (!isIOSDevice() || isAndroid()) return false;
  const ua = navigator.userAgent;
  if (!/Safari\//.test(ua) || !/Version\/\d/.test(ua) || IOS_NON_SAFARI_UA.test(ua)) return false;
  if (isNativeShell()) return false;
  return !isStandaloneDisplay();
}

/**
 * Safari's major version from the user agent (26 on iOS 26, 18 on iOS 18), or
 * null. iOS 26 keeps the OS version in the UA frozen at 18_6, but Safari's own
 * "Version/26" follows the release, so this is what tells the two menus apart.
 */
export function iosSafariMajorVersion(): number | null {
  if (typeof navigator === 'undefined') return null;
  const match = /Version\/(\d+)/.exec(navigator.userAgent);
  return match ? Number(match[1]) : null;
}
