/**
 * The practice editor's AI funnel (Treenit phase 1 "A"): "Ei harjoitetta" and
 * "Luo harjoite (AI)" on the rows with no drill only, "Luo kaikki (AI)" with
 * its cost before anything goes, progress, cancel and a failed row among good
 * ones, "Tallenna kirjastoon", and the plan photo from a from-photo import
 * used for the row's crop and released when the editor closes.
 *
 * @critical fetch is mocked: nothing calls a real provider.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { drill, session } from '../../../tests/fixtures/training';
import SessionEditor from '../SessionEditor';
import TrainingHomePanel from '../TrainingHomePanel';
import { drillToSketchAnswer } from '../aiSketch';
import { PlanPhotoMemory } from '../aiFunnel';
import type { ActivityBlock, TrainingSession } from '../types';
import type { TrainingSchedule } from '../types';
import type { TFunction } from 'i18next';
import { acceptAiConsent, primeAccountModelIdsForTests, resetAiProviderStateForTests, setAiProviderKey } from '@/utils/aiProvider';
import { setLabsEnabled } from '@/utils/labs';

/** Ryhmissä is hidden for now (#20); these tests cover the kept code with it on, and the hidden UI with it off. */
const mockGroups = { on: true };
jest.mock('../feature', () => ({
  ...jest.requireActual('../feature'),
  get TRAINING_GROUPS_ENABLED() {
    return mockGroups.on;
  },
}));


const mockT = (key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = typeof fallback === 'object' ? fallback : options;
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
};
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT }) }));

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

const mockDrills = [drill(), drill({ id: 'drill_2', name: 'Passing square', durationMinutes: 10, isFavorite: true })];
/** The drill library save: resolves the saved drill (the real hook is tested on its own). */
const mockSaveDrill = jest.fn(async (d: unknown) => d);
jest.mock('../useDrills', () => ({
  useCoachSports: () => ({ main: 'soccer' }),
  useDrills: () => ({ drills: mockDrills, isLoading: false, isError: false, save: mockSaveDrill, remove: jest.fn() }),
}));
const mockRoster = ['Aino', 'Bea', 'Cia', 'Dani', 'Eli', 'Fia'].map((name, i) => ({ id: `p${i + 1}`, name }));
jest.mock('@/hooks/useTeamQueries', () => ({
  useTeamsQuery: () => ({ data: [{ id: 'team_1', name: 'PEPO P10' }, { id: 'team_2', name: 'PEPO T11' }] }),
}));
jest.mock('../usePracticeTeams', () => ({ usePracticeTeams: () => [{ id: 'team_1', name: 'PEPO P10' }, { id: 'team_2', name: 'PEPO T11' }] }));
// The whole age group (#2): the master roster. Attendance off by default (#3); levels (#13).
const mockSettings: {
  attendanceEnabled: boolean;
  levels: { id: string; name: string }[];
  playerLevels: Record<string, string>;
  schedule: TrainingSchedule;
} = {
  attendanceEnabled: false,
  levels: [],
  playerLevels: {},
  schedule: { slots: [], daysOff: [] },
};
const mockUpdateSettings = jest.fn().mockResolvedValue(true);
jest.mock('../useTrainingSettings', () => ({
  useTrainingRoster: () => mockRoster,
  useTrainingSettings: () => ({ ...mockSettings, update: mockUpdateSettings }),
}));
// The calendar's games (the shared saved-games query); tested in trainingCalendarUi.test.tsx.
jest.mock('../useCalendarGames', () => ({ useCalendarGames: () => [] }));
jest.mock('@/hooks/usePersonnel', () => ({ usePersonnel: () => ({ data: [{ id: 'c1', name: 'Ville', role: 'head_coach' }, { id: 'c2', name: 'Sanna', role: 'assistant_coach' }] }) }));
jest.mock('@/hooks/useWakeLock', () => ({ useWakeLock: () => ({ syncWakeLock: jest.fn().mockResolvedValue(undefined) }) }));
jest.mock('@/hooks/useKnownVenues', () => ({ useKnownVenues: () => [{ name: 'Kimpinen' }] }));
/** The coach's warm-up plan (the real hook is tested on its own). */
const mockWarmupPlan: { sections: { id: string; title: string; content: string }[] } | undefined = {
  sections: [
    { id: 'w1', title: 'Kokoontuminen', content: 'Päivän ohjelma' },
    { id: 'w2', title: 'Pallotyöskentely', content: '• Parit\n• Maalivahdit' },
  ],
};
jest.mock('@/hooks/useWarmupPlan', () => ({ useWarmupPlan: () => ({ plan: mockWarmupPlan }) }));

