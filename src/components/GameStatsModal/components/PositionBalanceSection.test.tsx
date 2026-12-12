import React from 'react';
import { render, screen, fireEvent, within } from '@testing-library/react';
import '@testing-library/jest-dom';
import { PositionBalanceSection } from './PositionBalanceSection';
import type { Player } from '@/types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, def?: string) => def ?? _key }),
}));

const players = [
  { id: 'p1', name: 'Emma' },
  { id: 'p2', name: 'Noah' },
  { id: 'p3', name: 'Aada' },
] as unknown as Player[];

const g = (pp: Record<string, string[]>) => ({ playerPositions: pp });
// Emma: defense every game (narrow). Noah + Aada: varied.
const games = [
  g({ p1: ['cb'], p2: ['st'], p3: ['cm'] }),
  g({ p1: ['cb'], p2: ['cm'], p3: ['cb'] }),
  g({ p1: ['lb'], p2: ['st'], p3: ['st'] }),
];

describe('PositionBalanceSection', () => {
  it('shows the empty state when nothing is recorded', () => {
    render(<PositionBalanceSection games={[]} players={players} />);
    expect(screen.getByText(/No positions recorded/i)).toBeInTheDocument();
  });

  it('renders a row per player, with line counts and a Narrow dot for a single-line player', () => {
    render(<PositionBalanceSection games={games} players={players} />);

    const emmaRow = screen.getByText('Emma').closest('tr')!;
    expect(within(emmaRow).getByTitle('Narrow')).toBeInTheDocument();
    expect(within(emmaRow).getByText('3')).toBeInTheDocument(); // DEF in all 3 games

    const noahRow = screen.getByText('Noah').closest('tr')!;
    expect(within(noahRow).queryByTitle('Narrow')).not.toBeInTheDocument();
  });

  /**
   * Regression: the competition report listed positions (from the starting
   * pitch positions) while this table said none were recorded.
   * @edge-case
   */
  it('counts starting pitch positions for games with no recorded positions, like the report', () => {
    const pitchOnly = {
      playerPositions: {},
      selectedPlayerIds: ['p1'],
      playersOnField: [{ id: 'p1', name: 'Emma', relX: 0.5, relY: 0.1 }],
    } as unknown as Parameters<typeof PositionBalanceSection>[0]['games'][number];
    render(<PositionBalanceSection games={[pitchOnly]} players={players} />);
    expect(screen.queryByText(/No positions recorded/i)).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Positions' }));
    expect(screen.getByText('ST')).toBeInTheDocument();
    expect(within(screen.getByText('Emma').closest('tr')!).getByText('1')).toBeInTheDocument();
  });

  it('shows a games-covered caption', () => {
    render(<PositionBalanceSection games={games} players={players} />);
    // 3 games, all with positions -> 3/3 (interpolated by real i18n; mock keeps the raw key text).
    expect(screen.getByText(/Positions recorded in/i)).toBeInTheDocument();
  });

  it('toggles the columns between lines and exact positions', () => {
    render(<PositionBalanceSection games={games} players={players} />);
    // Lines mode
    expect(screen.getByText('DEF')).toBeInTheDocument();
    // Switch to positions -> exact-slot headers (e.g. CB)
    fireEvent.click(screen.getByRole('button', { name: 'Positions' }));
    expect(screen.getByText('CB')).toBeInTheDocument();
    expect(screen.queryByText('DEF')).not.toBeInTheDocument();
  });

  /**
   * Settings -> Player names in statistics; rows still sort by the shown name.
   * @critical
   */
  it('shows nicknames (full name without one) and sorts by them', () => {
    const named = [
      { id: 'p1', name: 'Aino Virtanen', nickname: 'Zeta' },
      { id: 'p2', name: 'Noah Laine', nickname: 'Bee' },
      { id: 'p3', name: 'Aada Koski' },
    ] as unknown as Player[];
    const varied = [
      g({ p1: ['st'], p2: ['st'], p3: ['st'] }),
      g({ p1: ['cb'], p2: ['cb'], p3: ['cb'] }),
    ];
    render(<PositionBalanceSection games={varied} players={named} nameStyle="nickname" />);
    expect(screen.queryByText('Aino Virtanen')).not.toBeInTheDocument();
    const order = screen.getAllByRole('row').map(r => r.textContent ?? '');
    const at = (label: string) => order.findIndex(text => text.includes(label));
    expect(at('Aada Koski')).toBeGreaterThan(-1);
    expect(at('Aada Koski')).toBeLessThan(at('Bee'));
    expect(at('Bee')).toBeLessThan(at('Zeta'));
  });
});

