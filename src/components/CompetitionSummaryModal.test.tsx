/**
 * CompetitionSummaryModal (#34): taso grouping, venue links, the stats digest
 * (appearances only, no minutes) and the empty state.
 */
import React from 'react';
import { cleanup, render, screen, fireEvent, within } from '@testing-library/react';
import { I18nextProvider } from 'react-i18next';
import i18n from '@/i18n';
import CompetitionSummaryModal, { type CompetitionSummaryModalProps } from './CompetitionSummaryModal';
import type { AppState } from '@/types/game';
import type { Player, Season, Tournament } from '@/types';
import { TestFixtures } from '../../tests/fixtures';

const ROSTER = [{ id: 'p1', name: 'Eeli Esimerkki' }, { id: 'p2', name: 'Onni Malli' }] as Player[];

const game = (over: Partial<AppState>): AppState =>
  TestFixtures.games.completed({
    teamName: 'Kotkat P11',
    homeOrAway: 'home',
    availablePlayers: ROSTER,
    selectedPlayerIds: ['p1', 'p2'],
    playersOnField: [],
    playerPositions: undefined,
    gameEvents: [],
    shootoutKicks: undefined,
    isPlayed: true,
    seasonId: '',
    tournamentId: 't1',
    ...over,
  });

const TOURNAMENT: Tournament = {
  id: 't1',
  name: 'Joulufutis',
  startDate: '2026-12-12',
  endDate: '2026-12-13',
  location: 'Hakalan halli',
  locationAddress: 'Hakalantie 1, Kotka',
  locationLat: 60.46,
  locationLng: 26.94,
  series: [
    { id: 's_kilpa', level: 'Kilpa' },
    { id: 's_harraste', level: 'Harraste' },
  ],
};

const renderSummary = (props: Partial<CompetitionSummaryModalProps> = {}) => {
  const all: CompetitionSummaryModalProps = {
    kind: 'tournament',
    item: TOURNAMENT,
    savedGames: {},
    roster: ROSTER,
    onClose: jest.fn(),
    onEdit: jest.fn(),
    ...props,
  };
  render(
    <I18nextProvider i18n={i18n}>
      <CompetitionSummaryModal {...all} />
    </I18nextProvider>,
  );
  return all;
};

describe('CompetitionSummaryModal', () => {
  /** @critical tournaments with several taso: the lists are grouped by taso */
  it('groups the games by taso, legacy games by their level', () => {
    renderSummary({
      savedGames: {
        k: game({ gameDate: '2026-12-12', opponentName: 'Kilpa FC', tournamentSeriesId: 's_kilpa' }),
        h: game({ gameDate: '2026-12-12', opponentName: 'Harraste FC', tournamentSeriesId: undefined, tournamentLevel: 'Harraste' }),
      },
    });
    const played = screen.getByTestId('summary-played');
    const headings = within(played).getAllByTestId('summary-level-heading').map((h) => h.textContent);
    expect(headings).toEqual(['Competition', 'Recreational']);
    expect(screen.queryByTestId('summary-upcoming')).not.toBeInTheDocument();
  });

  /** @critical an away win reads home team first and is still a win */
  it('writes an away game home team first, marked Away, with its own result', () => {
    renderSummary({ onOpenGame: jest.fn(), savedGames: { a: game({ gameDate: '2026-12-12', opponentName: 'Haukat', homeOrAway: 'away', homeScore: 1, awayScore: 3 }) } });
    const row = screen.getByTestId('summary-played-a');
    expect(row).toHaveTextContent('1–3Away');
    expect(row).toHaveAccessibleName(/Haukat – Kotkat P11 1–3, win/);
  });

  it('shows the dates, and the venue with a map link and directions when pinned', () => {
    renderSummary();
    expect(screen.getByTestId('summary-dates')).toHaveTextContent('2026');
    const link = screen.getByTestId('summary-venue-link');
    expect(link).toHaveTextContent('Hakalan halli');
    expect(link.getAttribute('href')).toContain('60.46,26.94');
    expect(screen.getByTestId('summary-directions').getAttribute('href')).toContain('maps/dir');
  });

  it('has no directions button for a venue without a pin', () => {
    renderSummary({ item: { ...TOURNAMENT, locationLat: undefined, locationLng: undefined } });
    expect(screen.getByTestId('summary-venue-link')).toBeInTheDocument();
    expect(screen.queryByTestId('summary-directions')).not.toBeInTheDocument();
  });

  /** @critical appearances only - the app never claims to measure playing time */
  it('lists games played per player and never minutes', () => {
    renderSummary({
      kind: 'season',
      item: { id: 'season1', name: 'Harrastesarja' } as Season,
      savedGames: {
        a: game({ seasonId: 'season1', tournamentId: '', gameDate: '2026-09-20', homeScore: 1,
          gameEvents: [{ id: 'g', type: 'goal', time: 30, scorerId: 'p1', assisterId: 'p2' }] }),
        b: game({ seasonId: 'season1', tournamentId: '', gameDate: '2026-09-27', selectedPlayerIds: ['p1'] }),
      },
    });
    const appearances = screen.getByTestId('summary-appearances');
    expect(appearances).toHaveTextContent('Eeli2');
    expect(appearances).toHaveTextContent('Onni1');
    expect(screen.getByTestId('summary-top-assisters')).toHaveTextContent('Onni');
    expect(screen.getByTestId('summary-stats').textContent).not.toMatch(/min/i);
    // A league is never split by taso.
    expect(screen.queryByTestId('summary-level-heading')).not.toBeInTheDocument();
  });

  it('shows a hint when the competition has no games yet', () => {
    renderSummary({ savedGames: {} });
    expect(screen.getByTestId('summary-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('summary-record')).not.toBeInTheDocument();
  });

  /** @edge-case unread games are never called "no games yet" */
  it('says when the games are loading or could not be read', () => {
    renderSummary({ savedGames: {}, gamesLoadFailed: true });
    expect(screen.getByTestId('summary-load-error')).toBeInTheDocument();
    expect(screen.queryByTestId('summary-empty')).not.toBeInTheDocument();
    cleanup();
    renderSummary({ savedGames: {}, gamesLoading: true });
    expect(screen.queryByTestId('summary-empty')).not.toBeInTheDocument();
  });

  it('Muokkaa calls onEdit', () => {
    const props = renderSummary();
    fireEvent.click(screen.getByTestId('summary-edit'));
    expect(props.onEdit).toHaveBeenCalledTimes(1);
  });
});
