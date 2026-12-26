/**
 * The iPhone "Add to Home Screen" steps (audit D2): both Safari menus with
 * this Safari's menu first, and the last step worded for a signed-out or a
 * signed-in coach. When the install overlay shows them: InstallPrompt.test.
 *
 * @integration
 */

import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { IosInstallGuideSheet } from '../IosInstallGuide';

const UA_IOS26 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_6 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/26.0 Mobile/15E148 Safari/604.1';
const UA_IOS18 =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_3 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.3 Mobile/15E148 Safari/604.1';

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

  it('words the last step for a signed-out coach', () => {
    setDevice(UA_IOS26);
    render(<IosInstallGuideSheet signedOut onClose={jest.fn()} />);
    expect(
      screen.getByText('Then open MatchOps from its Home Screen icon and create your account or sign in only there.'),
    ).toBeInTheDocument();
    expect(screen.queryByText(/sign in again/)).not.toBeInTheDocument();
  });

  it('keeps the signed-in last step by default (overlay when signed in, Settings)', () => {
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
