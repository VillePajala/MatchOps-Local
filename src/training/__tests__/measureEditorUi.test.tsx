import React from 'react';
import { act, fireEvent, render, screen, within } from '@testing-library/react';
import type { TFunction } from 'i18next';
import MeasureEditor from '../MeasureEditor';
import { ActiveTimeCard } from '../ActiveTimeViews';
import { normalizeActiveTimeRecord, type ActiveTimeRecord } from '../activeTime';

const mockT = ((key: string, fallback?: string | Record<string, unknown>, options?: Record<string, unknown>) => {
  const text = typeof fallback === 'string' ? fallback : key;
  const vars = typeof fallback === 'object' ? fallback : options;
  if (!vars) return text;
  return text.replace(/\{\{(\w+)\}\}/g, (_m: string, name: string) => String(vars[name] ?? ''));
}) as unknown as TFunction;
jest.mock('react-i18next', () => ({ useTranslation: () => ({ t: mockT, i18n: { language: 'en' } }) }));
const mockToast = jest.fn();
jest.mock('@/contexts/ToastProvider', () => ({ useToast: () => ({ showToast: mockToast }) }));
import { __resetModalHardwareBackForTests } from '@/hooks/useModalHardwareBack';

const at = (h: number, m: number, s = 0) => new Date(2026, 11, 17, h, m, s).getTime();

/** The owner's example: the 2nd change pause in "Rastit" 18.29.30-18.33.40 (77 %). */
const RUN: ActiveTimeRecord = normalizeActiveTimeRecord({
  id: 'active_run',
  source: 'run',
  startedAt: at(18, 0),
  endedAt: at(18, 58),
  ageGroup: 'U10',
  pauses: [
    { from: at(18, 4, 10), to: at(18, 5, 50), kind: 'coach' },
    { from: at(18, 10), to: at(18, 12, 20), kind: 'rastiStart' },
    { from: at(18, 20, 20), to: at(18, 21, 30), kind: 'rastiChange' },
    { from: at(18, 29, 30), to: at(18, 33, 40), kind: 'rastiChange' },
    { from: at(18, 41, 40), to: at(18, 44, 40), kind: 'break' },
    { from: at(18, 52), to: at(18, 53), kind: 'coach' },
  ],
  blocks: [
    { blockIndex: 0, at: at(18, 0), name: 'Kuljetus', kind: 'drill' },
    { blockIndex: 1, at: at(18, 10), name: 'Rastit', kind: 'rasti', section: 's1' },
    { blockIndex: 2, at: at(18, 20, 20), name: 'Rastit', kind: 'rasti', section: 's1' },
    { blockIndex: 3, at: at(18, 29, 30), name: 'Rastit', kind: 'rasti', section: 's1' },
    { blockIndex: 4, at: at(18, 41, 40), name: 'Juomatauko', kind: 'break' },
    { blockIndex: 5, at: at(18, 44, 40), name: 'Päätyaluepeli', kind: 'drill' },
  ],
  createdAt: '2026-12-17T16:58:00.000Z',
  updatedAt: '2026-12-17T16:58:00.000Z',
})!;

let historySpies: jest.SpyInstance[] = [];
beforeEach(() => {
  jest.clearAllMocks();
  __resetModalHardwareBackForTests();
  historySpies = [
    jest.spyOn(window.history, 'pushState').mockImplementation(() => {}),
    jest.spyOn(window.history, 'back').mockImplementation(() => {}),
    jest.spyOn(window.history, 'go').mockImplementation(() => {}),
  ];
});
afterEach(() => historySpies.forEach((x) => x.mockRestore()));

const pauseBody = (name: RegExp) => screen.getAllByTestId('seam-pause').find((b) => name.test(b.getAttribute('aria-label') ?? ''))!;

