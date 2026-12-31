/**
 * "Seuran ottelut" (club-layer-plan.md 7.3 - 7.5): the coach's light Taso
 * fixture list. A fixture becomes a game only when opened; a tournament's
 * games are grouped with "Create all games".
 */
import React from 'react';
import { render, screen, fireEvent, act, within, waitFor } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ClubFixturesCard, { buildFixtureItems } from '@/club/ClubFixturesCard';
import type { CoachFixtureGroup } from '@/club/useClubTaso';
import type { ClubFixture } from '@/types/club';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, options?: Record<string, unknown>) => {
      const text = fallback || key;
      if (!options) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
    },
  }),
}));

let mockGroups: CoachFixtureGroup[] = [];
let mockLoad: 'idle' | 'loading' | 'ready' | 'error' = 'ready';
const mockRefetch = jest.fn();
const mockOpen = jest.fn();
const mockCreateAll = jest.fn();
jest.mock('@/club/useClubTaso', () => ({
  useCoachFixtures: () => ({ groups: mockGroups, load: mockLoad, refetch: mockRefetch }),
  useFixtureGames: () => ({ open: mockOpen, createAll: mockCreateAll }),
}));
let mockGames: Record<string, { tasoMatchId?: string }> = {};
jest.mock('@/hooks/useDataStore', () => ({
  useDataStore: () => ({ userId: 'me', getStore: async () => ({ getGames: async () => mockGames }) }),
}));

const iso = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10);

const fx = (id: string, over: Partial<ClubFixture> = {}): ClubFixture => ({
  clubTeamId: 't1',
  tasoMatchId: id,
  date: iso(3),
  time: '17:30',
  status: 'fixture',
  isHome: true,
  opponentName: `Opponent ${id}`,
  venueName: 'Esimerkkikenttä',
  venueCity: 'Esimerkkilä',
  venueLat: null,
  venueLon: null,
  competitionType: 'league',
  tasoCompetitionId: null,
  competitionName: 'Esimerkkiliiga',
  categoryName: null,
  groupName: 'Lohko 1',
  periodCount: 2,
  periodMinutes: 25,
  officialScore: null,
  ...over,
});

const tour = (id: string, time: string) =>
  fx(id, { time, date: iso(10), competitionType: 'tournament', tasoCompetitionId: 'est', competitionName: 'Talviturnaus', groupName: 'Lohko A' });

const group = (over: Partial<CoachFixtureGroup> = {}): CoachFixtureGroup => ({
  team: { id: 't1', clubId: 'c1', tasoTeamId: '880015', name: 'P2015', categoryName: null, kitColor: null, crestPath: null, enabled: true, lastSyncedAt: '2026-12-04T10:00:00Z' },
  club: { id: 'c1', name: 'Esimerkkiseura FC', tasoClubId: '990001', status: 'active', theme: null },
  paused: false,
  fixtures: [fx('m1'), fx('m2', { status: 'canceled', date: iso(5) }), tour('k1', '12:00'), tour('k2', '14:00'), fx('p1', { date: iso(-3), status: 'played', isHome: true, officialScore: { ours: 3, theirs: 1 } }), fx('p2', { date: iso(-4), status: 'played', isHome: false, officialScore: { ours: 2, theirs: 0 } })],
  tasoState: 'ok',
  tasoConnected: true,
  ...over,
});

let client: QueryClient;
const renderCard = (onOpenGame: ((id: string) => void) | undefined = jest.fn()) =>
  render(
    <QueryClientProvider client={client}>
      <ClubFixturesCard onOpenGame={onOpenGame} locale="fi" />
    </QueryClientProvider>,
  );

beforeEach(() => {
  jest.clearAllMocks();
  client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  mockGroups = [group()];
  mockLoad = 'ready';
  mockGames = {};
  mockOpen.mockResolvedValue({ gameId: 'g1', created: true });
  mockCreateAll.mockResolvedValue({ created: 2, existing: 0, failed: 0 });
});

afterEach(() => client.clear());

