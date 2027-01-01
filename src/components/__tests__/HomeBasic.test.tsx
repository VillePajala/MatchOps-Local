/**
 * The basic layout's Home (Kevennetty näkymä, Onboarding v3; critical batch "Home
 * card"): the card in each of its states, the rows under it, the rows that
 * appear with data, and "Kaikki toiminnot".
 * @critical
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, act, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { TFunction } from 'i18next';
import HomeBasic from '../HomeBasic';
import { LayoutNoticeDialog } from '../LayoutNoticeDialog';
import type { HomeSummary, HomeUpcomingGame, HomeResumeGame } from '@/utils/homeSummary';
import type { PlaytimePlan } from '@/utils/playtimePlanner/types';
import { buildFirstPlan } from '@/services/nextGamePair';

jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});
jest.mock('@/datastore/factory', () => ({ getDataStore: jest.fn() }));
const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const mockGetPlanLink = jest.fn();
const mockGetPlan = jest.fn();
jest.mock('@/utils/playtimePlanner/planLinks', () => ({
  getPlanLink: (...args: unknown[]) => mockGetPlanLink(...args),
}));
// The game's planned subs (the other half of the one has-a-plan test): none.
jest.mock('@/utils/playtimePlanner/gameSubs', () => ({ getGameSubs: jest.fn().mockResolvedValue([]) }));
jest.mock('@/utils/playtimePlanner/storage', () => ({
  ...jest.requireActual('@/utils/playtimePlanner/storage'),
  getPlan: (...args: unknown[]) => mockGetPlan(...args),
}));

/** Interpolating t, plural-blind - enough for these assertions. */
const t = ((key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = (typeof fallback === 'object' ? fallback : options) ?? {};
  return text.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(vars[name] ?? ''));
}) as unknown as TFunction;

const plan: PlaytimePlan = buildFirstPlan({
  team: { id: 'team-1', name: 'MePa P12' },
  players: Array.from({ length: 14 }, (_, i) => ({ id: `p${i + 1}`, name: `Player ${i + 1}` })),
  fieldSize: '8v8',
  gameType: 'soccer',
  ageGroup: 'U12',
  numberOfPeriods: 2,
  periodMinutes: 25,
  gameDate: '2026-11-22',
  opponentName: 'Rantakylän FC',
});

const upcoming = (overrides: Partial<HomeUpcomingGame> = {}): HomeUpcomingGame => ({
  id: 'game-1',
  opponent: 'Rantakylän FC',
  date: '2026-11-22',
  time: '10:00',
  mapsUrl: null,
  daysAway: 3,
  travel: null,
  teamName: 'MePa P12',
  squadCount: 14,
  ...overrides,
});

const lastPlayed: HomeResumeGame = {
  id: 'game-0',
  opponent: 'Joen Pallo',
  ourScore: 2,
  theirScore: 1,
  homeOrAway: 'home',
  isPlayed: true,
  date: '2026-11-15',
  mapsUrl: null,
};

/** The card follows `upcoming` unless a test names the card itself. */
const summary = (overrides: Partial<HomeSummary> = {}): HomeSummary => {
  const next = 'upcoming' in overrides ? overrides.upcoming ?? null : upcoming();
  return {
    resume: null,
    lastPlayed: null,
    vuosi: null,
    recent: [],
    upcoming: next,
    upcomingList: [],
    counts: { players: 14, teams: 1, personnel: 0, seasons: 0, tournaments: 0 },
    countsReady: true,
    playedCount: 0,
    basicCard: next ? { kind: 'next', game: next } : { kind: 'empty' },
    ...overrides,
  };
};

const handlers = () => ({
  onOpenGame: jest.fn(),
  onNewGame: jest.fn(),
  onOpenAttendance: jest.fn(),
  onShowPlan: jest.fn(),
  onOpenPlannerAt: jest.fn(),
  onOpenPlayers: jest.fn(),
  onLoadGame: jest.fn(),
  onViewStats: jest.fn(),
  onSwitchToFull: jest.fn(),
});

beforeEach(() => {
  jest.clearAllMocks();
  mockGetPlanLink.mockResolvedValue({ planId: plan.id, planGameId: plan.games[0].id });
  mockGetPlan.mockResolvedValue(plan);
});