describe('Muokkaa mittausta (seam editor, owner 2026-12-18 / 12-19)', () => {
  /**
   * The owner's use case: select the change pause, − five times: "Tauko 4:10 → 1:40", "Muutos: −2:30", 81 %; Tallenna
   * saves one record whose original is the raw measurement.
   * @critical
   */
  it('shortens the forgotten change pause by amounts of time and saves the edit with its original', async () => {
    const onSave = jest.fn(async () => true);
    const onClose = jest.fn();
    render(<MeasureEditor record={RUN} onSave={onSave} onClose={onClose} />);
    expect(screen.getByTestId('editor-pct')).toHaveTextContent('77 %');
    expect(screen.getByTestId('editor-save')).toBeDisabled();
    await act(async () => {
      fireEvent.click(pauseBody(/Rastit, 18\.29\.30/));
    });
    expect(screen.getByTestId('seam-title')).toHaveTextContent('Break · Rastit');
    expect(screen.getByTestId('seam-pick-to')).toHaveAttribute('aria-pressed', 'true');
    for (let i = 0; i < 5; i += 1) {
      await act(async () => {
        fireEvent.click(screen.getByTestId('seam-minus'));
      });
    }
    expect(screen.getByTestId('seam-length-line')).toHaveTextContent('Break 4:10 → 1:40');
    expect(screen.getByTestId('seam-change')).toHaveTextContent('Change: −2:30');
    expect(screen.getByTestId('seam-clock')).toHaveTextContent('Break ended at 18.31.10');
    expect(screen.getByTestId('editor-pct')).toHaveTextContent('81 %');
    expect(screen.getByTestId('editor-was')).toHaveTextContent('was 77 %');
    await act(async () => {
      fireEvent.click(screen.getByTestId('editor-save'));
    });
    expect(onSave).toHaveBeenCalledTimes(1);
    const saved = (onSave.mock.calls[0] as unknown as [ActiveTimeRecord])[0];
    expect(saved.pauses[3]).toMatchObject({ from: at(18, 29, 30), to: at(18, 31, 10) });
    expect(saved.original?.pauses).toEqual(RUN.pauses);
    expect(onClose).toHaveBeenCalled();
  });

  it('types a length: the selected seam moves to give it', async () => {
    render(<MeasureEditor record={RUN} onSave={jest.fn(async () => true)} onClose={jest.fn()} />);
    await act(async () => {
      fireEvent.click(pauseBody(/Rastit, 18\.29\.30/));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-length'));
    });
    const input = screen.getByTestId('seam-length-input');
    fireEvent.change(input, { target: { value: '1:30' } });
    await act(async () => {
      fireEvent.keyDown(input, { key: 'Enter' });
    });
    expect(screen.getByTestId('seam-length-line')).toHaveTextContent('4:10 → 1:30');
    expect(screen.getByTestId('editor-pct')).toHaveTextContent('82 %');
    // An unreadable length says how to write it.
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-length'));
    });
    fireEvent.change(screen.getByTestId('seam-length-input'), { target: { value: 'x' } });
    await act(async () => {
      fireEvent.keyDown(screen.getByTestId('seam-length-input'), { key: 'Enter' });
    });
    expect(screen.getByTestId('seam-hint')).toHaveTextContent('m:ss');
  });

  it('locks the planned break and shows the run end as locked', () => {
    render(<MeasureEditor record={RUN} onSave={jest.fn(async () => true)} onClose={jest.fn()} />);
    expect(pauseBody(/Juomatauko/)).toBeDisabled();
    expect(screen.queryByTestId('seam-end')).toBeNull();
    // Five editable pauses, two seams each.
    expect(screen.getAllByTestId('seam-from')).toHaveLength(5);
    expect(screen.getAllByTestId('seam-to')).toHaveLength(5);
  });

  /** @critical Peruuta with changes asks "Hylätäänkö muutokset?"; without changes it closes at once */
  it('asks before dropping changes', async () => {
    const onClose = jest.fn();
    render(<MeasureEditor record={RUN} onSave={jest.fn(async () => true)} onClose={onClose} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('editor-cancel'));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
    onClose.mockClear();
    await act(async () => {
      fireEvent.click(pauseBody(/Rastit, 18\.29\.30/));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-minus'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('editor-cancel'));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByText('Discard the changes?')).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByText('Discard'));
    });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the editor open and says so when the save fails', async () => {
    const onClose = jest.fn();
    render(<MeasureEditor record={RUN} onSave={jest.fn(async () => false)} onClose={onClose} />);
    await act(async () => {
      fireEvent.click(pauseBody(/Rastit, 18\.29\.30/));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-minus'));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('editor-save'));
    });
    expect(onClose).not.toHaveBeenCalled();
    expect(mockToast).toHaveBeenCalledWith('Could not save the measurement. Try again.', 'error');
  });

  /** @edge-case verifier B2: a typed time below the pause's start clamps with the limits; it never deletes */
  it('a typed time or length out of range clamps with a hint and never removes the pause', async () => {
    render(<MeasureEditor record={RUN} onSave={jest.fn(async () => true)} onClose={jest.fn()} />);
    await act(async () => {
      fireEvent.click(pauseBody(/Rastit, 18\.29\.30/));
    });
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-time'));
    });
    fireEvent.change(screen.getByTestId('seam-input'), { target: { value: '17.00' } });
    await act(async () => {
      fireEvent.keyDown(screen.getByTestId('seam-input'), { key: 'Enter' });
    });
    expect(screen.queryByTestId('seam-removed')).toBeNull();
    expect(screen.getByTestId('seam-clock')).toHaveTextContent('Break ended at 18.29.31');
    expect(screen.getByTestId('seam-hint')).toHaveTextContent('The time can be 18.29.31–18.41.40');
    // A length: the hint speaks in lengths.
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-length'));
    });
    fireEvent.change(screen.getByTestId('seam-length-input'), { target: { value: '20' } });
    await act(async () => {
      fireEvent.keyDown(screen.getByTestId('seam-length-input'), { key: 'Enter' });
    });
    expect(screen.getByTestId('seam-hint')).toHaveTextContent('The break can be 0:01–12:10 long');
    expect(screen.getByTestId('seam-length-line')).toHaveTextContent('4:10 → 12:10');
    // "1.40" is m.ss (B3).
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-length'));
    });
    fireEvent.change(screen.getByTestId('seam-length-input'), { target: { value: '1.40' } });
    await act(async () => {
      fireEvent.keyDown(screen.getByTestId('seam-length-input'), { key: 'Enter' });
    });
    expect(screen.getByTestId('seam-length-line')).toHaveTextContent('4:10 → 1:40');
    expect(screen.queryByTestId('seam-hint')).toBeNull();
  });

  it('says why the end of a clock stopped during a break cannot move earlier', async () => {
    const at2 = (h: number, m: number, s = 0) => new Date(2026, 11, 16, h, m, s).getTime();
    const clock = normalizeActiveTimeRecord({
      id: 'active_clock',
      source: 'clock',
      plannedMinutes: 60,
      startedAt: at2(18, 0),
      endedAt: at2(19, 5),
      pauses: [{ from: at2(18, 20), to: at2(18, 22), kind: 'coach' }, { from: at2(18, 58), to: at2(19, 5), kind: 'coach' }],
      createdAt: '2026-12-16T17:05:00.000Z',
      updatedAt: '2026-12-16T17:05:00.000Z',
    })!;
    render(<MeasureEditor record={clock} onSave={jest.fn(async () => true)} onClose={jest.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-end'));
    });
    expect(screen.getByTestId('seam-minus')).toBeDisabled();
    expect(screen.getByTestId('seam-hint')).toHaveTextContent('The clock was stopped during a break. Shorten the last break first.');
  });

  it('removes a pause shrunk to 0 and Palauta brings it back', async () => {
    render(<MeasureEditor record={RUN} onSave={jest.fn(async () => true)} onClose={jest.fn()} />);
    await act(async () => {
      fireEvent.click(pauseBody(/Rastit, 18\.20\.20/));
    });
    for (let i = 0; i < 3; i += 1) {
      await act(async () => {
        fireEvent.click(screen.getByTestId('seam-minus'));
      });
    }
    expect(screen.getByTestId('seam-removed')).toHaveTextContent('Break removed');
    expect(screen.getAllByTestId('seam-removed-pause')).toHaveLength(1);
    await act(async () => {
      fireEvent.click(screen.getByTestId('seam-restore'));
    });
    expect(screen.queryByTestId('seam-removed-pause')).toBeNull();
    expect(screen.getByTestId('editor-pct')).toHaveTextContent('77 %');
  });
});

