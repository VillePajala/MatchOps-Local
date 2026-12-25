/**
 * The own concepts' steps editor (Issue #1270, PR 3) end to end in the UI: "Uusi konsepti" in Own
 * (the team's format, no phase preselected) to the editor and a saved concept; "Muokkaa" -> "Kuva ja
 * vaiheet" on an own concept (a step added with its title, the "…" sheet's name and question); the save
 * check (a missing step title opens that step named; players on top of each other only ask); the way out
 * (unchanged closes, changed asks "Discard changes?", the phone's back closes a sheet first); an edited
 * concept as a match theme; futsal. Real hooks over the real local own-concept store on an in-memory
 * key-value io; the texts are the English fallbacks.
 * @critical
 * @integration
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PlaybookLibrary from '../PlaybookLibrary';
import GameThemesControl from '../GameThemesControl';
import { MATCHOPS_8V8 } from '../builtInPlaybooks';
import { createLocalOwnConceptStore } from '../localOwnConceptStore';
import { validateConcept } from '../validateConcept';
import { conceptToEditor } from '../conceptEditorModel';
import { GHOST_ARROW_OPACITY } from '@/training/DrillDiagramBoard';
import { diagramAtFrame } from '@/training/diagram';
import { OWN_PLAYBOOK_ID, type OwnConcept } from '../ownConcepts';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import { AndroidBackHistory } from '../../../tests/utils/androidBackHistory';
import type { GameTheme } from '../gameThemeTypes';
import type { Concept } from '../types';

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
jest.mock('@/contexts/AuthProvider', () => ({ useAuth: () => ({ user: null, mode: 'local' }) }));
jest.mock('@/hooks/useAccountFeatures', () => ({ useAccountFeatures: () => ({ hasFeature: () => true }) }));

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: (...a: unknown[]) => mockShowToast(...a) }) }));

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
let mockSaveFails = false;
const mockStore = {
  ...mockOwnStore,
  saveOwnConcept: jest.fn((r: Parameters<typeof mockOwnStore.saveOwnConcept>[0]) => (mockSaveFails ? Promise.reject(new Error('offline write failed')) : mockOwnStore.saveOwnConcept(r))),
  getAllGameThemes: async () => mockThemes,
  getGameThemes: async (id: string) => mockThemes[id] ?? [],
  setGameThemes: async (id: string, themes: GameTheme[]) => {
    mockThemes = { ...mockThemes, [id]: themes };
    return true;
  },
  getGames: async () => mockGames,
  getDrills: async () => [],
  saveDrill: async <T,>(d: T) => d,
  getPlayers: async () => [],
  getGameById: async () => null,
};
const mockGetStore = async () => mockStore;
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: null, getStore: mockGetStore }) }));

const KOLMIO = MATCHOPS_8V8.concepts[0];

let h: AndroidBackHistory;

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
const tap = async (el: Element) => {
  await act(async () => {
    fireEvent.click(el);
  });
};
const editorOpen = () => screen.queryByTestId('diagram-fullscreen');
const discardQuestion = (name = 'Discard changes?') => screen.queryByRole('dialog', { name });

async function saveOwn(concept: Concept): Promise<OwnConcept> {
  return mockOwnStore.saveOwnConcept({ id: concept.id, concept, createdAt: '2026-12-24T10:00:00.000Z', updatedAt: '2026-12-24T10:00:00.000Z' });
}

/** Own -> the card -> Muokkaa -> "Picture and steps". */
async function openStepsEditor(title: string) {
  await waitFor(() => expect(segment('Own')).toBeInTheDocument());
  await tap(segment('Own'));
  const card = (await screen.findAllByTestId('playbook-card')).find((el) => within(el).queryByText(title));
  await tap(card as HTMLElement);
  await screen.findByTestId('playbook-own-actions');
  await tap(screen.getByTestId('playbook-own-edit'));
  await tap(within(screen.getByTestId('playbook-edit-sheet')).getByTestId('playbook-edit-steps'));
  await screen.findByTestId('concept-step-strip');
}

/** The step sheet of the step shown: set its title (and text), OK. */
async function setStep(title: string, text?: string) {
  await tap(screen.getByTestId('concept-step-strip'));
  const sheet = await screen.findByTestId('concept-step-sheet');
  fireEvent.change(within(sheet).getByTestId('concept-step-title'), { target: { value: title } });
  if (text !== undefined) fireEvent.change(within(sheet).getByTestId('concept-step-text'), { target: { value: text } });
  await tap(within(sheet).getByTestId('concept-step-ok'));
  expect(screen.queryByTestId('concept-step-sheet')).toBeNull();
}

