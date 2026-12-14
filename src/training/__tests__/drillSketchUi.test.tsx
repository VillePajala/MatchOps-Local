/**
 * "Luonnostele (AI)" in the drill library (Treenit #35): the gate, the sketch
 * screen, the draft opening UNSAVED in the editor with the sketch overlay, the
 * error states with one retry, and cancel.
 *
 * fetch is mocked: no test calls a real provider. The Treenit flag itself is
 * covered where the tab is shown (StartScreen.test.tsx): the library is only
 * reachable with it.
 */
import React from 'react';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import DrillLibrary from '../DrillLibrary';
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';
import { acceptAiConsent, primeAccountModelIdsForTests, resetAiProviderStateForTests, setAiProviderKey, setAiSketchModel } from '@/utils/aiProvider';
import { DRILL_SKETCH_MODEL } from '@/utils/aiDrafting';
import { getAiUsage, resetAiUsageStateForTests } from '@/utils/aiUsage';
import { setLabsEnabled } from '@/utils/labs';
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

jest.mock('@/utils/logger', () => ({
  __esModule: true,
  default: { log: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn(), info: jest.fn() },
}));

/** Dictation must never write audio to the device: the clip store is watched, not used. */
jest.mock('@/utils/audioClipStore', () => ({
  saveClip: jest.fn(),
  deleteClip: jest.fn(),
  countClips: jest.fn(),
  rotateOldClips: jest.fn(),
  getClipBlob: jest.fn(),
  setClipTranscript: jest.fn(),
  AudioQuotaError: class AudioQuotaError extends Error {},
}));

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

/** jsdom has no canvas: the sketch's picture is tested on its own (sketchImage.test.ts). */
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
jest.mock('../sketchImage', () => ({ renderSketchImage: () => PNG }));

/** The photo path: decoding and cropping need a real canvas (photoImage.test.ts); here they are stand-ins. */
const CROPPED = 'data:image/jpeg;base64,Q1JPUFBFRA==';
const mockLoadPhoto = jest.fn();
const mockExportCropped = jest.fn();
jest.mock('../photoImage', () => {
  const actual = jest.requireActual<typeof import('../photoImage')>('../photoImage');
  return {
    ...actual,
    loadPhoto: (file: File) => mockLoadPhoto(file),
    exportCroppedPhoto: (photo: unknown, crop: unknown) => mockExportCropped(photo, crop),
    turnPhoto: (p: { width: number; height: number; canvas: unknown }) => ({ ...p, width: p.height, height: p.width }),
  };
});
const workingPhoto = () => ({ canvas: { marker: 'working' }, width: 1200, height: 900 });

const mockSave = jest.fn();
/** The starred starter drills (fix C): none here; the library reads them from the training settings. */
jest.mock('../useTrainingSettings', () => ({
  useTrainingSettings: () => ({ favoriteStarters: [], toggleFavoriteStarter: async () => true }),
}));
jest.mock('../useDrills', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
    useCoachSports: () => ({ futsal: false, main: 'soccer' }),
    useDrills: () => {
      const [drills, setDrills] = ReactActual.useState<Drill[]>([]);
      return {
        drills,
        isLoading: false,
        isError: false,
        save: async (d: Drill) => {
          mockSave(d);
          setDrills((list) => [d, ...list]);
          return d;
        },
        remove: async () => true,
      };
    },
  };
});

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

const fetchMock = jest.fn();

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  resetAiProviderStateForTests();
  resetAiUsageStateForTests();
  __resetModalHardwareBackForTests();
  setLabsEnabled(false);
  global.fetch = fetchMock as unknown as typeof fetch;
  // The account's model list is unknown (no GET /v1/models): the first preference is named.
  primeAccountModelIdsForTests(null);
});

const connect = () => {
  setLabsEnabled(true);
  acceptAiConsent();
  setAiProviderKey('sk-proj-uitestkey9876');
};

const answer = {
  name: 'Rondo 3v1',
  category: 'rondo',
  durationMinutes: 12,
  description: 'Kolme reunalla, yksi keskellä.',
  pointsHeading: 'goals',
  coachingPoints: ['Avaa syöttölinja'],
  playersMin: 4,
  playersMax: 8,
  ageMin: null,
  ageMax: null,
  easier: null,
  harder: null,
  equipment: [],
  diagram: {
    area: 'half',
    teams: { A: null, B: null },
    players: [
      { id: 'p1', x: 14, y: 50, side: 'A', label: null, gk: false },
      { id: 'p2', x: 54, y: 50, side: 'B', label: null, gk: false },
      { id: 'p3', x: 500, y: 50, side: 'B', label: null, gk: false },
    ],
    objects: [],
    arrows: [],
    zones: [],
    texts: [],
    phases: [],
  },
};
const ok = () => ({
  ok: true,
  status: 200,
  json: async () => ({
    choices: [{ message: { content: JSON.stringify(answer) }, finish_reason: 'stop' }],
    usage: { prompt_tokens: 2000, completion_tokens: 3000 },
  }),
});

/** The sketch board on the full screen reports a 340 x 250 px rect. */
const sketchSurface = () => {
  const el = screen.getByTestId('sketch-surface');
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 340, height: 250, right: 340, bottom: 250, x: 0, y: 0, toJSON: () => ({}) });
  return el;
};
/** One pen stroke across the board (the canvas open). */
const penStroke = (y = 40) => {
  const el = sketchSurface();
  fireEvent.pointerDown(el, { clientX: 40, clientY: y, pointerId: 1 });
  for (const x of [80, 120, 160, 200]) fireEvent.pointerMove(el, { clientX: x, clientY: y + x / 4, pointerId: 1 });
  fireEvent.pointerUp(el, { clientX: 240, clientY: y + 60, pointerId: 1 });
};
/** Owner 2026-12-10: the pen draws on the full screen - open it, draw a stroke, "Done". */
const drawStroke = () => {
  fireEvent.click(screen.getByTestId('sketch-open'));
  penStroke();
  fireEvent.click(screen.getByTestId('sketch-fullscreen-done'));
};

