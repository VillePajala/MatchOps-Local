/**
 * The Seura tab entry into "Seuran hallinta": rows only for a club user's
 * clubs; a row opens the view.
 */
import React from 'react';
import { render, screen, fireEvent, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ClubAdminEntry from '@/club/ClubAdminEntry';
import type { Club } from '@/types/club';

jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: (_k: string, f?: string) => f ?? _k }) }));
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));

let mockClubs: Club[] = [];
jest.mock('@/club/useClubAccess', () => ({ useAdminClubs: () => mockClubs }));
jest.mock('@/club/ClubAdminView', () => ({
  __esModule: true,
  default: ({ clubId, onClose }: { clubId: string; onClose: () => void }) => (
    <div data-testid="club-admin-view-stub">
      {clubId}
      <button onClick={onClose}>close</button>
    </div>
  ),
}));

const renderEntry = () =>
  render(
    <ClubAdminEntry>
      {(items) =>
        items.map(({ club, paused, open }) => (
          <button key={club.id} onClick={open}>
            {club.name}
            {paused ? ' (paused)' : ''}
          </button>
        ))
      }
    </ClubAdminEntry>,
  );

beforeEach(() => {
  mockClubs = [];
});

describe('ClubAdminEntry', () => {
  it('renders nothing for an account that is not a club user', () => {
    const { container } = renderEntry();
    expect(container).toBeEmptyDOMElement();
  });

  it('gives one row per club, marking a suspended club as paused', () => {
    mockClubs = [
      { id: 'club_1', name: 'Esimerkkiseura FC', tasoClubId: null, status: 'active', theme: null },
      { id: 'club_2', name: 'Paused FC', tasoClubId: null, status: 'suspended', theme: null },
    ];
    renderEntry();
    expect(screen.getByRole('button', { name: 'Esimerkkiseura FC' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Paused FC (paused)' })).toBeInTheDocument();
  });

  it('opens the view of the chosen club and closes it again', async () => {
    mockClubs = [{ id: 'club_1', name: 'Esimerkkiseura FC', tasoClubId: null, status: 'pilot', theme: null }];
    renderEntry();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Esimerkkiseura FC' }));
    });
    expect(await screen.findByTestId('club-admin-view-stub')).toHaveTextContent('club_1');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'close' }));
    });
    expect(screen.queryByTestId('club-admin-view-stub')).not.toBeInTheDocument();
  });
});
