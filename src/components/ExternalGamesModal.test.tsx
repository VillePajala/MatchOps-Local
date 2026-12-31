import React from 'react';
import { render as rtlRender, screen, fireEvent, act, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import ExternalGamesModal from './ExternalGamesModal';
import { addPlayerAdjustment, getAdjustmentsForPlayer } from '@/utils/playerAdjustments';
import type { Player } from '@/types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValueOrOptions?: string | { defaultValue?: string }) =>
      typeof defaultValueOrOptions === 'string'
        ? defaultValueOrOptions
        : defaultValueOrOptions?.defaultValue || '',
    i18n: { language: 'en', changeLanguage: jest.fn() },
  }),
}));
jest.mock('@/utils/logger', () => {
  const log = { debug: jest.fn(), log: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() };
  return { __esModule: true, default: log, createLogger: () => log };
});
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1' }) }));
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));
jest.mock('@/utils/playerAdjustments', () => ({
  getAdjustmentsForPlayer: jest.fn().mockResolvedValue([]),
  addPlayerAdjustment: jest.fn(),
  updatePlayerAdjustment: jest.fn(),
  deletePlayerAdjustment: jest.fn(),
}));

jest.mock('@/utils/appSettings', () => ({ getAppSettings: jest.fn().mockResolvedValue({ clubSeasonStartDate: '2000-11-15' }) }));
jest.mock('@/utils/seasons', () => ({ getSeasons: jest.fn().mockResolvedValue([]) }));
jest.mock('@/utils/tournaments', () => ({ getTournaments: jest.fn().mockResolvedValue([]) }));
jest.mock('@/utils/teams', () => ({ ...jest.requireActual('@/utils/teams'), getTeams: jest.fn().mockResolvedValue([]) }));

/** The section reads settings and the archive-inclusive lists through React Query, as in the app. */
const render = (ui: React.ReactElement) =>
  rtlRender(<QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>{ui}</QueryClientProvider>);

const players: Player[] = [
  { id: 'p2', name: 'Ville', isGoalie: false },
  { id: 'p1', name: 'Aino', isGoalie: false },
] as Player[];

const baseProps = { isOpen: true, onClose: jest.fn(), players, seasons: [], tournaments: [], teams: [] };

