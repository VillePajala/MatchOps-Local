/**
 * Treenit back guard (2026-12, owner: the phone's back on an unsaved drill
 * closed the app). Walks the drill editor's paths with the phone's back on a
 * history that behaves like the Android TWA (tests/utils/androidBackHistory):
 * pushes made while a back is handled are dropped, pushes with no tap since a
 * back make Chrome skip the entry under them. Every walk asserts the app is
 * still inside Treenit with the right layer closed, and that the page's history
 * is back to its own entry once everything is closed (no leaked entries).
 */
import React from 'react';
import { cleanup, render, screen, within } from '@testing-library/react';
import { drill } from '../../../tests/fixtures/training';
import { AndroidBackHistory } from '../../../tests/utils/androidBackHistory';
import DrillLibrary from '../DrillLibrary';
import { BACK_RESERVE_SIZE, __resetModalHardwareBackForTests, useHardwareBackReserve, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { RunRootBackGuard } from '../PracticeHero';
import type { Drill } from '../types';

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
      const text = typeof fallback === 'string' ? fallback : key;
      const vars = typeof fallback === 'object' ? fallback : options;
      if (!vars) return text;
      return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
    },
  }),
}));

jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: jest.fn() }) }));

let mockInitial: Drill[] = [];
jest.mock('../useDrills', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    // The coach's main sport (r18: the library and the drill form read it); the test coach plays football.
    useCoachSports: () => ({ main: 'soccer' }),
    useDrills: () => {
      const [drills, setDrills] = ReactActual.useState<Drill[]>(mockInitial);
      return {
        drills,
        isLoading: false,
        isError: false,
        save: async (d: Drill) => {
          setDrills((list) => [d, ...list.filter((x) => x.id !== d.id)]);
          return d;
        },
        remove: async (id: string) => {
          setDrills((list) => list.filter((x) => x.id !== id));
          return true;
        },
      };
    },
  };
});

jest.mock('../useTrainingSessions', () => ({
  useTrainingSessions: () => ({ sessions: [], isLoading: false, isError: false, save: jest.fn(), remove: jest.fn(), refetch: jest.fn() }),
}));

jest.mock('../useTrainingSettings', () => ({
  useTrainingSettings: () => ({ favoriteStarters: [], toggleFavoriteStarter: async () => true }),
}));

let h: AndroidBackHistory;

beforeEach(() => {
  mockInitial = [];
  __resetModalHardwareBackForTests();
  h = new AndroidBackHistory().install();
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    writable: true,
    value: (query: string) => ({ matches: !query.includes('landscape'), media: query, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
  });
});

afterEach(() => {
  cleanup();
  h.uninstall();
  delete (window as unknown as { matchMedia?: unknown }).matchMedia;
  __resetModalHardwareBackForTests();
});

const editor = () => screen.queryByTestId('drill-editor');
const discardQuestion = () => screen.queryByRole('dialog', { name: 'Discard changes?' });
const fullscreen = () => screen.queryByTestId('diagram-fullscreen');

/** The phone's back: the app must still be running afterwards. */
const back = async () => {
  await h.userBack();
  expect(h.exited).toBe(false);
};

/** Back on a changed drill asks; back on the question keeps editing - as often as the reserve allows without a tap. */
const askAndKeepEditing = async (rounds: number) => {
  for (let i = 0; i < rounds; i += 1) {
    await back();
    expect(discardQuestion()).toBeInTheDocument();
    expect(editor()).toBeInTheDocument();
    await back();
    expect(discardQuestion()).not.toBeInTheDocument();
    expect(editor()).toBeInTheDocument();
  }
};

/** Discard from the question with a tap, then the history must be back to the page's own entry. */
const discardByTap = async () => {
  if (!discardQuestion()) await back();
  await h.tap(within(discardQuestion()!).getByRole('button', { name: 'Discard' }));
  expect(editor()).not.toBeInTheDocument();
};