/** "Harjoitus kuvasta (AI)": decoding and cropping need a real canvas (photoImage.test.ts); stand-ins here. */
const mockLoadPhoto = jest.fn();
const mockExportCropped = jest.fn();
jest.mock('../photoImage', () => ({
  ...jest.requireActual('../photoImage'),
  loadPhoto: (file: File) => mockLoadPhoto(file),
  exportCroppedPhoto: (photo: unknown, crop: unknown) => mockExportCropped(photo, crop),
}));

let mockSessions: TrainingSession[] = [];
const mockSave = jest.fn();
const mockRemove = jest.fn();
/** Aktiivinen aika's saved measurements: none (the live one stays real, in localStorage). */
jest.mock('../useActiveTime', () => ({
  ...jest.requireActual('../liveActiveTime'),
  useActiveTimeRecords: () => ({ records: [], isLoading: false, save: jest.fn(async (r: unknown) => r) }),
  detachActiveTimeFrom: jest.fn(async () => 0),
}));
jest.mock('../useTrainingSessions', () => ({
  useTrainingSessions: () => ({ sessions: mockSessions, isLoading: false, isError: false, save: mockSave, remove: mockRemove }),
}));


const blank = (overrides: Partial<TrainingSession> = {}) => session({ blocks: [], attendance: [], durationMinutes: 60, theme: 'Syöttäminen', ...overrides });
const act1 = (id: string, over: Partial<ActivityBlock> = {}): ActivityBlock => ({ id, type: 'activity', phase: 'main', minutes: 15, drillId: null, ...over });
const practice = () =>
  blank({
    blocks: [
      act1('lib', { drillId: 'drill_1', title: 'Rondo 4v1' }),
      act1('pelit', { title: 'Pelit' }),
      act1('warm', { phase: 'warmup', title: 'Lämmittely', description: 'Kokoontuminen' }),
      act1('maali', { title: 'Maalipeli', minutes: 20 }),
    ],
  });

const connect = () => {
  setLabsEnabled(true);
  acceptAiConsent();
  setAiProviderKey('sk-proj-funneluitest9876');
};
const fetchMock = jest.fn();
const reply = (name: string) => ({
  ok: true,
  status: 200,
  json: async () => ({
    choices: [{ message: { content: JSON.stringify(drillToSketchAnswer(drill({ name, description: `${name}: kuvaus` }))) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 3000, completion_tokens: 1500 },
  }),
});
/** A request that waits until it is cancelled (the real fetch rejects on abort). */
const hanging = (_url: string, init: RequestInit) =>
  new Promise((_resolve, reject) => {
    const fail = () => reject(new DOMException('The operation was aborted.', 'AbortError'));
    if (init.signal?.aborted) fail();
    init.signal?.addEventListener('abort', fail);
  });

const renderEditor = (s: TrainingSession, planPhoto?: PlanPhotoMemory) => {
  const onSave = jest.fn().mockResolvedValue(true);
  const onClose = jest.fn();
  render(<SessionEditor session={s} isNew={false} planPhoto={planPhoto} onSave={onSave} onClose={onClose} />);
  return { onSave, onClose };
};
const rowOf = (name: string) => screen.getAllByTestId('session-block').find((b) => within(b).queryByTestId('block-name')?.textContent === name)!;

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  window.localStorage.setItem('matchops.training.panelMode', 'list');
  mockSessions = [];
  resetAiProviderStateForTests();
  primeAccountModelIdsForTests(null);
  global.fetch = fetchMock as unknown as typeof fetch;
  fetchMock.mockReset();
});
afterEach(() => setLabsEnabled(false));

