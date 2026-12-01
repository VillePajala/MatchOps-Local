/**
 * Safe areas: the root layout sets viewport-fit=cover and a black-translucent
 * iOS status bar, so in the iOS home-screen app full-screen surfaces run under
 * the status bar / Dynamic Island and the home indicator. The shared modal
 * surfaces must pad themselves by env(safe-area-inset-*) - 0 off iOS, so other
 * devices are unchanged.
 * @critical
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';
import {
  modalContainerStyle,
  SAFE_AREA_PAD_Y,
  ModalContainer,
  DialogBackdrop,
  WizardBackdrop,
} from './modalStyles';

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
