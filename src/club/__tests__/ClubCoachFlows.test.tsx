/**
 * The coach side of club layer part 3 (migration 074): an invitation on Home
 * (accept / decline, with the club-sees-everything text first) and "Join a
 * club team" (find a club, ask for a team, withdraw).
 */
import React from 'react';
import { render, screen, fireEvent, within, act } from '@testing-library/react';
import '@testing-library/jest-dom';
import ClubInvitationsCard from '@/club/ClubInvitationsCard';
import ClubJoinView from '@/club/ClubJoinView';
import type { JoinClub, JoinClubTeam, MyClubInvitation, MyTeamAccessRequest } from '@/types/club';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, options?: Record<string, unknown>) => {
      const text = fallback || key;
      if (!options) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
    },
  }),
}));

type List<T> = { items: T[]; status: 'idle' | 'loading' | 'ready' | 'error' };
let mockInvitations: List<MyClubInvitation>;
let mockSearch: List<JoinClub>;
let mockTeams: List<JoinClubTeam>;
let mockRequests: List<MyTeamAccessRequest>;
const mockSearchArg = jest.fn();
const mockActions = {
  respondInvitation: jest.fn(),
  requestAccess: jest.fn(),
  withdrawRequest: jest.fn(),
};
jest.mock('@/club/useClubInvitations', () => ({
  useMyClubInvitations: () => mockInvitations,
  useJoinClubSearch: (q: string) => {
    mockSearchArg(q);
    return mockSearch;
  },
  useJoinClubTeams: () => mockTeams,
  useMyTeamAccessRequests: () => mockRequests,
  useClubActions: () => mockActions,
}));

const invitation: MyClubInvitation = {
  id: 'i1',
  clubId: 'c1',
  clubName: 'Esimerkkiseura FC',
  clubTeamId: 't1',
  teamName: 'P2015',
  createdAt: '2026-12-04T10:00:00Z',
  expiresAt: '2026-12-18T10:00:00Z',
};

