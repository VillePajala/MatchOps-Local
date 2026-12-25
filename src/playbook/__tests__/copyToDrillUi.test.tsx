/**
 * "Kopioi omaksi harjoitteeksi" (Issue #1270, PR 1) end to end in the presentation: the copy is
 * saved as an own drill through the DataStore (the real useDrills + React Query), the drill editor
 * opens on it, its save lands in the coach's drills (Treenit > Omat). Offline, a club concept and a
 * futsal concept; copying twice; back out of the editor.
 * @critical
 * @integration
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import PlaybookPresentation from '../PlaybookPresentation';
import { DEMO_CONCEPT } from './demoConcept.fixture';
import { MATCHOPS_FUTSAL } from '../builtInPlaybooks';
import { NO_FILTERS, filterLibrary } from '@/training/libraryActions';
import { frameCount } from '@/training/diagram';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import type { Drill } from '@/training/types';
import type { Concept } from '../types';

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
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: jest.fn().mockResolvedValue(undefined), isWakeLockActive: false }) }));
jest.mock('@/hooks/useAppLayout', () => ({ useAppLayout: () => 'full' }));
jest.mock('@/hooks/useTeamQueries', () => ({ useTeamsQuery: () => ({ data: [] }) }));
jest.mock('@/utils/appSettings', () => ({ getCurrentGameIdSetting: jest.fn().mockResolvedValue(null) }));
jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), debug: jest.fn(), info: jest.fn(), warn: jest.fn(), error: jest.fn() },
}));
const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

/**
 * The DataStore: an in-memory drill table (what LocalDataStore / SyncedDataStore keep in IndexedDB;
 * SyncedDataStore queues the cloud push behind it, so a save here needs no network).
 */
let mockDrills: Drill[] = [];
const mockSaveDrill = jest.fn(async (d: Drill) => {
  mockDrills = [d, ...mockDrills.filter((x) => x.id !== d.id)];
  return d;
});
const mockStore = {
  getDrills: jest.fn(async () => mockDrills),
  saveDrill: (d: Drill) => mockSaveDrill(d),
  deleteDrill: jest.fn(async () => true),
  getPlayers: jest.fn(async () => []),
  getGameById: jest.fn(async () => null),
};
// One getStore for every render (the real hook's is stable; a new one per render re-runs the effects that use it).
const mockGetStore = async () => mockStore;
jest.mock('@/hooks/useDataStore', () => ({ useDataStore: () => ({ userId: 'u1', getStore: mockGetStore }) }));

const omat = (drills: Drill[]) => filterLibrary(drills, [], { ...NO_FILTERS, views: ['own'] }, '', (x) => x).own;

function renderPresentation(concept: Concept = DEMO_CONCEPT) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  const onClose = jest.fn();
  const utils = render(
    <QueryClientProvider client={client}>
      <PlaybookPresentation isOpen concept={concept} onClose={onClose} initialFocus={false} copyToDrill />
    </QueryClientProvider>,
  );
  return { ...utils, onClose, client };
}

async function copy() {
  await act(async () => {
    fireEvent.click(screen.getByTestId('playbook-copy-to-drill'));
  });
  await waitFor(() => expect(screen.getByTestId('drill-editor')).toBeInTheDocument());
}