describe('the Aktiivinen aika card of an edited measurement', () => {
  it('shows "edited", the original %, the trend star with its legend, and the button', () => {
    const edited: ActiveTimeRecord = {
      ...RUN,
      pauses: RUN.pauses.map((p, i) => (i === 3 ? { ...p, to: at(18, 31) } : p)),
      original: { startedAt: RUN.startedAt, endedAt: RUN.endedAt, pauses: RUN.pauses },
      measureEditedAt: '2026-12-18T10:00:00.000Z',
    };
    const older = { ...RUN, id: 'older', startedAt: at(18, 0) - 7 * 86_400_000, endedAt: at(18, 58) - 7 * 86_400_000, pauses: [], blocks: undefined };
    const onEdit = jest.fn();
    render(<ActiveTimeCard t={mockT} record={edited} history={[older, edited]} onEdit={onEdit} />);
    expect(screen.getByTestId('active-card-pct')).toHaveTextContent('82 %');
    expect(screen.getByTestId('active-edited')).toHaveTextContent('edited');
    expect(screen.getByTestId('active-original')).toHaveTextContent('Original measurement 77 %');
    expect(within(screen.getByTestId('active-trend')).getByTestId('active-trend-edited')).toHaveTextContent('82*');
    expect(screen.getByTestId('active-trend-legend')).toHaveTextContent('* edited measurement');
    fireEvent.click(screen.getByTestId('active-edit'));
    expect(onEdit).toHaveBeenCalled();
  });

  it('shows none of it for an unedited measurement, and no button without onEdit', () => {
    render(<ActiveTimeCard t={mockT} record={RUN} />);
    expect(screen.queryByTestId('active-edited')).toBeNull();
    expect(screen.queryByTestId('active-original')).toBeNull();
    expect(screen.queryByTestId('active-edit')).toBeNull();
  });
});