const done = () => tap(screen.getByTestId('diagram-fullscreen-done'));

describe('own concepts: the steps editor', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockKv.clear();
    mockThemes = {};
    mockGames = {};
    mockSaveFails = false;
    __resetModalHardwareBackForTests();
    h = new AndroidBackHistory().install();
  });
  afterEach(() => {
    h.uninstall();
    localStorage.clear();
    __resetModalHardwareBackForTests();
  });

  /** @critical Uusi konsepti -> name, format, phase -> the pitch -> a step title -> saved, opened in Own */
  it('a new concept: the team\'s format preselected, no phase; a missing step title is named; saved and opened in Own', async () => {
    renderLibrary();
    await waitFor(() => expect(segment('Own')).toBeInTheDocument());
    await tap(segment('Own'));
    await tap(await screen.findByTestId('playbook-own-new-empty'));

    const sheet = await screen.findByTestId('concept-new-sheet');
    expect(within(sheet).getByTestId('concept-format-8v8')).toHaveAttribute('aria-checked', 'true');
    expect(within(sheet).getAllByTestId('concept-phase-chip').filter((c) => c.getAttribute('aria-checked') === 'true')).toHaveLength(0);
    const go = within(sheet).getByTestId('concept-new-continue');
    // Continue says what is missing instead of staying grey (final review 2026-12-25).
    await tap(go);
    expect(within(sheet).getByText('Give the game concept a name.')).toBeInTheDocument();
    expect(within(sheet).getByText('Choose the phase of play.')).toBeInTheDocument();
    fireEvent.change(within(sheet).getByTestId('concept-name'), { target: { value: 'Oma avaus' } });
    // The first message is brought into view (below the fold at 150 % text).
    const scrolled: Element[] = [];
    const scrollSpy = jest.fn(function (this: Element) {
      scrolled.push(this);
    });
    Element.prototype.scrollIntoView = scrollSpy;
    try {
      await tap(go);
      expect(scrolled.at(-1)).toHaveTextContent('Choose the phase of play.');
    } finally {
      delete (Element.prototype as { scrollIntoView?: unknown }).scrollIntoView;
    }
    expect(screen.getByTestId('concept-new-sheet')).toBeInTheDocument(); // still here: no phase yet
    expect(within(sheet).queryByText('Give the game concept a name.')).toBeNull();
    expect(within(sheet).getByTestId('concept-phase-chips')).toHaveAttribute('aria-invalid', 'true');
    await tap(within(sheet).getByRole('radio', { name: 'Hyökkääminen' }));
    expect(within(sheet).queryByText('Choose the phase of play.')).toBeNull();
    await tap(go);

    // The editor: straight on the full screen, the step strip asks for the title; only a concept's tools.
    expect(editorOpen()).toBeInTheDocument();
    expect(screen.getByTestId('concept-step-strip-title')).toHaveTextContent("Add a title");
    // Concept mode names the sides as us and the opponents (the drill editor keeps Team A / B).
    expect(screen.getByTestId('diagram-tool-playerA')).toHaveTextContent('Own player');
    expect(screen.getByTestId('diagram-tool-playerB')).toHaveTextContent('Opponent');
    expect(screen.queryByTestId('diagram-size-open')).toBeNull();
    expect(screen.queryByTestId('diagram-sheet-layouts')).toBeNull();

    // Valmis without a step title: the step's sheet opens and names it; nothing is saved.
    await done();
    const stepSheet = await screen.findByTestId('concept-step-sheet');
    expect(within(stepSheet).getByTestId('concept-step-error')).toHaveTextContent('Step 1 has no title.');
    expect(within(stepSheet).queryByTestId('concept-step-cut')).toBeNull(); // no "New option" on step 1
    expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
    fireEvent.change(within(stepSheet).getByTestId('concept-step-title'), { target: { value: 'Pallo maalivahdilla' } });
    await tap(within(stepSheet).getByTestId('concept-step-ok'));
    expect(screen.getByTestId('concept-step-strip-title')).toHaveTextContent('Pallo maalivahdilla');

    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    const [record] = await mockOwnStore.getOwnConcepts();
    expect(record.concept).toMatchObject({ title: 'Oma avaus', phase: 'Hyökkääminen', format: '8v8' });
    expect(record.concept.sport).toBeUndefined();
    expect(record.concept.players.filter((p) => p.side === 'us')).toHaveLength(8);
    expect(record.concept.steps).toEqual([expect.objectContaining({ title: 'Pallo maalivahdilla', ball: 'o1' })]);
    expect(validateConcept(record.concept).ok).toBe(true);
    expect(record.source).toBeUndefined();
    expect(mockShowToast).toHaveBeenCalledWith('Game concept saved', 'success');
    // Opened at once, in Own.
    await screen.findByTestId('playbook-own-actions');
    expect(document.getElementById('playbook-title')).toHaveTextContent('Oma avaus');
  });

  /** @critical edit the picture and steps of an own concept; the theme shows the new name */
  it('edits an own concept: a step added with its title, the name from "…", saved; a match theme shows the edited concept', async () => {
    const own = await saveOwn({ ...KOLMIO, id: 'own_k' });
    mockGames = { next: { gameDate: '2099-01-17', opponentName: 'FC Esimerkki', isPlayed: false } };
    mockThemes = { next: [{ playbookId: OWN_PLAYBOOK_ID, conceptId: own.id }] };
    const { client } = renderLibrary();
    await openStepsEditor(KOLMIO.title);
    expect(screen.getByTestId('concept-step-strip-title')).toHaveTextContent(KOLMIO.steps[0].title);

    // A step after the last one: the strip shows its number; its words are written in its sheet.
    for (let i = 1; i < KOLMIO.steps.length; i += 1) await tap(screen.getByTestId(`diagram-frame-${i + 1}`));
    await tap(screen.getByTestId('diagram-frame-add'));
    expect(screen.getByTestId('concept-step-strip')).toHaveTextContent(String(KOLMIO.steps.length + 1));
    await setStep('Uusi vaihe', 'Kaikki liikkeelle.');

    // "…": the name and phase, the question.
    await tap(screen.getByTestId('diagram-actions-open'));
    const menu = await screen.findByTestId('concept-menu');
    expect(within(menu).getByTestId('concept-menu-replay')).toBeEnabled();
    expect(within(menu).getByTestId('concept-menu-discard')).toHaveTextContent('Discard changes');
    await tap(within(menu).getByTestId('concept-menu-name'));
    const nameSheet = await screen.findByTestId('concept-name-sheet');
    expect(within(nameSheet).getByTestId('concept-format-fixed')).toHaveTextContent('The format (8v8)');
    fireEvent.change(within(nameSheet).getByTestId('concept-name'), { target: { value: 'Kolmio omalla tavalla' } });
    await tap(within(nameSheet).getByTestId('concept-name-ok'));

    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    const [record] = await mockOwnStore.getOwnConcepts();
    expect(record.concept.title).toBe('Kolmio omalla tavalla');
    expect(record.concept.steps).toHaveLength(KOLMIO.steps.length + 1);
    expect(record.concept.steps.at(-1)).toMatchObject({ title: 'Uusi vaihe', text: 'Kaikki liikkeelle.' });
    // The steps that were not touched are as they were (highlights and all).
    expect(record.concept.steps.slice(0, KOLMIO.steps.length)).toEqual(KOLMIO.steps);
    expect(validateConcept(record.concept).ok).toBe(true);
    expect(document.getElementById('playbook-title')).toHaveTextContent('Kolmio omalla tavalla');

    // The match that has it as a theme shows the edited concept.
    const themed = render(
      <QueryClientProvider client={client}>
        <GameThemesControl themes={mockThemes.next} onChange={jest.fn()} />
      </QueryClientProvider>,
    );
    await waitFor(() => expect(within(themed.container).getByTestId('game-theme-list')).toHaveTextContent('Kolmio omalla tavalla'));
  });

  it('players running through each other only ask: "Fix" shows the step they run to, "Save anyway" saves', async () => {
    const overlap: Concept = {
      ...KOLMIO,
      id: 'own_o',
      title: 'Päällekkäin',
      steps: KOLMIO.steps.map((st, i) => (i === 1 ? { ...st, positions: { ...st.positions, [KOLMIO.players[1].id]: KOLMIO.players[2].start } } : st)),
    };
    await saveOwn(overlap);
    renderLibrary();
    await openStepsEditor('Päällekkäin');
    await setStep('Uusi otsikko'); // a change (an unchanged concept just closes)
    await done();
    const warning = await screen.findByTestId('concept-warning');
    // Moved onto a team-mate's place: they run through each other on the way (the first thing named).
    expect(within(warning).getByTestId('concept-warning-message')).toHaveTextContent('From step 1 to step 2 two players run through each other.');
    await tap(within(warning).getByTestId('concept-warning-fix'));
    expect(screen.queryByTestId('concept-warning')).toBeNull();
    expect(screen.getByTestId('diagram-frame-2')).toHaveAttribute('data-active', 'true');
    expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
    await done();
    await tap(within(await screen.findByTestId('concept-warning')).getByTestId('concept-warning-save'));
    await waitFor(() => expect(editorOpen()).toBeNull());
    expect(mockStore.saveOwnConcept).toHaveBeenCalledTimes(1);
  });

  it('a failed save keeps the editor open with the changes and says so', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_f' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    await setStep('Muutettu otsikko');
    mockSaveFails = true;
    await done();
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Saving failed. Try again.', 'error'));
    expect(editorOpen()).toBeInTheDocument();
    expect(screen.getByTestId('concept-step-strip-title')).toHaveTextContent('Muutettu otsikko');
  });

  /** @critical the way out: unchanged closes, changed asks; back closes a sheet first; the app never exits */
  it('leaving: unchanged closes at once; changed asks "Discard changes?"; the phone\'s back closes the step sheet first', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_d' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);

    // Unchanged: back closes the editor, no question.
    await h.userBack();
    expect(h.exited).toBe(false);
    await waitFor(() => expect(editorOpen()).toBeNull());
    expect(discardQuestion()).toBeNull();

    // Changed: the step sheet first, then the question; "Keep editing" keeps the change.
    await h.tap(screen.getByTestId('playbook-own-edit'));
    await h.tap(within(screen.getByTestId('playbook-edit-sheet')).getByTestId('playbook-edit-steps'));
    await screen.findByTestId('concept-step-strip');
    await setStep('Toinen otsikko');
    await h.tap(screen.getByTestId('concept-step-strip'));
    expect(screen.getByTestId('concept-step-sheet')).toBeInTheDocument();
    await h.userBack();
    expect(h.exited).toBe(false);
    expect(screen.queryByTestId('concept-step-sheet')).toBeNull();
    expect(editorOpen()).toBeInTheDocument();
    expect(discardQuestion()).toBeNull();

    await h.userBack();
    expect(h.exited).toBe(false);
    expect(discardQuestion()).toBeInTheDocument();
    await h.tap(within(discardQuestion()!).getByRole('button', { name: 'Keep editing' }));
    expect(editorOpen()).toBeInTheDocument();
    expect(screen.getByTestId('concept-step-strip-title')).toHaveTextContent('Toinen otsikko');

    // "…" -> "Discard changes" asks too; Discard closes, nothing saved.
    await h.tap(screen.getByTestId('diagram-actions-open'));
    await h.tap(screen.getByTestId('concept-menu-discard'));
    await h.tap(within(discardQuestion()!).getByRole('button', { name: 'Discard' }));
    await waitFor(() => expect(editorOpen()).toBeNull());
    expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
    expect((await mockOwnStore.getOwnConcepts())[0].concept.steps[0].title).toBe(KOLMIO.steps[0].title);
  });

  it('undo takes back a step\'s new title', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_u' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    await setStep('Väliaikainen');
    await tap(screen.getByTestId('diagram-undo'));
    expect(screen.getByTestId('concept-step-strip-title')).toHaveTextContent(KOLMIO.steps[0].title);
  });

  it('futsal: a new concept on the futsal court is a 5v5 futsal concept; a new one left at once asks first', async () => {
    renderLibrary({ gameType: 'futsal' });
    await waitFor(() => expect(segment('Own')).toBeInTheDocument());
    await tap(segment('Own'));
    await tap(await screen.findByTestId('playbook-own-new-empty'));
    const sheet = await screen.findByTestId('concept-new-sheet');
    expect(within(sheet).getByTestId('concept-format-futsal')).toHaveAttribute('aria-checked', 'true');
    fireEvent.change(within(sheet).getByTestId('concept-name'), { target: { value: 'Futsal-avaus' } });
    await tap(within(sheet).getByRole('radio', { name: 'Perusteet' }));
    await tap(within(sheet).getByTestId('concept-new-continue'));
    expect(editorOpen()).toBeInTheDocument();

    // Leaving a new concept asks (its name would be lost).
    fireEvent.keyDown(document, { key: 'Escape' });
    expect(await screen.findByRole('dialog', { name: 'Discard the new game concept?' })).toBeInTheDocument();
    await tap(within(screen.getByRole('dialog', { name: 'Discard the new game concept?' })).getByRole('button', { name: 'Keep editing' }));

    await setStep('Pallo liikkeelle');
    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    const [record] = await mockOwnStore.getOwnConcepts();
    expect(record.concept).toMatchObject({ format: '5v5', sport: 'futsal', phase: 'Perusteet' });
    expect(record.concept.players.filter((p) => p.side === 'us')).toHaveLength(5);
    expect(validateConcept(record.concept).ok).toBe(true);
  });

  /** Logic review: Valmis with nothing changed saves nothing (an older copy never overwrites a newer one). */
  it('Valmis with nothing changed closes without saving; "…" then says "Stop editing"', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_n' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    await tap(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('concept-menu-discard')).toHaveTextContent('Stop editing');
    await tap(screen.getByTestId('concept-menu-close'));
    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
  });

  /** Logic review: the changes guard never sits above an open layer; back -> ask -> keep editing repeats without leaving the app. */
  it('with changes, back closes the "…" sheet first; back -> ask -> keep editing, round after round', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_b' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    // A change through "…" -> name: the "…" sheet closes as the name sheet opens.
    await h.tap(screen.getByTestId('diagram-actions-open'));
    await h.tap(screen.getByTestId('concept-menu-name'));
    expect(screen.queryByTestId('concept-menu')).toBeNull();
    fireEvent.change(screen.getByTestId('concept-name'), { target: { value: 'Uusi nimi' } });
    await h.tap(screen.getByTestId('concept-name-ok'));
    // "…" open over a changed concept: back closes it, no question.
    await h.tap(screen.getByTestId('diagram-actions-open'));
    await h.userBack();
    expect(h.exited).toBe(false);
    expect(screen.queryByTestId('concept-menu')).toBeNull();
    expect(discardQuestion()).toBeNull();
    for (let i = 0; i < 3; i += 1) {
      await h.userBack();
      expect(h.exited).toBe(false);
      expect(discardQuestion()).toBeInTheDocument();
      await h.userBack();
      expect(h.exited).toBe(false);
      expect(discardQuestion()).toBeNull();
      expect(editorOpen()).toBeInTheDocument();
    }
  });

  it('"New option" with "players to step 1 places" applies on OK as one undo step', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_c' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    await tap(screen.getByTestId('diagram-frame-2'));
    await tap(screen.getByTestId('concept-step-strip'));
    const sheet = await screen.findByTestId('concept-step-sheet');
    await tap(within(sheet).getByTestId('concept-step-cut'));
    await tap(within(sheet).getByTestId('concept-step-places-first'));
    expect(within(sheet).getByTestId('concept-step-places-first')).toHaveAttribute('aria-pressed', 'true');
    // Backed out: nothing happened (Valmis has nothing to save).
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('concept-step-sheet')).toBeNull());
    await tap(screen.getByTestId('concept-step-strip'));
    const again = await screen.findByTestId('concept-step-sheet');
    await tap(within(again).getByTestId('concept-step-cut'));
    await tap(within(again).getByTestId('concept-step-places-first'));
    await tap(within(again).getByTestId('concept-step-ok'));
    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    const [record] = await mockOwnStore.getOwnConcepts();
    expect(record.concept.steps[1].cut).toBe(true);
    // Everyone stands in step 2 where step 1 had them.
    const step1 = Object.fromEntries(KOLMIO.players.map((p) => [p.id, KOLMIO.steps[0].positions?.[p.id] ?? p.start]));
    for (const [id, at] of Object.entries(record.concept.steps[1].positions ?? {})) expect(at).toEqual(step1[id]);
  });

  /**
   * Owner 2026-12-25: the previous step's arrows show faintly in the editor only - from step 2 on,
   * never hit or saved, off and on again from "…"; gone while playing and outside the editor.
   * @critical
   */
  it('the previous step\'s arrows show faintly from step 2 on; "…" turns them off; never saved', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_g' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    // The first step with arrows (n), and the step after it.
    const editorDoc = conceptToEditor(KOLMIO);
    const n = KOLMIO.steps.findIndex((_, i) => diagramAtFrame(editorDoc, i).arrows.length > 0);
    const step1Arrows = diagramAtFrame(editorDoc, n).arrows.length;
    expect(step1Arrows).toBeGreaterThan(0);
    // Step 1 has no step before it.
    expect(screen.queryByTestId('diagram-ghost-arrows')).toBeNull();
    await tap(screen.getByTestId(`diagram-frame-${n + 2}`));
    const ghosts = screen.getByTestId('diagram-ghost-arrows');
    expect(within(ghosts).getAllByTestId('diagram-ghost-arrow')).toHaveLength(step1Arrows);
    expect(ghosts).toHaveAttribute('opacity', String(GHOST_ARROW_OPACITY));
    expect(ghosts).toHaveAttribute('pointer-events', 'none');
    // Not the step's own arrows (those are selectable; these are not among them).
    for (const layer of screen.getAllByTestId('diagram-arrows')) expect(within(layer as HTMLElement).queryAllByTestId('diagram-ghost-arrow')).toHaveLength(0);

    // "…": off, then on again.
    await tap(screen.getByTestId('diagram-actions-open'));
    const toggle = within(await screen.findByTestId('concept-menu')).getByTestId('concept-menu-ghosts');
    expect(toggle).toHaveAttribute('aria-checked', 'true');
    await tap(toggle);
    expect(toggle).toHaveAttribute('aria-checked', 'false');
    expect(screen.queryByTestId('diagram-ghost-arrows')).toBeNull();
    await tap(toggle);
    expect(screen.getByTestId('diagram-ghost-arrows')).toBeInTheDocument();
    await tap(within(screen.getByTestId('concept-menu')).getByTestId('concept-menu-close'));

    // Nothing changed: Valmis closes without saving, and nothing faint is left outside the editor.
    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    expect(mockStore.saveOwnConcept).not.toHaveBeenCalled();
    expect(screen.queryByTestId('diagram-ghost-arrows')).toBeNull();
  });

  it('"+" on a step with a pass: the new step has the ball at the receiver, the pass shows faintly', async () => {
    // Step 1 of a fresh own concept with one pass: gk -> the player it points at.
    const base: Concept = {
      ...KOLMIO,
      id: 'own_pass',
      steps: [{ title: 'Syöttö', text: '', ball: KOLMIO.players[0].id, arrows: [{ kind: 'pass', from: KOLMIO.players[0].id, to: KOLMIO.players[1].id }] }],
    };
    await saveOwn(base);
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    await tap(screen.getByTestId('diagram-frame-add'));
    expect(screen.getByTestId('concept-step-strip')).toHaveTextContent('2');
    expect(within(screen.getByTestId('diagram-ghost-arrows')).getAllByTestId('diagram-ghost-arrow')).toHaveLength(1);
    await setStep('Vastaanotto');
    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    const [record] = await mockOwnStore.getOwnConcepts();
    expect(record.concept.steps).toHaveLength(2);
    expect(record.concept.steps[1].ball).toBe(KOLMIO.players[1].id);
    expect(record.concept.steps[1].arrows).toBeUndefined();
  });

  /** The "?" guide's Vaiheet line in concept mode: "+" moves the players and the ball (the drill's line said they stay). */
  it('the "?" guide says what "+" does in the steps editor: the players and the ball at their arrows\' ends', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_help' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    await tap(screen.getByTestId('diagram-help'));
    const line = await screen.findByTestId('guide-draw-phases');
    expect(line).toHaveTextContent('tap + for the next phase: the players and the ball have already moved to the tips of their arrows.');
    expect(line).not.toHaveTextContent('where they stand');
  });

  it('the coach view follows an edit that removed the step on screen (no "5/4")', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_s' });
    renderLibrary();
    await waitFor(() => expect(segment('Own')).toBeInTheDocument());
    await tap(segment('Own'));
    await tap((await screen.findAllByTestId('playbook-card'))[0]);
    for (let i = 1; i < KOLMIO.steps.length; i += 1) await tap(screen.getByTestId('playbook-next'));
    expect(screen.getByTestId('playbook-counter')).toHaveTextContent(`${KOLMIO.steps.length} / ${KOLMIO.steps.length}`);
    await tap(screen.getByTestId('playbook-own-edit'));
    await tap(within(screen.getByTestId('playbook-edit-sheet')).getByTestId('playbook-edit-steps'));
    await screen.findByTestId('concept-step-strip');
    await tap(screen.getByTestId(`diagram-frame-${KOLMIO.steps.length}`));
    await tap(screen.getByTestId(`diagram-frame-${KOLMIO.steps.length}`)); // the active step opens its menu
    await tap(screen.getByTestId('diagram-frame-delete'));
    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    const n = KOLMIO.steps.length - 1;
    await waitFor(() => expect(screen.getByTestId('playbook-counter')).toHaveTextContent(`${n} / ${n}`));
  });
});