describe('Kopioi omaksi harjoitteeksi', () => {
  const onLine = Object.getOwnPropertyDescriptor(window.navigator, 'onLine');

  beforeEach(() => {
    jest.clearAllMocks();
    mockDrills = [];
    __resetModalHardwareBackForTests();
  });
  afterEach(() => {
    if (onLine) Object.defineProperty(window.navigator, 'onLine', onLine);
  });

  it('copy -> saved as an own drill -> the editor opens with the content -> save -> in Omat', async () => {
    renderPresentation();
    expect(screen.getByTestId('playbook-copy-to-drill')).toHaveTextContent('Copy as your own drill');
    await copy();

    // Saved before the editor opened (a back-out keeps it), with a toast.
    expect(mockSaveDrill).toHaveBeenCalledTimes(1);
    expect(mockShowToast).toHaveBeenCalledWith('Copied to your Treenit drills', 'success');
    const created = mockDrills[0];
    expect(created).toMatchObject({ name: DEMO_CONCEPT.title, source: 'own', category: 'tactical', gameType: 'soccer' });
    expect(frameCount(created.diagram)).toBe(DEMO_CONCEPT.steps.length);
    // The ball on the drawing is listed as equipment even if the editor is never saved.
    expect(created.equipment.map((e) => e.kind)).toContain('ball');

    // The editor holds the copy: the name, the description (the step texts), the Painopisteet (the titles).
    expect(screen.getByTestId('drill-name')).toHaveValue(DEMO_CONCEPT.title);
    expect((screen.getByTestId('drill-description') as HTMLTextAreaElement).value).toContain(`1. ${DEMO_CONCEPT.steps[0].title}`);
    expect((screen.getByTestId('drill-points') as HTMLTextAreaElement).value).toContain(DEMO_CONCEPT.steps[1].title);

    // The coach adjusts and saves.
    fireEvent.change(screen.getByTestId('drill-name'), { target: { value: 'Kolmio treeniin' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    expect(mockDrills).toHaveLength(1);
    expect(mockDrills[0]).toMatchObject({ id: created.id, name: 'Kolmio treeniin' });
    expect(omat(mockDrills).map((d) => d.name)).toEqual(['Kolmio treeniin']);
    // Back on the concept, unchanged.
    expect(screen.getByTestId('playbook-presentation')).toBeInTheDocument();
  });

  /** @edge-case */
  it('back out of the editor: the copy stays in Omat; the presentation is still open', async () => {
    const { onClose } = renderPresentation();
    await copy();
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-editor-cancel'));
    });
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
    expect(omat(mockDrills).map((d) => d.name)).toEqual([DEMO_CONCEPT.title]);
  });

  /** @edge-case */
  it('Escape and the arrow keys belong to the editor while it is open', async () => {
    const { onClose } = renderPresentation();
    await copy();
    const counter = screen.getByTestId('playbook-counter').textContent;
    act(() => {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
    });
    expect(screen.getByTestId('playbook-counter').textContent).toBe(counter);
    await act(async () => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    // The (clean) editor closes; the presentation stays.
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    expect(onClose).not.toHaveBeenCalled();
  });

  /** @edge-case */
  it('copied twice: the second is "<title> (2)"', async () => {
    renderPresentation();
    await copy();
    fireEvent.click(screen.getByTestId('drill-editor-cancel'));
    await waitFor(() => expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument());
    await copy();
    expect(mockDrills.map((d) => d.name)).toEqual([`${DEMO_CONCEPT.title} (2)`, DEMO_CONCEPT.title]);
    expect(screen.getByTestId('drill-name')).toHaveValue(`${DEMO_CONCEPT.title} (2)`);
  });

  /** @edge-case */
  it('offline: the copy is made all the same (local-first, the push waits in the queue)', async () => {
    Object.defineProperty(window.navigator, 'onLine', { configurable: true, get: () => false });
    renderPresentation();
    await copy();
    expect(mockDrills).toHaveLength(1);
    expect(mockShowToast).toHaveBeenCalledWith('Copied to your Treenit drills', 'success');
  });

  /** @edge-case */
  it('a failed save: an error toast, no editor, no second drill on a double tap', async () => {
    mockSaveDrill.mockRejectedValueOnce(new Error('quota'));
    renderPresentation();
    await act(async () => {
      fireEvent.click(screen.getByTestId('playbook-copy-to-drill'));
      fireEvent.click(screen.getByTestId('playbook-copy-to-drill'));
    });
    await waitFor(() => expect(mockShowToast).toHaveBeenCalledWith('Copying failed. Try again.', 'error'));
    expect(mockSaveDrill).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
  });

  it('a club concept: the copy is the coach\'s own and keeps nothing of the collection', async () => {
    const club: Concept = { ...DEMO_CONCEPT, id: 'pepo-kolmio', title: 'PePo: kolmio' };
    const { unmount } = renderPresentation(club);
    await copy();
    // The club access ends (the collection is gone from this device): the drill does not depend on it.
    unmount();
    expect(mockDrills).toHaveLength(1);
    expect(mockDrills[0]).toMatchObject({ source: 'own', name: 'PePo: kolmio' });
    expect(JSON.stringify(mockDrills[0])).not.toContain('pepo-kolmio');
  });

  it('futsal: a futsal drill on the futsal court', async () => {
    const futsal = MATCHOPS_FUTSAL.concepts[0];
    renderPresentation(futsal);
    await copy();
    expect(mockDrills[0].gameType).toBe('futsal');
    expect(mockDrills[0].diagram?.court).toBe('futsal');
  });

  it('not offered where the presentation is opened without it (match themes)', () => {
    const client = new QueryClient();
    render(
      <QueryClientProvider client={client}>
        <PlaybookPresentation isOpen concept={DEMO_CONCEPT} onClose={jest.fn()} initialFocus={false} />
      </QueryClientProvider>,
    );
    expect(screen.queryByTestId('playbook-copy-to-drill')).not.toBeInTheDocument();
  });
});