/** Items on the open surfaces (the sketch, the editor): the library's starter-drill thumbnails behind them left out. */
const onSurface = (testId: string) => screen.queryAllByTestId(testId).filter((el) => !el.closest('[data-testid="drill-library"]'));

const openSketch = () => {
  render(<DrillLibrary />);
  fireEvent.click(screen.getByTestId('drill-new-first'));
  fireEvent.click(screen.getByTestId('drill-new-sketch'));
  expect(screen.getByTestId('drill-sketch')).toBeInTheDocument();
};

describe('Luonnostele (AI): the gate', () => {
  /** "+ New drill" without the AI: straight to the editor - no sheet, no AI rows. */
  const expectNoAiEntry = () => {
    fireEvent.click(screen.getByTestId('drill-new-first'));
    expect(screen.queryByTestId('drill-new-sheet')).not.toBeInTheDocument();
    expect(screen.queryByTestId('drill-new-sketch')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New drill' })).toBeInTheDocument();
  };

  /** @critical hidden unless labs + consent + key: no AI entry point otherwise. */
  it('is hidden without labs, consent or a key; shown with all three', () => {
    const { unmount } = render(<DrillLibrary />);
    expectNoAiEntry();
    unmount();

    // A key and consent, but labs off.
    acceptAiConsent();
    setAiProviderKey('sk-proj-uitestkey9876');
    const second = render(<DrillLibrary />);
    expectNoAiEntry();
    second.unmount();

    // Labs on, but no key.
    localStorage.clear();
    resetAiProviderStateForTests();
    setLabsEnabled(true);
    acceptAiConsent();
    const third = render(<DrillLibrary />);
    expectNoAiEntry();
    third.unmount();

    setAiProviderKey('sk-proj-uitestkey9876');
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-new-first'));
    const sheet = screen.getByTestId('drill-new-sheet');
    expect(within(sheet).getByRole('dialog', { name: 'New drill' })).toBeInTheDocument();
    expect(within(sheet).getAllByRole('button').slice(1).map((b) => b.getAttribute('data-testid'))).toEqual([
      'drill-new-manual',
      'drill-new-sketch',
      'drill-new-photo',
    ]);
  });
});

/** Phase 1 S: "+ New drill" - By hand · From a sketch (AI) · From a photo (AI). @critical */
describe('"+ New drill" sheet', () => {
  it('By hand opens the empty editor; the sheet closes', () => {
    connect();
    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-new-first'));
    fireEvent.click(screen.getByTestId('drill-new-manual'));
    expect(screen.queryByTestId('drill-new-sheet')).not.toBeInTheDocument();
    expect(screen.getByRole('heading', { name: 'New drill' })).toBeInTheDocument();
    expect(screen.getByTestId('drill-name')).toHaveValue('');
  });

  it('From a sketch opens the sketch on the pen, From a photo on the photo', () => {
    connect();
    const view = render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-new-first'));
    fireEvent.click(screen.getByTestId('drill-new-sketch'));
    expect(screen.queryByTestId('drill-new-sheet')).not.toBeInTheDocument();
    expect(screen.getByTestId('sketch-mode-draw')).toHaveAttribute('aria-pressed', 'true');
    view.unmount();

    render(<DrillLibrary />);
    fireEvent.click(screen.getByTestId('drill-new-first'));
    fireEvent.click(screen.getByTestId('drill-new-photo'));
    expect(screen.getByTestId('drill-sketch')).toBeInTheDocument();
    expect(screen.getByTestId('sketch-mode-photo')).toHaveAttribute('aria-pressed', 'true');
  });
});

describe('Luonnostele (AI): the sketch screen', () => {
  /** Polish #9: the photo sheet was titled "Luonnostele"; it follows the mode now. */
  it('is titled by its mode: "Sketch (AI)" when drawing, "From a photo (AI)" for a photo', () => {
    connect();
    openSketch();
    const sheet = screen.getByTestId('drill-sketch');
    expect(within(sheet).getByRole('heading', { level: 2 })).toHaveTextContent('Sketch (AI)');
    fireEvent.click(screen.getByTestId('sketch-mode-photo'));
    expect(within(sheet).getByRole('heading', { level: 2 })).toHaveTextContent('From a photo (AI)');
  });

  it('draws with the pen, names the model and the cost; Create needs a stroke or text', () => {
    connect();
    openSketch();
    expect(screen.getByTestId('drill-sketch-send')).toBeDisabled();
    drawStroke();
    expect(onSurface('diagram-drawing')).toHaveLength(1);
    expect(screen.getByTestId('drill-sketch-send')).toBeEnabled();
    // Polish #9: a plain price on the face; the model and the exact figure only behind "Details".
    expect(screen.getByTestId('sketch-cost-cost')).toHaveTextContent(/^Estimated price: (under 1 cent|about \d+ cents?)$/);
    expect(screen.getByTestId('sketch-cost-cost')).not.toHaveTextContent(DRILL_SKETCH_MODEL);
    const details = screen.getByTestId('sketch-cost-details');
    expect(details.tagName).toBe('DETAILS');
    expect(details).not.toHaveAttribute('open');
    expect(within(details).getByText('Details')).toBeInTheDocument();
    expect(screen.getByTestId('sketch-model')).toHaveTextContent(`Model: ${DRILL_SKETCH_MODEL}`);
    expect(screen.getByTestId('sketch-model')).toHaveTextContent(/about \$0\.\d\d on your account/);
    expect(details).toContainElement(screen.getByTestId('sketch-model'));
    fireEvent.click(screen.getByTestId('sketch-undo'));
    expect(onSurface('diagram-drawing')).toHaveLength(0);
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: '3v1 rondo' } });
    expect(screen.getByTestId('drill-sketch-send')).toBeEnabled();
  });

  /**
   * Owner 2026-12-10: the sketch is drawn on a full-screen canvas - the pen's
   * colours, undo and an eraser - and "Done" returns to the sheet with it.
   * @critical
   */
  it('the full-screen canvas: pen colours, an eraser that takes the touched stroke, undo, Done keeps the strokes', () => {
    connect();
    openSketch();
    expect(screen.queryByTestId('sketch-surface')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sketch-open'));
    const full = screen.getByTestId('sketch-fullscreen');
    expect(full).toHaveAttribute('role', 'dialog');
    expect(within(full).getByTestId('sketch-surface')).toBeInTheDocument();
    // The sheet gives the picture way while the canvas is open: one board only.
    expect(screen.getAllByTestId('drill-diagram-board')).toHaveLength(1);
    for (const id of ['sketch-undo', 'sketch-clear', 'sketch-eraser', 'sketch-pen-color-white', 'sketch-pen-color-gold', 'sketch-pen-color-red', 'sketch-fullscreen-done']) {
      expect(within(full).getByTestId(id)).toBeInTheDocument();
    }
    fireEvent.click(within(full).getByTestId('sketch-pen-color-red'));
    penStroke(40);
    fireEvent.click(within(full).getByTestId('sketch-pen-color-gold'));
    penStroke(150);
    expect(onSurface('diagram-drawing').map((d) => d.getAttribute('data-color'))).toEqual(['red', 'gold']);

    // The eraser: a touch on the red stroke's start takes it away; the gold one stays.
    fireEvent.click(within(full).getByTestId('sketch-eraser'));
    expect(within(full).getByTestId('sketch-eraser')).toHaveAttribute('aria-pressed', 'true');
    const el = sketchSurface();
    fireEvent.pointerDown(el, { clientX: 40, clientY: 40, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 40, clientY: 40, pointerId: 1 });
    expect(onSurface('diagram-drawing').map((d) => d.getAttribute('data-color'))).toEqual(['gold']);
    // A touch on the grass erases nothing.
    fireEvent.pointerDown(el, { clientX: 320, clientY: 10, pointerId: 1 });
    fireEvent.pointerUp(el, { clientX: 320, clientY: 10, pointerId: 1 });
    expect(onSurface('diagram-drawing')).toHaveLength(1);
    // Undo brings the erased stroke back; picking a colour puts the pen back on.
    fireEvent.click(within(full).getByTestId('sketch-undo'));
    expect(onSurface('diagram-drawing')).toHaveLength(2);
    fireEvent.click(within(full).getByTestId('sketch-pen-color-white'));
    expect(within(full).getByTestId('sketch-eraser')).toHaveAttribute('aria-pressed', 'false');

    // Done: back on the sheet, the strokes kept in its preview.
    fireEvent.click(within(full).getByTestId('sketch-fullscreen-done'));
    expect(screen.queryByTestId('sketch-fullscreen')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-sketch')).toBeInTheDocument();
    expect(onSurface('diagram-drawing')).toHaveLength(2);
    expect(screen.getByTestId('drill-sketch-send')).toBeEnabled();
  });

  it('Escape on the canvas returns to the sheet (the sheet stays open)', () => {
    connect();
    openSketch();
    fireEvent.click(screen.getByTestId('sketch-open'));
    act(() => {
      fireEvent.keyDown(document, { key: 'Escape' });
    });
    expect(screen.queryByTestId('sketch-fullscreen')).not.toBeInTheDocument();
    expect(screen.getByTestId('drill-sketch')).toBeInTheDocument();
  });

  /** @critical the draft opens in the editor UNSAVED, with the sketch overlay; nothing is saved until Save. */
  it('opens the answer as an unsaved draft with the sketch overlay and the dropped note', async () => {
    connect();
    fetchMock.mockResolvedValue(ok());
    openSketch();
    drawStroke();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: '3v1 rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });

    await waitFor(() => expect(screen.getByTestId('drill-editor')).toBeInTheDocument());
    // The plain-background picture went with the request.
    expect(String((fetchMock.mock.calls[0][1] as RequestInit).body)).toContain(PNG);
    expect(screen.queryByTestId('drill-sketch')).not.toBeInTheDocument();
    expect(screen.getByText('AI draft – check it')).toBeInTheDocument();
    expect(screen.getByTestId('drill-name')).toHaveValue('Rondo 3v1');
    expect(screen.getByTestId('drill-ai-dropped')).toHaveTextContent('1 invalid items in the answer were left out.');
    expect(onSurface('diagram-player')).toHaveLength(2);
    expect(mockSave).not.toHaveBeenCalled();
    expect(getAiUsage().sketches).toBe(1);

    // The overlay is the coach's own sketch, toggled; never part of the drill.
    expect(screen.getByTestId('diagram-sketch-overlay')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('drill-ai-overlay-toggle'));
    expect(screen.queryByTestId('diagram-sketch-overlay')).not.toBeInTheDocument();

    // Leaving asks first: the draft is unsaved work.
    fireEvent.click(screen.getByTestId('drill-editor-cancel'));
    expect(screen.getByText('Discard changes?')).toBeInTheDocument();
    fireEvent.click(screen.getByText('Keep editing'));

    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-save'));
    });
    await waitFor(() => expect(mockSave).toHaveBeenCalledTimes(1));
    const saved = mockSave.mock.calls[0][0] as Drill;
    expect(saved.name).toBe('Rondo 3v1');
    expect(saved.diagram?.drawings).toBeUndefined();
  });

  it('a failure says why and offers one retry, which can succeed', async () => {
    connect();
    fetchMock.mockResolvedValueOnce({ ok: false, status: 429, json: async () => ({}) }).mockResolvedValueOnce(ok());
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-error')).toHaveAttribute('data-failure', 'rateLimited'));
    expect(screen.getByTestId('sketch-error')).toHaveTextContent('quota is used up');

    await act(async () => {
      fireEvent.click(screen.getByTestId('sketch-retry'));
    });
    await waitFor(() => expect(screen.getByTestId('drill-editor')).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(2);
  });

  it.each([
    [{ ok: true, status: 200, json: async () => ({ choices: [{ message: { content: '{"nope":1}' } }] }) }, 'invalidResponse', 'could not be read as a drill'],
    [{ ok: true, status: 200, json: async () => ({ choices: [{ message: { refusal: 'no' } }] }) }, 'rejected', 'refused this request'],
  ])('error states are sanitized (%#)', async (response, failure, text) => {
    connect();
    fetchMock.mockResolvedValue(response);
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-error')).toHaveAttribute('data-failure', failure));
    expect(screen.getByTestId('sketch-error')).toHaveTextContent(text);
    expect(screen.getByTestId('sketch-error')).not.toHaveTextContent('sk-proj');
  });

  it('a network failure says so', async () => {
    connect();
    fetchMock.mockRejectedValue(new TypeError('Failed to fetch'));
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-error')).toHaveTextContent('Could not reach your AI provider'));
  });

  /** What is shown is what is used: the sketch model setting, named before sending and sent. */
  it('names the chosen sketch model before sending and sends that model', async () => {
    connect();
    setAiSketchModel('gpt-6-luna');
    fetchMock.mockResolvedValue(ok());
    openSketch();
    expect(screen.getByTestId('sketch-model')).toHaveTextContent('Model: gpt-6-luna');
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('drill-editor')).toBeInTheDocument());
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).model).toBe('gpt-6-luna');
  });

  /** @critical a saved sketch model that is gone from the account is named as replaced, and the replacement is sent. */
  it('names a retired sketch model and sends the resolved one', async () => {
    primeAccountModelIdsForTests(['gpt-5.4-mini', 'gpt-6-luna']);
    connect();
    setAiSketchModel('gpt-5-mini');
    fetchMock.mockResolvedValue(ok());
    openSketch();
    expect(screen.getByTestId('sketch-model')).toHaveTextContent('Model: gpt-5.4-mini (your chosen gpt-5-mini is no longer on your account)');
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('drill-editor')).toBeInTheDocument());
    expect(JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)).model).toBe('gpt-5.4-mini');
  });

  it('a model without a list price shows its cost as a high guess', () => {
    connect();
    setAiSketchModel('gpt-6.9-mini');
    openSketch();
    expect(screen.getByTestId('sketch-model')).toHaveTextContent('Model: gpt-6.9-mini');
    expect(screen.getByTestId('sketch-model')).toHaveTextContent(/≈ \$\d+\.\d\d on your account \(no list price/);
  });

  /** Round 2: the progress is a centred card over the whole screen; Escape and the phone's back cancel it. */
  it('counts the seconds while the AI draws, in a card over the screen with Cancel', async () => {
    jest.useFakeTimers();
    try {
      connect();
      fetchMock.mockImplementation(() => new Promise(() => {}));
      openSketch();
      fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
      // Round 2: "Luo tekoälyllä" with the sparkle.
      expect(screen.getByTestId('drill-sketch-send')).toHaveTextContent('Create with AI');
      expect(screen.getByTestId('drill-sketch-send').querySelector('svg')).not.toBeNull();
      await act(async () => {
        fireEvent.click(screen.getByTestId('drill-sketch-send'));
      });
      expect(screen.getByTestId('sketch-elapsed')).toHaveTextContent('0 s (can take up to 180 s)');
      expect(screen.getByRole('alertdialog', { name: 'AI is drawing the drill' })).toContainElement(screen.getByTestId('sketch-elapsed'));
      expect(screen.getByTestId('sketch-sending-overlay').parentElement).toBe(document.body);
      expect(screen.getByTestId('sketch-cancel')).toHaveFocus();
      await act(async () => {
        jest.advanceTimersByTime(7000);
      });
      expect(screen.getByTestId('sketch-elapsed')).toHaveTextContent('7 s (can take up to 180 s)');
      expect(screen.getByTestId('sketch-cancel')).toBeInTheDocument();
      await act(async () => {
        fireEvent.click(screen.getByTestId('sketch-cancel'));
      });
      expect(screen.queryByTestId('sketch-sending')).not.toBeInTheDocument();
    } finally {
      jest.useRealTimers();
    }
  });

  /** @critical the request was sent: the coach is told it may still be charged. */
  it('a timeout says it may still be charged and suggests a faster model', async () => {
    connect();
    fetchMock.mockRejectedValue(new DOMException('The operation timed out.', 'TimeoutError'));
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-error')).toHaveAttribute('data-failure', 'timeout'));
    expect(screen.getByTestId('sketch-error')).toHaveTextContent('did not answer within 180 seconds');
    expect(screen.getByTestId('sketch-error')).toHaveTextContent('may still charge for it');
    expect(screen.getByTestId('sketch-error')).toHaveTextContent('faster sketch model');
    expect(screen.getByTestId('sketch-retry')).toBeInTheDocument();
  });

  it('an answer cut off at its length budget says so, and its cost is counted', async () => {
    connect();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: '{"name":"Ron' }, finish_reason: 'length' }],
        usage: { prompt_tokens: 3000, completion_tokens: 12000 },
      }),
    });
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-error')).toHaveAttribute('data-failure', 'cutOff'));
    expect(screen.getByTestId('sketch-error')).toHaveTextContent('cut off before the drill was complete');
    expect(getAiUsage().sketches).toBe(1);
  });

  it('Cancel while sending aborts the request and goes back to the sketch', async () => {
    connect();
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    });
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-sending')).toBeInTheDocument());
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('sketch-cancel'));
    });
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByTestId('sketch-sending')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sketch-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('sketch-idea')).toHaveValue('rondo');
  });
});