/** Owner's final review 2026-12-30: the timeline shrank at the first change (306 -> 179 px on a 360 phone). */
describe('MeasureEditor timeline length', () => {
  it('keeps its length and its marks when a seam is selected and the reset link appears', async () => {
    jest.spyOn(window, 'getComputedStyle').mockImplementation((el) => (
      { overflowY: el.firstElementChild?.querySelector('[data-testid="seam-timeline"]') ? 'auto' : 'visible' } as CSSStyleDeclaration
    ));
    // The scroll body shrinks when the bar below grows (a selected seam).
    const body = jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockImplementation(() => (screen.queryByTestId('seam-controls') ? 520 : 600));
    const observers: (() => void)[] = [];
    const original = global.ResizeObserver;
    global.ResizeObserver = class {
      constructor(cb: () => void) { observers.push(cb); }
      observe() {}
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    // Everything in the body but the timeline: the reset link adds 56 px.
    const height = jest.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(function (this: HTMLElement) {
      if (this.dataset.testid === 'seam-timeline') return 0;
      return screen.queryByTestId('editor-reset') ? 100 : 44;
    });
    try {
      render(<MeasureEditor record={RUN} onSave={jest.fn(async () => true)} onClose={jest.fn()} />);
      const resized = async () => act(async () => observers.forEach((cb) => cb()));
      await resized();
      const line = screen.getByTestId('seam-timeline');
      const length = line.style.height;
      expect(length).toBe('556px');
      await act(async () => { fireEvent.click(document.querySelectorAll('[data-seam]')[1]); });
      await resized();
      expect(line.style.height).toBe(length);
      await act(async () => { fireEvent.click(screen.getByTestId('seam-plus')); });
      expect(screen.getByTestId('editor-reset')).toBeInTheDocument();
      await resized();
      expect(line.style.height).toBe(length);
    } finally {
      global.ResizeObserver = original;
      body.mockRestore();
      height.mockRestore();
      jest.restoreAllMocks();
    }
  });
});