describe('Treenit back guard: an unsaved drill never exits the app', () => {
  /** @critical the owner's report: "+ Uusi", type, back... the app closed. */
  it('new drill ("+ Uusi"): back asks, back keeps editing, round after round', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-new'));
    await h.type(screen.getByTestId('drill-name'), 'Kolmiosyötöt');

    // Without a single tap between the backs, for as long as the spares last.
    await askAndKeepEditing(BACK_RESERVE_SIZE / 2);
    // A tap tops the spares up again; the walk can go on.
    await h.tap(screen.getByTestId('drill-name'));
    await askAndKeepEditing(BACK_RESERVE_SIZE / 2);

    await discardByTap();
    expect(h.depth).toBe(0);
    // Nothing of Treenit open: back leaves the app as it always has.
    await h.userBack();
    expect(h.exited).toBe(true);
  });

  /** @critical a back straight after the editor opens (clean): it closes only the editor. */
  it('new drill, nothing typed: back closes the editor only', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-new'));
    await back();
    expect(editor()).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-new')).toBeInTheDocument();
    expect(h.depth).toBe(0);
  });

  /** @critical the picture's full screen closed with the phone's back, then backs on the unsaved drill. */
  it('full screen closed with back, then back asks and keeps editing', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-new'));
    await h.type(screen.getByTestId('drill-name'), 'Rondo');
    await h.tap(screen.getByTestId('diagram-fullscreen-open'));
    expect(fullscreen()).toBeInTheDocument();

    await back();
    expect(fullscreen()).not.toBeInTheDocument();
    expect(editor()).toBeInTheDocument();
    expect(discardQuestion()).not.toBeInTheDocument();

    await askAndKeepEditing(1);
    await discardByTap();
    expect(h.depth).toBe(0);
  });

  it('full screen closed with "Valmis", then back asks and keeps editing', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-new'));
    await h.type(screen.getByTestId('drill-name'), 'Rondo');
    await h.tap(screen.getByTestId('diagram-fullscreen-open'));
    await h.tap(screen.getByTestId('diagram-fullscreen-done'));
    expect(fullscreen()).not.toBeInTheDocument();

    await askAndKeepEditing(2);
    await discardByTap();
    expect(h.depth).toBe(0);
  });

  it('a menu in the full screen: back closes the menu, then the full screen, then asks', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-new'));
    await h.type(screen.getByTestId('drill-name'), 'Rondo');
    await h.tap(screen.getByTestId('diagram-fullscreen-open'));
    await h.tap(screen.getByTestId('diagram-actions-open'));
    expect(screen.getByTestId('diagram-actions-menu')).toBeInTheDocument();

    await back();
    expect(screen.queryByTestId('diagram-actions-menu')).not.toBeInTheDocument();
    expect(fullscreen()).toBeInTheDocument();
    await back();
    expect(fullscreen()).not.toBeInTheDocument();
    expect(editor()).toBeInTheDocument();
    await back();
    expect(discardQuestion()).toBeInTheDocument();
    await back();
    expect(discardQuestion()).not.toBeInTheDocument();
    expect(editor()).toBeInTheDocument();
    await discardByTap();
    expect(h.depth).toBe(0);
  });

  it('"Keep editing" tapped, then back asks again', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-new'));
    await h.type(screen.getByTestId('drill-name'), 'Rondo');
    await back();
    await h.tap(within(discardQuestion()!).getByRole('button', { name: 'Keep editing' }));
    expect(discardQuestion()).not.toBeInTheDocument();
    await askAndKeepEditing(2);
    await discardByTap();
    expect(h.depth).toBe(0);
  });

  /** @critical editing an own drill from its read view ("Muokkaa"): the read view stays under the editor. */
  it('editing an existing drill: back asks, keeps editing; discard returns to the read view; back closes it', async () => {
    mockInitial = [drill({ id: 'own_1', name: 'Oma rondo' })];
    render(<DrillLibrary />);
    await h.tap(within(screen.getByTestId('drill-own-section')).getByRole('button', { name: 'Open: Oma rondo' }));
    await h.tap(screen.getByTestId('drill-detail-edit'));
    await h.type(screen.getByTestId('drill-name'), 'Oma rondo 2');

    await askAndKeepEditing(2);
    await discardByTap();
    expect(screen.getByTestId('drill-detail-edit')).toBeInTheDocument();

    await back();
    expect(screen.queryByTestId('drill-detail-edit')).not.toBeInTheDocument();
    expect(h.depth).toBe(0);
  });

  it('"Monista" in the read view, then back closes the read view only', async () => {
    mockInitial = [drill({ id: 'own_1', name: 'Oma rondo' })];
    render(<DrillLibrary />);
    await h.tap(within(screen.getByTestId('drill-own-section')).getByRole('button', { name: 'Open: Oma rondo' }));
    await h.tap(screen.getByTestId('drill-detail-duplicate'));
    await back();
    expect(screen.queryByTestId('drill-detail-edit')).not.toBeInTheDocument();
    expect(h.depth).toBe(0);
  });

  it('saving a changed drill leaves no history behind', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-new'));
    await h.type(screen.getByTestId('drill-name'), 'Kolmiosyötöt');
    await h.tap(screen.getByTestId('drill-save'));
    expect(editor()).not.toBeInTheDocument();
    expect(h.depth).toBe(0);
  });
});