/** @critical a read that failed is not "no games yet" */
describe('HomeBasic when the data could not be read', () => {
  const failedCard = <p>Could not load your data</p>;

  it.each([
    ['no summary', null],
    ['no players', summary({ upcoming: null, counts: { players: 0, teams: 0, personnel: 0, seasons: 0, tournaments: 0 } })],
  ])('%s: the failed card in place of "New game" and adding players', (_name, data) => {
    render(<HomeBasic summary={data} {...handlers()} failedCard={failedCard} locale="en" t={t} />);
    expect(screen.getByText('Could not load your data')).toBeInTheDocument();
    expect(screen.queryByTestId('basic-add-players')).not.toBeInTheDocument();
    expect(screen.queryByText('No games yet.')).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'New game' })).not.toBeInTheDocument();
  });

  it('a match already on screen stays', async () => {
    render(<HomeBasic summary={summary()} {...handlers()} failedCard={failedCard} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-show-plan')).toBeInTheDocument());
    expect(screen.queryByText('Could not load your data')).not.toBeInTheDocument();
  });
});

describe('HomeBasic next-game card', () => {
  it('a game made from a plan: "Lineup and subs ready · 14 players", Show rotation and Share', async () => {
    const h = handlers();
    render(<HomeBasic summary={summary()} {...h} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-plan-line')).toHaveTextContent('Lineup and subs ready · 14 players'));
    expect(screen.getByTestId('basic-next-game')).toHaveTextContent('Next match');
    expect(screen.getByText('MePa P12 – Rantakylän FC')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('basic-show-plan'));
    expect(h.onShowPlan).toHaveBeenCalledWith(plan.id, 'game-1');
    expect(screen.getByTestId('basic-share')).toBeInTheDocument();
  });

  /**
   * @critical plan-visible spec item 3: with a plan, the match is where the
   * plan is seen - before game day the primary opens the match (as the title
   * does; the clock never starts without a press), "Mark who is away" is the
   * quiet second button and the plan pill reads "Edit the plan".
   */
  it('before game day with a plan the primary opens the match; absences second', async () => {
    const h = handlers();
    render(<HomeBasic summary={summary()} {...h} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-primary')).toHaveTextContent('Open the match'));
    fireEvent.click(screen.getByTestId('basic-primary'));
    expect(h.onOpenGame).toHaveBeenCalledWith('game-1');
    expect(h.onOpenAttendance).not.toHaveBeenCalled();
    expect(screen.getByTestId('basic-secondary')).toHaveTextContent('Mark who is away');
    fireEvent.click(screen.getByTestId('basic-secondary'));
    expect(h.onOpenAttendance).toHaveBeenCalledWith('game-1', 'save');
    expect(screen.getByTestId('basic-show-plan')).toHaveTextContent('Edit the plan');
  });

  /** L8: the primary keeps its place with no label while the lookup runs. */
  it('holds the primary with no label while the plan lookup runs (no label jump)', async () => {
    let resolve: (v: unknown) => void = () => {};
    mockGetPlanLink.mockReturnValue(new Promise((r) => { resolve = r; }));
    const h = handlers();
    render(<HomeBasic summary={summary()} {...h} locale="en" t={t} />);
    expect(screen.getByTestId('basic-primary-pending')).toBeInTheDocument();
    expect(screen.queryByTestId('basic-primary')).not.toBeInTheDocument();
    await act(async () => resolve(null));
    await waitFor(() => expect(screen.getByTestId('basic-primary')).toBeInTheDocument());
  });

  it('on game day it is "Start the match", which opens the sheet in start mode', async () => {
    const h = handlers();
    render(<HomeBasic summary={summary({ upcoming: upcoming({ daysAway: 0 }) })} {...h} locale="en" t={t} />);
    expect(screen.getByTestId('basic-primary')).toHaveTextContent('Start the match');
    fireEvent.click(screen.getByTestId('basic-primary'));
    expect(h.onOpenAttendance).toHaveBeenCalledWith('game-1', 'start');
    await waitFor(() => expect(screen.getByTestId('basic-show-plan')).toBeInTheDocument());
  });

  /** @critical planning is the first thing a booked match asks for (hpNoPlan) */
  it('a future game without a plan: "No plan yet", Plan the lineup first, absences second', async () => {
    mockGetPlanLink.mockResolvedValue(null);
    const h = handlers();
    const onPlanGame = jest.fn();
    render(<HomeBasic summary={summary()} {...h} onPlanGame={onPlanGame} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-plan-line')).toHaveTextContent('No plan yet · 14 players'));
    expect(screen.queryByTestId('basic-show-plan')).not.toBeInTheDocument();
    expect(screen.queryByTestId('basic-share')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('basic-primary'));
    expect(onPlanGame).toHaveBeenCalledWith('game-1');
    fireEvent.click(screen.getByTestId('basic-secondary'));
    expect(h.onOpenAttendance).toHaveBeenCalledWith('game-1', 'save');
  });

  it('match day without a plan: Today, Start the match, Plan the lineup second', async () => {
    mockGetPlanLink.mockResolvedValue(null);
    const h = handlers();
    const onPlanGame = jest.fn();
    render(<HomeBasic summary={summary({ upcoming: upcoming({ daysAway: 0 }) })} {...h} onPlanGame={onPlanGame} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-plan-line')).toHaveTextContent('No plan yet'));
    expect(screen.getByTestId('basic-next-game')).toHaveTextContent('Today');
    expect(screen.getByTestId('basic-primary')).toHaveTextContent('Start the match');
    fireEvent.click(screen.getByTestId('basic-secondary'));
    expect(onPlanGame).toHaveBeenCalledWith('game-1');
  });

  it('the card never edits the date (owner 2026-12-27)', async () => {
    render(<HomeBasic summary={summary()} {...handlers()} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-show-plan')).toBeInTheDocument());
    expect(screen.queryByTestId('basic-move-date')).not.toBeInTheDocument();
  });

  it('a game from a multi-game plan opens the planner on its game', async () => {
    const multi = { ...plan, games: [plan.games[0], { ...plan.games[0], id: 'g2' }] };
    mockGetPlan.mockResolvedValue(multi);
    const h = handlers();
    render(<HomeBasic summary={summary()} {...h} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-show-plan')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('basic-show-plan'));
    expect(h.onOpenPlannerAt).toHaveBeenCalledWith(plan.id, plan.games[0].id);
    expect(h.onShowPlan).not.toHaveBeenCalled();
  });

  it('Share copies the plan text when the OS share sheet is missing', async () => {
    const writeText = jest.fn().mockResolvedValue(undefined);
    Object.defineProperty(navigator, 'clipboard', { value: { writeText }, configurable: true });
    render(<HomeBasic summary={summary()} {...handlers()} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-share')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(screen.getByTestId('basic-share'));
    });
    await waitFor(() => expect(writeText).toHaveBeenCalled());
    const text = writeText.mock.calls[0][0] as string;
    expect(text).toContain('MePa P12 – Rantakylän FC');
    expect(text).toContain('Starting:');
    expect(text).toContain('(GK)');
    expect(text).toContain('Changes:');
    expect(mockShowToast).toHaveBeenCalledWith(expect.any(String), 'success');
  });

  it('with no games at all: New game', () => {
    const h = handlers();
    render(<HomeBasic summary={summary({ upcoming: null })} {...h} locale="en" t={t} />);
    const card = screen.getByTestId('basic-no-next-game');
    expect(card).toHaveTextContent('No matches yet.');
    fireEvent.click(screen.getByTestId('basic-new-game'));
    expect(h.onNewGame).toHaveBeenCalled();
  });

  /** Owner, 2026-11-29: "launching maps is gone" - the basic card had no venue at all. */
  it('shows the venue as a map link (a search when it is only typed) and no car button without a pin', async () => {
    const h = handlers();
    const search = 'https://www.google.com/maps/search/?api=1&query=Kisapuiston%20tekonurmi';
    render(
      <HomeBasic
        summary={summary({ upcoming: upcoming({ venue: 'Kisapuiston tekonurmi', venueMapUrl: search }) })}
        {...h}
        locale="en"
        t={t}
      />,
    );
    const link = screen.getByTestId('venue-map-link');
    expect(link).toHaveAttribute('href', search);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveTextContent('Kisapuiston tekonurmi');
    expect(screen.queryByRole('link', { name: 'Directions to the venue' })).not.toBeInTheDocument();
    await waitFor(() => expect(screen.getByTestId('basic-show-plan')).toBeInTheDocument());
  });

  /**
   * Critical batch (layout): the car button sits beside the venue, not beside
   * the primary, so "Suunnittele kokoonpano" keeps the card's whole width on a
   * 360 px phone (it wrapped to two lines, and clipped the car at 150 % text).
   */
  it('a pinned venue also gets the car button, beside the venue rather than the primary action', async () => {
    const h = handlers();
    const dir = 'https://www.google.com/maps/dir/?api=1&destination=61.06,28.19';
    render(
      <HomeBasic
        summary={summary({ upcoming: upcoming({ venue: 'Kisapuisto', mapsUrl: dir, venueMapUrl: 'https://www.google.com/maps/search/?api=1&query=61.06,28.19' }) })}
        {...h}
        locale="en"
        t={t}
      />,
    );
    const car = screen.getByRole('link', { name: 'Directions to the venue' });
    expect(car).toHaveAttribute('href', dir);
    expect(screen.getByTestId('basic-venue-row')).toContainElement(car);
    await waitFor(() => expect(screen.getByTestId('basic-show-plan')).toBeInTheDocument());
    expect(screen.getByTestId('basic-primary').parentElement).not.toContainElement(car);
  });

  it('a past game from today reads "Today", not "0 d ago"', () => {
    const h = handlers();
    render(
      <HomeBasic
        summary={summary({ upcoming: null, basicCard: { kind: 'past', game: upcoming({ daysOverdue: 0, daysAway: 0 }) } })}
        {...h}
        locale="en"
        t={t}
      />,
    );
    expect(screen.getByTestId('basic-past-game')).toHaveTextContent('Today');
    expect(screen.getByTestId('basic-past-game')).not.toHaveTextContent('0 d ago');
  });
});

describe('HomeBasic rows and Kaikki toiminnot', () => {
  it('shows the team row always, all games from the first game, statistics from the first played (R5, R13)', async () => {
    const h = handlers();
    const { rerender } = render(<HomeBasic summary={summary({ gameCount: 0 })} {...h} locale="en" t={t} />);
    expect(screen.getByTestId('basic-team-row')).toHaveTextContent('Team · 14 players');
    expect(screen.queryByTestId('basic-all-games-row')).not.toBeInTheDocument();
    expect(screen.queryByTestId('basic-stats-row')).not.toBeInTheDocument();
    // The team row is the player list (R4).
    fireEvent.click(screen.getByTestId('basic-team-row'));
    expect(h.onOpenPlayers).toHaveBeenCalledTimes(1);
    // One game booked, none played: "Kaikki ottelut" already, statistics not yet.
    rerender(<HomeBasic summary={summary({ gameCount: 1 })} {...h} locale="en" t={t} />);
    expect(screen.getByTestId('basic-all-games-row')).toHaveTextContent('All games · 1');
    expect(screen.queryByTestId('basic-stats-row')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('basic-all-games-row'));
    expect(h.onLoadGame).toHaveBeenCalledTimes(1);
    rerender(<HomeBasic summary={summary({ gameCount: 2, playedCount: 1 })} {...h} locale="en" t={t} />);
    expect(screen.getByTestId('basic-stats-row')).toHaveTextContent('Statistics · 1 games');
    await waitFor(() => expect(mockGetPlan).toHaveBeenCalled());
  });

  it('shows a permanent full-app line under the header that opens the All features sheet', () => {
    render(<HomeBasic summary={summary()} {...handlers()} locale="en" t={t} />);
    const line = screen.getByTestId('full-app-line');
    expect(line).toHaveTextContent('Basic view · See the full app');
    fireEvent.click(line);
    expect(screen.getByTestId('all-features-sheet')).toBeInTheDocument();
  });

  /** @critical the switch line is never replaced by the layout notice (owner) */
  it.each([
    ['"Got it"', 'layout-notice-ok'],
    ['"Don\'t show again"', 'layout-notice-stop'],
  ])('the full-app line stays after the layout notice is closed with %s', async (_label, buttonId) => {
    const h = handlers();
    function HomeWithNotice() {
      const [open, setOpen] = React.useState(true);
      return (
        <>
          <HomeBasic summary={summary()} {...h} locale="en" t={t} />
          {open && (
            <LayoutNoticeDialog
              notice={2}
              onAcknowledge={() => setOpen(false)}
              onSwitchToFull={() => setOpen(false)}
              onStop={() => setOpen(false)}
            />
          )}
        </>
      );
    }
    render(<HomeWithNotice />);
    expect(screen.getByTestId('layout-notice')).toBeInTheDocument();
    expect(screen.getByTestId('full-app-line')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId(buttonId));
    expect(screen.queryByTestId('layout-notice')).not.toBeInTheDocument();
    expect(screen.getByTestId('full-app-line')).toHaveTextContent('Basic view · See the full app');
    await waitFor(() => expect(mockGetPlan).toHaveBeenCalled());
  });

  it('Kaikki toiminnot closes from its close button and with Escape (R13)', async () => {
    render(<HomeBasic summary={summary()} {...handlers()} locale="en" t={t} />);
    fireEvent.click(screen.getByTestId('all-features'));
    fireEvent.click(screen.getByTestId('all-features-close'));
    expect(screen.queryByTestId('all-features-sheet')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('all-features'));
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(screen.queryByTestId('all-features-sheet')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetPlan).toHaveBeenCalled());
  });

  it('Kaikki toiminnot lists what the full layout adds and switches to it', async () => {
    const h = handlers();
    render(<HomeBasic summary={summary()} {...h} locale="en" t={t} />);
    fireEvent.click(screen.getByTestId('all-features'));
    expect(screen.getByTestId('all-features-list').querySelectorAll('li').length).toBeGreaterThan(3);
    fireEvent.click(screen.getByTestId('switch-to-full'));
    expect(h.onSwitchToFull).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('all-features-sheet')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetPlan).toHaveBeenCalled());
  });
});

describe('HomeBasic card priorities (R2, R5, R12)', () => {
  /** @critical a match under way always wins the card */
  it('a match under way wins over the next game: "Jatka ottelua"', () => {
    const h = handlers();
    const onResumeGame = jest.fn();
    const live: HomeResumeGame = { ...lastPlayed, id: 'live', inProgress: true, started: true };
    render(
      <HomeBasic
        summary={summary({ basicCard: { kind: 'running', game: { ...live, currentPeriod: 1, timeElapsedSeconds: 540 } }, resume: live })}
        {...h}
        onResumeGame={onResumeGame}
        locale="en"
        t={t}
      />,
    );
    expect(screen.queryByTestId('basic-next-game')).not.toBeInTheDocument();
    // C6: "In progress" and where the clock is - never a result.
    expect(screen.getByTestId('hero-under-way')).toHaveTextContent('In progress');
    expect(screen.getByText('Period 1 · 09:00')).toBeInTheDocument();
    expect(screen.queryByText(/win|loss|draw/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Continue the match' }));
    expect(onResumeGame).toHaveBeenCalled();
    expect(screen.getByTestId('basic-new-game-secondary')).toBeInTheDocument();
    expect(screen.queryByTestId('basic-plan-next-row')).not.toBeInTheDocument();
    // No next match on the card: its plan is not even read.
    expect(mockGetPlan).not.toHaveBeenCalled();
  });

  it('a match under way that is not the current game opens by id', () => {
    const h = handlers();
    const live: HomeResumeGame = { ...lastPlayed, id: 'other-live', inProgress: true, started: true };
    render(<HomeBasic summary={summary({ basicCard: { kind: 'running', game: live }, resume: null })} {...h} locale="en" t={t} />);
    fireEvent.click(screen.getByRole('button', { name: /continue|jatka/i }));
    expect(h.onOpenGame).toHaveBeenCalledWith('other-live');
  });

  /** @critical a game that never kicked off is never "Viimeisin peli 0-0" (r2HomePast) */
  it('a past game that never started: no result recorded; plan the next, record the result, or remove it', async () => {
    const h = handlers();
    const onRecordResult = jest.fn();
    const onDeleteGame = jest.fn().mockResolvedValue(true);
    render(
      <HomeBasic
        summary={summary({ upcoming: null, basicCard: { kind: 'past', game: upcoming({ daysOverdue: 4, daysAway: 0 }) } })}
        {...h}
        onRecordResult={onRecordResult}
        onDeleteGame={onDeleteGame}
        locale="en"
        t={t}
      />,
    );
    const card = screen.getByTestId('basic-past-game');
    expect(card).toHaveTextContent('Previous match');
    expect(card).toHaveTextContent('4 d ago');
    expect(card).toHaveTextContent('No result recorded');
    expect(card).not.toHaveTextContent('0–0');
    expect(screen.queryByTestId('basic-move-date')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('basic-plan-next'));
    expect(h.onNewGame).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('basic-record-result'));
    expect(onRecordResult).toHaveBeenCalledWith('game-1');
    // The title still opens the match.
    fireEvent.click(screen.getByText('MePa P12 – Rantakylän FC'));
    expect(h.onOpenGame).toHaveBeenCalledWith('game-1');

    // Remove: only after the confirm.
    fireEvent.click(screen.getByTestId('basic-delete-game'));
    expect(onDeleteGame).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Remove' }));
    });
    expect(onDeleteGame).toHaveBeenCalledWith('game-1');
  });

  /** @critical C6: a match that kicked off and was never ended has no result yet (c6stale) */
  it('a past match left unfinished: grey score, "Unfinished · Period 2 · 11:20", End match', async () => {
    const h = handlers();
    const onEndMatch = jest.fn().mockResolvedValue(true);
    const stale: HomeResumeGame = {
      ...lastPlayed,
      id: 'stale',
      isPlayed: false,
      started: true,
      currentPeriod: 2,
      timeElapsedSeconds: 680,
      teamName: 'MePa P12',
    };
    render(
      <HomeBasic summary={summary({ upcoming: null, basicCard: { kind: 'stale', game: stale, daysAgo: 1 } })} {...h} onEndMatch={onEndMatch} locale="en" t={t} />,
    );
    const card = screen.getByTestId('basic-stale-game');
    expect(card).toHaveTextContent('1 d ago');
    expect(screen.getByTestId('basic-stale-line')).toHaveTextContent('Unfinished · Period 2 · 11:20');
    expect(screen.getByTestId('basic-score')).toHaveClass('text-ink-3');
    expect(card).not.toHaveTextContent(/win|loss|draw/i);
    await act(async () => {
      fireEvent.click(screen.getByTestId('basic-end-match'));
    });
    expect(onEndMatch).toHaveBeenCalledWith('stale');
    fireEvent.click(screen.getByTestId('basic-plan-next'));
    expect(h.onNewGame).toHaveBeenCalled();
  });

  it('the newest game ended and nothing booked: result, both teams, plan the next, share the report (c7b)', () => {
    const h = handlers();
    const onShareReport = jest.fn();
    render(
      <HomeBasic
        summary={summary({ upcoming: null, basicCard: { kind: 'ended', game: { ...lastPlayed, teamName: 'MePa P12' } } })}
        {...h}
        onShareReport={onShareReport}
        locale="en"
        t={t}
      />,
    );
    const card = screen.getByTestId('basic-ended-game');
    expect(card).toHaveTextContent('Previous match');
    expect(card).toHaveTextContent('MePa P12 – Joen Pallo');
    expect(card).toHaveTextContent('2–1');
    expect(card).toHaveTextContent('No next match');
    expect(card).toHaveTextContent('Win');
    fireEvent.click(screen.getByTestId('basic-plan-next'));
    expect(h.onNewGame).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('basic-share-report'));
    expect(onShareReport).toHaveBeenCalledWith('game-0');
  });

  it('a planned future match with nothing later booked offers "Plan the next match" under the card', async () => {
    const h = handlers();
    render(<HomeBasic summary={summary()} {...h} locale="en" t={t} />);
    const row = await screen.findByTestId('basic-plan-next-row');
    expect(row).toHaveTextContent('Plan the next match');
    expect(row).toHaveTextContent('Add the date and opponent, then the lineup');
    // The row replaces the plain New game button.
    expect(screen.queryByTestId('basic-new-game-secondary')).not.toBeInTheDocument();
    fireEvent.click(row);
    expect(h.onNewGame).toHaveBeenCalled();
  });

  it.each([
    ['on the match day', { upcoming: upcoming({ daysAway: 0 }) }],
    ['when a later match is booked', { hasLaterMatch: true }],
  ])('no "Plan the next match" row %s', async (_label, over) => {
    render(<HomeBasic summary={summary(over as Partial<HomeSummary>)} {...handlers()} locale="en" t={t} />);
    await waitFor(() => expect(screen.getByTestId('basic-show-plan')).toBeInTheDocument());
    expect(screen.queryByTestId('basic-plan-next-row')).not.toBeInTheDocument();
  });

  it('a future match and an older one without a result: one quiet row, closed for good with ✕', async () => {
    window.localStorage.clear();
    const missing = upcoming({ id: 'old', opponent: 'Joen Pallo', date: '2026-11-15', daysOverdue: 4 });
    const onRecordResult = jest.fn();
    const inline = <div data-testid="inline-card" />;
    const { unmount } = render(
      <HomeBasic summary={summary({ missingResult: missing })} {...handlers()} onRecordResult={onRecordResult} inlineCard={inline} locale="en" t={t} />,
    );
    const row = screen.getByTestId('basic-missing-result');
    expect(row).toHaveTextContent('The previous match has no result');
    expect(row).toHaveTextContent('Joen Pallo');
    expect(screen.getByTestId('basic-next-game')).toBeInTheDocument();
    // One inline notice per visit.
    expect(screen.queryByTestId('inline-card')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('basic-missing-result-record'));
    expect(onRecordResult).toHaveBeenCalledWith('old');
    fireEvent.click(screen.getByTestId('basic-missing-result-dismiss'));
    expect(screen.queryByTestId('basic-missing-result')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetPlan).toHaveBeenCalled());
    unmount();
    // Still closed on the next visit.
    render(<HomeBasic summary={summary({ missingResult: missing })} {...handlers()} locale="en" t={t} />);
    expect(screen.queryByTestId('basic-missing-result')).not.toBeInTheDocument();
    await waitFor(() => expect(mockGetPlan).toHaveBeenCalled());
  });

  it('shows the inline card at the bottom when nothing else asks for attention', async () => {
    render(<HomeBasic summary={summary()} {...handlers()} inlineCard={<div data-testid="inline-card" />} locale="en" t={t} />);
    expect(screen.getByTestId('inline-card')).toBeInTheDocument();
    await waitFor(() => expect(mockGetPlan).toHaveBeenCalled());
  });

  it('a resumable game that never started is not shown as the last result', async () => {
    const notStarted: HomeResumeGame = { ...lastPlayed, id: 'fresh', ourScore: 0, theirScore: 0, started: false };
    render(
      <HomeBasic
        summary={summary({ upcoming: null, resume: notStarted, lastPlayed, basicCard: { kind: 'ended', game: { ...lastPlayed, teamName: 'MePa P12' } } })}
        {...handlers()}
        locale="en"
        t={t}
      />,
    );
    expect(screen.getByTestId('basic-ended-game')).toHaveTextContent('Joen Pallo');
    expect(screen.getByTestId('basic-ended-game')).not.toHaveTextContent('0–0');
  });

  it('no players yet: "Add players" takes a pasted list and creates it', async () => {
    const onAddPlayers = jest.fn().mockResolvedValue(3);
    render(
      <HomeBasic
        summary={summary({ upcoming: null, counts: { players: 0, teams: 1, personnel: 0, seasons: 0, tournaments: 0 } })}
        {...handlers()}
        onAddPlayers={onAddPlayers}
        locale="en"
        t={t}
      />,
    );
    fireEvent.change(screen.getByTestId('basic-add-players-input'), { target: { value: '1. Onni\n#12 Toivo\nAatos' } });
    expect(screen.getByTestId('basic-add-players-count')).toHaveTextContent('3 players added');
    await act(async () => {
      fireEvent.click(screen.getByTestId('basic-add-players-submit'));
    });
    expect(onAddPlayers).toHaveBeenCalledWith(['Onni', 'Toivo', 'Aatos']);
  });

  it('names typed with commas are separate players, also with a line break after them', async () => {
    const onAddPlayers = jest.fn().mockResolvedValue(3);
    render(
      <HomeBasic
        summary={summary({ upcoming: null, counts: { players: 0, teams: 1, personnel: 0, seasons: 0, tournaments: 0 } })}
        {...handlers()}
        onAddPlayers={onAddPlayers}
        locale="en"
        t={t}
      />,
    );
    fireEvent.change(screen.getByTestId('basic-add-players-input'), { target: { value: 'Aino, Eeli, Hilla\n' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('basic-add-players-submit'));
    });
    expect(onAddPlayers).toHaveBeenCalledWith(['Aino', 'Eeli', 'Hilla']);
  });

  it('after a partial failure only the names not yet created stay', async () => {
    const onAddPlayers = jest.fn().mockResolvedValue(1);
    render(
      <HomeBasic
        summary={summary({ upcoming: null, counts: { players: 0, teams: 1, personnel: 0, seasons: 0, tournaments: 0 } })}
        {...handlers()}
        onAddPlayers={onAddPlayers}
        locale="en"
        t={t}
      />,
    );
    fireEvent.change(screen.getByTestId('basic-add-players-input'), { target: { value: 'Onni\nToivo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('basic-add-players-submit'));
    });
    expect((screen.getByTestId('basic-add-players-input') as HTMLTextAreaElement).value).toBe('Toivo');
  });
});