/** A MediaRecorder stand-in: stop() hands over one chunk, as the browser does. */
class FakeRecorder {
  static instances: FakeRecorder[] = [];
  static isTypeSupported = (type: string) => type === 'audio/webm;codecs=opus';
  state: 'inactive' | 'recording' = 'inactive';
  mimeType: string;
  ondataavailable: ((event: { data: Blob }) => void) | null = null;
  onstop: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(_stream: unknown, options?: { mimeType?: string }) {
    this.mimeType = options?.mimeType ?? 'audio/webm';
    FakeRecorder.instances.push(this);
  }
  start() {
    this.state = 'recording';
  }
  stop() {
    this.state = 'inactive';
    this.ondataavailable?.({ data: new Blob(['voice-bytes'], { type: this.mimeType }) });
    this.onstop?.();
  }
}

describe('Luonnostele (AI): dictating the idea', () => {
  let tracks: Array<{ stop: jest.Mock; addEventListener: jest.Mock }>;
  let getUserMedia: jest.Mock;
  let now: number;

  beforeEach(() => {
    tracks = [{ stop: jest.fn(), addEventListener: jest.fn() }];
    getUserMedia = jest.fn().mockResolvedValue({ getTracks: () => tracks });
    Object.defineProperty(navigator, 'mediaDevices', { configurable: true, value: { getUserMedia } });
    (globalThis as unknown as { MediaRecorder: unknown }).MediaRecorder = FakeRecorder;
    FakeRecorder.instances = [];
    now = 1_000_000;
    jest.spyOn(Date, 'now').mockImplementation(() => now);
  });

  afterEach(() => {
    jest.restoreAllMocks();
    delete (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;
    delete (navigator as unknown as { mediaDevices?: unknown }).mediaDevices;
  });

  const transcribed = (text: string) => ({ ok: true, status: 200, json: async () => ({ text }) });

  const record = async (seconds = 8) => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('sketch-dictate'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-dictate-recording')).toBeInTheDocument());
    now += seconds * 1000;
  };
  const stop = async () => {
    await act(async () => {
      fireEvent.click(screen.getByTestId('sketch-dictate-stop'));
    });
  };

  it('offers the mic with its cost (no model id on the face, polish #9) instead of the keyboard hint', () => {
    connect();
    openSketch();
    expect(screen.getByTestId('sketch-dictate')).toHaveAccessibleName('Dictate the idea');
    expect(screen.getByTestId('sketch-dictate-cost')).toHaveTextContent(/^Up to 2 min · (under 1 cent|about 1 cents?)$/);
    expect(screen.getByTestId('sketch-dictate-cost')).not.toHaveTextContent('gpt-4o-mini-transcribe');
    expect(screen.queryByText("You can dictate with your keyboard's microphone.")).not.toBeInTheDocument();
  });

  /**
   * @critical record → Stop → the coach's own provider writes it out → the words
   * are APPENDED to the idea for editing; nothing is created, nothing stored.
   */
  it('records, transcribes with the coaching hint and appends the words; never sends on its own', async () => {
    connect();
    let release: (value: unknown) => void = () => undefined;
    fetchMock.mockImplementation(() => new Promise((resolve) => (release = resolve)));
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: '4v2 ruudussa' } });

    await record(8);
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(FakeRecorder.instances[0].mimeType).toBe('audio/webm;codecs=opus');
    // The text is not there yet: Create waits for it.
    expect(screen.getByTestId('drill-sketch-send')).toBeDisabled();
    await waitFor(() => expect(screen.getByTestId('sketch-dictate-elapsed')).toHaveTextContent('Recording 8 s / 120 s'));
    expect(screen.getByTestId('sketch-dictate-level')).toBeInTheDocument();

    await stop();
    expect(screen.getByTestId('sketch-dictate-transcribing')).toHaveTextContent('Transcribing…');
    // The mic is let go as soon as the take ends.
    expect(tracks[0].stop).toHaveBeenCalled();

    const [url, init] = fetchMock.mock.calls[0] as [string, RequestInit];
    expect(url).toBe('https://api.openai.com/v1/audio/transcriptions');
    const form = init.body as FormData;
    expect(form.get('model')).toBe('gpt-4o-mini-transcribe');
    expect(form.get('language')).toBe('fi');
    const prompt = String(form.get('prompt'));
    // A sentence of context in the audio's language, not a bare word list (the list was echoed back).
    expect(prompt.startsWith('Valmentaja kuvailee jalkapalloharjoitetta.')).toBe(true);
    for (const term of ['rondo', 'kartio', 'jalkapohja', 'laitur', 'seinäsyöt', 'töts', 'maalivah']) expect(prompt).toContain(term);
    // A drill has no players: no roster, no names go with the audio.
    expect(prompt).not.toContain('Pelaajat');
    expect((form.get('file') as File).type).toBe('audio/webm;codecs=opus');

    await act(async () => {
      release(transcribed('  hyökkääjät pelaavat seinäsyötöllä pikkumaaleihin  '));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-idea')).toHaveValue('4v2 ruudussa\nhyökkääjät pelaavat seinäsyötöllä pikkumaaleihin'));
    expect(screen.getByTestId('sketch-dictate-done')).toHaveTextContent('Check the text and press Create with AI.');
    expect(screen.getByTestId('drill-sketch-send')).toBeEnabled();
    // Only the transcription went out; the drill is not asked for.
    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('drill-editor')).not.toBeInTheDocument();
    expect(getAiUsage().transcriptions).toBe(1);
    expect(getAiUsage().sketches).toBe(0);
    // Audio is kept in memory only: never written to the device's clip store.
    const clipStore = jest.requireMock('@/utils/audioClipStore') as { saveClip: jest.Mock };
    expect(clipStore.saveClip).not.toHaveBeenCalled();
  });

  it('Cancel while recording throws the take away: nothing is sent, the text is untouched', async () => {
    connect();
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await record(5);
    await act(async () => {
      fireEvent.click(screen.getByTestId('sketch-dictate-cancel'));
    });
    expect(screen.queryByTestId('sketch-dictate-recording')).not.toBeInTheDocument();
    expect(tracks[0].stop).toHaveBeenCalled();
    expect(fetchMock).not.toHaveBeenCalled();
    expect(screen.getByTestId('sketch-idea')).toHaveValue('rondo');
    expect(screen.getByTestId('sketch-dictate')).toBeEnabled();
  });

  it('Cancel while transcribing aborts the request and leaves the text as it was', async () => {
    connect();
    let signal: AbortSignal | undefined;
    fetchMock.mockImplementation((_url: string, init: RequestInit) => {
      signal = init.signal ?? undefined;
      return new Promise((_resolve, reject) => {
        init.signal?.addEventListener('abort', () => reject(Object.assign(new Error('aborted'), { name: 'AbortError' })));
      });
    });
    openSketch();
    await record(4);
    await stop();
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    await act(async () => {
      fireEvent.click(screen.getByTestId('sketch-dictate-transcribe-cancel'));
    });
    expect(signal?.aborted).toBe(true);
    expect(screen.queryByTestId('sketch-dictate-transcribing')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sketch-dictate-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('sketch-idea')).toHaveValue('');
  });

  it.each([
    ['unauthorized', () => fetchMock.mockResolvedValue({ ok: false, status: 401 }), 'rejected your key'],
    ['rateLimited', () => fetchMock.mockResolvedValue({ ok: false, status: 429 }), 'rate-limiting'],
    ['network', () => fetchMock.mockRejectedValue(new Error('offline')), 'Could not reach the provider'],
    ['timeout', () => fetchMock.mockRejectedValue(Object.assign(new Error('t'), { name: 'TimeoutError' })), 'within 60 seconds'],
    ['rejected', () => fetchMock.mockResolvedValue({ ok: false, status: 400 }), 'could not transcribe that'],
    ['empty', () => fetchMock.mockResolvedValue(transcribed('   ')), 'did not come through clearly'],
  ])('a %s failure gets a short, sanitized message and the idea is untouched', async (failure, arrange, text) => {
    connect();
    arrange();
    openSketch();
    await record(3);
    await stop();
    await waitFor(() => expect(screen.getByTestId('sketch-dictate-error')).toHaveAttribute('data-failure', failure));
    expect(screen.getByTestId('sketch-dictate-error')).toHaveTextContent(text);
    expect(screen.getByTestId('sketch-dictate-error').textContent).not.toMatch(/sk-|Bearer|status|TimeoutError/);
    expect(screen.getByTestId('sketch-idea')).toHaveValue('');
    // The mic is offered again.
    expect(screen.getByTestId('sketch-dictate')).toBeEnabled();
  });

  it('a denied or missing microphone says so without sending anything', async () => {
    connect();
    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('no'), { name: 'NotAllowedError' }));
    openSketch();
    await act(async () => {
      fireEvent.click(screen.getByTestId('sketch-dictate'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-dictate-error')).toHaveAttribute('data-failure', 'denied'));
    expect(screen.getByTestId('sketch-dictate-error')).toHaveTextContent('Microphone access was denied');

    getUserMedia.mockRejectedValueOnce(Object.assign(new Error('none'), { name: 'NotFoundError' }));
    await act(async () => {
      fireEvent.click(screen.getByTestId('sketch-dictate'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-dictate-error')).toHaveAttribute('data-failure', 'noMicrophone'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([0, 0.5, 0.99])('a %s s take (under a second) is not sent, at no cost', async (seconds) => {
    connect();
    openSketch();
    await record(seconds);
    await stop();
    await waitFor(() => expect(screen.getByTestId('sketch-dictate-error')).toHaveAttribute('data-failure', 'tooShort'));
    expect(screen.getByTestId('sketch-dictate-error')).toHaveTextContent('under a second, so nothing was sent');
    expect(fetchMock).not.toHaveBeenCalled();
    expect(getAiUsage().transcriptions).toBe(0);
  });

  /**
   * The owner's bug (2026-12-10): the provider answered with the hint itself.
   * That reply is dropped - never appended - and the coach is asked to retry.
   * @edge-case
   */
  it('a reply that only repeats the hint is never appended to the idea', async () => {
    connect();
    fetchMock.mockImplementation(async (_url: string, init: RequestInit) =>
      transcribed(String((init.body as FormData).get('prompt'))),
    );
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await record(4);
    await stop();
    await waitFor(() => expect(screen.getByTestId('sketch-dictate-error')).toHaveAttribute('data-failure', 'empty'));
    expect(screen.getByTestId('sketch-dictate-error')).toHaveTextContent(
      'The speech did not come through clearly. Try again closer to the phone.',
    );
    expect(screen.getByTestId('sketch-idea')).toHaveValue('rondo');
    // The provider answered, so it was billed.
    expect(getAiUsage().transcriptions).toBe(1);
  });

  describe('with a level meter', () => {
    let sample: number;
    let getData: jest.Mock;

    beforeEach(() => {
      sample = 128;
      getData = jest.fn((data: Uint8Array) => data.fill(sample));
      class FakeAudioContext {
        state = 'running';
        resume = jest.fn().mockResolvedValue(undefined);
        close = jest.fn().mockResolvedValue(undefined);
        createAnalyser = () => ({ fftSize: 0, getByteTimeDomainData: getData });
        createMediaStreamSource = () => ({ connect: jest.fn() });
      }
      (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
    });
    afterEach(() => {
      delete (window as unknown as { AudioContext?: unknown }).AudioContext;
    });

    /** @edge-case a take the mic heard only room noise in is not sent (no cost, no echo). */
    it('a silent take is not sent', async () => {
      sample = 129; // ~0.008 RMS: a live but quiet mic
      connect();
      openSketch();
      await record(5);
      await waitFor(() => expect(getData).toHaveBeenCalled());
      await stop();
      await waitFor(() => expect(screen.getByTestId('sketch-dictate-error')).toHaveAttribute('data-failure', 'silent'));
      expect(screen.getByTestId('sketch-dictate-error')).toHaveTextContent('heard no speech, so nothing was sent');
      expect(fetchMock).not.toHaveBeenCalled();
    });

    it('a take with speech is sent', async () => {
      sample = 150; // ~0.17 RMS: talking
      fetchMock.mockResolvedValue(transcribed('rondo neljä vastaan kaksi'));
      connect();
      openSketch();
      await record(5);
      await waitFor(() => expect(getData).toHaveBeenCalled());
      await stop();
      await waitFor(() => expect(screen.getByTestId('sketch-idea')).toHaveValue('rondo neljä vastaan kaksi'));
      expect(fetchMock).toHaveBeenCalledTimes(1);
    });

    it('a meter that only ever reads digital zero is treated as unmeasured, and the take is sent', async () => {
      sample = 128;
      fetchMock.mockResolvedValue(transcribed('rondo'));
      connect();
      openSketch();
      await record(5);
      await waitFor(() => expect(getData).toHaveBeenCalled());
      await stop();
      await waitFor(() => expect(screen.getByTestId('sketch-idea')).toHaveValue('rondo'));
    });
  });

  it('no key on this device: says to connect, nothing is sent', async () => {
    connect();
    openSketch();
    await record(3);
    localStorage.removeItem('matchops_ai_key');
    resetAiProviderStateForTests();
    await stop();
    await waitFor(() => expect(screen.getByTestId('sketch-dictate-error')).toHaveAttribute('data-failure', 'noKey'));
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('the mic waits while the drill is being created', async () => {
    connect();
    fetchMock.mockImplementation(() => new Promise(() => undefined));
    openSketch();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('sketch-sending')).toBeInTheDocument());
    expect(screen.getByTestId('sketch-dictate')).toBeDisabled();
  });

  it('is hidden where the browser cannot record: the keyboard-mic hint instead', () => {
    delete (globalThis as unknown as { MediaRecorder?: unknown }).MediaRecorder;
    connect();
    openSketch();
    expect(screen.queryByTestId('sketch-dictate')).not.toBeInTheDocument();
    expect(screen.getByText("You can dictate with your keyboard's microphone.")).toBeInTheDocument();
  });
});

describe('Luonnostele (AI): Kuva (a cropped photo)', () => {
  const photoFile = () => new File([new Uint8Array([0xff, 0xd8, 0xff])], 'board.jpg', { type: 'image/jpeg' });
  const pickPhoto = async (file: File = photoFile()) => {
    await act(async () => {
      fireEvent.change(screen.getByTestId('sketch-photo-input-gallery'), { target: { files: [file] } });
    });
  };

  const previewDraws = jest.fn();
  beforeEach(() => {
    // The preview is a canvas (the CSP allows no data: images); jsdom has none, so a stand-in context.
    // jsdom has no canvas: only the preview gets a stand-in context (its drawImage watched); others stay without one.
    jest.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(function (this: HTMLCanvasElement) {
      return this.getAttribute('data-testid') === 'sketch-photo-preview'
        ? ({ clearRect: jest.fn(), drawImage: previewDraws } as unknown as CanvasRenderingContext2D)
        : null;
    } as unknown as typeof HTMLCanvasElement.prototype.getContext);
    mockLoadPhoto.mockImplementation(async () => workingPhoto());
    mockExportCropped.mockImplementation(() => ({ dataUrl: CROPPED, w: 1200, h: 450 }));
  });
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('switches between Draw and Photo; Photo offers the camera and the gallery with the privacy reminder', () => {
    connect();
    openSketch();
    expect(screen.getByTestId('sketch-mode-draw')).toHaveAttribute('aria-pressed', 'true');
    // Owner 2026-12-10: the app's own segmented control (the raised track, the chosen segment lifted, text centred).
    expect(screen.getByTestId('sketch-mode').className).toContain('s1-raised');
    expect(screen.getByTestId('sketch-mode-draw').className).toContain('s1-seg-on');
    expect(screen.getByTestId('sketch-mode-photo').className).not.toContain('s1-seg-on');
    expect(screen.getByTestId('sketch-mode-photo').className).toContain('text-center');
    expect(screen.getByTestId('sketch-open')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('sketch-mode-photo'));
    expect(screen.getByTestId('sketch-mode-photo').className).toContain('s1-seg-on');
    expect(screen.getByTestId('sketch-mode-photo')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('sketch-open')).not.toBeInTheDocument();
    expect(screen.getByTestId('sketch-photo-input-camera')).toHaveAttribute('capture', 'environment');
    expect(screen.getByTestId('sketch-photo-input-camera')).toHaveAttribute('accept', expect.stringContaining('image/*'));
    expect(screen.getByTestId('sketch-photo-input-gallery')).not.toHaveAttribute('capture');
    expect(screen.getByTestId('sketch-photo-privacy')).toHaveTextContent('Crop out names and faces – only the cropped area is sent.');
    expect(screen.getByTestId('sketch-privacy')).toHaveTextContent('Only the cropped picture');
    // Text alone is not enough in photo mode: a photo is the input.
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
    expect(screen.getByTestId('drill-sketch-send')).toBeDisabled();
    fireEvent.click(screen.getByTestId('sketch-mode-draw'));
    expect(screen.getByTestId('sketch-open')).toBeInTheDocument();
  });

  it('crops by dragging a corner, turns 90° and resets to the whole picture', async () => {
    connect();
    openSketch();
    fireEvent.click(screen.getByTestId('sketch-mode-photo'));
    await pickPhoto();
    expect(screen.getByTestId('sketch-photo-preview').tagName).toBe('CANVAS');
    expect(previewDraws).toHaveBeenCalledWith({ marker: 'working' }, 0, 0, 1200, 900);
    expect(screen.getByTestId('sketch-photo-crop')).toHaveAttribute('data-crop', '0.000,0.000,1.000,1.000');
    const frame = screen.getByTestId('sketch-photo-crop').parentElement as HTMLElement;
    frame.getBoundingClientRect = () => ({ left: 0, top: 0, width: 400, height: 300, right: 400, bottom: 300, x: 0, y: 0, toJSON: () => ({}) });
    const handle = screen.getByTestId('sketch-photo-handle-nw');
    fireEvent.pointerDown(handle, { clientX: 0, clientY: 0, pointerId: 3 });
    fireEvent.pointerMove(handle, { clientX: 100, clientY: 150, pointerId: 3 });
    fireEvent.pointerUp(handle, { clientX: 100, clientY: 150, pointerId: 3 });
    expect(screen.getByTestId('sketch-photo-crop')).toHaveAttribute('data-crop', '0.250,0.500,0.750,0.500');
    fireEvent.click(screen.getByTestId('sketch-photo-rotate'));
    // The same area stays selected after the turn.
    expect(screen.getByTestId('sketch-photo-crop')).toHaveAttribute('data-crop', '0.000,0.250,0.500,0.750');
    fireEvent.click(screen.getByTestId('sketch-photo-full'));
    expect(screen.getByTestId('sketch-photo-crop')).toHaveAttribute('data-crop', '0.000,0.000,1.000,1.000');
  });

  /** @critical only the cropped picture goes - one image, high detail, no strokes - and the draft opens unsaved with the note. */
  it('sends only the cropped image and opens the draft with the AI note', async () => {
    connect();
    fetchMock.mockResolvedValue({
      ok: true,
      status: 200,
      json: async () => ({
        choices: [{ message: { content: JSON.stringify({ ...answer, note: 'Kuvassa on myös toinen harjoite.' }) }, finish_reason: 'stop' }],
        usage: { prompt_tokens: 3000, completion_tokens: 3000 },
      }),
    });
    openSketch();
    drawStroke(); // a stroke drawn first must not travel with the photo
    fireEvent.click(screen.getByTestId('sketch-mode-photo'));
    await pickPhoto();
    expect(screen.getByTestId('drill-sketch-send')).toBeEnabled();
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    await waitFor(() => expect(screen.getByTestId('drill-editor')).toBeInTheDocument());

    const body = JSON.parse(String((fetchMock.mock.calls[0][1] as RequestInit).body)) as {
      messages: { role: string; content: string | { type: string; text?: string; image_url?: { url: string; detail: string } }[] }[];
    };
    const user = body.messages.find((m) => m.role === 'user')!.content as { type: string; text?: string; image_url?: { url: string; detail: string } }[];
    const images = user.filter((p) => p.type === 'image_url');
    expect(images).toHaveLength(1);
    expect(images[0].image_url).toEqual({ url: CROPPED, detail: 'high' });
    expect(String((fetchMock.mock.calls[0][1] as RequestInit).body)).not.toContain(PNG);
    const data = JSON.parse(user[0].text!);
    expect(data.source).toBe('photo');
    expect(data.strokes).toBeUndefined();
    expect(mockExportCropped).toHaveBeenCalledWith(expect.objectContaining({ width: 1200 }), { x: 0, y: 0, w: 1, h: 1 });

    expect(screen.getByTestId('drill-ai-draft-note')).toHaveTextContent('Made by AI from your photo.');
    expect(screen.getByTestId('drill-ai-note')).toHaveTextContent('AI: Kuvassa on myös toinen harjoite.');
    expect(screen.queryByTestId('drill-ai-overlay-toggle')).not.toBeInTheDocument();
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('says why a picture cannot be used: not a picture, HEIC the browser cannot open, decode failure', async () => {
    connect();
    openSketch();
    fireEvent.click(screen.getByTestId('sketch-mode-photo'));
    const { PhotoError } = jest.requireActual<typeof import('../photoImage')>('../photoImage');

    mockLoadPhoto.mockRejectedValueOnce(new PhotoError('unsupported'));
    await pickPhoto(new File(['x'], 'notes.pdf', { type: 'application/pdf' }));
    expect(screen.getByTestId('sketch-photo-error')).toHaveAttribute('data-failure', 'unsupported');

    mockLoadPhoto.mockRejectedValueOnce(new PhotoError('heic'));
    await pickPhoto(new File(['x'], 'IMG_1.HEIC', { type: 'image/heic' }));
    expect(screen.getByTestId('sketch-photo-error')).toHaveTextContent('cannot open HEIC');

    mockLoadPhoto.mockRejectedValueOnce(new Error('boom'));
    await pickPhoto();
    expect(screen.getByTestId('sketch-photo-error')).toHaveAttribute('data-failure', 'decode');
    expect(screen.getByTestId('drill-sketch-send')).toBeDisabled();
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('a crop that cannot be made small enough is not sent', async () => {
    connect();
    openSketch();
    fireEvent.click(screen.getByTestId('sketch-mode-photo'));
    await pickPhoto();
    const { PhotoError } = jest.requireActual<typeof import('../photoImage')>('../photoImage');
    mockExportCropped.mockImplementationOnce(() => {
      throw new PhotoError('tooLarge');
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('drill-sketch-send'));
    });
    expect(screen.getByTestId('sketch-error')).toHaveAttribute('data-failure', 'photoTooLarge');
    expect(screen.getByTestId('sketch-error')).toHaveTextContent('too large');
    expect(fetchMock).not.toHaveBeenCalled();
  });
});