/** Phase 3 entry point from Home: the coach picks the player first, then the add form is already open. */
describe('ExternalGamesModal', () => {
  it('shows the section with the add form open once a player is picked', async () => {
    render(<ExternalGamesModal {...baseProps} />);
    expect(screen.queryByTestId('add-external-game')).not.toBeInTheDocument();
    const options = screen.getAllByRole('option').map(o => o.textContent);
    expect(options).toEqual(['Select a player', 'Aino', 'Ville']);
    await act(async () => {
      fireEvent.change(screen.getByTestId('external-games-player'), { target: { value: 'p1' } });
    });
    await waitFor(() => expect(screen.getByTestId('adj-team-select')).toBeInTheDocument());
  });

  /** @edge-case an unread list is never called empty */
  it('keeps loading, "none added" and a failed read apart', async () => {
    const read = getAdjustmentsForPlayer as jest.Mock;
    let fail: (e: Error) => void = () => undefined;
    read.mockReturnValueOnce(new Promise((_resolve, reject) => { fail = reject; }));
    const { unmount } = render(<ExternalGamesModal {...baseProps} initialPlayerId="p2" />);
    expect(await screen.findByText('Loading...')).toBeInTheDocument();
    expect(screen.queryByTestId('external-games-empty')).not.toBeInTheDocument();
    await act(async () => { fail(new Error('storage down')); });
    expect(await screen.findByTestId('external-games-load-error')).toBeInTheDocument();
    expect(screen.queryByTestId('external-games-empty')).not.toBeInTheDocument();
    unmount();
    render(<ExternalGamesModal {...baseProps} initialPlayerId="p2" />);
    expect(await screen.findByTestId('external-games-empty')).toBeInTheDocument();
    expect(screen.getAllByTestId('add-external-game')).toHaveLength(1);
  });

  /** From the roster menu the player is known, so the list shows and the form waits for Add. */
  it('opens on the given player with the list expanded and the form closed', async () => {
    render(<ExternalGamesModal {...baseProps} initialPlayerId="p2" />);
    expect((screen.getByTestId('external-games-player') as HTMLSelectElement).value).toBe('p2');
    await waitFor(() => expect(screen.getByTestId('add-external-game')).toBeInTheDocument());
    expect(screen.queryByTestId('adj-team-select')).not.toBeInTheDocument();
  });

  it('starts the section fresh when the coach switches player', async () => {
    render(<ExternalGamesModal {...baseProps} />);
    await act(async () => {
      fireEvent.change(screen.getByTestId('external-games-player'), { target: { value: 'p1' } });
    });
    await waitFor(() => expect(screen.getByTestId('adj-team-select')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('adj-sport-futsal'));
    expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'true');
    await act(async () => {
      fireEvent.change(screen.getByTestId('external-games-player'), { target: { value: 'p2' } });
    });
    await waitFor(() => expect(screen.getByTestId('adj-sport-futsal')).toHaveAttribute('aria-pressed', 'false'));
  });

  /**
   * A missing name gets the app's own red line under its field, not the browser's bubble.
   * @edge-case
   */
  it('names each missing field under it, goes to the first one and saves nothing', async () => {
    render(<ExternalGamesModal {...baseProps} />);
    await act(async () => {
      fireEvent.change(screen.getByTestId('external-games-player'), { target: { value: 'p1' } });
    });
    const team = await screen.findByTestId('adj-external-team');
    const opponent = screen.getByTestId('adj-opponent-input');
    expect((team as HTMLInputElement).form).toHaveAttribute('novalidate');
    expect(screen.queryByTestId('adj-external-team-error')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(screen.getByTestId('save-external-game'));
    });
    expect(screen.getByTestId('adj-external-team-error')).toHaveTextContent('Team name is required.');
    expect(screen.getByTestId('adj-opponent-input-error')).toHaveTextContent('Opponent name is required.');
    expect(team).toHaveAttribute('aria-invalid', 'true');
    expect(team).toHaveFocus();

    // A filled field loses its line at once; the next save goes to the one still empty.
    fireEvent.change(team, { target: { value: 'Demo' } });
    expect(screen.queryByTestId('adj-external-team-error')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByTestId('save-external-game'));
    });
    expect(opponent).toHaveFocus();
    expect(addPlayerAdjustment).not.toHaveBeenCalled();
  });

  it('shows the nickname in the picker and closes on Done', () => {
    const onClose = jest.fn();
    render(<ExternalGamesModal {...baseProps} onClose={onClose} players={[{ id: 'p1', name: 'Aino', nickname: 'Ai', isGoalie: false } as Player]} />);
    expect(screen.getByRole('option', { name: 'Aino (Ai)' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    expect(onClose).toHaveBeenCalled();
  });

  it('tells the coach to add players first when the roster is empty', () => {
    render(<ExternalGamesModal {...baseProps} players={[]} />);
    expect(screen.getByText('Add your players on the Club tab first.')).toBeInTheDocument();
    expect(screen.queryByTestId('external-games-player')).not.toBeInTheDocument();
  });

  it('shows neither the hint nor the picker while the roster is still loading', () => {
    render(<ExternalGamesModal {...baseProps} players={[]} playersLoading />);
    expect(screen.queryByText('Add your players on the Club tab first.')).not.toBeInTheDocument();
    expect(screen.queryByTestId('external-games-player')).not.toBeInTheDocument();
  });

  it('falls back to the picker when the preselected player is gone', () => {
    render(<ExternalGamesModal {...baseProps} initialPlayerId="ghost" />);
    expect((screen.getByTestId('external-games-player') as HTMLSelectElement).value).toBe('');
    expect(screen.queryByTestId('add-external-game')).not.toBeInTheDocument();
  });

  it('renders nothing when closed', () => {
    const { container } = render(<ExternalGamesModal {...baseProps} isOpen={false} />);
    expect(container).toBeEmptyDOMElement();
  });
  /**
   * T34: the sport first, the positions right under it, following the sport;
   * no lone name row and no format toggle in the one-player form.
   * @integration
   */
  it('puts the positions under the sport and lets the sport pick the position set', async () => {
    render(<ExternalGamesModal {...baseProps} initialPlayerId="p1" />);
    const addButton = await screen.findByTestId('add-external-game');
    await act(async () => { fireEvent.click(addButton); });
    const sport = await screen.findByTestId('adj-sport-soccer');
    const positions = screen.getByTestId('adj-positions');
    expect(sport.compareDocumentPosition(positions) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.queryByTestId('player-positions-list')).not.toBeInTheDocument();
    expect(screen.queryByText('Format')).not.toBeInTheDocument();
    const chips = () => Array.from(screen.getByTestId('player-positions-chips').querySelectorAll('button')).map(b => b.textContent);
    fireEvent.click(screen.getByTestId('adj-sport-futsal'));
    expect(chips()).toEqual(['GK', 'FIXO', 'ALA', 'PIVO']);
    fireEvent.click(screen.getByTestId('adj-sport-soccer'));
    expect(chips()).toHaveLength(14);
    expect(chips()[0]).toBe('GK');
    // r36 owner review: one selected treatment for every chip (a grey GK, a teal winger and outlined
    // others read as different states); the pitch line is only a dot. And the steppers' "−".
    fireEvent.click(screen.getByTestId('adj-sport-futsal'));
    const button = (code: string) => Array.from(screen.getByTestId('player-positions-chips').querySelectorAll('button')).find(b => b.textContent === code)!;
    fireEvent.click(button('GK'));
    fireEvent.click(button('ALA'));
    expect(button('GK')).toHaveAttribute('aria-pressed', 'true');
    expect(button('GK').className).toBe(button('ALA').className);
    expect(button('FIXO').className).not.toBe(button('GK').className);
    expect(button('GK').querySelector('[data-testid="position-chip-check"]')).not.toBeNull();
    expect(button('FIXO').querySelector('[data-testid="position-chip-check"]')).toBeNull();
    // Minus and plus are drawn icons (the shared stepper), never a typed hyphen.
    const iconPath = (name: string) => screen.getByRole('button', { name }).querySelector('svg path')?.getAttribute('d');
    expect(screen.getByRole('button', { name: 'Decrease goals' }).textContent).toBe('');
    expect(iconPath('Decrease goals')).toBeTruthy();
    expect(iconPath('Increase goals')).toBeTruthy();
    expect(iconPath('Decrease goals')).not.toBe(iconPath('Increase goals'));
  });

  /**
   * T33: archived competitions hidden, the current club season's first, the
   * older ones behind "Show older".
   * @integration
   */
  it('lists the current seasons and shows the older ones on request', async () => {
    const today = new Date().toISOString().slice(0, 10);
    const seasons = [
      { id: 's-old', name: 'Old league', startDate: '2019-01-10', endDate: '2019-05-01' },
      { id: 's-now', name: 'Current league', startDate: today },
      { id: 's-arch', name: 'Archived league', startDate: today, archived: true },
    ];
    render(<ExternalGamesModal {...baseProps} seasons={seasons as never} initialPlayerId="p1" />);
    const addButton = await screen.findByTestId('add-external-game');
    await act(async () => { fireEvent.click(addButton); });
    const leagueTab = await screen.findByRole('button', { name: 'League' });
    await act(async () => { fireEvent.click(leagueTab); });
    const select = (await screen.findByTestId('adj-season-select')) as HTMLSelectElement;
    // The display name may carry the season's year in brackets.
    const texts = () => Array.from(select.options).map(o => (o.textContent ?? '').replace(/ \(.*\)$/, ''));
    expect(select.value).toBe('s-now');
    expect(texts()).toEqual(['Current league', 'Show older']);
    await act(async () => { fireEvent.change(select, { target: { value: '__show_old__' } }); });
    expect(select.value).toBe('s-now');
    expect(texts()).toEqual(['Current league', 'Old league']);
  });
});
