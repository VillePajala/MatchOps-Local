/**
 * "Seuran hallinta" (club-layer-plan.md 7.1): the club user's view, with the
 * part 3 actions (invite, remove, pending invitations and requests; 074).
 */
import React from 'react';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ClubAdminView from '@/club/ClubAdminView';
import type { ClubAccess, ClubCoach, ClubPendingItem } from '@/types/club';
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

let mockPending: { items: ClubPendingItem[]; status: 'idle' | 'loading' | 'ready' | 'error'; refetch: () => void };
const mockActions = {
  invite: jest.fn(),
  cancelInvitation: jest.fn(),
  decideRequest: jest.fn(),
  removeCoach: jest.fn(),
  respondInvitation: jest.fn(),
  requestAccess: jest.fn(),
  withdrawRequest: jest.fn(),
};
let mockEvents: { items: unknown[]; status: 'idle' | 'loading' | 'ready' | 'error'; refetch: () => void } = { items: [], status: 'ready', refetch: () => {} };
jest.mock('@/club/useClubInvitations', () => ({
  useClubPending: () => mockPending,
  useClubActions: () => mockActions,
  useClubEvents: () => mockEvents,
}));

// Part 4: the Taso section and the officials suggestion (own tests in ClubTasoSection.test.tsx).
let mockOfficials: { name: string; role: string | null }[] = [];
const mockUseClubOfficials = jest.fn((_clubTeamId: string | null) => mockOfficials);
jest.mock('@/club/useClubTaso', () => ({
  useClubTasoStatus: () => ({
    status: { role: 'admin', connected: false, state: null, lastOkAt: null, setAt: null, setBy: null, linked: true, lastRun: null, fixtures: 0, players: 0 },
    load: 'ready',
    refetch: jest.fn(),
  }),
  useClubTasoActions: () => ({ setKey: jest.fn(), removeKey: jest.fn(), syncNow: jest.fn() }),
  useClubOfficials: (id: string | null) => mockUseClubOfficials(id),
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
  mockOfficials = [];
  mockPending = { items: [], status: 'ready', refetch: jest.fn() };
  for (const fn of Object.values(mockActions)) fn.mockResolvedValue({ ok: true });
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
  /** 076: the event log is part of the view, newest first. */
  it('shows the club event log', () => {
    mockEvents = {
      items: [
        { id: 'e2', at: '2026-12-04T10:05:00Z', kind: 'key_added', byOperator: false, bySystem: false, actorName: 'Demo', teamName: null, targetName: null, sync: null },
        { id: 'e1', at: '2026-12-04T10:00:00Z', kind: 'coach_invited', byOperator: false, bySystem: false, actorName: 'Demo', teamName: 'P2015', targetName: 'a@example.com', sync: null },
      ],
      status: 'ready',
      refetch: jest.fn(),
    };
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    const rows = within(screen.getByTestId('club-admin-events')).getAllByTestId('club-event');
    expect(rows[0]).toHaveTextContent('Demo added the Taso key');
    expect(rows[1]).toHaveTextContent('Demo invited a@example.com to P2015');
    mockEvents = { items: [], status: 'ready', refetch: () => {} };
  });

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

  /** @critical plan 3.2: the club user invites a coach to a specific team. */
  it('invites a coach to a team by email and name', async () => {
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    const team = screen.getAllByTestId('club-admin-team')[1];
    await act(async () => {
      fireEvent.click(within(team).getByTestId('club-admin-invite'));
    });
    const sheet = screen.getByTestId('club-invite-sheet');
    expect(within(sheet).getByText('T2014')).toBeInTheDocument();
    // Not an email yet: the submit stays off.
    expect(within(sheet).getByTestId('club-invite-submit')).toBeDisabled();
    fireEvent.change(within(sheet).getByTestId('club-invite-email'), { target: { value: 'Uusi.Valmentaja@Example.com' } });
    fireEvent.change(within(sheet).getByTestId('club-invite-name'), { target: { value: ' Uusi Valmentaja ' } });
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('club-invite-submit'));
    });
    expect(mockActions.invite).toHaveBeenCalledWith('t2', 'Uusi.Valmentaja@Example.com', 'Uusi Valmentaja');
    expect(screen.getByTestId('club-invite-sent')).toHaveTextContent('uusi.valmentaja@example.com');
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-invite-done'));
    });
    expect(screen.queryByTestId('club-invite-sheet')).not.toBeInTheDocument();
  });

  /**
   * Part 4 (plan 3.2, Q8): Taso's officials of a linked team are offered as a
   * name suggestion only; the email is always typed by the club user.
   */
  it('suggests Taso officials by name for a linked team, and only for one', async () => {
    mockAccess = {
      ...ready(),
      access: { ...clubRows('active'), clubTeams: clubRows('active').clubTeams.map((t) => (t.id === 't1' ? { ...t, tasoTeamId: '880015' } : t)) },
    };
    mockOfficials = [{ name: 'Aino Valmentaja', role: 'Vastuuvalmentaja' }];
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    expect(mockUseClubOfficials).toHaveBeenLastCalledWith(null);
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('club-admin-invite')[0]);
    });
    expect(mockUseClubOfficials).toHaveBeenLastCalledWith('t1');
    const suggestion = screen.getByTestId('club-invite-suggestion');
    expect(suggestion).toHaveTextContent('Vastuuvalmentaja');
    fireEvent.click(suggestion);
    expect(screen.getByTestId('club-invite-name')).toHaveValue('Aino Valmentaja');
    expect(screen.getByTestId('club-invite-email')).toHaveValue('');
    expect(suggestion).toHaveAttribute('aria-pressed', 'true');
  });

  it('offers no suggestion for a team without a Taso link', async () => {
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('club-admin-invite')[0]);
    });
    expect(mockUseClubOfficials).toHaveBeenLastCalledWith(null);
    expect(screen.queryByTestId('club-invite-suggestions')).not.toBeInTheDocument();
  });

  /** @edge-case a refused invite keeps the sheet open with a plain reason. */
  it('shows why an invitation was refused', async () => {
    mockActions.invite.mockResolvedValue({ ok: false, error: 'already_invited' });
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('club-admin-invite')[0]);
    });
    fireEvent.change(screen.getByTestId('club-invite-email'), { target: { value: 'coach@example.com' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-invite-submit'));
    });
    expect(screen.getByTestId('club-invite-error')).toHaveTextContent('already has an open invitation');
    expect(screen.getByTestId('club-invite-sheet')).toBeInTheDocument();
  });

  /** @critical plan 3.4: removing a coach is confirmed first. */
  it('removes a coach from a team after confirming', async () => {
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    const coaches = within(screen.getAllByTestId('club-admin-team')[0]).getAllByTestId('club-admin-coach');
    await act(async () => {
      fireEvent.click(within(coaches[1]).getByRole('button', { name: 'Remove Aino Valmentaja from the team' }));
    });
    expect(screen.getByTestId('club-remove-sheet')).toHaveTextContent('Remove Aino Valmentaja from P2015?');
    expect(screen.getByTestId('club-remove-sheet')).toHaveTextContent('stay with the team');
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-remove-confirm'));
    });
    expect(mockActions.removeCoach).toHaveBeenCalledWith('t1', 'c1');
    expect(screen.queryByTestId('club-remove-sheet')).not.toBeInTheDocument();
  });

  /** @critical the pending list: cancel an invitation, approve / decline a request. */
  it('lists pending invitations and requests with their actions', async () => {
    mockPending.items = [
      { kind: 'invitation', id: 'inv1', clubTeamId: 't1', email: 'new@example.com', name: 'Uusi', createdAt: '2026-12-01T10:00:00Z', expiresAt: '2026-12-15T10:00:00Z' },
      { kind: 'request', id: 'req1', clubTeamId: 't2', email: 'asker@example.com', name: null, createdAt: '2026-12-02T10:00:00Z', expiresAt: null },
    ];
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    const pending = screen.getByTestId('club-admin-pending');
    expect(pending).toHaveTextContent('Pending · 2');
    const inv = within(pending).getByTestId('club-pending-invitation');
    expect(inv).toHaveTextContent('Uusi');
    expect(inv).toHaveTextContent('new@example.com');
    expect(inv).toHaveTextContent('Invited to P2015');
    const req = within(pending).getByTestId('club-pending-request');
    expect(req).toHaveTextContent('asker@example.com');
    expect(req).toHaveTextContent('Asks to join T2014');

    await act(async () => {
      fireEvent.click(within(inv).getByTestId('club-pending-cancel'));
    });
    expect(mockActions.cancelInvitation).toHaveBeenCalledWith('inv1');
    await act(async () => {
      fireEvent.click(within(req).getByTestId('club-pending-approve'));
    });
    expect(mockActions.decideRequest).toHaveBeenCalledWith('req1', true);
    mockActions.decideRequest.mockResolvedValue({ ok: false, error: 'not_pending' });
    await act(async () => {
      fireEvent.click(within(req).getByTestId('club-pending-reject'));
    });
    expect(mockActions.decideRequest).toHaveBeenLastCalledWith('req1', false);
    expect(screen.getByTestId('club-pending-error')).toHaveTextContent('already been handled');
  });

  /** @critical plan 3.8: a paused club is read-only - no invite, remove or decide. */
  it('offers no actions for a paused club', () => {
    mockAccess = ready('suspended');
    mockPending.items = [
      { kind: 'request', id: 'req1', clubTeamId: 't2', email: 'asker@example.com', name: null, createdAt: '2026-12-02T10:00:00Z', expiresAt: null },
    ];
    render(<ClubAdminView clubId="club_1" onClose={jest.fn()} />);
    expect(screen.getByTestId('club-pending-request')).toBeInTheDocument();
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
    expect(coaches.map((c) => c.querySelector('[data-testid="club-admin-coach-name"]')?.textContent)).toEqual(['Coach', 'Coach']);
    expect(coaches[0]).toHaveTextContent('You');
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