beforeEach(() => {
  jest.useFakeTimers();
  jest.clearAllMocks();
  mockInvitations = { items: [invitation], status: 'ready' };
  mockSearch = { items: [], status: 'idle' };
  mockTeams = { items: [], status: 'ready' };
  mockRequests = { items: [], status: 'ready' };
  for (const fn of Object.values(mockActions)) fn.mockResolvedValue({ ok: true });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('ClubInvitationsCard', () => {
  it('renders nothing without invitations', () => {
    mockInvitations = { items: [], status: 'ready' };
    const { container } = render(<ClubInvitationsCard />);
    expect(container).toBeEmptyDOMElement();
  });

  /** @critical plan 7.2: the coach is told the club sees everything before accepting. */
  it('shows the invitation with the privacy text and accepts it', async () => {
    render(<ClubInvitationsCard />);
    const card = screen.getByTestId('club-invitation-card');
    expect(within(card).getByRole('heading', { name: 'Esimerkkiseura FC invites you to coach P2015' })).toBeInTheDocument();
    expect(within(card).getByTestId('club-invitation-privacy')).toHaveTextContent("The team's data belongs to the club");
    await act(async () => {
      fireEvent.click(within(card).getByTestId('club-invitation-accept'));
    });
    expect(mockActions.respondInvitation).toHaveBeenCalledWith('i1', true);
    expect(screen.getByTestId('club-invitation-notice')).toHaveTextContent('You now coach P2015 (Esimerkkiseura FC).');
  });

  it('declines, and shows a refusal plainly', async () => {
    mockActions.respondInvitation.mockResolvedValue({ ok: false, error: 'not_valid' });
    render(<ClubInvitationsCard />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-invitation-decline'));
    });
    expect(mockActions.respondInvitation).toHaveBeenCalledWith('i1', false);
    expect(screen.getByTestId('club-invitation-error')).toHaveTextContent('The invitation is no longer valid.');
    expect(screen.getByTestId('club-invitation-decline')).not.toBeDisabled();
  });
});

describe('ClubJoinView', () => {
  it('asks for 3 letters, then searches after typing pauses', async () => {
    render(<ClubJoinView onClose={jest.fn()} />);
    expect(screen.getByText('Type at least 3 letters of the club name.')).toBeInTheDocument();
    expect(screen.getByTestId('club-join-privacy')).toHaveTextContent("The team's data belongs to the club");
    fireEvent.change(screen.getByTestId('club-join-search'), { target: { value: 'esim' } });
    expect(mockSearchArg).toHaveBeenLastCalledWith('');
    await act(async () => {
      jest.advanceTimersByTime(300);
    });
    expect(mockSearchArg).toHaveBeenLastCalledWith('esim');
  });

  it('says when no club matches', () => {
    mockSearch = { items: [], status: 'ready' };
    render(<ClubJoinView onClose={jest.fn()} />);
    fireEvent.change(screen.getByTestId('club-join-search'), { target: { value: 'zzz' } });
    expect(screen.getByTestId('club-join-no-hits')).toBeInTheDocument();
  });

  /** @critical plan 3.3: a coach asks for access to one team of a club. */
  it('picks a club and asks to join one of its teams', async () => {
    mockSearch = { items: [{ id: 'c1', name: 'Esimerkkiseura FC' }], status: 'ready' };
    mockTeams = {
      items: [
        { id: 't1', name: 'P2015', categoryName: 'P11', hasAccess: false, requestPending: false },
        { id: 't2', name: 'T2014', categoryName: null, hasAccess: false, requestPending: true },
        { id: 't3', name: 'P2017', categoryName: null, hasAccess: true, requestPending: false },
      ],
      status: 'ready',
    };
    render(<ClubJoinView onClose={jest.fn()} />);
    fireEvent.change(screen.getByTestId('club-join-search'), { target: { value: 'esim' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-join-hit'));
    });
    const teams = screen.getAllByTestId('club-join-team');
    expect(teams.map((t) => t.textContent)).toEqual(['P2015P11Ask to join', 'T2014Waiting', 'P2017You coach this']);
    await act(async () => {
      fireEvent.click(within(teams[0]).getByTestId('club-join-request'));
    });
    expect(mockActions.requestAccess).toHaveBeenCalledWith('t1');
  });

  it('shows a refused request plainly', async () => {
    mockSearch = { items: [{ id: 'c1', name: 'Esimerkkiseura FC' }], status: 'ready' };
    mockTeams = { items: [{ id: 't1', name: 'P2015', categoryName: null, hasAccess: false, requestPending: false }], status: 'ready' };
    mockActions.requestAccess.mockResolvedValue({ ok: false, error: 'too_soon' });
    render(<ClubJoinView onClose={jest.fn()} />);
    fireEvent.change(screen.getByTestId('club-join-search'), { target: { value: 'esim' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-join-hit'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-join-request'));
    });
    expect(screen.getByTestId('club-join-error')).toHaveTextContent('You can ask again after 7 days.');
  });

  it('lists the own pending requests and withdraws one', async () => {
    mockRequests = {
      items: [{ id: 'r1', clubName: 'Esimerkkiseura FC', clubTeamId: 't1', teamName: 'P2015', createdAt: '2026-12-04T10:00:00Z' }],
      status: 'ready',
    };
    render(<ClubJoinView onClose={jest.fn()} />);
    const mine = screen.getByTestId('club-join-my-requests');
    expect(mine).toHaveTextContent('Esimerkkiseura FC · waiting for the club user');
    await act(async () => {
      fireEvent.click(within(mine).getByTestId('club-join-withdraw'));
    });
    expect(mockActions.withdrawRequest).toHaveBeenCalledWith('r1');
  });

  it('Escape steps back from a club to the search, then closes', async () => {
    mockSearch = { items: [{ id: 'c1', name: 'Esimerkkiseura FC' }], status: 'ready' };
    const onClose = jest.fn();
    render(<ClubJoinView onClose={onClose} />);
    fireEvent.change(screen.getByTestId('club-join-search'), { target: { value: 'esim' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-join-hit'));
    });
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByTestId('club-join-search')).toBeInTheDocument();
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});
