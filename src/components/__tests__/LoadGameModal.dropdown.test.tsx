import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import LoadGameModal from '../LoadGameModal';
import { SavedGamesCollection } from '@/types';

// Mock react-i18next
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback: string) => fallback || key,
    i18n: { language: 'en' },
  }),
}));

// Helper to create mock games
const createMockGames = (count: number): SavedGamesCollection => {
  const games: SavedGamesCollection = {};
  for (let i = 0; i < count; i++) {
    games[`game-${i}`] = {
      playersOnField: [],
      opponents: [],
      drawings: [],
      availablePlayers: [],
      showPlayerNames: true,
      teamName: 'Test Team',
      gameEvents: [],
      opponentName: `Opponent ${i}`,
      gameDate: `2024-01-${String(i + 1).padStart(2, '0')}`,
      homeScore: i,
      awayScore: i + 1,
      gameNotes: '',
      homeOrAway: 'home',
      numberOfPeriods: 2,
      periodDurationMinutes: 20,
      currentPeriod: 1,
      gameStatus: 'gameEnd',
      isPlayed: true,
      selectedPlayerIds: [],
      seasonId: '',
      tournamentId: '',
      tacticalDiscs: [],
      tacticalDrawings: [],
      tacticalBallPosition: null,
    };
  }
  return games;
};

const defaultProps = {
  isOpen: true,
  onClose: jest.fn(),
  savedGames: createMockGames(10),
  onLoad: jest.fn(),
  onDelete: jest.fn(),
  onExportOneJson: jest.fn(),
  onExportOneExcel: jest.fn(),
  seasons: [],
  tournaments: [],
  teams: [],
};

/**
 * The ⋮ menu of a saved match measures itself (RowMenu): it opens where it fits and never runs out of
 * the list, so "Record result" and "Delete" can always be reached (large text on a small phone).
 * @critical
 */
describe('LoadGameModal dropdown positioning', () => {
  const originalInnerHeight = window.innerHeight;
  let menuHeight: number;

  const rect = (top: number, bottom: number): DOMRect =>
    ({ top, bottom, left: 0, right: 100, width: 100, height: bottom - top, x: 0, y: top, toJSON: () => ({}) }) as DOMRect;

  beforeEach(() => {
    jest.clearAllMocks();
    menuHeight = 190;
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: 800 });
    // jsdom has no layout: the menu's own height is what the test says.
    jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      return this.getAttribute('role') === 'menu' ? menuHeight : 0;
    });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    Object.defineProperty(window, 'innerHeight', { writable: true, configurable: true, value: originalInnerHeight });
  });

  /** Opens the menu of the row whose button is at top..bottom; `list` = the scrolling list's own edges. */
  const openAt = (row: number, top: number, bottom: number, list: [number, number] = [0, 800]) => {
    const item = screen.getAllByTestId(/^game-item-/)[row];
    const button = item.querySelector('button[aria-label="Game actions"]') as HTMLElement;
    jest.spyOn(button.parentElement as HTMLElement, 'getBoundingClientRect').mockReturnValue(rect(top, bottom));
    const scroller = item.closest('.overflow-y-auto') as HTMLElement;
    scroller.style.overflowY = 'auto';
    jest.spyOn(scroller, 'getBoundingClientRect').mockReturnValue(rect(...list));
    fireEvent.click(button);
    return screen.getByRole('menu');
  };

  it('opens under the button when it fits there', () => {
    render(<LoadGameModal {...defaultProps} />);
    const menu = openAt(0, 80, 100);
    expect(menu).toHaveClass('top-full');
    expect(menu).not.toHaveClass('bottom-full');
  });

  it('opens above the button when it does not fit under it', () => {
    render(<LoadGameModal {...defaultProps} />);
    const menu = openAt(9, 730, 750);
    expect(menu).toHaveClass('bottom-full');
    expect(menu).not.toHaveClass('top-full');
  });

  /** The reported fault: 160 px under the row took a fixed guess of 150, not this menu. */
  it('goes by the real height of the menu, which grows with the text', () => {
    render(<LoadGameModal {...defaultProps} />);
    expect(openAt(0, 620, 640)).toHaveClass('bottom-full');
  });

  it('is never taller than the room it has: then it scrolls inside', () => {
    menuHeight = 290;
    render(<LoadGameModal {...defaultProps} />);
    // 340 px of list, the row in its middle: 152 px above and 148 under it, less the gap.
    const menu = openAt(4, 352, 392, [200, 540]);
    expect(menu).toHaveClass('bottom-full', 'overflow-y-auto!');
    expect(menu).toHaveStyle({ maxHeight: '144px' });
  });

  it('counts only the part of the screen the list shows, not what lies under its edge', () => {
    render(<LoadGameModal {...defaultProps} />);
    // 300 px to the end of the screen, 100 to the end of the list.
    expect(openAt(4, 480, 500, [100, 600])).toHaveClass('bottom-full');
  });

  it('is measured anew for each row', () => {
    render(<LoadGameModal {...defaultProps} />);
    expect(openAt(0, 80, 100)).toHaveClass('top-full');
    fireEvent.click(screen.getAllByRole('button', { name: 'Game actions' })[0]);
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
    expect(openAt(9, 730, 750)).toHaveClass('bottom-full');
  });
});
