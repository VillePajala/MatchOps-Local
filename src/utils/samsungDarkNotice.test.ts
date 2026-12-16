/**
 * Show/hide logic and the "Open in Chrome" intent link for the Samsung
 * Internet force-dark notice.
 */
import {
  SAMSUNG_DARK_NOTICE_DISMISSED_KEY,
  buildOpenInChromeUrl,
  dismissSamsungDarkNotice,
  isSamsungDarkNoticeDismissed,
  shouldShowSamsungDarkNotice,
} from './samsungDarkNotice';
import logger from '@/utils/logger';

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { warn: jest.fn(), debug: jest.fn(), error: jest.fn(), log: jest.fn(), info: jest.fn() },
}));

const SAMSUNG_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36';
const CHROME_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

describe('shouldShowSamsungDarkNotice', () => {
  /** @critical the only case the notice exists for */
  it('shows in Samsung Internet reporting light (force dark active)', () => {
    expect(shouldShowSamsungDarkNotice({ userAgent: SAMSUNG_UA, prefersDark: false, dismissed: false })).toBe(true);
  });

  it('hides in Samsung Internet reporting dark (site theme already allowed)', () => {
    expect(shouldShowSamsungDarkNotice({ userAgent: SAMSUNG_UA, prefersDark: true, dismissed: false })).toBe(false);
  });

  it('hides in Chrome', () => {
    expect(shouldShowSamsungDarkNotice({ userAgent: CHROME_UA, prefersDark: false, dismissed: false })).toBe(false);
  });

  it('hides once dismissed', () => {
    expect(shouldShowSamsungDarkNotice({ userAgent: SAMSUNG_UA, prefersDark: false, dismissed: true })).toBe(false);
  });

  it('hides in the test environment (jsdom user agent)', () => {
    expect(shouldShowSamsungDarkNotice({ userAgent: navigator.userAgent, prefersDark: false, dismissed: false })).toBe(false);
  });
});

describe('dismissal flag', () => {
  beforeEach(() => localStorage.clear());

  /** @edge-case blocked storage must not crash Home */
  it('treats unreadable storage as not dismissed and survives a failed write', () => {
    jest.spyOn(window.localStorage, 'getItem').mockImplementationOnce(() => {
      throw new Error('SecurityError');
    });
    jest.spyOn(window.localStorage, 'setItem').mockImplementationOnce(() => {
      throw new Error('QuotaExceededError');
    });
    expect(isSamsungDarkNoticeDismissed()).toBe(false);
    expect(() => dismissSamsungDarkNotice()).not.toThrow();
    expect(logger.warn).toHaveBeenCalledTimes(1);
  });

  it('is not dismissed by default and is remembered after dismissing', () => {
    expect(isSamsungDarkNoticeDismissed()).toBe(false);
    dismissSamsungDarkNotice();
    expect(localStorage.getItem(SAMSUNG_DARK_NOTICE_DISMISSED_KEY)).toBe('1');
    expect(isSamsungDarkNoticeDismissed()).toBe(true);
  });
});

describe('buildOpenInChromeUrl', () => {
  it('builds a Chrome intent with the current page and a fallback back to it', () => {
    const url = buildOpenInChromeUrl({
      protocol: 'https:',
      host: 'app.match-ops.com',
      pathname: '/',
      search: '?a=1&b=2',
      href: 'https://app.match-ops.com/?a=1&b=2',
    });
    expect(url).toBe(
      'intent://app.match-ops.com/?a=1&b=2#Intent;scheme=https;package=com.android.chrome;' +
        'S.browser_fallback_url=https%3A%2F%2Fapp.match-ops.com%2F%3Fa%3D1%26b%3D2;end',
    );
  });

  it('keeps the page scheme on an http origin (LAN dev server)', () => {
    const url = buildOpenInChromeUrl({
      protocol: 'http:',
      host: '192.168.1.5:3000',
      pathname: '/',
      search: '',
      href: 'http://192.168.1.5:3000/',
    });
    expect(url).toContain('intent://192.168.1.5:3000/#Intent;scheme=http;');
  });

  it('returns null when there is no host', () => {
    expect(buildOpenInChromeUrl({ protocol: 'https:', host: '', pathname: '/', search: '', href: '' })).toBeNull();
  });

  it('returns null for a non-web scheme', () => {
    expect(
      buildOpenInChromeUrl({ protocol: 'file:', host: 'x', pathname: '/', search: '', href: 'file://x/' }),
    ).toBeNull();
  });
});
