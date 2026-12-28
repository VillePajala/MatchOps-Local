/**
 * "Kirjaa tulos" lives only in the match's own "⋯" menu (first item), and only
 * for a match that never started and whose day is over; an ended match that
 * never had clock time offers "Muokkaa kirjausta" in the same place.
 * @critical
 */
import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import LoadGameModal from '../LoadGameModal';
import type { AppState, SavedGamesCollection } from '@/types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback: string) => fallback || key,
    i18n: { language: 'en' },
  }),
}));

const game = (over: Partial<AppState>): AppState =>
  ({
    playersOnField: [],
    opponents: [],
    drawings: [],
    availablePlayers: [],
    showPlayerNames: true,
    teamName: 'Kotkat',
    gameEvents: [],
    opponentName: 'Pallo-Veikot',
    gameDate: '2024-01-09',
    gameTime: '',
    homeScore: 0,
    awayScore: 0,
    gameNotes: '',
    homeOrAway: 'home',
    numberOfPeriods: 2,
    periodDurationMinutes: 15,
    currentPeriod: 1,
    gameStatus: 'notStarted',
    timeElapsedInSeconds: 0,
    completedIntervalDurations: [],
    isPlayed: false,
    selectedPlayerIds: [],
    seasonId: '',
    tournamentId: '',
    tacticalDiscs: [],
    tacticalDrawings: [],
    tacticalBallPosition: null,
    ...over,
  }) as AppState;

const renderWith = (savedGames: SavedGamesCollection, onAfterRecord = jest.fn()) => {
  render(
    <LoadGameModal
      isOpen
      onClose={jest.fn()}
      savedGames={savedGames}
      onLoad={jest.fn()}
      onDelete={jest.fn()}
      onExportOneJson={jest.fn()}
      onExportOneExcel={jest.fn()}
      onAfterRecord={onAfterRecord}
      seasons={[]}
      tournaments={[]}
      teams={[]}
    />,
  );
  return onAfterRecord;
};

const openMenu = (gameId: string) => {
  const row = screen.getByTestId(`game-item-${gameId}`);
  fireEvent.click(within(row).getByRole('button', { name: 'Game actions' }));
  return screen.getByRole('menu');
};

describe('LoadGameModal – Kirjaa tulos', () => {
  it('offers "Record result" first for a past match that never started, and opens it', () => {
    const onAfterRecord = renderWith({ past: game({}) });
    const menu = openMenu('past');
    const items = within(menu).getAllByRole('menuitem');
    expect(items[0]).toHaveTextContent('Record result');
    fireEvent.click(items[0]);
    expect(onAfterRecord).toHaveBeenCalledWith('past');
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  it('offers nothing for a future match', () => {
    renderWith({ future: game({ gameDate: '2099-06-01' }) });
    expect(within(openMenu('future')).queryByText('Record result')).not.toBeInTheDocument();
  });

  it('offers nothing once the clock has run (even a few seconds)', () => {
    renderWith({ started: game({ timeElapsedInSeconds: 5 }) });
    const menu = openMenu('started');
    expect(within(menu).queryByText('Record result')).not.toBeInTheDocument();
    expect(within(menu).queryByText('Edit the result')).not.toBeInTheDocument();
  });

  it('offers "Edit the result" for an ended match that never had clock time', () => {
    const onAfterRecord = renderWith({ rec: game({ gameStatus: 'gameEnd', isPlayed: true, homeScore: 2 }) });
    const items = within(openMenu('rec')).getAllByRole('menuitem');
    expect(items[0]).toHaveTextContent('Edit the result');
    fireEvent.click(items[0]);
    expect(onAfterRecord).toHaveBeenCalledWith('rec');
  });

  it('offers nothing for a match ended with the clock', () => {
    renderWith({ live: game({ gameStatus: 'gameEnd', isPlayed: true, timeElapsedInSeconds: 1800 }) });
    expect(within(openMenu('live')).queryByText('Edit the result')).not.toBeInTheDocument();
  });
});
