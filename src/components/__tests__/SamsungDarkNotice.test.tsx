/**
 * Render tests for SamsungDarkNotice - shown only in Samsung Internet while
 * its force dark repaints the app.
 *
 * @module components/__tests__/SamsungDarkNotice
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import SamsungDarkNotice from '../SamsungDarkNotice';
import { SAMSUNG_DARK_NOTICE_DISMISSED_KEY } from '@/utils/samsungDarkNotice';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => (typeof fallback === 'string' ? fallback : key),
  }),
}));

const SAMSUNG_UA =
  'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/27.0 Chrome/125.0.0.0 Mobile Safari/537.36';

const originalUA = navigator.userAgent;
const originalMatchMedia = window.matchMedia;

function setUserAgent(ua: string) {
  Object.defineProperty(window.navigator, 'userAgent', { value: ua, configurable: true });
}

function setPrefersDark(dark: boolean) {
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: dark && query.includes('dark'),
    media: query,
    onchange: null,
    addListener: jest.fn(),
    removeListener: jest.fn(),
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
    dispatchEvent: jest.fn(),
  }));
}

describe('SamsungDarkNotice', () => {
  beforeEach(() => {
    localStorage.clear();
    setPrefersDark(false);
  });

  afterEach(() => {
    setUserAgent(originalUA);
    window.matchMedia = originalMatchMedia;
  });

  /** @critical */
  it('shows in Samsung Internet with both buttons', () => {
    setUserAgent(SAMSUNG_UA);
    render(<SamsungDarkNotice />);

    expect(screen.getByTestId('samsung-dark-notice')).toBeInTheDocument();
    expect(screen.getByText('Colours look wrong?')).toBeInTheDocument();
    expect(screen.getByText(/Samsung Internet's dark mode/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Open in Chrome' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument();
  });

  it('renders nothing in the default (non-Samsung) browser', () => {
    render(<SamsungDarkNotice />);
    expect(screen.queryByTestId('samsung-dark-notice')).not.toBeInTheDocument();
  });

  it('renders nothing when Samsung Internet reports dark', () => {
    setUserAgent(SAMSUNG_UA);
    setPrefersDark(true);
    render(<SamsungDarkNotice />);
    expect(screen.queryByTestId('samsung-dark-notice')).not.toBeInTheDocument();
  });

  it('"Close" hides it and it stays hidden on the next visit', () => {
    setUserAgent(SAMSUNG_UA);
    const { unmount } = render(<SamsungDarkNotice />);

    fireEvent.click(screen.getByRole('button', { name: 'Close' }));
    expect(screen.queryByTestId('samsung-dark-notice')).not.toBeInTheDocument();
    expect(localStorage.getItem(SAMSUNG_DARK_NOTICE_DISMISSED_KEY)).toBe('1');
    unmount();

    render(<SamsungDarkNotice />);
    expect(screen.queryByTestId('samsung-dark-notice')).not.toBeInTheDocument();
  });
});