/** The shared bottom sheet (visual step 11): on the page, and as the third layer of the drill editor. */
describe('Treenit back guard: the bottom sheets', () => {
  it('back closes the filters only, and leaves no history behind', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-filter-open'));
    expect(screen.getByTestId('library-filter-sheet')).toBeInTheDocument();
    await back();
    expect(screen.queryByTestId('library-filter-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-new')).toBeInTheDocument();
    expect(h.depth).toBe(0);
  });

  it('back closes the team colours, then the full screen, then the editor', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-new'));
    await h.tap(screen.getByTestId('diagram-fullscreen-open'));
    if (screen.queryByTestId('diagram-start-blank')) await h.tap(screen.getByTestId('diagram-start-blank'));
    await h.tap(screen.getByTestId('diagram-actions-open'));
    await h.tap(screen.getByTestId('diagram-colors'));
    expect(screen.getByTestId('diagram-team-colors')).toBeInTheDocument();
    await back();
    expect(screen.queryByTestId('diagram-team-colors')).not.toBeInTheDocument();
    expect(fullscreen()).toBeInTheDocument();
    await back();
    expect(fullscreen()).not.toBeInTheDocument();
    expect(editor()).toBeInTheDocument();
    await back();
    expect(editor()).not.toBeInTheDocument();
    expect(h.depth).toBe(0);
  });
});

/**
 * Final review S2: the drill search is a layer of its own - back closes it (and lets its words go)
 * instead of leaving the app.
 * @critical
 */
describe('Treenit back guard: the drill search', () => {
  it('back closes an open search with words typed; the next back is the page\'s own', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-search-open'));
    await h.type(screen.getByTestId('drill-search'), 'rondo');
    await back();
    expect(screen.queryByTestId('drill-search')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-search-open')).toBeInTheDocument();
    expect(h.depth).toBe(0);
  });

  it('closing the search with its x leaves no history behind', async () => {
    render(<DrillLibrary />);
    await h.tap(screen.getByTestId('drill-search-open'));
    await h.tap(screen.getByTestId('drill-search-close'));
    expect(screen.queryByTestId('drill-search')).not.toBeInTheDocument();
    expect(h.depth).toBe(0);
  });
});

/** The run view as the back stack sees it: a Treenit surface (a reserve scope) with its own registration. */
function FakeRunView({ onClose }: { onClose: () => void }) {
  useHardwareBackReserve();
  useModalHardwareBack(true, onClose);
  return (
    <button type="button" data-testid="fake-run-close" onClick={onClose}>
      close
    </button>
  );
}

