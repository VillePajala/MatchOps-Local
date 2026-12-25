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
    localStorage.setItem('matchops_pelitapa_focus_mode', '0');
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
    expect(go).toBeDisabled();
    fireEvent.change(within(sheet).getByTestId('concept-name'), { target: { value: 'Oma avaus' } });
    expect(go).toBeDisabled();
    await tap(within(sheet).getByRole('radio', { name: 'Hyökkääminen' }));
    expect(go).toBeEnabled();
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

