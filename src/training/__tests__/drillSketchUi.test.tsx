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
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

const mockShowToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockShowToast }) }));

/** jsdom has no canvas: the sketch's picture is tested on its own (sketchImage.test.ts). */
const PNG = 'data:image/png;base64,iVBORw0KGgo=';
jest.mock('../sketchImage', () => ({ renderSketchImage: () => PNG }));

const mockSave = jest.fn();
jest.mock('../useDrills', () => {
  const ReactActual = jest.requireActual<typeof import('react')>('react');
  return {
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

/** A pen stroke across the sketch board (340 x 250 px). */
const drawStroke = () => {
  const el = screen.getByTestId('sketch-surface');
  el.getBoundingClientRect = () => ({ left: 0, top: 0, width: 340, height: 250, right: 340, bottom: 250, x: 0, y: 0, toJSON: () => ({}) });
  fireEvent.pointerDown(el, { clientX: 40, clientY: 40, pointerId: 1 });
  for (const x of [80, 120, 160, 200]) fireEvent.pointerMove(el, { clientX: x, clientY: 40 + x / 4, pointerId: 1 });
  fireEvent.pointerUp(el, { clientX: 240, clientY: 100, pointerId: 1 });
};

const openSketch = () => {
  render(<DrillLibrary isOpen onClose={jest.fn()} />);
  fireEvent.click(screen.getByTestId('drill-sketch-open-first'));
  expect(screen.getByTestId('drill-sketch')).toBeInTheDocument();
};

describe('Luonnostele (AI): the gate', () => {
  /** @critical hidden unless labs + consent + key: no AI entry point otherwise. */
  it('is hidden without labs, consent or a key; shown with all three', () => {
    const { unmount } = render(<DrillLibrary isOpen onClose={jest.fn()} />);
    expect(screen.queryByTestId('drill-sketch-open-first')).not.toBeInTheDocument();
    unmount();

    // A key and consent, but labs off.
    acceptAiConsent();
    setAiProviderKey('sk-proj-uitestkey9876');
    const second = render(<DrillLibrary isOpen onClose={jest.fn()} />);
    expect(screen.queryByTestId('drill-sketch-open-first')).not.toBeInTheDocument();
    second.unmount();

    // Labs on, but no key.
    localStorage.clear();
    resetAiProviderStateForTests();
    setLabsEnabled(true);
    acceptAiConsent();
    const third = render(<DrillLibrary isOpen onClose={jest.fn()} />);
    expect(screen.queryByTestId('drill-sketch-open-first')).not.toBeInTheDocument();
    third.unmount();

    setAiProviderKey('sk-proj-uitestkey9876');
    render(<DrillLibrary isOpen onClose={jest.fn()} />);
    expect(screen.getByTestId('drill-sketch-open-first')).toBeInTheDocument();
  });
});

describe('Luonnostele (AI): the sketch screen', () => {
  it('draws with the pen, names the model and the cost; Create needs a stroke or text', () => {
    connect();
    openSketch();
    expect(screen.getByTestId('drill-sketch-send')).toBeDisabled();
    drawStroke();
    expect(screen.getAllByTestId('diagram-drawing')).toHaveLength(1);
    expect(screen.getByTestId('drill-sketch-send')).toBeEnabled();
    expect(screen.getByTestId('sketch-model')).toHaveTextContent(`Model: ${DRILL_SKETCH_MODEL}`);
    expect(screen.getByTestId('sketch-model')).toHaveTextContent(/about \$0\.\d\d on your account/);
    fireEvent.click(screen.getByTestId('sketch-undo'));
    expect(screen.queryByTestId('diagram-drawing')).not.toBeInTheDocument();
    fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: '3v1 rondo' } });
    expect(screen.getByTestId('drill-sketch-send')).toBeEnabled();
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
    expect(screen.getAllByTestId('diagram-player')).toHaveLength(2);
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

  it('counts the seconds while the AI draws, with Cancel next to them', async () => {
    jest.useFakeTimers();
    try {
      connect();
      fetchMock.mockImplementation(() => new Promise(() => {}));
      openSketch();
      fireEvent.change(screen.getByTestId('sketch-idea'), { target: { value: 'rondo' } });
      await act(async () => {
        fireEvent.click(screen.getByTestId('drill-sketch-send'));
      });
      expect(screen.getByTestId('sketch-elapsed')).toHaveTextContent('0 s (can take up to 180 s)');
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
