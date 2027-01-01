import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.test';
import UpdateBanner from './UpdateBanner';

const renderBanner = (props: Partial<React.ComponentProps<typeof UpdateBanner>> = {}) => {
  const onUpdate = jest.fn();
  const onLater = jest.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <UpdateBanner phase="available" onUpdate={onUpdate} onLater={onLater} {...props} />
    </I18nextProvider>
  );
  return { onUpdate, onLater };
};

const updateButton = () => screen.getByRole('button', { name: /^(Päivitä nyt|Update now)$/ });
const laterButton = () => screen.getByRole('button', { name: /^(Myöhemmin|Later)$/ });

/**
 * The prompt shown BEFORE an update (see ServiceWorkerRegistration): what
 * changed, then "Päivitä nyt" or "Myöhemmin".
 */
describe('UpdateBanner', () => {
  it('shows the "update available" title and the notes', () => {
    renderBanner({ notes: ['Some fixes', 'Another fix'] });
    expect(screen.getByText(/Päivitys saatavilla|Update available/)).toBeInTheDocument();
    expect(screen.getByText('Some fixes')).toBeInTheDocument();
    expect(screen.getByText('Another fix')).toBeInTheDocument();
  });

  it('starts every line at the left edge, with the label in bold and no bullets', () => {
    renderBanner({ notes: ['Maalivahti: voit vaihtaa: kahdesti.', 'Pieniä korjauksia.'] });
    expect(screen.getByText('Maalivahti:')).toHaveClass('font-semibold');
    expect(screen.getAllByRole('listitem').map((li) => li.textContent)).toEqual([
      'Maalivahti: voit vaihtaa: kahdesti.',
      'Pieniä korjauksia.',
    ]);
  });

  it('shows the generic message when there are no notes', () => {
    renderBanner();
    expect(screen.getByText(/Uusia ominaisuuksia|New features/)).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('has exactly two buttons: update now and later', () => {
    renderBanner({ notes: ['Some fixes'] });
    expect(screen.getAllByRole('button')).toHaveLength(2);
    expect(updateButton()).toBeEnabled();
    expect(laterButton()).toBeEnabled();
  });

  /** @critical */
  it('"Päivitä nyt" asks for the update', () => {
    const { onUpdate, onLater } = renderBanner();
    fireEvent.click(updateButton());
    expect(onUpdate).toHaveBeenCalledTimes(1);
    expect(onLater).not.toHaveBeenCalled();
  });

  it('"Myöhemmin" postpones', () => {
    const { onUpdate, onLater } = renderBanner();
    fireEvent.click(laterButton());
    expect(onLater).toHaveBeenCalledTimes(1);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  it('while updating: both buttons disabled, the button says so', () => {
    renderBanner({ phase: 'updating' });
    const buttons = screen.getAllByRole('button');
    expect(buttons).toHaveLength(2);
    buttons.forEach((b) => expect(b).toBeDisabled());
    expect(screen.getByRole('button', { name: /Päivitetään|Updating/ })).toBeInTheDocument();
  });

  it('after a try that did not finish: "Päivitä nyt" again, with a short note', () => {
    renderBanner({ notReady: true });
    expect(updateButton()).toBeEnabled();
    expect(screen.getByText(/ei ole vielä valmis|isn't ready yet/)).toBeInTheDocument();
  });

  it('no note normally', () => {
    renderBanner();
    expect(screen.queryByText(/ei ole vielä valmis|isn't ready yet/)).not.toBeInTheDocument();
  });

  it('a test version without notes says so', () => {
    renderBanner({ testVersion: true });
    expect(screen.getByText(/Uusi testiversio on ladattu|new test version/)).toBeInTheDocument();
  });

  it('after an update: "Päivitetty", the notes and only "Selvä"', () => {
    const { onUpdate, onLater } = renderBanner({ phase: 'updated', notes: ['Some fixes'] });
    expect(screen.getByText(/^(Päivitetty|Updated)$/)).toBeInTheDocument();
    expect(screen.getByText('Some fixes')).toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(1);
    fireEvent.click(screen.getByRole('button', { name: /^(Selvä|OK)$/ }));
    expect(onLater).toHaveBeenCalledTimes(1);
    expect(onUpdate).not.toHaveBeenCalled();
  });

  /** Not a dialog: it must not count as "a dialog is open" for the calm-moment check. */
  it('is a status card, not a dialog', () => {
    renderBanner();
    expect(screen.getByRole('status')).toBeInTheDocument();
    expect(screen.queryByRole('dialog')).not.toBeInTheDocument();
    expect(screen.queryByRole('alertdialog')).not.toBeInTheDocument();
  });

  /** A long translation must not push the buttons off a small phone. @edge-case */
  it('caps its height to the screen and scrolls the list inside', () => {
    renderBanner({ notes: ['One', 'Two', 'Three'] });
    const root = screen.getByRole('status');
    expect(root.style.maxHeight).toContain('100dvh');
    expect(screen.getByRole('list')).toHaveClass('overflow-y-auto');
  });

  /** On Home the card is in the page flow and still leaves room for the main action. */
  it('docked on Home: in the page flow, capped, the list scrolls inside', () => {
    renderBanner({ notes: ['One', 'Two', 'Three'], docked: true });
    const root = screen.getByRole('status');
    expect(root.style.position).toBe('');
    expect(root.style.maxHeight).toBe('55dvh');
    expect(screen.getByRole('list')).toHaveClass('overflow-y-auto');
  });
});
