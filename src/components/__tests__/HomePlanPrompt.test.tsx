/**
 * Home's plan card / row (plan -> matches): the card's actions, the row, and
 * where HomeBasic puts them - the card wins over the last-result and empty
 * cards, a match under way or booked keeps its card and gets the row.
 * @critical
 */
import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import type { TFunction } from 'i18next';
import HomeBasic from '../HomeBasic';
import { HomePlanCard, HomePlanRow } from '../HomePlanPrompt';
import type { HomeSummary, HomeUpcomingGame, HomeResumeGame } from '@/utils/homeSummary';
import type { HomePlanPrompt } from '@/utils/playtimePlanner/planGamesStatus';

jest.mock('@/utils/logger', () => {
  const log = { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});
jest.mock('@/datastore/factory', () => ({ getDataStore: jest.fn() }));
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
// The next-game card's own plan lookup is not under test here.
jest.mock('@/hooks/useNextGamePlan', () => ({
  useNextGamePlan: () => ({ state: 'none', share: jest.fn() }),
}));

/** Interpolating t, plural-blind - enough for these assertions. */
const t = ((key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = (typeof fallback === 'object' ? fallback : options) ?? {};
  return text.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(vars[name] ?? ''));
}) as unknown as TFunction;

const yesterday = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();

const prompt: HomePlanPrompt = {
  planId: 'plan-1',
  planName: 'Talviturnaus',
  updatedAt: yesterday,
  gameCount: 3,
  missingCount: 3,
  playerCount: 10,
  firstMissingGameId: 'g1',
};

const upcoming: HomeUpcomingGame = {
  id: 'game-1',
  opponent: 'Pallo-Veikot',
  date: '2027-01-13',
  time: '17:30',
  mapsUrl: null,
  daysAway: 2,
  travel: null,
  teamName: 'Kirkonkylän Kotkat',
  squadCount: 10,
};

const lastPlayed: HomeResumeGame = {
  id: 'game-0',
  opponent: 'Joen Pallo',
  ourScore: 2,
  theirScore: 1,
  homeOrAway: 'home',
  isPlayed: true,
  date: '2027-01-05',
  mapsUrl: null,
};

const summary = (basicCard: HomeSummary['basicCard'], next: HomeUpcomingGame | null = null): HomeSummary => ({
  resume: null,
  lastPlayed: null,
  vuosi: null,
  recent: [],
  upcoming: next,
  upcomingList: [],
  counts: { players: 10, teams: 1, personnel: 0, seasons: 0, tournaments: 0 },
  countsReady: true,
  playedCount: 1,
  basicCard,
});

describe('HomePlanCard', () => {
  it('names the plan and its facts, and leads to creating the matches', () => {
    const onCreate = jest.fn();
    const onEdit = jest.fn();
    const onHide = jest.fn();
    render(<HomePlanCard prompt={prompt} onCreate={onCreate} onEdit={onEdit} onHide={onHide} t={t} />);
    expect(screen.getByTestId('home-plan-card-label')).toHaveTextContent('Plan · edited yesterday');
    expect(screen.getByText('Talviturnaus')).toBeInTheDocument();
    expect(screen.getByTestId('home-plan-card-facts')).toHaveTextContent('3 matches · 10 players');
    expect(screen.getByTestId('home-plan-card-note')).toHaveTextContent(
      'The matches are not made yet. Create them and the lineup and substitutions show on the field.',
    );
    fireEvent.click(screen.getByTestId('home-plan-create'));
    expect(onCreate).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('home-plan-edit'));
    expect(onEdit).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('home-plan-hide')).toHaveTextContent('Hide');
    fireEvent.click(screen.getByTestId('home-plan-hide'));
    expect(onHide).toHaveBeenCalledTimes(1);
  });

  it('says "today" for a plan edited today', () => {
    render(
      <HomePlanCard prompt={{ ...prompt, updatedAt: new Date().toISOString() }} onCreate={jest.fn()} onEdit={jest.fn()} onHide={jest.fn()} t={t} />,
    );
    expect(screen.getByTestId('home-plan-card-label')).toHaveTextContent('Plan · edited today');
  });
});

describe('HomePlanRow', () => {
  it('names the plan and how many of its matches exist only in the plan', () => {
    const onCreate = jest.fn();
    render(<HomePlanRow prompt={{ ...prompt, missingCount: 2 }} onCreate={onCreate} t={t} />);
    expect(screen.getByTestId('home-plan-row')).toHaveTextContent('Talviturnaus');
    expect(screen.getByTestId('home-plan-row')).toHaveTextContent('2 matches only in the plan');
    fireEvent.click(screen.getByTestId('home-plan-row-create'));
    expect(onCreate).toHaveBeenCalledTimes(1);
  });
});

describe('HomeBasic: where the plan goes', () => {
  const card = <div data-testid="plan-card-slot" />;
  const row = <div data-testid="plan-row-slot" />;

  it('the plan card replaces the last-result card', () => {
    render(
      <HomeBasic
        summary={summary({ kind: 'ended', game: { ...lastPlayed, teamName: 'Kotkat' } })}
        onOpenGame={jest.fn()}
        planCard={card}
        planRow={row}
        locale="en"
        t={t}
      />,
    );
    expect(screen.getByTestId('plan-card-slot')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-row-slot')).not.toBeInTheDocument();
  });

  it('the plan card replaces the empty "New game" card', () => {
    render(<HomeBasic summary={summary({ kind: 'empty' })} onOpenGame={jest.fn()} planCard={card} planRow={row} locale="en" t={t} />);
    expect(screen.getByTestId('plan-card-slot')).toBeInTheDocument();
    expect(screen.queryByTestId('basic-no-next-game')).not.toBeInTheDocument();
  });

  it('a booked next match keeps its card; the plan gets the row under it', () => {
    render(
      <HomeBasic summary={summary({ kind: 'next', game: upcoming }, upcoming)} onOpenGame={jest.fn()} planCard={card} planRow={row} locale="en" t={t} />,
    );
    expect(screen.getByTestId('basic-next-game')).toBeInTheDocument();
    expect(screen.getByTestId('plan-row-slot')).toBeInTheDocument();
    expect(screen.queryByTestId('plan-card-slot')).not.toBeInTheDocument();
  });

  it('without a plan prompt Home is as before', () => {
    render(<HomeBasic summary={summary({ kind: 'empty' })} onOpenGame={jest.fn()} locale="en" t={t} />);
    expect(screen.getByTestId('basic-no-next-game')).toBeInTheDocument();
  });
});
