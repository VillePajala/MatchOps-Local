/**
 * The cards of Home's Seura, Kilpailut and Tilastot tabs on their own: the
 * states StartScreen.test.tsx does not reach (one-sided seasons, odd dates,
 * games without a team, a card with nowhere to go).
 */
import React from 'react';
import { fireEvent, render, screen, within } from '@testing-library/react';
import type { TFunction } from 'i18next';
import { HiOutlineTrophy } from 'react-icons/hi2';
import { HomeClubCard, HomeCompetitionsCard, HomeSeasonHero, HomeStatsHero, HomeTeamsCard } from './HomeTabCards';
import type { HomeCompetition, HomeSummary, HomeTeamRecord } from '@/utils/homeSummary';
import type { GameResult } from '@/utils/gameResult';

const t = ((_key: string, fallback?: string, opts?: Record<string, unknown>) =>
  (fallback ?? _key).replace(/\{\{(\w+)\}\}/g, (_m, k: string) => String(opts?.[k] ?? ''))) as unknown as TFunction;

const record = (wins: number, ties: number, losses: number) => ({
  gamesPlayed: wins + ties + losses,
  wins,
  ties,
  losses,
  goalsFor: wins * 2 + ties,
  goalsAgainst: losses * 2 + ties,
  goalDifference: (wins - losses) * 2,
});
const vuosi = (wins: number, ties: number, losses: number, form: GameResult[] = []) =>
  ({ label: '26/27', ...record(wins, ties, losses), form }) as unknown as NonNullable<HomeSummary['vuosi']>;

describe('HomeStatsHero ring', () => {
  const parts = () =>
    screen
      .getByTestId('stats-ring')
      .querySelectorAll('circle');
  const drawn = (el: Element) => Number(el.getAttribute('stroke-dasharray')?.split(' ')[0]);
  const whole = 2 * Math.PI * 84;

  it('one kind of result is a whole ring, several leave gaps and fill it in proportion', () => {
    const { rerender } = render(<HomeStatsHero vuosi={vuosi(3, 0, 0)} t={t} />);
    expect(parts()).toHaveLength(1);
    expect(drawn(parts()[0])).toBeCloseTo(whole);

    rerender(<HomeStatsHero vuosi={vuosi(3, 0, 1)} t={t} />);
    expect(parts()).toHaveLength(2);
    expect(drawn(parts()[0])).toBeCloseTo(whole * 0.75 - 9);
    expect(drawn(parts()[1])).toBeCloseTo(whole * 0.25 - 9);

    rerender(<HomeStatsHero vuosi={vuosi(2, 1, 1)} t={t} />);
    expect(parts()).toHaveLength(3);
  });

  it('one loss in a very long season is still drawn', () => {
    render(<HomeStatsHero vuosi={vuosi(199, 0, 1)} t={t} />);
    expect(drawn(screen.getByTestId('stats-ring-losses'))).toBe(2);
  });
});

describe('HomeSeasonHero', () => {
  const blocks = (form: GameResult[]) => {
    const { unmount } = render(<HomeSeasonHero vuosi={vuosi(1, 1, 1, form)} onOpen={jest.fn()} t={t} />);
    const strip = screen.getByTestId('competitions-form');
    const found = {
      height: parseFloat(strip.style.height),
      tops: [...strip.querySelectorAll<HTMLElement>('[data-result]')].map((el) => parseFloat(el.style.top)),
    };
    unmount();
    return found;
  };

  it('wins stand on the line, losses hang under it, and a side with nothing takes no room', () => {
    expect(blocks(['W', 'D', 'L'])).toEqual({ height: 84, tops: [0, 28, 42] });
    expect(blocks(['W', 'W'])).toEqual({ height: 56, tops: [0, 0] });
    expect(blocks(['L', 'L'])).toEqual({ height: 56, tops: [14, 14] });
    expect(blocks(['D'])).toEqual({ height: 28, tops: [0] });
  });

  it('is not a button to press when it has nowhere to go', () => {
    const onOpen = jest.fn();
    const { rerender } = render(<HomeSeasonHero vuosi={vuosi(1, 0, 0)} t={t} />);
    expect(screen.getByTestId('competitions-hero')).toBeDisabled();
    rerender(<HomeSeasonHero vuosi={vuosi(1, 0, 0)} onOpen={onOpen} t={t} />);
    fireEvent.click(screen.getByTestId('competitions-hero'));
    expect(onOpen).toHaveBeenCalledTimes(1);
  });
});

describe('HomeCompetitionsCard date leaf', () => {
  const cup = (startDate?: string) =>
    ({ id: 'c', name: 'Kevätcup', startDate, games: 0, goals: 0, record: record(0, 0, 0), ahead: true }) as unknown as HomeCompetition;
  const show = (startDate?: string) =>
    render(
      <HomeCompetitionsCard kind="tournament" title="Turnaukset" icon={HiOutlineTrophy} items={[cup(startDate)]} locale="fi-FI" testId="cups" t={t} />,
    );

  it('shows the day, and its time part is ignored', () => {
    show('2027-01-09T08:00:00.000Z');
    expect(screen.getByTestId('date-leaf')).toHaveTextContent(/^tammi\S* 9$/);
  });

  it.each([undefined, '', 'keväällä', '2027-13-45', '2027-02-30'])('no leaf for %s', (startDate) => {
    show(startDate);
    expect(screen.getByText('Kevätcup')).toBeInTheDocument();
    expect(screen.queryByTestId('date-leaf')).not.toBeInTheDocument();
  });
});

describe('HomeTeamsCard', () => {
  const team = (teamId: string, fallbackName: string, wins: number): HomeTeamRecord =>
    ({ teamId, fallbackName, ...record(wins, 0, 0), form: ['W'] }) as unknown as HomeTeamRecord;

  it('games that name no team get a row of their own, which opens their stats', () => {
    const onOpenTeam = jest.fn();
    render(
      <HomeTeamsCard
        summary={{ teamRecords: [team('', '', 1), team('a', 'Vanha nimi', 2)], homeAway: null }}
        teams={[{ id: 'a', label: 'P12' }]}
        onOpenTeam={onOpenTeam}
        t={t}
      />,
    );
    const rows = within(screen.getByTestId('home-teams')).getAllByRole('button');
    expect(rows.map((row) => within(row).getByTestId('team-row-name').textContent)).toEqual(['P12', 'No team']);
    rows.forEach((row) => fireEvent.click(row));
    expect(onOpenTeam.mock.calls).toEqual([['a'], ['']]);
  });

  it('one team: home and away instead of a row that repeats the hero', () => {
    render(
      <HomeTeamsCard
        summary={{ teamRecords: [team('a', 'P12', 2)], homeAway: { home: record(2, 0, 0), away: record(0, 0, 0) } as never }}
        teams={[]}
        t={t}
      />,
    );
    expect(screen.getByTestId('home-away-home')).toHaveTextContent('2-0-0');
    expect(screen.getByTestId('home-away-away')).toHaveTextContent('No games');
  });
});

describe('HomeClubCard title', () => {
  const size = (title: string) => {
    const { unmount } = render(<HomeClubCard title={title} vuosi={null} t={t} />);
    const classes = screen.getByRole('heading', { name: title }).className;
    unmount();
    return /text-\[([\d.]+)rem\]/.exec(classes)?.[1];
  };

  it('a long name or a long word steps down a size', () => {
    expect(size('Seura')).toBe('2.75');
    expect(size('Kuvitelman Haukat')).toBe('2.125');
    expect(size('Esimerkkikaupunkilaiset')).toBe('1.625');
  });
});
