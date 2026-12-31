/**
 * Tests for OfflineGraceBanner (auth grace period banner).
 *
 * jsdom does not load globals.css, so these tests cannot measure the real height.
 * They guard the inline style that defeated the old global `body > div { height: 100% }`
 * rule (now scoped to #app-root, review 10.9 - the guard stays); without it the banner was full-screen and blocked every tap offline. It must
 * be inline: a Tailwind class (layered) loses to the unlayered global rule.
 *
 * @module components/__tests__/OfflineGraceBanner
 */

import React from 'react';
import { render, screen } from '@testing-library/react';
import OfflineGraceBanner from '../OfflineGraceBanner';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => fallback ?? key,
  }),
}));

describe('OfflineGraceBanner', () => {
  it('shows the offline message', () => {
    render(<OfflineGraceBanner />);
    expect(screen.getByRole('status')).toHaveTextContent(
      'Offline — changes saved locally, will sync when connected',
    );
  });

  /**
   * Regression: the banner is a direct child of <body>, so without an explicit
   * height the old global `body > div { height: 100% }` rule made it cover the whole
   * screen and swallow every tap (review 2026-11, item 1.1).
   * @critical
   */
  it('has an inline auto height so the global body > div rule cannot make it full-screen', () => {
    render(<OfflineGraceBanner />);
    const banner = screen.getByTestId('offline-grace-banner');
    expect(banner).toHaveClass('fixed', 'top-0');
    expect(banner.style.height).toBe('auto');
    // The global rule also sets display:flex/column; block keeps layout independent of it.
    expect(banner.style.display).toBe('block');
  });

  /** In a match the line lies over the view: no space taken, no tap caught. @critical */
  it.each(['field', 'clock'] as const)('in the match (%s) it takes no space and no taps', (place) => {
    render(<OfflineGraceBanner place={place} />);
    const line = screen.getByRole('status');
    expect(line).toHaveClass('pointer-events-none', place === 'field' ? 'absolute' : 'fixed');
  });

  it('on Home it is in the page flow', () => {
    render(<OfflineGraceBanner place="home" />);
    const line = screen.getByRole('status');
    expect(line).not.toHaveClass('fixed');
    expect(line).not.toHaveClass('absolute');
  });
});