/** A tab root holding a running practice: the root guard while the run view is closed (as TrainingHomePanel / Home). */
function RunRoot({ running, treenitScope }: { running: boolean; treenitScope: boolean }) {
  const [open, setOpen] = React.useState(false);
  const reopen = React.useCallback(() => setOpen(true), []);
  return (
    <>
      {treenitScope && <ReserveScope />}
      <button type="button" data-testid="open-run" onClick={() => setOpen(true)}>
        open
      </button>
      {running && <RunRootBackGuard active={!open} onReopen={reopen} />}
      {open && <FakeRunView onClose={() => setOpen(false)} />}
    </>
  );
}
function ReserveScope() {
  useHardwareBackReserve();
  return null;
}

/**
 * Final review S3, owner decision D2: with a practice (or the clock) running, back at a tab root
 * reopens the run view instead of leaving the app - on the Treenit tab (a reserve scope of its own)
 * and on Home (none).
 * @critical
 */
describe('Treenit back guard: back at a tab root while a practice runs', () => {
  it.each([
    ['the Treenit tab', true],
    ['Home', false],
  ])('%s: back closes the run view, the next back opens it again, round after round', async (_name, treenitScope) => {
    render(<RunRoot running treenitScope={treenitScope} />);
    await h.tap(screen.getByTestId('open-run'));
    expect(screen.getByTestId('fake-run-close')).toBeInTheDocument();
    for (let round = 0; round < 2; round += 1) {
      await back();
      expect(screen.queryByTestId('fake-run-close')).not.toBeInTheDocument();
      await back();
      expect(screen.getByTestId('fake-run-close')).toBeInTheDocument();
    }
    // A tap refills the spares; closing with the run view's own button keeps the guard armed.
    await h.tap(screen.getByTestId('fake-run-close'));
    expect(screen.queryByTestId('fake-run-close')).not.toBeInTheDocument();
    await back();
    expect(screen.getByTestId('fake-run-close')).toBeInTheDocument();
  });

  it('a back opens the run view even when nothing was tapped since the app started', async () => {
    render(<RunRoot running treenitScope />);
    await back();
    expect(screen.getByTestId('fake-run-close')).toBeInTheDocument();
  });

  /**
   * Verifier finding (basic layout): Home's card stays mounted under the Treenit panel modal. Only
   * the latest guard acts, so back from the panel's run view never opens a second run view on Home,
   * and back at the panel's root closes the panel; Home's guard takes over after it.
   * @critical
   */
  it('basic layout: one run view only; back at the panel root closes the panel, then Home reopens', async () => {
    function BasicHome() {
      const [panel, setPanel] = React.useState(true);
      const [running, setRunning] = React.useState(false);
      const [homeOpen, setHomeOpen] = React.useState(false);
      const [panelOpen, setPanelOpen] = React.useState(true);
      const reopenHome = React.useCallback(() => setHomeOpen(true), []);
      const reopenPanel = React.useCallback(() => setPanelOpen(true), []);
      return (
        <>
          {running && <RunRootBackGuard active={!homeOpen} onReopen={reopenHome} />}
          {homeOpen && <span data-testid="home-run" />}
          {panel && <PanelModal onClose={() => setPanel(false)} />}
          {panel && running && <RunRootBackGuard active={false} onReopen={reopenPanel} />}
          {panel && panelOpen && <FakeRunView onClose={() => setPanelOpen(false)} />}
          {/* The practice is started in the panel's run view: both guards mount over it. */}
          <button type="button" data-testid="start" onClick={() => setRunning(true)}>
            start
          </button>
        </>
      );
    }
    function PanelModal({ onClose }: { onClose: () => void }) {
      useHardwareBackReserve();
      useModalHardwareBack(true, onClose);
      return <span data-testid="panel" />;
    }
    render(<BasicHome />);
    await h.tap(screen.getByTestId('start'));
    await back();
    expect(screen.queryByTestId('fake-run-close')).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-run')).not.toBeInTheDocument();
    await back();
    expect(screen.queryByTestId('panel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('home-run')).not.toBeInTheDocument();
    await back();
    expect(screen.getByTestId('home-run')).toBeInTheDocument();
  });

  it('with nothing running, back at the root is the page\'s own (the app may close)', async () => {
    render(<RunRoot running={false} treenitScope />);
    expect(h.depth).toBe(0);
  });
});