// jsdom has no PointerEvent: without one fireEvent.pointer* drops clientX / pointerId / isPrimary.
if (typeof window.PointerEvent === 'undefined') {
  class TestPointerEvent extends MouseEvent {
    pointerId: number;
    pointerType: string;
    isPrimary: boolean;
    constructor(type: string, init: PointerEventInit = {}) {
      super(type, init);
      this.pointerId = init.pointerId ?? 1;
      this.pointerType = init.pointerType ?? 'touch';
      this.isPrimary = init.isPrimary ?? true;
    }
  }
  (window as unknown as { PointerEvent: typeof TestPointerEvent }).PointerEvent = TestPointerEvent;
}

/** A small own concept for drawing on (the team's 8v8; four of ours, one opponent). */
const SMALL: Concept = {
  id: 'own_small',
  title: 'Pieni kuvio',
  phase: 'Hyökkääminen',
  format: '8v8',
  version: 1,
  players: [
    { id: 'mv', side: 'us', role: 'gk', start: [34, 92] },
    { id: 'a', side: 'us', start: [14, 70] },
    { id: 'b', side: 'us', start: [54, 60] },
    { id: 'x', side: 'opp', start: [34, 40] },
  ],
  steps: [
    { title: 'Alku', text: 'Pallo maalivahdilla.', ball: 'mv' },
    { title: 'Toinen', text: 'B liikkuu.', positions: { b: [54, 50] } },
  ],
};

