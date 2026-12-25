/**
 * Tests for platform detection utilities
 */

import {
  isAndroid,
  isIOS,
  isDesktop,
  canUsePlayBilling,
  isDigitalGoodsAvailable,
  isPlayStoreContext,
  getNativePlatform,
  isNativeShell,
  isIOSDevice,
  isStandaloneDisplay,
  shouldOfferIosHomeScreenGuide,
  iosSafariMajorVersion,
} from './platform';

describe('platform detection utilities', () => {
  const originalNavigator = global.navigator;

  afterEach(() => {
    // Restore original navigator
    Object.defineProperty(global, 'navigator', {
      value: originalNavigator,
      configurable: true,
      writable: true,
    });
  });

  describe('isAndroid', () => {
    it('returns true for Android user agent', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.120 Mobile Safari/537.36' },
        configurable: true,
      });
      expect(isAndroid()).toBe(true);
    });

    it('returns true for Android tablet', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 11; Pixel C) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(isAndroid()).toBe(true);
    });

    it('returns false for Windows desktop', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/91.0.4472.124 Safari/537.36' },
        configurable: true,
      });
      expect(isAndroid()).toBe(false);
    });

    it('returns false for macOS', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(isAndroid()).toBe(false);
    });

    it('returns false for iOS', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_6 like Mac OS X) AppleWebKit/605.1.15' },
        configurable: true,
      });
      expect(isAndroid()).toBe(false);
    });

    it('returns false when navigator is undefined', () => {
      Object.defineProperty(global, 'navigator', {
        value: undefined,
        configurable: true,
      });
      expect(isAndroid()).toBe(false);
    });
  });

  describe('isIOS', () => {
    it('returns true for iPhone', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/14.1.1 Mobile/15E148 Safari/604.1' },
        configurable: true,
      });
      expect(isIOS()).toBe(true);
    });

    it('returns true for iPad', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (iPad; CPU OS 14_6 like Mac OS X) AppleWebKit/605.1.15' },
        configurable: true,
      });
      expect(isIOS()).toBe(true);
    });

    it('returns true for iPod', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (iPod touch; CPU iPhone OS 14_6 like Mac OS X) AppleWebKit/605.1.15' },
        configurable: true,
      });
      expect(isIOS()).toBe(true);
    });

    it('returns false for Android', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(isIOS()).toBe(false);
    });

    it('returns false for macOS desktop', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(isIOS()).toBe(false);
    });

    it('returns false when navigator is undefined', () => {
      Object.defineProperty(global, 'navigator', {
        value: undefined,
        configurable: true,
      });
      expect(isIOS()).toBe(false);
    });
  });

  describe('isDesktop', () => {
    it('returns true for Windows desktop', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(isDesktop()).toBe(true);
    });

    it('returns true for macOS desktop', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(isDesktop()).toBe(true);
    });

    it('returns true for Linux desktop', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(isDesktop()).toBe(true);
    });

    it('returns false for Android', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(isDesktop()).toBe(false);
    });

    it('returns false for iOS', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_6 like Mac OS X) AppleWebKit/605.1.15' },
        configurable: true,
      });
      expect(isDesktop()).toBe(false);
    });
  });

  describe('canUsePlayBilling', () => {
    it('returns true on Android', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(canUsePlayBilling()).toBe(true);
    });

    it('returns false on desktop', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(canUsePlayBilling()).toBe(false);
    });

    it('returns false on iOS', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 14_6 like Mac OS X) AppleWebKit/605.1.15' },
        configurable: true,
      });
      expect(canUsePlayBilling()).toBe(false);
    });
  });

  describe('isPlayStoreContext', () => {
    it('returns false when getDigitalGoodsService is not on window', () => {
      // Default test environment has no getDigitalGoodsService
      expect(isPlayStoreContext()).toBe(false);
    });

    it('returns false on desktop even with getDigitalGoodsService', () => {
      // Desktop Chrome may expose the API for installed PWAs — must not trigger Play Store mode
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        configurable: true,
      });
      (window as unknown as { getDigitalGoodsService: () => void }).getDigitalGoodsService = jest.fn();
      try {
        expect(isPlayStoreContext()).toBe(false);
      } finally {
        delete (window as unknown as { getDigitalGoodsService?: unknown }).getDigitalGoodsService;
      }
    });

    it('returns true on Android with getDigitalGoodsService (Play Store TWA)', () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      (window as unknown as { getDigitalGoodsService: () => void }).getDigitalGoodsService = jest.fn();
      try {
        expect(isPlayStoreContext()).toBe(true);
      } finally {
        delete (window as unknown as { getDigitalGoodsService?: unknown }).getDigitalGoodsService;
      }
    });
  });

  describe('native shell detection', () => {
    const ANDROID_UA = 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 (KHTML, like Gecko) Version/4.0 Chrome/131.0 Mobile Safari/537.36';
    const IOS_UA = 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148';
    type CapWindow = { Capacitor?: unknown };

    const setUA = (userAgent: string) => {
      Object.defineProperty(global, 'navigator', { value: { userAgent }, configurable: true });
    };
    const setCapacitor = (cap: unknown) => {
      (window as unknown as CapWindow).Capacitor = cap;
    };

    afterEach(() => {
      delete (window as unknown as CapWindow).Capacitor;
      delete (window as unknown as { getDigitalGoodsService?: unknown }).getDigitalGoodsService;
    });

    it('is null in a plain browser', () => {
      setUA(ANDROID_UA);
      expect(getNativePlatform()).toBeNull();
      expect(isNativeShell()).toBe(false);
    });

    it('reads the platform from the injected Capacitor bridge', () => {
      setUA(ANDROID_UA);
      setCapacitor({ isNativePlatform: () => true, getPlatform: () => 'android' });
      expect(getNativePlatform()).toBe('android');
      expect(isNativeShell()).toBe(true);
    });

    it('reads ios from the bridge', () => {
      setUA(IOS_UA);
      setCapacitor({ isNativePlatform: () => true, getPlatform: () => 'ios' });
      expect(getNativePlatform()).toBe('ios');
    });

    it('ignores a web-platform Capacitor object (not a native shell)', () => {
      setUA(ANDROID_UA);
      setCapacitor({ isNativePlatform: () => false, getPlatform: () => 'web' });
      expect(getNativePlatform()).toBeNull();
    });

    it('falls back to the shell user-agent token when the bridge is missing', () => {
      setUA(`${ANDROID_UA} MatchOpsShell/android`);
      expect(getNativePlatform()).toBe('android');
      setUA(`${IOS_UA} MatchOpsShell/ios`);
      expect(getNativePlatform()).toBe('ios');
    });

    /** @edge-case */
    it('survives a bridge that throws and falls back to the user agent', () => {
      setUA(`${ANDROID_UA} MatchOpsShell/android`);
      setCapacitor({ isNativePlatform: () => { throw new Error('bridge gone'); } });
      expect(getNativePlatform()).toBe('android');
    });

    /** @critical - the Capacitor Android shell is the planned Play build: cloud is required there */
    it('treats the Android shell as the Play Store context', () => {
      setUA(ANDROID_UA);
      setCapacitor({ isNativePlatform: () => true, getPlatform: () => 'android' });
      expect(isPlayStoreContext()).toBe(true);
    });

    it('does not treat the iOS shell as the Play Store context', () => {
      setUA(IOS_UA);
      setCapacitor({ isNativePlatform: () => true, getPlatform: () => 'ios' });
      expect(isPlayStoreContext()).toBe(false);
    });

    /** @critical - the existing Play TWA keeps its behaviour */
    it('still treats the TWA (Digital Goods API, no shell) as the Play Store context', () => {
      setUA(ANDROID_UA);
      (window as unknown as { getDigitalGoodsService: () => void }).getDigitalGoodsService = jest.fn();
      expect(getNativePlatform()).toBeNull();
      expect(isPlayStoreContext()).toBe(true);
    });

    it('leaves an Android browser outside the Play Store context', () => {
      setUA(ANDROID_UA);
      expect(isPlayStoreContext()).toBe(false);
    });
  });

  describe('isDigitalGoodsAvailable', () => {
    it('returns false on non-Android platforms', async () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36' },
        configurable: true,
      });
      expect(await isDigitalGoodsAvailable()).toBe(false);
    });

    it('returns false on Android when Digital Goods API not present', async () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      // No getDigitalGoodsService in window
      expect(await isDigitalGoodsAvailable()).toBe(false);
    });

    it('returns true on Android when Digital Goods API is available', async () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      // Mock the Digital Goods API
      const mockService = { getDetails: jest.fn() };
      (window as unknown as { getDigitalGoodsService: (url: string) => Promise<unknown> }).getDigitalGoodsService = jest.fn().mockResolvedValue(mockService);

      expect(await isDigitalGoodsAvailable()).toBe(true);

      // Cleanup
      delete (window as unknown as { getDigitalGoodsService?: unknown }).getDigitalGoodsService;
    });

    it('returns false when Digital Goods API throws', async () => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      // Mock the Digital Goods API to throw
      (window as unknown as { getDigitalGoodsService: (url: string) => Promise<unknown> }).getDigitalGoodsService = jest.fn().mockRejectedValue(new Error('Not available'));

      expect(await isDigitalGoodsAvailable()).toBe(false);

      // Cleanup
      delete (window as unknown as { getDigitalGoodsService?: unknown }).getDigitalGoodsService;
    });
  });

  /**
   * The "Add to Home Screen" guide is for Safari on iOS in a browser tab only.
   * @critical never on Android / the Play TWA / an installed app
   */
  describe('shouldOfferIosHomeScreenGuide', () => {
    const UA = {
      iphoneSafari26: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1',
      iphoneSafari18: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1',
      ipadAsMac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
      iphoneChrome: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
      iphoneFirefox: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) FxiOS/133.0 Mobile/15E148 Safari/605.1.15',
      iphoneEdge: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 EdgiOS/131.0.2903.92 Mobile/15E148 Safari/605.1.15',
      iphoneInstagram: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/15E148 Instagram 360.0.0.0',
      androidChrome: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Safari/605.1.15',
    };
    const originalMatchMedia = window.matchMedia;

    const setNavigator = (userAgent: string, extra: Record<string, unknown> = {}) => {
      Object.defineProperty(global, 'navigator', {
        value: { userAgent, maxTouchPoints: 0, ...extra },
        configurable: true,
        writable: true,
      });
    };
    const setDisplayMode = (standalone: boolean) => {
      window.matchMedia = jest.fn().mockImplementation((query: string) => ({
        matches: standalone && query === '(display-mode: standalone)',
        media: query,
        addEventListener: jest.fn(),
        removeEventListener: jest.fn(),
      })) as unknown as typeof window.matchMedia;
    };

    afterEach(() => {
      window.matchMedia = originalMatchMedia;
      delete (window as unknown as { Capacitor?: unknown }).Capacitor;
    });

    it('is offered in iPhone Safari (iOS 26 and iOS 18) in a browser tab', () => {
      setDisplayMode(false);
      setNavigator(UA.iphoneSafari26, { maxTouchPoints: 5 });
      expect(shouldOfferIosHomeScreenGuide()).toBe(true);
      expect(iosSafariMajorVersion()).toBe(26);
      setNavigator(UA.iphoneSafari18, { maxTouchPoints: 5 });
      expect(shouldOfferIosHomeScreenGuide()).toBe(true);
      expect(iosSafariMajorVersion()).toBe(18);
    });

    it('is offered in iPad Safari that reports a Mac user agent', () => {
      setDisplayMode(false);
      setNavigator(UA.ipadAsMac, { maxTouchPoints: 5 });
      expect(isIOSDevice()).toBe(true);
      expect(shouldOfferIosHomeScreenGuide()).toBe(true);
    });

    it('is not offered once opened from the home screen (standalone)', () => {
      setDisplayMode(true);
      setNavigator(UA.iphoneSafari26, { maxTouchPoints: 5 });
      expect(isStandaloneDisplay()).toBe(true);
      expect(shouldOfferIosHomeScreenGuide()).toBe(false);

      setDisplayMode(false);
      setNavigator(UA.iphoneSafari18, { maxTouchPoints: 5, standalone: true });
      expect(shouldOfferIosHomeScreenGuide()).toBe(false);
    });

    it('is not offered in other iOS browsers or in-app browsers', () => {
      setDisplayMode(false);
      for (const ua of [UA.iphoneChrome, UA.iphoneFirefox, UA.iphoneEdge, UA.iphoneInstagram]) {
        setNavigator(ua, { maxTouchPoints: 5 });
        expect(shouldOfferIosHomeScreenGuide()).toBe(false);
      }
    });

    it('is never offered on Android (Chrome or the Play TWA) or desktop', () => {
      setDisplayMode(false);
      setNavigator(UA.androidChrome, { maxTouchPoints: 5 });
      expect(shouldOfferIosHomeScreenGuide()).toBe(false);
      setDisplayMode(true);
      (window as unknown as { getDigitalGoodsService: () => void }).getDigitalGoodsService = jest.fn();
      try {
        expect(shouldOfferIosHomeScreenGuide()).toBe(false);
      } finally {
        delete (window as unknown as { getDigitalGoodsService?: unknown }).getDigitalGoodsService;
      }
      setDisplayMode(false);
      setNavigator(UA.macSafari, { maxTouchPoints: 0 });
      expect(shouldOfferIosHomeScreenGuide()).toBe(false);
    });

    it('is not offered inside the iOS native shell', () => {
      setDisplayMode(false);
      setNavigator(UA.iphoneSafari26, { maxTouchPoints: 5 });
      (window as unknown as { Capacitor: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'ios',
      };
      expect(shouldOfferIosHomeScreenGuide()).toBe(false);
    });
  });
});
