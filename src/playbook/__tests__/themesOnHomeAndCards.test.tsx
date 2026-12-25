import React from 'react';
import { render, screen, fireEvent, waitFor, within, act, renderHook } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import NextMatchThemes from '../NextMatchThemes';
import GameThemeCards from '../GameThemeCards';
import PresentationWithAddToNextGame from '../AddToNextGame';
import PlaybookLibrary from '../PlaybookLibrary';
import { MAX_GAME_THEMES, type GameTheme } from '../gameThemeTypes';
import type { Playbook } from '../usePlaybooks';
import type { AddToGameAction, PresentationSequence } from '../PlaybookPresentation';
import type { LibrarySelection } from '../PlaybookLibrary';
import type { Concept } from '../types';

/**
 * The Pelikirja batch of 2026-12-23: the themes row on the Home next-match card, the theme cards
 * (Teemakortit) and "Lisää seuraavaan otteluun". The presentation and the picker are tested on
 * their own; here: what opens, with what, and what is saved.
 */

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string, options?: Record<string, unknown>) => {
      const text = fallback || key;
      if (!options) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(options[name] ?? ''));
    },
  }),
}));

const concept = (id: string): Concept => ({
  id,
  title: `Title ${id}`,
  phase: 'Hyökkääminen',
  format: '8v8',
  version: 1,
  players: [{ id: 'p', side: 'us', start: [30, 60] }],
  steps: [
    { title: `First ${id}`, text: 'Plain text', ball: 'p' },
    { title: `Second ${id}`, text: 'More text', positions: { p: [30, 50] } },
  ],
});
const mockPlaybooks: Playbook[] = [
  { id: 'club', name: 'Club', builtIn: false, concepts: [concept('a'), concept('b'), concept('c'), concept('d')] },
];
jest.mock('../usePlaybooks', () => ({
  usePlaybooks: () => ({ playbooks: mockPlaybooks, status: 'ready', refresh: jest.fn() }),
}));

let mockThemes: GameTheme[] = [];
let mockLoading = false;
const mockSave = jest.fn(async (_t: GameTheme[]) => true);
const mockUpdate = jest.fn(async (_change: (t: GameTheme[]) => GameTheme[]) => true);
const mockUseGameThemes = jest.fn((_gameId: string | null | undefined) => ({
  themes: mockThemes,
  isLoading: mockLoading,
  save: mockSave,
  update: mockUpdate,
}));
jest.mock('../useGameThemes', () => ({
  useGameThemes: (id: string | null | undefined) => mockUseGameThemes(id),
}));

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({
  useToast: () => ({ showToast: mockShowToast, dismissToast: jest.fn() }),
}));

jest.mock('../PlaybookPresentation', () => ({
  __esModule: true,
  default: ({
    concept: c,
    sequence,
    initialFocus,
    addToGame,
    onClose,
  }: {
    concept: Concept;
    sequence?: PresentationSequence;
    initialFocus?: boolean;
    addToGame?: AddToGameAction;
    onClose: () => void;
  }) => (
    <div data-testid="presentation">
      <span data-testid="presenting">{c.id}</span>
      {sequence && <span data-testid="sequence">{`${sequence.index + 1}/${sequence.total}`}</span>}
      <span data-testid="initial-focus">{String(initialFocus)}</span>
      {addToGame ? (
        <button data-testid="add" data-added={String(addToGame.added)} data-label={addToGame.label} onClick={addToGame.onAdd}>
          add
        </button>
      ) : (
        <span data-testid="no-add" />
      )}
      <button onClick={onClose}>close-presentation</button>
    </div>
  ),
}));
jest.mock('../PlaybookLibrary', () => {
  const actual = jest.requireActual('../PlaybookLibrary');
  return {
    __esModule: true,
    default: (props: { selection?: LibrarySelection; isOpen: boolean; onClose: () => void; nextGame?: unknown }) =>
      props.selection ? (
        <div data-testid="picker">
          <button onClick={() => props.selection?.onDone([{ playbookId: 'club', conceptId: 'd' }])}>pick-done</button>
          <button onClick={() => props.selection?.onDone([])}>pick-none</button>
        </div>
      ) : (
        <actual.default {...props} />
      ),
  };
});

