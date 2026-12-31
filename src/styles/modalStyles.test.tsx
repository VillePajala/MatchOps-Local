/**
 * Safe areas: the root layout sets viewport-fit=cover and a black-translucent
 * iOS status bar, so in the iOS home-screen app full-screen surfaces run under
 * the status bar / Dynamic Island and the home indicator. The shared modal
 * surfaces must pad themselves by env(safe-area-inset-*) - 0 off iOS, so other
 * devices are unchanged.
 * @critical
 */
import React from 'react';
import { act, render, screen } from '@testing-library/react';
import i18n from '@/i18n';
import '@testing-library/jest-dom';
import {
  modalContainerStyle,
  dialogActionsStyle,
  dialogContainerStyle,
  SAFE_AREA_PAD_Y,
  ModalContainer,
  DialogBackdrop,
  WizardBackdrop,
  titleStyleFor,
  titleStyle,
  CollapsibleModalHeader,
} from './modalStyles';

describe('dialog card and its buttons', () => {
  it('a row whose label does not fit wraps UPWARDS: the action on top, cancel at the bottom', () => {
    const classes = dialogActionsStyle.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['flex', 'flex-wrap-reverse', '*:min-w-fit', '*:grow']));
  });

  it('the card keeps its side margins in any backdrop and scrolls when taller than the screen', () => {
    const classes = dialogContainerStyle.split(' ');
    expect(classes).toEqual(expect.arrayContaining(['w-[calc(100%-2rem)]', 'max-h-[calc(100dvh-2rem)]', 'overflow-y-auto']));
  });
});

describe('modal safe-area padding', () => {
  it('the full-screen modal surface pads top and bottom by the safe-area insets', () => {
    expect(SAFE_AREA_PAD_Y).toContain('pt-[env(safe-area-inset-top)]');
    expect(SAFE_AREA_PAD_Y).toContain('pb-[env(safe-area-inset-bottom)]');
    expect(modalContainerStyle).toContain(SAFE_AREA_PAD_Y);
  });

  it('ModalContainer renders that surface', () => {
    render(
      <ModalContainer aria-label="Test">
        <p>body</p>
      </ModalContainer>,
    );
    const surface = screen.getByRole('dialog', { name: 'Test' }).firstElementChild as HTMLElement;
    expect(surface.className).toContain('pt-[env(safe-area-inset-top)]');
    expect(surface.className).toContain('pb-[env(safe-area-inset-bottom)]');
  });

  it.each([
    ['DialogBackdrop', DialogBackdrop],
    ['WizardBackdrop', WizardBackdrop],
  ] as const)('%s keeps its 16px gutter and grows it to the insets', (_name, Backdrop) => {
    render(
      <Backdrop>
        <p>card</p>
      </Backdrop>,
    );
    const inner = screen.getByText('card').parentElement as HTMLElement;
    expect(inner.className).toContain('pt-[max(1rem,env(safe-area-inset-top))]');
    expect(inner.className).toContain('pb-[max(1rem,env(safe-area-inset-bottom))]');
    expect(inner.className).toContain('px-4');
  });
});

describe('modal title size steps (r23)', () => {
  it('a short title keeps the default size', () => {
    expect(titleStyleFor('Practice session')).toBe(titleStyle);
  });

  it('a long title of short words takes one step down', () => {
    expect(titleStyleFor('Pelaajien arviointi ottelussa')).toContain('text-[clamp(1.375rem,6.4vw,1.625rem)]');
  });

  /** @edge-case "Harjoitustapahtuma" broke "Harjoitustapahtum / a" at 360 px. */
  it('a title with an 18+ letter word takes two steps down', () => {
    expect(titleStyleFor('Harjoitustapahtuma')).toContain('text-[clamp(1.25rem,5.6vw,1.625rem)]');
    expect(titleStyleFor('Uusi harjoitustapahtuma')).toContain('text-[clamp(1.25rem,5.6vw,1.625rem)]');
  });

  it('a hyphenated compound can wrap at its hyphen, so it is not one long word', () => {
    expect(titleStyleFor('Harjoitus-tapahtuma')).toContain('text-[clamp(1.375rem,6.4vw,1.625rem)]');
  });

  it('a non-string title keeps the default size', () => {
    expect(titleStyleFor(<span>x</span>)).toBe(titleStyle);
  });
});

describe('modal title hyphenation (r23)', () => {
  afterEach(async () => {
    await act(async () => {
      await i18n.changeLanguage('en');
    });
  });

  /** @edge-case Soft hyphens are for the eye only; the heading's name stays plain. */
  it('in Finnish, shows syllable break points but keeps the accessible name plain', async () => {
    await act(async () => {
      await i18n.changeLanguage('fi');
    });
    render(<CollapsibleModalHeader title="Harjoitustapahtuma" onClose={() => {}} back />);
    const heading = screen.getByRole('heading', { name: 'Harjoitustapahtuma' });
    expect(heading).toHaveClass('hyphens-auto');
    expect(heading.querySelector('[aria-hidden="true"]')?.textContent).toBe('Har\u00ADjoi\u00ADtus\u00ADta\u00ADpah\u00ADtu\u00ADma');
  });

  it('in English, renders the title as it is', () => {
    render(<CollapsibleModalHeader title="Practice session" onClose={() => {}} back />);
    const heading = screen.getByRole('heading', { name: 'Practice session' });
    expect(heading.textContent).toBe('Practice session');
    expect(heading.querySelector('[aria-hidden="true"]')).toBeNull();
  });
});
