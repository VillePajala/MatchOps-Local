/**
 * The coach's own Pelikirja concepts (Issue #1270, PR 2) end to end in the UI: the library's "Own"
 * collection, "Copy as your own" -> "As your own concept" from a MatchOps concept, the copy opening
 * in Own with "Edit · Copy · Delete", editing the texts, an own concept as a match theme, and Delete:
 * it leaves the UPCOMING match's themes, a played match names it "<title> (deleted)", Undo brings
 * both back. Also futsal, and the copy sheet's drill choice. Runs on the real hooks (usePlaybooks,
 * useOwnConcepts, React Query) over the real local own-concept store on an in-memory key-value io;
 * the texts are the English fallbacks.
 * @critical
 * @integration
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PlaybookLibrary from '../PlaybookLibrary';
import GameThemesControl from '../GameThemesControl';
import { MATCHOPS_8V8, MATCHOPS_FUTSAL } from '../builtInPlaybooks';
import { createLocalOwnConceptStore } from '../localOwnConceptStore';
import { OWN_PLAYBOOK_ID } from '../ownConcepts';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import type { GameTheme } from '../gameThemeTypes';
import type { Drill } from '@/training/types';

type Vars = Record<string, unknown>;
const fill = (text: string, vars?: Vars) => (vars ? text.replace(/\{\{(\w+)\}\}/g, (_m, name: string) => String(vars[name] ?? '')) : text);
jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { language: 'en' },
    t: (key: string, fallback?: string | Vars, options?: Vars) => {
      if (typeof fallback === 'object') {
        const count = fallback.count;
        const text = (count === 1 ? fallback.defaultValue_one : fallback.defaultValue_other) ?? fallback.defaultValue ?? key;
        return fill(String(text), fallback);
      }
      return fill(fallback ?? key, options);
    },
  }),
}));
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: jest.fn().mockResolvedValue(undefined), isWakeLockActive: false }) }));
jest.mock('@/hooks/useAppLayout', () => ({ useAppLayout: () => 'full' }));
jest.mock('@/hooks/useTeamQueries', () => ({ useTeamsQuery: () => ({ data: [] }) }));
jest.mock('@/utils/appSettings', () => ({ getCurrentGameIdSetting: jest.fn().mockResolvedValue(null) }));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
// Local mode with the Pelikirja flag: the built-in collections + the own concepts (no club fetch).
jest.mock('@/contexts/AuthProvider', () => ({ useAuth: () => ({ user: null, mode: 'local' }) }));
jest.mock('@/hooks/useAccountFeatures', () => ({ useAccountFeatures: () => ({ hasFeature: () => true }) }));

type ToastAction = { label: string; onClick: () => void };
const mockShowToast = jest.fn<void, [string, string, { action?: ToastAction; durationMs?: number }?]>();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: (...a: unknown[]) => mockShowToast(...(a as [string, string])) }) }));

/** The device's key-value storage (IndexedDB in the app). */
const mockKv = new Map<string, unknown>();
const mockIo = {
  getJSON: async <T,>(key: string, fallback: T): Promise<T> => (mockKv.has(key) ? (JSON.parse(JSON.stringify(mockKv.get(key))) as T) : fallback),
  setJSON: async (key: string, value: unknown) => {
    mockKv.set(key, JSON.parse(JSON.stringify(value)));
  },
};
const mockOwnStore = createLocalOwnConceptStore(mockIo);
let mockThemes: Record<string, GameTheme[]> = {};
let mockGames: Record<string, { gameDate: string; opponentName: string; isPlayed: boolean }> = {};
let mockDrills: Drill[] = [];
const mockSetGameThemes = jest.fn(async (id: string, themes: GameTheme[]) => {
  mockThemes = { ...mockThemes, [id]: themes };
  return true;
});
const mockStore = {
  ...mockOwnStore,
  saveOwnConcept: jest.fn((r: Parameters<typeof mockOwnStore.saveOwnConcept>[0]) => mockOwnStore.saveOwnConcept(r)),
  getAllGameThemes: async () => mockThemes,
  getGameThemes: async (id: string) => mockThemes[id] ?? [],
  setGameThemes: mockSetGameThemes,
  getGames: async () => mockGames,
  getDrills: async () => mockDrills,
  saveDrill: async (d: Drill) => {
    mockDrills = [d, ...mockDrills.filter((x) => x.id !== d.id)];
    return d;
  },
  getPlayers: async () => [],
  getGameById: async () => null,
};
const mockGetStore = async () => mockStore;
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: null, getStore: mockGetStore }) }));