describe('ClubFixturesCard', () => {
  it('renders nothing for an account that coaches no club team', () => {
    mockGroups = [];
    const { container } = renderCard();
    expect(container).toBeEmptyDOMElement();
  });

  /** @critical the coach sees the club team's upcoming fixtures; tournaments grouped. */
  it('lists upcoming fixtures; the tournament under one heading; played ones folded', () => {
    renderCard();
    const card = screen.getByTestId('club-fixtures-team');
    expect(within(card).getByText('P2015')).toBeInTheDocument();
    expect(within(card).getByText('Esimerkkiseura FC')).toBeInTheDocument();
    expect(within(card).getByText('Opponent m1')).toBeInTheDocument();
    const t = screen.getByTestId('club-fixtures-tournament');
    expect(within(t).getByText('Talviturnaus')).toBeInTheDocument();
    expect(within(t).getAllByTestId('club-fixture-row')).toHaveLength(2);
    expect(screen.getByText('Cancelled')).toBeInTheDocument();
    // Played games stay folded until asked for, with the official result.
    expect(screen.queryByText('Opponent p1')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('club-fixtures-played-toggle'));
    expect(screen.getByText('Opponent p1')).toBeInTheDocument();
    expect(screen.getByLabelText('Official result 3–1')).toBeInTheDocument();
    // An away win reads home team first.
    expect(screen.getByLabelText('Official result 0–2')).toBeInTheDocument();
  });

  /** @critical opening a fixture creates (or finds) the game and opens it. */
  it('opens a fixture as a game', async () => {
    const onOpenGame = jest.fn();
    renderCard(onOpenGame);
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('club-fixture-row')[0]);
    });
    expect(mockOpen).toHaveBeenCalledWith(expect.objectContaining({ tasoMatchId: 'm1' }), mockGroups[0].team, 'Esimerkkiseura FC');
    expect(onOpenGame).toHaveBeenCalledWith('g1');
  });

  it('a cancelled fixture cannot be opened', () => {
    renderCard();
    const cancelled = screen.getByText('Opponent m2').closest('button') as HTMLButtonElement;
    expect(cancelled).toBeDisabled();
  });

  it('says so when a game could not be created', async () => {
    mockOpen.mockRejectedValue(new Error('quota'));
    const onOpenGame = jest.fn();
    renderCard(onOpenGame);
    await act(async () => {
      fireEvent.click(screen.getAllByTestId('club-fixture-row')[0]);
    });
    expect(screen.getByTestId('club-fixtures-message')).toHaveTextContent("Couldn't create the game");
    expect(onOpenGame).not.toHaveBeenCalled();
  });

  it('creates all of a tournament\'s games at once', async () => {
    renderCard();
    await act(async () => {
      fireEvent.click(screen.getByTestId('club-fixtures-create-all'));
    });
    expect(mockCreateAll).toHaveBeenCalledWith(
      [expect.objectContaining({ tasoMatchId: 'k1' }), expect.objectContaining({ tasoMatchId: 'k2' })],
      mockGroups[0].team,
      'Esimerkkiseura FC',
    );
    expect(screen.getByTestId('club-fixtures-message')).toHaveTextContent('2 games created.');
  });

  it('marks fixtures that already have a game, and hides "Create all" when all do', async () => {
    mockGames = { g1: { tasoMatchId: 'k1' }, g2: { tasoMatchId: 'k2' } };
    renderCard();
    await waitFor(() => expect(screen.getAllByTestId('club-fixture-has-game')).toHaveLength(2));
    expect(screen.queryByTestId('club-fixtures-create-all')).not.toBeInTheDocument();
  });

  it('a paused club shows the list read-only', () => {
    mockGroups = [group({ paused: true })];
    renderCard();
    expect(screen.getByText(/The club is paused/)).toBeInTheDocument();
    for (const row of screen.getAllByTestId('club-fixture-row')) expect(row).toBeDisabled();
    expect(screen.queryByTestId('club-fixtures-create-all')).not.toBeInTheDocument();
  });

  it('warns when the club\'s Taso data is not updating', () => {
    mockGroups = [group({ tasoState: 'key_rejected' })];
    renderCard();
    expect(screen.getByTestId('club-fixtures-stale')).toBeInTheDocument();
  });

  it('shows an empty state, a load error with retry, and loading', () => {
    mockGroups = [group({ fixtures: [] })];
    const { unmount } = renderCard();
    expect(screen.getByTestId('club-fixtures-empty')).toBeInTheDocument();
    unmount();
    mockLoad = 'error';
    const second = renderCard();
    fireEvent.click(within(screen.getByTestId('club-fixtures-error')).getByRole('button'));
    expect(mockRefetch).toHaveBeenCalled();
    second.unmount();
    mockLoad = 'loading';
    renderCard();
    expect(screen.getByRole('status')).toHaveTextContent('Loading');
  });

  it('collapses a long list behind "Show all"', () => {
    mockGroups = [group({ fixtures: Array.from({ length: 7 }, (_, i) => fx(`x${i}`, { date: iso(i + 1) })) })];
    renderCard();
    expect(screen.getAllByTestId('club-fixture-row')).toHaveLength(4);
    fireEvent.click(screen.getByTestId('club-fixtures-more'));
    expect(screen.getAllByTestId('club-fixture-row')).toHaveLength(7);
  });
});

describe('buildFixtureItems', () => {
  it('keeps league games in order and gathers a tournament at its first game', () => {
    const items = buildFixtureItems([fx('a'), tour('k1', '10:00'), fx('b'), tour('k2', '12:00')]);
    expect(items.map((i) => (i.kind === 'game' ? i.fixture.tasoMatchId : `T:${i.fixtures.length}`))).toEqual(['a', 'T:2', 'b']);
  });
});