/** The board as a 340 x 500 px picture (a full pitch, upright): diagram units to the screen. */
const BOARD = { w: 340, h: 500 };
const surface = () => {
  const el = screen.getByTestId('drill-diagram-surface');
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: BOARD.w, height: BOARD.h, right: BOARD.w, bottom: BOARD.h, x: 0, y: 0, toJSON: () => ({}) });
  return el;
};
const onBoard = ([x, y]: [number, number]) => ({ clientX: (x / 68) * BOARD.w, clientY: (y / 100) * BOARD.h, pointerId: 1, isPrimary: true, button: 0 });
const pressBoard = async (at: [number, number]) => {
  const el = surface();
  await act(async () => {
    fireEvent.pointerDown(el, onBoard(at));
    fireEvent.pointerUp(el, onBoard(at));
  });
};
const dragOnBoard = async (from: [number, number], to: [number, number]) => {
  const el = surface();
  await act(async () => {
    fireEvent.pointerDown(el, onBoard(from));
    fireEvent.pointerMove(el, onBoard([(from[0] + to[0]) / 2, (from[1] + to[1]) / 2]));
    fireEvent.pointerMove(el, onBoard(to));
    fireEvent.pointerUp(el, onBoard(to));
  });
};

describe('own concepts: the Pelikirja marks in the steps editor (Issue #1270 PR 4)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockKv.clear();
    mockThemes = {};
    mockGames = {};
    mockSaveFails = false;
    __resetModalHardwareBackForTests();
    h = new AndroidBackHistory().install();
  });
  afterEach(() => {
    h.uninstall();
    localStorage.clear();
    __resetModalHardwareBackForTests();
  });

  /**
   * Every new tool is in the open sheet with its name under it; a long pass, a press, a shot, a ring
   * and a step's own area with a word are drawn and saved; the "kept" note is gone for them.
   * @critical
   */
  it('the tool rows name every mark; a long pass, a shot, a press, a ring and an area with a word are saved', async () => {
    await saveOwn(SMALL);
    renderLibrary();
    await openStepsEditor('Pieni kuvio');
    await tap(screen.getByTestId('diagram-sheet-expand'));
    const tiles = screen.getByTestId('diagram-tile-row');
    expect(within(tiles).getAllByTestId('tile-label').map((el) => el.textContent?.replace(/\u00ad/g, ''))).toEqual(['Pass', 'Long pass', 'Shot', 'Dribble', 'Run']);
    const marks = screen.getByTestId('diagram-mark-row');
    expect(within(marks).getAllByTestId('tile-label').map((el) => el.textContent?.replace(/\u00ad/g, ''))).toEqual(['Press', 'Highlight', 'Area', 'Circle']);
    // Nothing of this concept is read-only.
    await tap(screen.getByTestId('concept-step-strip'));
    expect(within(await screen.findByTestId('concept-step-sheet')).queryByTestId('concept-step-kept')).toBeNull();
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('concept-step-sheet')).toBeNull());

    // A long pass from the keeper to B, a shot from B.
    await tap(screen.getByTestId('diagram-tool-long'));
    await dragOnBoard([34, 92], [54, 60]);
    await tap(screen.getByTestId('diagram-sheet-expand'));
    await tap(screen.getByTestId('diagram-tool-shot'));
    await dragOnBoard([54, 60], [34, 2]);
    // A ring on A.
    await tap(screen.getByTestId('diagram-sheet-expand'));
    await tap(screen.getByTestId('diagram-tool-highlight'));
    await pressBoard([14, 70]);
    // Step 2: X presses B; an area with a word, only in step 2.
    await tap(screen.getByTestId('diagram-frame-2'));
    await tap(screen.getByTestId('diagram-sheet-expand'));
    await tap(screen.getByTestId('diagram-tool-press'));
    await dragOnBoard([34, 40], [54, 50]);
    // The press selected: its panel offers all six kinds by name.
    await pressBoard([44, 45]);
    const arrowPanel = await screen.findByTestId('diagram-selection');
    const kinds = within(arrowPanel).getByTestId('diagram-arrow-kinds');
    expect(within(kinds).getAllByRole('button').map((el) => el.textContent)).toEqual(['Pass', 'Long pass', 'Shot', 'Dribble', 'Run', 'Press']);
    expect(within(kinds).getByTestId('diagram-arrow-kind-press')).toHaveAttribute('aria-pressed', 'true');
    await tap(within(arrowPanel).getByTestId('diagram-done'));
    await tap(screen.getByTestId('diagram-sheet-expand'));
    await tap(screen.getByTestId('diagram-tool-zone_rect'));
    await dragOnBoard([40, 20], [60, 34]);
    const panel = await screen.findByTestId('diagram-selection');
    expect(within(panel).getByTestId('diagram-zone-step-this')).toHaveAttribute('aria-pressed', 'true');
    fireEvent.change(within(panel).getByTestId('diagram-zone-label-input'), { target: { value: 'Tilaa' } });

    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    const [record] = await mockOwnStore.getOwnConcepts();
    const [one, two] = record.concept.steps;
    expect(one.arrows).toEqual([
      { kind: 'long', from: 'mv', to: 'b' },
      { kind: 'shot', from: 'b', to: [34, 2] },
    ]);
    expect(one.highlights).toEqual(['a']);
    expect(one.zones).toBeUndefined();
    expect(two.arrows).toEqual([{ kind: 'press', from: 'x', to: 'b' }]);
    expect(two.zones).toEqual([{ kind: 'rect', x: 40, y: 20, w: 20, h: 14, label: 'Tilaa' }]);
    expect(validateConcept(record.concept).ok).toBe(true);
  });

  it('a selected player\'s "Highlight" switch takes a built-in copy\'s ring off; the other steps stay as they were', async () => {
    await saveOwn({ ...KOLMIO, id: 'own_k4' });
    renderLibrary();
    await openStepsEditor(KOLMIO.title);
    const ringed = KOLMIO.steps[0].highlights ?? [];
    expect(ringed.length).toBeGreaterThan(0);
    // The first ringed player: select it (Valitse is on), its panel's switch is on; off, then saved.
    const first = KOLMIO.players.find((p) => p.id === ringed[0])!;
    const at = (KOLMIO.steps[0].positions?.[first.id] ?? first.start) as [number, number];
    await pressBoard(at);
    const panel = await screen.findByTestId('diagram-selection');
    const ring = within(panel).getByTestId('diagram-player-highlight');
    expect(ring).toHaveTextContent('Highlight');
    expect(ring).toHaveAttribute('aria-pressed', 'true');
    await tap(ring);
    expect(ring).toHaveAttribute('aria-pressed', 'false');
    await tap(within(panel).getByTestId('diagram-done'));
    await done();
    await waitFor(() => expect(editorOpen()).toBeNull());
    const [record] = await mockOwnStore.getOwnConcepts();
    expect(record.concept.steps[0].highlights ?? []).toEqual(ringed.slice(1));
    expect(record.concept.steps.slice(1)).toEqual(KOLMIO.steps.slice(1));
  });
});