const T = (conceptId: string): GameTheme => ({ playbookId: 'club', conceptId });

beforeEach(() => {
  mockThemes = [];
  mockLoading = false;
  mockSave.mockClear();
  mockUpdate.mockClear();
  mockUpdate.mockResolvedValue(true);
  mockShowToast.mockClear();
  mockUseGameThemes.mockClear();
});

describe('Home next-match card: the themes row', () => {
  it('shows nothing when the game has no themes (no nudge on Home)', () => {
    const { container } = render(<NextMatchThemes gameId="g1" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing when none of the themes can be shown (access withdrawn)', () => {
    mockThemes = [{ playbookId: 'gone', conceptId: 'x' }];
    const { container } = render(<NextMatchThemes gameId="g1" />);
    expect(container).toBeEmptyDOMElement();
  });

  it('shows nothing while the themes are still loading', () => {
    mockThemes = [T('a')];
    mockLoading = true;
    const { container } = render(<NextMatchThemes gameId="g1" />);
    expect(container).toBeEmptyDOMElement();
  });

  /** @critical the pre-game talk in one tap from Home */
  it('lists two names and "+N"; Show plays them in pick order in the players\' view', () => {
    mockThemes = [T('b'), T('a'), T('c')];
    render(<NextMatchThemes gameId="g1" />);
    expect(mockUseGameThemes).toHaveBeenCalledWith('g1');
    // One name, the rest as a count: three themes read as "Title b +2" (final review 2026-12-25).
    expect(screen.getByTestId('next-match-themes-names')).toHaveTextContent(/^Title b$/);
    expect(screen.getByTestId('next-match-themes-more')).toHaveTextContent('+2');
    fireEvent.click(screen.getByTestId('next-match-themes-show'));
    expect(screen.getByTestId('presenting')).toHaveTextContent('b');
    expect(screen.getByTestId('sequence')).toHaveTextContent('1/3');
    expect(screen.getByTestId('initial-focus')).toHaveTextContent('true');
    fireEvent.click(screen.getByText('close-presentation'));
    expect(screen.queryByTestId('presentation')).toBeNull();
  });

  it('one theme: no "+N"; two themes: "+1"', () => {
    mockThemes = [T('b')];
    const { unmount } = render(<NextMatchThemes gameId="g1" />);
    expect(screen.queryByTestId('next-match-themes-more')).toBeNull();
    unmount();
    mockThemes = [T('b'), T('a')];
    render(<NextMatchThemes gameId="g1" />);
    expect(screen.getByTestId('next-match-themes-more')).toHaveTextContent('+1');
  });

  it('the names open the theme cards; "Change" picks again and saves', () => {
    mockThemes = [T('b'), T('a')];
    render(<NextMatchThemes gameId="g1" eyebrow="vs Rantakylä" />);
    fireEvent.click(screen.getByTestId('next-match-themes-open'));
    const cards = screen.getByTestId('theme-cards');
    expect(within(cards).getByTestId('theme-cards-eyebrow')).toHaveTextContent('vs Rantakylä');
    fireEvent.click(within(cards).getByTestId('theme-cards-change'));
    fireEvent.click(screen.getByText('pick-done'));
    expect(mockSave).toHaveBeenCalledWith([T('d')]);
  });
});

describe('Teemakortit (theme cards)', () => {
  it('one card per theme: key frame, title, the steps as Painopisteet; unavailable themes left out', () => {
    render(<GameThemeCards themes={[T('a'), { playbookId: 'gone', conceptId: 'x' }, T('c')]} onClose={jest.fn()} />);
    const cards = screen.getAllByTestId('theme-card');
    expect(cards).toHaveLength(2);
    expect(within(cards[0]).getByTestId('theme-card-title')).toHaveTextContent('Title a');
    expect(within(cards[0]).getByText('Theme 1')).toBeInTheDocument();
    expect(within(cards[1]).getByText('Theme 2')).toBeInTheDocument();
    expect(within(cards[0]).getByTestId('theme-card-points')).toHaveTextContent('1First a2Second a');
    // The key frame is the drill board's still picture.
    expect(within(cards[0]).getByTestId('theme-card-frame').querySelector('svg')).not.toBeNull();
    // A reminder only: no notes, ratings or report lines.
    expect(screen.queryByRole('textbox')).toBeNull();
    expect(screen.queryByRole('slider')).toBeNull();
  });

  it('a card plays its theme (and the ones after it) in the players\' view; closing comes back to the cards', () => {
    render(<GameThemeCards themes={[T('a'), T('b'), T('c')]} onClose={jest.fn()} />);
    fireEvent.click(screen.getAllByTestId('theme-card')[1]);
    expect(screen.getByTestId('presenting')).toHaveTextContent('b');
    expect(screen.getByTestId('sequence')).toHaveTextContent('2/3');
    expect(screen.getByTestId('initial-focus')).toHaveTextContent('true');
    fireEvent.click(screen.getByText('close-presentation'));
    expect(screen.getByTestId('theme-cards')).toBeInTheDocument();
    expect(screen.queryByTestId('presentation')).toBeNull();
  });

  it('"Show the players" plays from the first theme', () => {
    render(<GameThemeCards themes={[T('c'), T('a')]} onClose={jest.fn()} />);
    fireEvent.click(screen.getByTestId('theme-cards-show'));
    expect(screen.getByTestId('presenting')).toHaveTextContent('c');
    expect(screen.getByTestId('sequence')).toHaveTextContent('1/2');
  });

  it('no "Change" without a way to save; an empty pick closes the cards', () => {
    const { unmount } = render(<GameThemeCards themes={[T('a')]} onClose={jest.fn()} />);
    expect(screen.queryByTestId('theme-cards-change')).toBeNull();
    unmount();
    const onClose = jest.fn();
    const onChange = jest.fn();
    render(<GameThemeCards themes={[T('a')]} onClose={onClose} onChange={onChange} />);
    fireEvent.click(screen.getByTestId('theme-cards-change'));
    fireEvent.click(screen.getByText('pick-none'));
    expect(onChange).toHaveBeenCalledWith([]);
    expect(onClose).toHaveBeenCalled();
  });

  it('the phone back button closes the cards', async () => {
    const onClose = jest.fn();
    render(<GameThemeCards themes={[T('a')]} onClose={onClose} />);
    act(() => {
      window.dispatchEvent(new PopStateEvent('popstate'));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });
});

describe('Lisää seuraavaan otteluun (add to the next match)', () => {
  const nextGame = { id: 'g-next', label: 'Tue 15.12. vs Rantakylä' };
  const renderAdd = () =>
    render(<PresentationWithAddToNextGame concept={concept('b')} playbookId="club" nextGame={nextGame} onClose={jest.fn()} />);

  /** @critical browsing on Wednesday, the concept goes straight into Saturday's themes */
  it('adds the concept to the next match\'s themes, with a toast and an Undo that takes only it back', async () => {
    mockThemes = [T('a')];
    renderAdd();
    expect(mockUseGameThemes).toHaveBeenCalledWith('g-next');
    const add = screen.getByTestId('add');
    expect(add).toHaveAttribute('data-added', 'false');
    expect(add).toHaveAttribute('data-label', nextGame.label);
    fireEvent.click(add);
    await waitFor(() => expect(mockShowToast).toHaveBeenCalled());

    const change = mockUpdate.mock.calls[0][0];
    // Added after the ones there, once.
    expect(change([T('a')])).toEqual([T('a'), T('b')]);
    expect(change([T('a'), T('b')])).toEqual([T('a'), T('b')]);

    const [message, type, options] = mockShowToast.mock.calls[0];
    expect(message).toBe(`Added to the match ${nextGame.label}`);
    expect(type).toBe('success');
    expect(options.action.label).toBe('Undo');
    options.action.onClick();
    const undo = mockUpdate.mock.calls[1][0];
    // Another theme added meanwhile stays.
    expect(undo([T('a'), T('b'), T('c')])).toEqual([T('a'), T('c')]);
  });

  it('a concept already among the themes reads as added', () => {
    mockThemes = [T('b')];
    renderAdd();
    expect(screen.getByTestId('add')).toHaveAttribute('data-added', 'true');
  });

  it('is not offered when the match already has the most themes allowed', () => {
    mockThemes = Array.from({ length: MAX_GAME_THEMES }, (_, i) => T(`x${i}`));
    renderAdd();
    expect(screen.getByTestId('no-add')).toBeInTheDocument();
  });

  it('a failed save says so (no "added" toast)', async () => {
    mockUpdate.mockResolvedValue(false);
    renderAdd();
    fireEvent.click(screen.getByTestId('add'));
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Could not add it. Try again.', 'error'));
  });

  it('the library offers it only with an upcoming match', () => {
    const { unmount } = render(<PlaybookLibrary isOpen onClose={jest.fn()} nextGame={nextGame} />);
    fireEvent.click(screen.getAllByTestId('playbook-card')[1]);
    expect(screen.getByTestId('presenting')).toHaveTextContent('b');
    expect(screen.getByTestId('add')).toHaveAttribute('data-label', nextGame.label);
    unmount();

    render(<PlaybookLibrary isOpen onClose={jest.fn()} nextGame={null} />);
    fireEvent.click(screen.getAllByTestId('playbook-card')[1]);
    expect(screen.getByTestId('no-add')).toBeInTheDocument();
  });
});

describe('useGameThemes.update', () => {
  it('changes the LATEST stored list (read when called), local-first', async () => {
    {
      const stored: Record<string, GameTheme[]> = { g1: [T('a')] };
      const store = {
        getGameThemes: jest.fn(async (id: string) => stored[id] ?? []),
        setGameThemes: jest.fn(async (id: string, list: GameTheme[]) => {
          stored[id] = list;
          return true;
        }),
      };
      const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
      const wrapper = ({ children }: { children: React.ReactNode }) => <QueryClientProvider client={qc}>{children}</QueryClientProvider>;
      mockStore.current = store;
      const { result } = renderHook(() => jest.requireActual<typeof import('../useGameThemes')>('../useGameThemes').useGameThemes('g1'), { wrapper });
      await waitFor(() => expect(result.current.themes).toEqual([T('a')]));
      await act(async () => {
        await result.current.update((list) => [...list, T('b')]);
      });
      await act(async () => {
        await result.current.update((list) => [...list, T('c')]);
      });
      expect(stored.g1).toEqual([T('a'), T('b'), T('c')]);
      expect(result.current.themes).toEqual([T('a'), T('b'), T('c')]);
    }
  });
});

const mockStore: { current: unknown } = { current: null };
jest.mock('@/hooks/useDataStore', () => ({
  useDataStore: () => ({ userId: 'u1', getStore: () => Promise.resolve(mockStore.current) }),
}));

/**
 * The coach's own concepts (Issue #1270, PR 2) as themes ({ playbookId: 'own' }) in every theme view:
 * the Home row, the theme cards and the match view's launcher.
 * @critical
 */
describe('own concepts as match themes', () => {
  const OWN: Playbook = { id: 'own', name: 'Omat', builtIn: false, own: true, concepts: [concept('own_1')] };
  const ownTheme: GameTheme = { playbookId: 'own', conceptId: 'own_1' };
  beforeAll(() => mockPlaybooks.unshift(OWN));
  afterAll(() => mockPlaybooks.splice(mockPlaybooks.indexOf(OWN), 1));

  it('the Home next-match row names and plays an own concept', () => {
    mockThemes = [ownTheme, T('a')];
    render(<NextMatchThemes gameId="g1" />);
    expect(screen.getByTestId('next-match-themes-names')).toHaveTextContent(/^Title own_1$/);
    expect(screen.getByTestId('next-match-themes-more')).toHaveTextContent('+1');
    act(() => {
      fireEvent.click(screen.getByTestId('next-match-themes-show'));
    });
    expect(screen.getByTestId('presenting')).toHaveTextContent('own_1');
  });

  it('the theme cards show an own concept', () => {
    render(<GameThemeCards themes={[ownTheme]} onClose={jest.fn()} />);
    expect(within(screen.getByTestId('theme-card')).getByTestId('theme-card-title')).toHaveTextContent('Title own_1');
  });

  it('the match view\'s launcher opens the cards for an own concept', async () => {
    mockThemes = [ownTheme];
    const { default: GameThemesLauncher } = await import('../GameThemesLauncher');
    render(<GameThemesLauncher gameId="g1" isOpen onClose={jest.fn()} />);
    expect(within(screen.getByTestId('theme-cards')).getByTestId('theme-card-title')).toHaveTextContent('Title own_1');
  });
});
