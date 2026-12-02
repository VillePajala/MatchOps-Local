import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { I18nextProvider } from 'react-i18next';
import i18n from '../i18n.test';
import UpdateBanner from './UpdateBanner';

const renderBanner = (props: Partial<React.ComponentProps<typeof UpdateBanner>> = {}) => {
  const onAcknowledge = jest.fn();
  render(
    <I18nextProvider i18n={i18n}>
      <UpdateBanner onAcknowledge={onAcknowledge} {...props} />
    </I18nextProvider>
  );
  return { onAcknowledge };
};

/**
 * The banner is information shown AFTER the app updated itself: no install
 * step, one acknowledge button.
 */
describe('UpdateBanner', () => {
  it('shows the "updated" title and the notes', () => {
    renderBanner({ notes: ['Some fixes', 'Another fix'] });
    expect(screen.getByText(/Päivitetty|Updated/)).toBeInTheDocument();
    expect(screen.getByText('Some fixes')).toBeInTheDocument();
    expect(screen.getByText('Another fix')).toBeInTheDocument();
  });

  it('shows the generic message when there are no notes', () => {
    renderBanner();
    expect(screen.getByText(/Uusia ominaisuuksia|New features/)).toBeInTheDocument();
    expect(screen.queryByRole('list')).not.toBeInTheDocument();
  });

  it('has no install or reload step - only the acknowledge button and the close X', () => {
    renderBanner({ notes: ['Some fixes'] });
    expect(screen.queryByRole('button', { name: /install|asenna|reload|lataa/i })).not.toBeInTheDocument();
    expect(screen.getAllByRole('button')).toHaveLength(2);
  });

  it('acknowledges with the Selvä button', () => {
    const { onAcknowledge } = renderBanner({ notes: ['Some fixes'] });
    fireEvent.click(screen.getByRole('button', { name: /^(Selvä|OK)$/ }));
    expect(onAcknowledge).toHaveBeenCalledTimes(1);
  });

  it('acknowledges with the close X too', () => {
    const { onAcknowledge } = renderBanner();
    fireEvent.click(screen.getByRole('button', { name: /sulje|dismiss/i }));
    expect(onAcknowledge).toHaveBeenCalledTimes(1);
  });

  /** A long translation must not push the button off a small phone. @edge-case */
  it('caps its height to the screen and scrolls the list inside', () => {
    renderBanner({ notes: ['One', 'Two', 'Three'] });
    const root = screen.getByRole('status');
    expect(root.style.maxHeight).toContain('100dvh');
    expect(screen.getByRole('list')).toHaveClass('overflow-y-auto');
  });
});