describe('the rows with no drill', () => {
  /** @critical the mark and the AI button only on rows with no drill, and only with the AI connected. */
  it('"Ei harjoitetta" and "Luo harjoite (AI)" only on the rows with no drill', () => {
    connect();
    renderEditor(practice());
    expect(within(rowOf('Pelit')).getByTestId('row-no-drill')).toHaveTextContent('No drill');
    expect(within(rowOf('Pelit')).getByTestId('row-funnel-generate')).toHaveTextContent('Create drill (AI)');
    expect(within(rowOf('Pelit')).getByTestId('block-edit')).toHaveTextContent('Edit by hand');
    expect(within(rowOf('Maalipeli')).getByTestId('row-funnel-generate')).toBeInTheDocument();
    for (const name of ['Rondo 4v1', 'Lämmittely']) {
      expect(within(rowOf(name)).queryByTestId('row-no-drill')).not.toBeInTheDocument();
      expect(within(rowOf(name)).queryByTestId('row-funnel-generate')).not.toBeInTheDocument();
      expect(within(rowOf(name)).getByTestId('block-edit')).toHaveTextContent('Edit');
    }
    // Two rows: the band with the cost of both, before anything is sent.
    expect(screen.getByTestId('ai-funnel-band-text')).toHaveTextContent('2 rows without a drill');
    expect(screen.getByTestId('ai-funnel-all')).toHaveTextContent(/^Create all \(AI\)$/);
    // Polish #10: an enabled orange action; the price in words under the count.
    expect(screen.getByTestId('ai-funnel-all')).toBeEnabled();
    expect(screen.getByTestId('ai-funnel-band-cost')).toHaveTextContent(/^Estimated price: (under 1 cent|about \d+ cents?)$/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('nothing of it without the AI (labs off), and no band for one row', () => {
    const view = renderEditor(practice());
    expect(screen.queryByTestId('row-funnel')).not.toBeInTheDocument();
    expect(screen.queryByTestId('ai-funnel-band')).not.toBeInTheDocument();
    view.onClose.mockReset();
  });

  it('no band for a single row', () => {
    connect();
    renderEditor(blank({ blocks: [act1('pelit', { title: 'Pelit' }), act1('lib', { drillId: 'drill_1', title: 'Rondo 4v1' })] }));
    expect(screen.getByTestId('row-funnel-generate')).toBeInTheDocument();
    expect(screen.queryByTestId('ai-funnel-band')).not.toBeInTheDocument();
  });
});

describe('Luo harjoite (AI): one row', () => {
  /** @critical the result is a practice-only drill in the row; the library is untouched until "Tallenna kirjastoon". */
  it('asks with the cost, then fills the row with a practice-only drill; Tallenna kirjastoon saves it to the library', async () => {
    connect();
    fetchMock.mockResolvedValue(reply('Pienpeli 4v4'));
    const { onSave } = renderEditor(practice());
    fireEvent.click(within(rowOf('Pelit')).getByTestId('row-funnel-generate'));
    expect(screen.getByText('Create the drill with AI?')).toBeInTheDocument();
    // Polish #9: the plain price; the model only behind "Details".
    expect(screen.getByTestId('ai-funnel-confirm-cost-cost')).toHaveTextContent(/^Estimated price: (under 1 cent|about \d+ cents?)$/);
    expect(screen.getByTestId('ai-funnel-confirm-cost-details')).toContainElement(screen.getByTestId('ai-funnel-confirm-model'));
    expect(screen.getByTestId('ai-funnel-confirm-model')).toHaveTextContent(/Model: .+ · about \$\d+\.\d\d/);
    expect(fetchMock).not.toHaveBeenCalled();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    });
    await waitFor(() => expect(screen.queryByTestId('ai-funnel-progress')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body));
    const payload = JSON.parse(body.messages[1].content[0].text);
    expect(payload).toMatchObject({ source: 'row', row: { n: 2, name: 'Pelit' }, theme: 'Syöttäminen', hints: { minutes: 15 } });
    // No photo in this editor: only the text goes.
    expect(body.messages[1].content.filter((p: { type: string }) => p.type === 'image_url')).toHaveLength(0);

    const filled = rowOf('Pienpeli 4v4');
    // r5: the compact row shows the name; the instructions are in the drill (a tap opens it).
    expect(within(filled).getByTestId('block-name')).toHaveTextContent('Pienpeli 4v4');
    expect(within(filled).getByTestId('block-edit')).toHaveTextContent('Edit');
    expect(within(filled).queryByTestId('row-no-drill')).not.toBeInTheDocument();
    expect(mockSaveDrill).not.toHaveBeenCalled();
    // Now one row is left: no band.
    expect(screen.queryByTestId('ai-funnel-band')).not.toBeInTheDocument();

    await act(async () => {
      fireEvent.click(within(filled).getByTestId('row-funnel-save'));
    });
    expect(mockSaveDrill).toHaveBeenCalledTimes(1);
    const saved = mockSaveDrill.mock.calls[0][0] as { id: string; name: string; source: string; category: string };
    expect(saved).toMatchObject({ name: 'Pienpeli 4v4', source: 'own' });
    expect(within(rowOf('Pienpeli 4v4')).queryByTestId('row-funnel-save')).not.toBeInTheDocument();
    expect(mockShowToast).toHaveBeenCalledWith('Saved to the library: Pienpeli 4v4', 'success');

    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    const stored: TrainingSession = onSave.mock.calls[0][0];
    expect(stored.blocks[1]).toMatchObject({ id: 'pelit', drillId: saved.id, title: 'Pienpeli 4v4', minutes: 15 });
  });

  it('a session saved without "Tallenna kirjastoon" keeps the drill only in the practice', async () => {
    connect();
    fetchMock.mockResolvedValue(reply('Pienpeli 4v4'));
    const { onSave } = renderEditor(practice());
    fireEvent.click(within(rowOf('Pelit')).getByTestId('row-funnel-generate'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    });
    await waitFor(() => expect(rowOf('Pienpeli 4v4')).toBeTruthy());
    await act(async () => {
      fireEvent.click(screen.getByTestId('session-save'));
    });
    expect(onSave.mock.calls[0][0].blocks[1]).toMatchObject({ drillId: null, title: 'Pienpeli 4v4' });
    expect(onSave.mock.calls[0][0].blocks[1].diagram).toBeTruthy();
    expect(mockSaveDrill).not.toHaveBeenCalled();
  });
});

describe('Luo kaikki (AI)', () => {
  const three = () => blank({ blocks: [act1('a', { title: 'Yksi' }), act1('b', { title: 'Kaksi' }), act1('c', { title: 'Kolme' })] });

  /** @critical one failed row does not stop the others; it says why and offers a retry. */
  it('runs the rows one after another with progress; a failed row does not stop the rest', async () => {
    connect();
    let resolveFirst: (v: unknown) => void = () => {};
    fetchMock
      .mockImplementationOnce(() => new Promise((r) => (resolveFirst = r)))
      .mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({ error: { message: 'quota' } }), text: async () => '' })
      .mockResolvedValueOnce(reply('Kolmas harjoite'));
    renderEditor(three());
    expect(screen.getByTestId('ai-funnel-band-text')).toHaveTextContent('3 rows without a drill');
    fireEvent.click(screen.getByTestId('ai-funnel-all'));
    expect(screen.getByText('Create 3 drills with AI?')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    });
    expect(screen.getByTestId('ai-funnel-progress-text')).toHaveTextContent('Drill 1 / 3');
    // Round 2: the progress is a centred card over the whole screen (in <body>), with its title and bar.
    const overlay = screen.getByTestId('ai-funnel-progress-overlay');
    expect(overlay.parentElement).toBe(document.body);
    expect(screen.getByRole('alertdialog', { name: 'AI is making drills' })).toContainElement(screen.getByTestId('ai-funnel-cancel'));
    expect(screen.getByTestId('ai-funnel-progress-bar')).toHaveAttribute('aria-valuenow', '0');
    expect(within(rowOf('Yksi')).getByTestId('row-funnel-working')).toBeInTheDocument();
    expect(within(rowOf('Kaksi')).getByTestId('row-funnel-queued')).toBeInTheDocument();
    // While a run goes, no second one can start.
    expect(within(rowOf('Kaksi')).queryByTestId('row-funnel-generate')).not.toBeInTheDocument();
    await act(async () => {
      resolveFirst(reply('Ensimmäinen harjoite'));
    });
    await waitFor(() => expect(screen.queryByTestId('ai-funnel-progress')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(3);
    expect(rowOf('Ensimmäinen harjoite')).toBeTruthy();
    expect(rowOf('Kolmas harjoite')).toBeTruthy();
    expect(within(rowOf('Kaksi')).getByTestId('row-funnel-failed')).toHaveAttribute('data-failure', 'rateLimited');
    expect(within(rowOf('Kaksi')).getByTestId('row-funnel-generate')).toHaveTextContent('Try again');
    expect(mockShowToast).toHaveBeenCalledWith('Drills made: 2 · not made: 1', 'error');
  });

  /** @critical Cancel stops the run: the request in flight is aborted, the rest are never sent. */
  it('cancel stops the run; the rows not made stay as they were', async () => {
    connect();
    fetchMock.mockResolvedValueOnce(reply('Ensimmäinen harjoite')).mockImplementation(hanging);
    renderEditor(three());
    fireEvent.click(screen.getByTestId('ai-funnel-all'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    });
    await waitFor(() => expect(screen.getByTestId('ai-funnel-progress-text')).toHaveTextContent('2 / 3'));
    await act(async () => {
      fireEvent.click(screen.getByTestId('ai-funnel-cancel'));
    });
    await waitFor(() => expect(screen.queryByTestId('ai-funnel-progress')).not.toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(rowOf('Ensimmäinen harjoite')).toBeTruthy();
    for (const name of ['Kaksi', 'Kolme']) {
      expect(within(rowOf(name)).getByTestId('row-no-drill')).toBeInTheDocument();
      expect(within(rowOf(name)).queryByTestId('row-funnel-failed')).not.toBeInTheDocument();
      expect(within(rowOf(name)).getByTestId('row-funnel-generate')).toHaveTextContent('Create drill (AI)');
    }
    expect(mockShowToast).toHaveBeenCalledWith('Stopped. Drills made: 1', 'info');
  });
});

describe('the plan photo after a from-photo import', () => {
  const t = mockT as unknown as TFunction;
  const CROPPED = 'data:image/jpeg;base64,UExBTg==';
  const ROW_CROP = 'data:image/jpeg;base64,Uk9X';
  const planAnswer = {
    title: 'Syöttöpeli',
    date: null,
    startTime: null,
    note: null,
    blocks: [
      { start: null, minutes: 15, name: 'Passing square', description: null, coachingPoints: [], match: 'o1', newDrill: null, isBreak: false, bbox: null },
      { start: null, minutes: 5, name: 'Juomatauko', description: null, coachingPoints: [], match: null, newDrill: null, isBreak: true, bbox: null },
      { start: null, minutes: 25, name: 'Pelit 4v4', description: 'Pikkumaalit, 4v4', coachingPoints: [], match: null, newDrill: null, isBreak: false, bbox: { x: 0.1, y: 0.6, w: 0.8, h: 0.3 } },
    ],
  };
  const planReply = () => ({
    ok: true,
    status: 200,
    json: async () => ({ choices: [{ message: { content: JSON.stringify(planAnswer) }, finish_reason: 'stop' }], usage: { prompt_tokens: 5000, completion_tokens: 2000 } }),
  });
  let canvas: { width: number; height: number };

  beforeEach(() => {
    canvas = { width: 900, height: 1200 };
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return this.getAttribute('data-testid') === 'practice-photo-picker-preview'
        ? ({ clearRect: jest.fn(), drawImage: jest.fn() } as unknown as CanvasRenderingContext2D)
        : null;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);
    mockLoadPhoto.mockImplementation(async () => ({ canvas, width: 900, height: 1200 }));
    mockExportCropped.mockImplementation((_photo: unknown, crop: { y: number }) => ({ dataUrl: crop.y > 0 ? ROW_CROP : CROPPED, w: 900, h: 600 }));
  });
  afterEach(() => jest.restoreAllMocks());

  /** @critical the photo is in memory only while the editor is open: the row gets its crop; closing releases it. */
  it('the unfilled row gets its crop of the plan; the photo is released when the editor closes', async () => {
    connect();
    fetchMock.mockResolvedValueOnce(planReply()).mockResolvedValueOnce(reply('Pienpeli 4v4'));
    render(<TrainingHomePanel t={t} locale="fi" />);
    // Phase 1 S: the photo is a row of the "+ Uusi harjoitustapahtuma" sheet.
    fireEvent.click(screen.getByTestId('training-new-session'));
    fireEvent.click(screen.getByTestId('training-new-from-photo'));
    expect(await screen.findByTestId('practice-photo')).toBeInTheDocument();
    await act(async () => {
      fireEvent.change(screen.getByTestId('practice-photo-picker-input-gallery'), {
        target: { files: [new File([new Uint8Array([0xff, 0xd8])], 'plan.jpg', { type: 'image/jpeg' })] },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('practice-photo-send'));
    });
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    // The break and the matched drill have no funnel; the plan row with no drill has.
    expect(screen.getAllByTestId('row-no-drill')).toHaveLength(1);
    const row = rowOf('Pelit 4v4');
    expect(within(row).getByTestId('row-no-drill')).toBeInTheDocument();
    fireEvent.click(within(row).getByTestId('row-funnel-generate'));
    expect(screen.getByTestId('ai-funnel-confirm-body')).toHaveTextContent('the part of your plan photo by the row');
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Create' }));
    });
    await waitFor(() => expect(rowOf('Pienpeli 4v4')).toBeTruthy());
    const body = JSON.parse(String((fetchMock.mock.calls[1][1] as RequestInit).body));
    expect(body.messages[1].content.filter((p: { type: string }) => p.type === 'image_url')).toEqual([{ type: 'image_url', image_url: { url: ROW_CROP, detail: 'high' } }]);
    expect(JSON.parse(body.messages[1].content[0].text)).toMatchObject({ row: { n: 3, name: 'Pelit 4v4', text: 'Pikkumaalit, 4v4', picture: 'by this row' } });
    expect(canvas.width).toBe(900);

    // Close (discard): the photo goes.
    fireEvent.click(screen.getByTestId('session-cancel'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: 'Discard' }));
    });
    expect(screen.queryByTestId('session-editor')).not.toBeInTheDocument();
    expect(canvas.width).toBe(0);
    expect(canvas.height).toBe(0);
  });

  it('a practice where every row has a drill does not hold the photo at all', async () => {
    connect();
    fetchMock.mockResolvedValueOnce({
      ...planReply(),
      json: async () => ({ choices: [{ message: { content: JSON.stringify({ ...planAnswer, blocks: planAnswer.blocks.slice(0, 2) }) }, finish_reason: 'stop' }], usage: { prompt_tokens: 1, completion_tokens: 1 } }),
    });
    render(<TrainingHomePanel t={t} locale="fi" />);
    // Phase 1 S: the photo is a row of the "+ Uusi harjoitustapahtuma" sheet.
    fireEvent.click(screen.getByTestId('training-new-session'));
    fireEvent.click(screen.getByTestId('training-new-from-photo'));
    expect(await screen.findByTestId('practice-photo')).toBeInTheDocument();
    await act(async () => {
      fireEvent.change(screen.getByTestId('practice-photo-picker-input-gallery'), {
        target: { files: [new File([new Uint8Array([0xff, 0xd8])], 'plan.jpg', { type: 'image/jpeg' })] },
      });
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('practice-photo-send'));
    });
    expect(await screen.findByTestId('session-editor')).toBeInTheDocument();
    expect(screen.queryByTestId('row-no-drill')).not.toBeInTheDocument();
  });
});
