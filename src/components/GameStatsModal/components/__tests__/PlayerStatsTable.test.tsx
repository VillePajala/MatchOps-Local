/**
 * Review 7.L4: the empty table said "No Players Match Filter" even with no name
 * filter typed - as if the coach had filtered something out.
 */
import React from 'react';
import { render, screen } from '@testing-library/react';
import { PlayerStatsTable } from '../PlayerStatsTable';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, fallback?: string) => fallback ?? _key }),
}));

const props = {
  playerStats: [],
  sortColumn: 'totalScore' as const,
  sortDirection: 'desc' as const,
  totals: { gamesPlayed: 0, goals: 0, assists: 0, totalScore: 0 },
  onSort: jest.fn(),
  onPlayerRowClick: jest.fn(),
};

describe('PlayerStatsTable empty state', () => {
  it('says there is nothing for this selection when no name filter is typed', () => {
    render(<PlayerStatsTable {...props} />);
    expect(screen.getByText('No player statistics for this selection.')).toBeInTheDocument();
    expect(screen.queryByText('No Players Match Filter')).not.toBeInTheDocument();
  });

  it('says no players match when a name filter is typed', () => {
    render(<PlayerStatsTable {...props} hasNameFilter />);
    expect(screen.getByText('No Players Match Filter')).toBeInTheDocument();
  });
});

/**
 * Settings -> Player names in statistics.
 * @critical
 */
describe('PlayerStatsTable name style', () => {
  const rows = [
    { id: 'p1', name: 'Aino Virtanen', nickname: 'Ainu', goals: 1, assists: 0, totalScore: 1, gamesPlayed: 1, avgPoints: 1 },
    { id: 'p2', name: 'Eero Mäki', nickname: '', goals: 0, assists: 1, totalScore: 1, gamesPlayed: 1, avgPoints: 1 },
  ] as unknown as React.ComponentProps<typeof PlayerStatsTable>['playerStats'];

  it('shows full names by default', () => {
    render(<PlayerStatsTable {...props} playerStats={rows} />);
    expect(screen.getByText('Aino Virtanen')).toBeInTheDocument();
    expect(screen.queryByText('Ainu')).not.toBeInTheDocument();
  });

  it('shows nicknames, and the full name for a player without one', () => {
    render(<PlayerStatsTable {...props} playerStats={rows} nameStyle="nickname" />);
    expect(screen.getByText('Ainu')).toBeInTheDocument();
    expect(screen.queryByText('Aino Virtanen')).not.toBeInTheDocument();
    expect(screen.getByText('Eero Mäki')).toBeInTheDocument();
  });
});

describe('PlayerStatsTable column room', () => {
  const player = (goals: number, assists: number) =>
    [{ id: 'p1', name: 'Aino', goals, assists, totalScore: goals + assists, gamesPlayed: 165, avgPoints: 1 }] as unknown as React.ComponentProps<typeof PlayerStatsTable>['playerStats'];
  const widthOf = (name: string) => screen.getByRole('columnheader', { name }).getAttribute('style');

  it('a third digit gets its room only in the column that needs it', () => {
    const { rerender } = render(<PlayerStatsTable {...props} playerStats={player(69, 41)} />);
    const usual = widthOf('G');
    expect(usual).toBeTruthy();
    expect(widthOf('A')).toBe(usual);
    rerender(<PlayerStatsTable {...props} playerStats={player(132, 41)} />);
    expect(widthOf('G')).not.toBe(usual);
    expect(widthOf('A')).toBe(usual);
  });
});
