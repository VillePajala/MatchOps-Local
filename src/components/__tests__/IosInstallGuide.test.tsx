/**
 * The iPhone "Add to Home Screen" bottom sheet (audit D2, C20): only this
 * Safari's menu, the last step worded for a signed-out or a signed-in coach,
 * and "Continue in Safari" + the sign-in-again note when the overlay shows it.
 * When the install overlay shows it: InstallPrompt.test.
 *
 * @integration
 */

import React from 'react';
import { render, screen, fireEvent, waitFor, act } from '@testing-library/react';
import i18n from '@/i18n';
import { IosInstallGuideSheet } from '../IosInstallGuide';
import { useModalHardwareBack, __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import { AndroidBackHistory } from '../../../tests/utils/androidBackHistory';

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

  const stepTexts = () =>
    Array.from(screen.getByTestId('ios-install-steps').querySelectorAll('li')).map((li) => li.textContent);

  /** @critical only the detected Safari's menu, never both */
  it('iOS 18 and earlier: the Share button in the bottom bar, three steps', () => {
    setDevice(UA_IOS18);
    render(<IosInstallGuideSheet signedOut fromPrompt onClose={jest.fn()} />);
    expect(stepTexts()).toEqual([
      '1Press the Share button  in the bottom bar.',
      '2Choose Add to Home Screen.',
      '3Open MatchOps from its Home Screen icon and sign in or create an account.',
    ]);
    expect(screen.getByTestId('ios-install-share-glyph')).toBeInTheDocument();
    expect(screen.queryByText(/three-dot/)).not.toBeInTheDocument();
  });

  /** @critical only the detected Safari's menu, never both */
  it('iOS 26: the three-dot menu, three steps', () => {
    setDevice(UA_IOS26);
    render(<IosInstallGuideSheet signedOut fromPrompt onClose={jest.fn()} />);
    expect(stepTexts()).toEqual([
      '1Press the three-dot button (⋯) next to the address bar and choose Share.',
      '2Choose Add to Home Screen, leave the Open as Web App option on and press Add.',
      '3Open MatchOps from its Home Screen icon and sign in or create an account.',
    ]);
    expect(screen.queryByText(/in the bottom bar/)).not.toBeInTheDocument();
  });

  /** @critical the owner-approved order: add first, sign in only then; Continue in Safari + the honest note */
  it('from the prompt, signed out: title, why, Continue in Safari and the sign-in-again note', () => {
    setDevice(UA_IOS26);
    const onClose = jest.fn();
    render(<IosInstallGuideSheet signedOut fromPrompt onClose={onClose} />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Add MatchOps to your Home Screen first, then sign in');
    expect(screen.getByText('Then MatchOps opens from its icon, and you stay signed in.')).toBeInTheDocument();
    expect(screen.getByTestId('ios-install-safari-note')).toHaveTextContent(
      'If you create your account in Safari, sign in again when you open MatchOps from the Home Screen.',
    );
    fireEvent.click(screen.getByRole('button', { name: 'Continue in Safari' }));
    expect(onClose).toHaveBeenCalledTimes(1);
    expect(screen.queryByText('Not now')).not.toBeInTheDocument();
  });

  it('signed in (Settings): the plain title, "sign in again" last step, Close and no note', () => {
    setDevice(UA_IOS26);
    render(<IosInstallGuideSheet onClose={jest.fn()} />);
    expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent('Add MatchOps to the Home Screen');
    expect(screen.getByText(/sign in again with the same email/)).toBeInTheDocument();
    expect(screen.getByTestId('ios-install-guide-close')).toHaveTextContent('Close');
    expect(screen.queryByTestId('ios-install-safari-note')).not.toBeInTheDocument();
  });

  /** @critical the owner-approved Finnish wording, word for word (C20) */
  it('in Finnish: the owner-approved strings', async () => {
    setDevice(UA_IOS18);
    await act(async () => {
      await i18n.changeLanguage('fi');
    });
    try {
      render(<IosInstallGuideSheet signedOut fromPrompt onClose={jest.fn()} />);
      expect(screen.getByRole('heading', { level: 2 })).toHaveTextContent(
        'Lisää MatchOps ensin Koti-valikkoon, kirjaudu vasta sitten',
      );
      expect(screen.getByText('Silloin MatchOps aukeaa kuvakkeesta, ja pysyt kirjautuneena.')).toBeInTheDocument();
      expect(stepTexts()).toEqual([
        '1Paina alapalkin Jaa-painiketta .',
        '2Valitse Lisää Koti-valikkoon.',
        '3Avaa MatchOps Koti-valikon kuvakkeesta ja kirjaudu sisään tai luo tili.',
      ]);
      expect(screen.getByRole('button', { name: 'Jatka Safarissa' })).toBeInTheDocument();
      expect(screen.getByTestId('ios-install-safari-note')).toHaveTextContent(
        'Jos luot tilin Safarissa, kirjaudu uudelleen, kun avaat MatchOpsin Koti-valikosta.',
      );
    } finally {
      await act(async () => {
        await i18n.changeLanguage('en');
      });
    }
  });

  it('closes from the backdrop and Escape', async () => {
    setDevice(UA_IOS26);
    const onClose = jest.fn();
    render(<IosInstallGuideSheet onClose={onClose} />);
    fireEvent.click(screen.getByTestId('ios-install-guide-backdrop'));
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(onClose).toHaveBeenCalledTimes(2));
  });

  /** Opened over Settings: the swipe back in Safari takes the guide only. @critical */
  it.each([
    [false, 1],
    [true, 0],
  ])('a back closes the guide alone over Settings; the prompt (fromPrompt %s) holds no step', async (fromPrompt, closed) => {
    __resetModalHardwareBackForTests();
    const h = new AndroidBackHistory().install();
    setDevice(UA_IOS26);
    const onClose = jest.fn();
    const onCloseSettings = jest.fn();
    function Settings() {
      useModalHardwareBack(true, onCloseSettings);
      return null;
    }
    const view = render(<Settings />);
    try {
      view.rerender(
        <>
          <Settings />
          <IosInstallGuideSheet fromPrompt={fromPrompt} onClose={onClose} />
        </>,
      );
      await h.settle();
      await h.userBack();
      expect(onClose).toHaveBeenCalledTimes(closed);
      expect(onCloseSettings).toHaveBeenCalledTimes(1 - closed);
    } finally {
      view.unmount();
      h.uninstall();
      __resetModalHardwareBackForTests();
    }
  });
});
