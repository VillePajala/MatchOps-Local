/**
 * "Seuran hallinta" (club-layer-plan.md 7.1), the club user's read-only view.
 */
import React from 'react';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ClubAdminView from '@/club/ClubAdminView';
import type { ClubAccess, ClubCoach } from '@/types/club';
import type { UseClubAccessResult } from '@/club/useClubAccess';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, options?: Record<string, unknown>) => {
      const text = fallback || key;
      if (!options) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
    },
  }),
}));

const mockRefetch = jest.fn();
let mockAccess: UseClubAccessResult;
let mockCoaches: { coaches: ClubCoach[]; status: 'idle' | 'loading' | 'ready' | 'error' };
jest.mock('@/club/useClubAccess', () => ({
  useClubAccess: () => mockAccess,
  useClubCoaches: () => mockCoaches,
}));

const clubRows = (status: 'active' | 'suspended'): ClubAccess => ({
  clubs: [{ id: 'club_1', name: 'Esimerkkiseura FC', tasoClubId: null, status, theme: null }],
  clubTeams: [
    { id: 't1', clubId: 'club_1', tasoTeamId: null, name: 'P2015', categoryName: 'P11', kitColor: null, crestPath: null, enabled: true, lastSyncedAt: null },
    { id: 't2', clubId: 'club_1', tasoTeamId: null, name: 'T2014', categoryName: null, kitColor: null, crestPath: null, enabled: false, lastSyncedAt: null },
  ],
  clubMembers: [{ clubId: 'club_1', userId: 'me', role: 'club_admin' }],
  teamAccess: [
    { clubTeamId: 't1', userId: 'me', source: 'operator', grantedAt: '2026-12-04T10:00:00Z' },
    { clubTeamId: 't1', userId: 'c1', source: 'operator', grantedAt: '2026-12-04T10:00:00Z' },
  ],
});

const ready = (status: 'active' | 'suspended' = 'active'): UseClubAccessResult => ({
  userId: 'me',
  access: clubRows(status),
  status: 'ready',
  refetch: mockRefetch,
});

beforeEach(() => {
  jest.clearAllMocks();
  mockAccess = ready();
  mockCoaches = {
    coaches: [
      { userId: 'me', email: 'me@example.com', name: null },
      { userId: 'c1', email: 'coach@example.com', name: 'Aino Valmentaja' },
    ],
    status: 'ready',
  };
});

describe('ClubAdminView', () => {
  /** @critical the club user sees the club, its teams and their coaches. */
  it('shows the club, the Taso connection, the teams with coaches and the pending area', () => {
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    expect(screen.getByRole('dialog', { name: 'Esimerkkiseura FC' })).toBeInTheDocument();
    expect(screen.getByTestId('club-admin-taso-state')).toHaveTextContent('Not connected');

    const teams = screen.getAllByTestId('club-admin-team');
    expect(teams).toHaveLength(2);
    expect(within(teams[0]).getByRole('heading', { name: 'P2015' })).toBeInTheDocument();
    expect(within(teams[0]).getByText('P11 · 2 coaches')).toBeInTheDocument();
    expect(within(teams[0]).getByTestId('club-admin-team-state')).toHaveTextContent('In use');
    const coaches = within(teams[0]).getAllByTestId('club-admin-coach');
    // No name: the email alone, as the name line.
    expect(within(coaches[0]).getByTestId('club-admin-coach-name')).toHaveTextContent('me@example.com');
    expect(within(coaches[0]).queryByTestId('club-admin-coach-email')).not.toBeInTheDocument();
    expect(coaches[0]).toHaveTextContent('You');
    // Owner decision 2026-12-04: by name, the email underneath in small text.
    expect(within(coaches[1]).getByTestId('club-admin-coach-name')).toHaveTextContent('Aino Valmentaja');
    expect(within(coaches[1]).getByTestId('club-admin-coach-email')).toHaveTextContent('coach@example.com');

    expect(within(teams[1]).getByTestId('club-admin-team-state')).toHaveTextContent('Not in use');
    expect(within(teams[1]).getByText('No coaches')).toBeInTheDocument();

    expect(within(screen.getByTestId('club-admin-pending')).getByText('No pending requests or invitations.')).toBeInTheDocument();
    expect(screen.queryByTestId('club-admin-paused')).not.toBeInTheDocument();
  });

  it('offers no write actions (read-only for now)', () => {
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    // The close button is the only control.
    expect(screen.getAllByRole('button').map((b) => b.getAttribute('data-testid'))).toEqual(['club-admin-close']);
  });

  /** @critical plan 3.8: a suspended club shows the "club paused" notice. */
  it('shows the paused notice for a suspended club', () => {
    mockAccess = ready('suspended');
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    expect(screen.getByTestId('club-admin-paused')).toHaveTextContent('The club is paused');
    expect(screen.getAllByTestId('club-admin-team')).toHaveLength(2);
  });

  it('shows a coach whose email could not be loaded as a coach, with a note', () => {
    mockCoaches = { coaches: [], status: 'error' };
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    expect(screen.getByTestId('club-admin-coaches-error')).toBeInTheDocument();
    const coaches = within(screen.getAllByTestId('club-admin-team')[0]).getAllByTestId('club-admin-coach');
    expect(coaches.map((c) => c.textContent)).toEqual(['CoachYou', 'Coach']);
  });

  it('shows loading until the club rows arrive', () => {
    mockAccess = { userId: 'me', access: null, status: 'loading', refetch: mockRefetch };
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    expect(screen.getByTestId('club-admin-loading')).toBeInTheDocument();
  });

  /** @edge-case */
  it('shows a load error with a retry', async () => {
    mockAccess = { userId: 'me', access: null, status: 'error', refetch: mockRefetch };
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    expect(screen.getByTestId('club-admin-error')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    });
    expect(mockRefetch).toHaveBeenCalledTimes(1);
  });

  /** @edge-case the club user was removed or the club left while the view was open. */
  it('says so when the club is no longer there', () => {
    render(<ClubAdminView clubId="gone" onClose={jest.fn()} />);
    expect(screen.getByTestId('club-admin-not-found')).toBeInTheDocument();
  });

  it('closes with the X and with Escape', async () => {
    const onClose = jest.fn();
    render(<ClubAdminView clubId="club_1" onClose={onClose} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-admin-close'));
    });
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalledTimes(2);
  });
});
