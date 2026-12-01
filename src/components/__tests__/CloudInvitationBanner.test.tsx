/**
 * Tests for CloudInvitationBanner - the "move your data to the cloud"
 * invitation for existing local-mode users (owner decision 2026-12-01).
 *
 * @module components/__tests__/CloudInvitationBanner
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import CloudInvitationBanner from '../CloudInvitationBanner';
import { CLOUD_INVITE_SNOOZE_MS } from '@/config/backendConfig';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string) => (typeof fallback === 'string' ? fallback : key),
  }),
}));

const SNOOZE_KEY = 'matchops_cloud_invite_snoozed_at';

describe('CloudInvitationBanner', () => {
  beforeEach(() => {
    localStorage.clear();
  });

  /**
   * Existing local user: the invitation shows, explains why, and its action
   * starts the existing local → cloud flow (sign-in, then the migration wizard).
   * @critical
   */
  it('shows the invitation and "Move to the cloud" starts the move', () => {
    const onMoveToCloud = jest.fn();
    render(<CloudInvitationBanner onMoveToCloud={onMoveToCloud} />);

    expect(screen.getByTestId('cloud-invitation')).toBeInTheDocument();
    expect(screen.getByText('Move your data to the cloud')).toBeInTheDocument();
    expect(screen.getByText(/iPhone browser/)).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Move to the cloud' }));
    expect(onMoveToCloud).toHaveBeenCalledTimes(1);
  });

  it('"Not now" hides it and snoozes it', () => {
    const onMoveToCloud = jest.fn();
    const { unmount } = render(<CloudInvitationBanner onMoveToCloud={onMoveToCloud} />);

    fireEvent.click(screen.getByRole('button', { name: 'Not now' }));
    expect(screen.queryByTestId('cloud-invitation')).not.toBeInTheDocument();
    expect(onMoveToCloud).not.toHaveBeenCalled();
    unmount();

    // Still snoozed on the next visit to Home.
    render(<CloudInvitationBanner onMoveToCloud={onMoveToCloud} />);
    expect(screen.queryByTestId('cloud-invitation')).not.toBeInTheDocument();
  });

  /** @edge-case */
  it('comes back once the snooze has passed', () => {
    localStorage.setItem(SNOOZE_KEY, String(Date.now() - CLOUD_INVITE_SNOOZE_MS - 1000));
    render(<CloudInvitationBanner onMoveToCloud={jest.fn()} />);
    expect(screen.getByTestId('cloud-invitation')).toBeInTheDocument();
  });
});