const KOLMIO = MATCHOPS_8V8.concepts[0];

function renderLibrary(team: { gameType?: 'soccer' | 'futsal'; ageGroup?: string } = { ageGroup: 'U12' }) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const utils = render(
    <QueryClientProvider client={client}>
      <PlaybookLibrary isOpen onClose={jest.fn()} team={team} />
    </QueryClientProvider>,
  );
  return { ...utils, client };
}

const segment = (name: string) => within(screen.getByRole('group', { name: 'Collection' })).getByRole('button', { name });

async function openCard(title: string) {
  const card = (await screen.findAllByTestId('playbook-card')).find((el) => within(el).queryByText(title));
  if (!card) throw new Error(`no card ${title}`);
  await act(async () => {
    fireEvent.click(card);
  });
  await screen.findByTestId('playbook-presentation');
}

async function copyAsConcept() {
  await act(async () => {
    fireEvent.click(screen.getByTestId('playbook-copy-own'));
  });
  await act(async () => {
    fireEvent.click(within(screen.getByTestId('playbook-copy-sheet')).getByTestId('playbook-copy-as-concept'));
  });
  await screen.findByTestId('playbook-own-actions');
}

describe('own concepts in the library', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockKv.clear();
    mockThemes = {};
    mockGames = {};
    mockDrills = [];
    __resetModalHardwareBackForTests();
    // The coach view (where the actions are), as a coach who switched to it.
  });
  afterEach(() => localStorage.clear());

  it('Own is first on the collection row; empty, it says how to get one and leads back to MatchOps', async () => {
    renderLibrary();
    await waitFor(() => expect(screen.getByRole('group', { name: 'Collection' })).toBeInTheDocument());
    const names = within(screen.getByRole('group', { name: 'Collection' })).getAllByRole('button').map((b) => b.textContent);
    expect(names).toEqual(['Own', 'MatchOps 8v8']);
    // Opens on MatchOps (the team's format), not on the empty Own.
    expect(segment('MatchOps 8v8')).toHaveAttribute('aria-pressed', 'true');

    await act(async () => {
      fireEvent.click(segment('Own'));
    });
    expect(await screen.findByTestId('playbook-own-empty')).toHaveTextContent('No game concepts of your own yet');
    expect(screen.getByTestId('playbook-own-empty')).toHaveTextContent('Copy as your own');
    expect(screen.getByTestId('playbook-playbook-name')).toHaveTextContent('Own · 8v8');
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-own-browse'));
    });
    expect(segment('MatchOps 8v8')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getAllByTestId('playbook-card').length).toBeGreaterThan(0);
  });

  /** @critical copy -> Own -> edit -> theme -> delete -> "(deleted)" -> undo */
  it('copy a MatchOps concept as your own, edit its texts, use it as a theme, delete it and undo', async () => {
    const { unmount, client } = renderLibrary();
    await openCard(KOLMIO.title);
    // Not own: the one "Copy as your own" row, with both choices in its sheet.
    expect(screen.queryByTestId('playbook-own-actions')).toBeNull();
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-copy-own'));
    });
    const sheet = screen.getByTestId('playbook-copy-sheet');
    expect(within(sheet).getByTestId('playbook-copy-as-concept')).toHaveTextContent('As your own game concept');
    expect(within(sheet).getByTestId('playbook-copy-to-drill')).toHaveTextContent('As your own drill');
    await act(async () => {
      fireEvent.click(within(sheet).getByTestId('playbook-copy-as-concept'));
    });

    // Saved, and the copy opens at once in Own with its own actions.
    await screen.findByTestId('playbook-own-actions');
    expect(mockShowToast).toHaveBeenCalledWith('Copied to Own', 'success');
    const [record] = await mockOwnStore.getOwnConcepts();
    expect(record.concept).toMatchObject({ title: KOLMIO.title, format: KOLMIO.format, phase: KOLMIO.phase });
    expect(record.source).toBe(`copy:matchops-8v8/${KOLMIO.id}`);
    expect(screen.getByTestId('playbook-eyebrow')).toHaveTextContent(`Own · ${KOLMIO.phase}`);
    for (const label of ['Edit', 'Copy', 'Delete']) {
      expect(within(screen.getByTestId('playbook-own-actions')).getByRole('button', { name: label })).toBeInTheDocument();
    }

    // Edit: the name and a step's texts; the picture and format stay.
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-own-edit'));
    });
    // Muokkaa: the picture and steps, or the texts only.
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('playbook-edit-sheet')).getByTestId('playbook-edit-texts'));
    });
    const editor = await screen.findByTestId('own-concept-editor');
    expect(within(editor).getByTestId('own-concept-format')).toHaveTextContent(KOLMIO.format);
    expect(within(editor).getAllByTestId('own-concept-step')).toHaveLength(KOLMIO.steps.length);
    fireEvent.change(within(editor).getByTestId('own-concept-title'), { target: { value: 'Kolmio laidalla' } });
    fireEvent.change(within(editor).getAllByTestId('own-step-title')[0], { target: { value: 'Laita on tukossa' } });
    fireEvent.change(within(editor).getByTestId('own-concept-question'), { target: { value: 'Missä on vapaa pelaaja?' } });
    await act(async () => {
      fireEvent.click(within(editor).getByTestId('own-concept-save'));
    });
    await waitFor(() => expect(screen.queryByTestId('own-concept-editor')).toBeNull());
    expect(document.getElementById('playbook-title')).toHaveTextContent('Kolmio laidalla');
    const [edited] = await mockOwnStore.getOwnConcepts();
    expect(edited.concept.title).toBe('Kolmio laidalla');
    expect(edited.concept.steps[0].title).toBe('Laita on tukossa');
    expect(edited.concept.question).toBe('Missä on vapaa pelaaja?');
    expect(edited.concept.players).toEqual(KOLMIO.players);

    // It is a theme of an upcoming match and of a played one.
    const theme: GameTheme = { playbookId: OWN_PLAYBOOK_ID, conceptId: edited.id };
    const other: GameTheme = { playbookId: 'matchops-8v8', conceptId: MATCHOPS_8V8.concepts[1].id };
    mockGames = {
      next: { gameDate: '2099-01-17', opponentName: 'FC Esimerkki', isPlayed: false },
      past: { gameDate: '2020-05-01', opponentName: 'Rantakylä', isPlayed: true },
    };
    mockThemes = { next: [other, theme], past: [theme] };

    // Delete: the dialog names the upcoming match; the played one keeps it.
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-own-delete'));
    });
    const dialog = await screen.findByRole('dialog', { name: 'Delete the game concept?' });
    await waitFor(() => expect(dialog).toHaveTextContent('"Kolmio laidalla" is a theme of an upcoming match'));
    expect(dialog).toHaveTextContent('FC Esimerkki');
    expect(dialog).not.toHaveTextContent('Rantakylä');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Delete' }));
    });
    await waitFor(() => expect(screen.queryByTestId('playbook-presentation')).toBeNull());
    expect(await mockOwnStore.getOwnConcepts()).toEqual([]);
    expect(mockThemes.next).toEqual([other]);
    expect(mockThemes.past).toEqual([theme]);
    const deletedToast = mockShowToast.mock.calls.find((c) => c[0] === 'Game concept deleted');
    expect(deletedToast?.[2]?.action?.label).toBe('Undo');
    // Back in the library: Own is empty again.
    expect(await screen.findByTestId('playbook-own-empty')).toBeInTheDocument();

    // A played match names it.
    unmount();
    const played = render(
      <QueryClientProvider client={client}>
        <GameThemesControl themes={mockThemes.past} onChange={jest.fn()} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(within(played.container).getByTestId('game-theme-list')).toHaveTextContent('Kolmio laidalla (deleted)'));
    expect(within(played.container).getByTestId('game-theme-deleted')).toHaveTextContent("Deleted from the Playbook's Own");

    // Undo: the concept and its place in the upcoming match come back.
    await act(async () => {
      deletedToast?.[2]?.action?.onClick();
    });
    await waitFor(() => expect(mockThemes.next).toEqual([other, theme]));
    expect((await mockOwnStore.getOwnConcepts()).map((r) => r.concept.title)).toEqual(['Kolmio laidalla']);
    await waitFor(() => expect(within(played.container).getByTestId('game-theme-list')).toHaveTextContent('Kolmio laidalla'));
    expect(within(played.container).getByTestId('game-theme-list')).not.toHaveTextContent('(deleted)');
  });

  it('an own concept is pickable as a match theme (playbookId "own")', async () => {
    await mockOwnStore.saveOwnConcept({
      id: 'own_a',
      concept: { ...KOLMIO, id: 'own_a', title: 'Oma kolmio' },
      createdAt: '2026-12-24T10:00:00.000Z',
      updatedAt: '2026-12-24T10:00:00.000Z',
    });
    const onDone = jest.fn();
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    render(
      <QueryClientProvider client={client}>
        <PlaybookLibrary isOpen onClose={jest.fn()} selection={{ initial: [], onDone }} team={{ ageGroup: 'U12' }} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(segment('Own')).toBeInTheDocument());
    await act(async () => {
      fireEvent.click(segment('Own'));
    });
    const card = screen.getAllByTestId('playbook-card').find((el) => within(el).queryByText('Oma kolmio'));
    await act(async () => {
      fireEvent.click(card as HTMLElement);
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-pick-done'));
    });
    expect(onDone).toHaveBeenCalledWith([{ playbookId: 'own', conceptId: 'own_a' }]);
  });

  it('editing: an empty name or step title is refused; Cancel with changes asks first', async () => {
    renderLibrary();
    await openCard(KOLMIO.title);
    await copyAsConcept();
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-own-edit'));
    });
    // Muokkaa: the picture and steps, or the texts only.
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('playbook-edit-sheet')).getByTestId('playbook-edit-texts'));
    });
    const editor = await screen.findByTestId('own-concept-editor');
    fireEvent.change(within(editor).getByTestId('own-concept-title'), { target: { value: '   ' } });
    await act(async () => {
      fireEvent.click(within(editor).getByTestId('own-concept-save'));
    });
    expect(within(editor).getByRole('alert')).toHaveTextContent('Give the game concept a name.');
    fireEvent.change(within(editor).getByTestId('own-concept-title'), { target: { value: 'Uusi' } });
    fireEvent.change(within(editor).getAllByTestId('own-step-title')[1], { target: { value: '' } });
    await act(async () => {
      fireEvent.click(within(editor).getByTestId('own-concept-save'));
    });
    expect(within(editor).getByRole('alert')).toHaveTextContent('Give the step a title.');
    expect(mockStore.saveOwnConcept).toHaveBeenCalledTimes(1); // only the copy
    // The title field holds at most 36 characters.
    expect(within(editor).getByTestId('own-concept-title')).toHaveAttribute('maxLength', '36');

    await act(async () => {
      fireEvent.click(screen.getByTestId('own-concept-editor-cancel'));
    });
    expect(await screen.findByRole('dialog', { name: 'Discard changes?' })).toBeInTheDocument();
  });

  /**
   * @edge-case another device deletes the concept while its text editor is open here: the
   * editor and the coach's typing stay (final review 2026-12-25).
   */
  it('a concept deleted elsewhere keeps the open text editor and its typing', async () => {
    const { client } = renderLibrary();
    await openCard(KOLMIO.title);
    await copyAsConcept();
    const [record] = await mockOwnStore.getOwnConcepts();
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-own-edit'));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('playbook-edit-sheet')).getByTestId('playbook-edit-texts'));
    });
    const editor = await screen.findByTestId('own-concept-editor');
    fireEvent.change(within(editor).getByTestId('own-concept-title'), { target: { value: 'Kesken kirjoitettu' } });

    await act(async () => {
      await mockOwnStore.deleteOwnConcept(record.id);
      await client.invalidateQueries({ queryKey: ['ownConcepts'] });
    });
    await waitFor(() => expect(client.getQueryData<{ records: unknown[] }>(['ownConcepts', 'local'])?.records).toEqual([]));
    expect(screen.getByTestId('own-concept-editor')).toBeInTheDocument();
    expect(within(screen.getByTestId('own-concept-editor')).getByTestId('own-concept-title')).toHaveValue('Kesken kirjoitettu');
  });

  it('futsal: the copy is a futsal concept in Own', async () => {
    renderLibrary({ gameType: 'futsal' });
    const futsal = MATCHOPS_FUTSAL.concepts[0];
    await openCard(futsal.title);
    await copyAsConcept();
    const [record] = await mockOwnStore.getOwnConcepts();
    expect(record.concept.sport).toBe('futsal');
    expect(screen.getByTestId('playbook-eyebrow')).toHaveTextContent('Own · ');
    expect(screen.getByTestId('playbook-eyebrow')).toHaveTextContent('Futsal');
  });

  it('a double tap makes one copy; the drill choice still makes a Treenit drill', async () => {
    renderLibrary();
    await openCard(KOLMIO.title);
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-copy-own'));
    });
    const asConcept = within(screen.getByTestId('playbook-copy-sheet')).getByTestId('playbook-copy-as-concept');
    await act(async () => {
      fireEvent.click(asConcept);
      fireEvent.click(asConcept);
    });
    await screen.findByTestId('playbook-own-actions');
    expect(await mockOwnStore.getOwnConcepts()).toHaveLength(1);

    // From the own concept: Copy -> As your own drill.
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-own-copy'));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('playbook-copy-sheet')).getByTestId('playbook-copy-to-drill'));
    });
    await screen.findByTestId('drill-editor');
    expect(mockDrills).toHaveLength(1);
    expect(mockDrills[0]).toMatchObject({ name: KOLMIO.title, source: 'own' });
  });
  /** @edge-case */
  it('a copy of an own concept is named apart; the delete dialog: an undated match by its opponent, the played note only with a played match', async () => {
    renderLibrary();
    await openCard(KOLMIO.title);
    await copyAsConcept();
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-own-copy'));
    });
    await act(async () => {
      fireEvent.click(within(screen.getByTestId('playbook-copy-sheet')).getByTestId('playbook-copy-as-concept'));
    });
    await waitFor(() => expect(document.getElementById('playbook-title')).toHaveTextContent(`${KOLMIO.title} (copy)`));
    const records = await mockOwnStore.getOwnConcepts();
    expect(records.map((r) => r.concept.title).sort()).toEqual([KOLMIO.title, `${KOLMIO.title} (copy)`].sort());

    const shown = records.find((r) => r.concept.title.endsWith('(copy)'));
    mockGames = { undated: { gameDate: '', opponentName: 'FC Ilman Päivää', isPlayed: false } };
    mockThemes = { undated: [{ playbookId: OWN_PLAYBOOK_ID, conceptId: shown?.id ?? '' }] };
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-own-delete'));
    });
    const dialog = await screen.findByRole('dialog', { name: 'Delete the game concept?' });
    await waitFor(() => expect(dialog).toHaveTextContent('(FC Ilman Päivää)'));
    expect(dialog).not.toHaveTextContent('Played matches');
  });
});
