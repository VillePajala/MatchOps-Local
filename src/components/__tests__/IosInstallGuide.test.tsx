/**
 * The iPhone "Add to Home Screen" guide (audit D2): the Home card shows only
 * in iOS Safari in a browser tab, closing it is remembered, and the sheet
 * shows both Safari menus with this Safari's menu first.
 *
 * @integration
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import { IosInstallCard, IosInstallGuideSheet, IosInstallStartCard } from '../IosInstallGuide';

const UA_IOS26 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const UA_IOS18 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';
const UA_ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const originalNavigator = global.navigator;
const originalMatchMedia = window.matchMedia;

function setDevice(userAgent: string, standalone = false) {
  Object.defineProperty(global, 'navigator', {
    value: { ...originalNavigator, userAgent, maxTouchPoints: 5, language: 'fi' },
    configurable: true,
    writable: true,
  });
  window.matchMedia = jest.fn().mockImplementation((query: string) => ({
    matches: standalone && query === '(display-mode: standalone)',
    media: query,
    addEventListener: jest.fn(),
    removeEventListener: jest.fn(),
  })) as unknown as typeof window.matchMedia;
}

describe('IosInstallCard', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    Object.defineProperty(global, 'navigator', { value: originalNavigator, configurable: true, writable: true });
    window.matchMedia = originalMatchMedia;
    window.localStorage.clear();
  });

  /** @critical shown in iPhone Safari; closing it is remembered on the device */
  it('shows in iPhone Safari, opens the guide and stays closed once dismissed', async () => {
    setDevice(UA_IOS26);
    const { unmount } = render(<IosInstallCard />);
    expect(await screen.findByTestId('ios-install-card')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('ios-install-card-open'));
    });
    expect(screen.getByTestId('ios-install-guide')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('ios-install-guide-close'));
    });
    expect(screen.queryByTestId('ios-install-guide')).not.toBeInTheDocument();
    // Closing the sheet is not dismissing the card.
    expect(screen.getByTestId('ios-install-card')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('ios-install-card-dismiss'));
    });
    expect(screen.queryByTestId('ios-install-card')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('matchops.iosInstallGuide.dismissed')).toBe('1');
    unmount();

    render(<IosInstallCard />);
    await act(async () => {});
    expect(screen.queryByTestId('ios-install-card')).not.toBeInTheDocument();
  });

  /** @critical never in the home-screen app, on Android or in the Play app */
  it.each([
    ['the iPhone home-screen app', UA_IOS26, true],
    ['Android Chrome', UA_ANDROID, false],
    ['the Play app (TWA, standalone)', UA_ANDROID, true],
  ])('is not shown in %s', async (_label, ua, standalone) => {
    setDevice(ua, standalone);
    render(<IosInstallCard />);
    await act(async () => {});
    expect(screen.queryByTestId('ios-install-card')).not.toBeInTheDocument();
  });
});

describe('IosInstallStartCard (first screen, signed out)', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    Object.defineProperty(global, 'navigator', { value: originalNavigator, configurable: true, writable: true });
    window.matchMedia = originalMatchMedia;
    window.localStorage.clear();
  });

  /** @critical the signed-out coach in iPhone Safari is told to add first, with the sign-in wording */
  it('shows in iPhone Safari and opens the sheet with the signed-out last step', async () => {
    setDevice(UA_IOS26);
    render(<IosInstallStartCard />);
    expect(await screen.findByTestId('ios-install-start-card')).toBeInTheDocument();
    expect(screen.getByText('Add MatchOps to the Home Screen first')).toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('ios-install-start-open'));
    });
    expect(screen.getByTestId('ios-install-guide')).toBeInTheDocument();
    expect(
      screen.getByText('Then open MatchOps from its Home Screen icon and create your account or sign in only there.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sign in again/)).not.toBeInTheDocument();
  });

  /** @critical "Continue in Safari" is remembered on this device, apart from the Home card */
  it('stays hidden after "Continue in Safari", and the Home card still shows', async () => {
    setDevice(UA_IOS26);
    const { unmount } = render(<IosInstallStartCard />);
    await act(async () => {
      fireEvent.click(await screen.findByTestId('ios-install-start-dismiss'));
    });
    expect(screen.queryByTestId('ios-install-start-card')).not.toBeInTheDocument();
    expect(window.localStorage.getItem('matchops.iosInstallGuide.startDismissed')).toBe('1');
    unmount();

    const { unmount: unmount2 } = render(<IosInstallStartCard />);
    await act(async () => {});
    expect(screen.queryByTestId('ios-install-start-card')).not.toBeInTheDocument();
    unmount2();

    // The Home card is the backup for a coach who skipped the first one.
    render(<IosInstallCard />);
    expect(await screen.findByTestId('ios-install-card')).toBeInTheDocument();
  });

  /** @critical never in the home-screen app, on Android or in the Play app */
  it.each([
    ['the iPhone home-screen app', UA_IOS26, true],
    ['Android Chrome', UA_ANDROID, false],
    ['the Play app (TWA, standalone)', UA_ANDROID, true],
  ])('is not shown in %s', async (_label, ua, standalone) => {
    setDevice(ua, standalone);
    render(<IosInstallStartCard />);
    await act(async () => {});
    expect(screen.queryByTestId('ios-install-start-card')).not.toBeInTheDocument();
  });
});

describe('IosInstallGuideSheet', () => {
  afterEach(() => {
    Object.defineProperty(global, 'navigator', { value: originalNavigator, configurable: true, writable: true });
    window.matchMedia = originalMatchMedia;
  });

  it('shows both Safari menus, this Safari first', () => {
    setDevice(UA_IOS18);
    const onClose = jest.fn();
    const { unmount } = render(<IosInstallGuideSheet onClose={onClose} />);
    const headings = screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent);
    expect(headings).toEqual(['iOS 18 and earlier', 'iOS 26']);
    unmount();

    setDevice(UA_IOS26);
    render(<IosInstallGuideSheet onClose={onClose} />);
    expect(screen.getAllByRole('heading', { level: 3 }).map((h) => h.textContent)).toEqual(['iOS 26', 'iOS 18 and earlier']);
    expect(screen.getByText('Leave the Open as Web App option on and press Add.')).toBeInTheDocument();
  });

  it('keeps the signed-in last step by default (Home and Settings)', () => {
    setDevice(UA_IOS26);
    render(<IosInstallGuideSheet onClose={jest.fn()} />);
    expect(screen.getByText(/sign in again with the same email/)).toBeInTheDocument();
    expect(screen.queryByText(/Create your account or sign in only there/)).not.toBeInTheDocument();
  });

  it('closes from the backdrop and Escape', async () => {
    setDevice(UA_IOS26);
    const onClose = jest.fn();
    render(<IosInstallGuideSheet onClose={onClose} />);
    fireEvent.click(screen.getByTestId('ios-install-guide-backdrop'));
    fireEvent.keyDown(window, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });
});
