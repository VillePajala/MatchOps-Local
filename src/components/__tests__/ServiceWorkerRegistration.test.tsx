import { render, screen, act, fireEvent } from '@testing-library/react';
import ServiceWorkerRegistration, {
  SEEN_RELEASE_KEY,
  PENDING_CHECK_MS,
  CONTROLLER_CHANGE_TIMEOUT_MS,
  MAX_POLL_ATTEMPTS,
  SLOW_RETRY_MS,
  UPDATE_CHECK_TIMEOUT_MS,
  CHECK_RETRY_DELAYS_MS,
  dialogOpen,
  updateBlockers,
} from '../ServiceWorkerRegistration';
import { setHomeShowing } from '../setupWizardActive';
import { setMatchLive } from '@/utils/matchTimerSignal';
import { setRecordingSessionActive } from '@/utils/recordingSessionSignal';
import logger from '@/utils/logger';
import { navigateToAppRoot } from '@/utils/reloadApp';
import { TREENIT_INTRO_KEY, resetTreenitIntroForTests } from '@/training/treenitIntro';

jest.mock('@/utils/reloadApp', () => ({
  ...jest.requireActual('@/utils/reloadApp'),
  navigateToAppRoot: jest.fn(),
}));

jest.mock('@/utils/logger', () => ({
  log: jest.fn(),
  error: jest.fn(),
  warn: jest.fn(),
  debug: jest.fn(),
}));

jest.mock('@/i18n', () => ({
  __esModule: true,
  default: { language: 'fi', on: jest.fn(), off: jest.fn() },
}));

// The banner's own rendering is covered by UpdateBanner.test.tsx.
jest.mock('../UpdateBanner', () => {
  return function MockUpdateBanner(props: { notes?: string[]; onAcknowledge: () => void }) {
    return (
      <div data-testid="update-banner">
        {(props.notes ?? ['GENERIC']).join(' | ')}
        <button onClick={props.onAcknowledge}>Selvä</button>
      </div>
    );
  };
});

type FakeWorker = ServiceWorker & { name: string; setState: (s: ServiceWorkerState) => void };

function makeWorker(name: string, state: ServiceWorkerState = 'installed'): FakeWorker {
  const target = new EventTarget();
  const worker = {
    name,
    state,
    postMessage: jest.fn(),
    addEventListener: target.addEventListener.bind(target),
    removeEventListener: target.removeEventListener.bind(target),
    onstatechange: null as ((this: ServiceWorker, ev: Event) => unknown) | null,
    setState(next: ServiceWorkerState) {
      worker.state = next;
      target.dispatchEvent(new Event('statechange'));
      worker.onstatechange?.call(worker as unknown as ServiceWorker, new Event('statechange'));
    },
  };
  return worker as unknown as FakeWorker;
}

const flush = async () => {
  await act(async () => {
    for (let i = 0; i < 50; i++) await Promise.resolve();
  });
};

describe('ServiceWorkerRegistration', () => {
  let registration: {
    waiting: FakeWorker | null;
    installing: FakeWorker | null;
    active: FakeWorker;
    update: jest.Mock;
    onupdatefound: (() => void) | null;
  };
  let controllerChange: (() => void) | null;
  let controller: FakeWorker | null;
  const originalSeq = process.env.NEXT_PUBLIC_RELEASE_SEQ;

  const setController = (value: FakeWorker | null) => {
    controller = value;
  };

  beforeEach(() => {
    jest.clearAllMocks();
    jest.useFakeTimers();
    localStorage.clear();
    setHomeShowing(false);
    setMatchLive(false);
    process.env.NEXT_PUBLIC_RELEASE_SEQ = '10';
    controllerChange = null;

    const active = makeWorker('active', 'activated');
    controller = active;
    registration = {
      waiting: null,
      installing: null,
      active,
      update: jest.fn().mockResolvedValue(undefined),
      onupdatefound: null,
    };

    Object.defineProperty(global.navigator, 'onLine', { value: true, writable: true, configurable: true });
    Object.defineProperty(global.navigator, 'serviceWorker', {
      value: {
        register: jest.fn().mockResolvedValue(registration),
        getRegistration: jest.fn().mockResolvedValue(registration),
        get controller() {
          return controller;
        },
        addEventListener: jest.fn((type: string, fn: () => void) => {
          if (type === 'controllerchange') controllerChange = fn;
        }),
        removeEventListener: jest.fn(),
      },
      writable: true,
      configurable: true,
    });

    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({ releases: [] }),
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    // Still mounted here (cleanup runs after): the store update re-renders it.
    act(() => setHomeShowing(false));
    setMatchLive(false);
    setRecordingSessionActive(false);
    document.body.innerHTML = '';
    process.env.NEXT_PUBLIC_RELEASE_SEQ = originalSeq;
  });

  /** The worker takes over when it gets SKIP_WAITING (what sw.js does). */
  const activateOnSkipWaiting = (worker: FakeWorker) => {
    (worker.postMessage as jest.Mock).mockImplementation((msg: { type: string }) => {
      if (msg.type !== 'SKIP_WAITING') return;
      registration.waiting = null;
      registration.active = worker;
      setController(worker);
      controllerChange?.();
    });
  };

  it('registers the service worker and tells it the app booted', async () => {
    render(<ServiceWorkerRegistration />);
    await flush();
    expect(navigator.serviceWorker.register).toHaveBeenCalledWith('/sw.js', { updateViaCache: 'none' });
    expect(controller!.postMessage).toHaveBeenCalledWith({ type: 'APP_READY' });
  });

  describe('applying an update', () => {
    /**
     * The reported bug: a worker that has waited since an earlier session was
     * offered as-is, and every newer deploy then came as its own prompt. Now
     * the app checks again first and activates only the newest.
     * @critical
     */
    it('after several deploys: ONE reload, straight to the newest version', async () => {
      const stale = makeWorker('deploy-1');
      const newest = makeWorker('deploy-3', 'installing');
      activateOnSkipWaiting(newest);
      registration.waiting = stale;
      registration.update.mockImplementation(async () => {
        // The browser finds deploy 3 and starts installing it over deploy 1.
        if (registration.installing || registration.waiting === newest) return;
        registration.installing = newest;
        void Promise.resolve().then(() => {
          registration.installing = null;
          registration.waiting = newest;
          newest.setState('installed');
        });
      });

      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();

      expect(stale.postMessage).not.toHaveBeenCalled();
      expect(newest.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);

      // Every later trigger finds nothing to do: still exactly one reload.
      await act(async () => {
        jest.advanceTimersByTime(PENDING_CHECK_MS * 5);
      });
      await flush();
      act(() => setHomeShowing(false));
      act(() => setHomeShowing(true));
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
      expect(newest.postMessage).toHaveBeenCalledTimes(1);
    });

    /** @critical */
    it('never reloads while a match is open; applies once back on Home', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;

      // Match view in front (Home not showing).
      render(<ServiceWorkerRegistration />);
      await flush();
      await act(async () => {
        jest.advanceTimersByTime(PENDING_CHECK_MS * 6);
      });
      await flush();
      expect(worker.postMessage).not.toHaveBeenCalled();
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      act(() => setHomeShowing(true));
      await flush();
      expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    /** @critical */
    it('never reloads while a match is live, even with Home flagged', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;
      setMatchLive(true);
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      await act(async () => {
        jest.advanceTimersByTime(PENDING_CHECK_MS * 3);
      });
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      setMatchLive(false);
      await act(async () => {
        jest.advanceTimersByTime(PENDING_CHECK_MS);
      });
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('waits while a dialog is open on Home, applies after it closes', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      dialog.remove();
      await act(async () => {
        jest.advanceTimersByTime(PENDING_CHECK_MS);
      });
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('applies at launch on Home', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      expect(registration.update).toHaveBeenCalled();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('applies a version downloaded while the app is on Home', async () => {
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      const worker = makeWorker('new', 'installing');
      activateOnSkipWaiting(worker);
      registration.installing = worker;
      act(() => registration.onupdatefound?.());
      registration.installing = null;
      registration.waiting = worker;
      act(() => worker.setState('installed'));
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('another tab activated the new version during a match: reloads only once on Home', async () => {
      render(<ServiceWorkerRegistration />);
      await flush();
      act(() => controllerChange?.());
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      act(() => setHomeShowing(true));
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('does not reload when a first install takes control of the page', async () => {
      setController(null);
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();
      act(() => controllerChange?.());
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
    });

    /** @edge-case - a failed apply breaks nothing; it is retried later */
    it('when the new version does not take over: no reload, retried later', async () => {
      const worker = makeWorker('stuck'); // never fires controllerchange
      registration.waiting = worker;
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      expect(worker.postMessage).toHaveBeenCalledTimes(1);

      await act(async () => {
        jest.advanceTimersByTime(CONTROLLER_CHANGE_TIMEOUT_MS);
      });
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(PENDING_CHECK_MS);
      });
      await flush();
      expect(worker.postMessage).toHaveBeenCalledTimes(2);
      expect(navigateToAppRoot).not.toHaveBeenCalled();
    });
  });

  describe('what holds an update back', () => {
    const addDialog = (setup?: (el: HTMLElement) => void): HTMLElement => {
      const el = document.createElement('div');
      el.setAttribute('role', 'dialog');
      setup?.(el);
      document.body.appendChild(el);
      return el;
    };

    it('nothing on Home: no blockers', () => {
      setHomeShowing(true);
      expect(updateBlockers()).toEqual([]);
    });

    it('names each blocking term', () => {
      expect(updateBlockers()).toEqual(['not-home']);
      setHomeShowing(true);
      setMatchLive(true);
      expect(updateBlockers()).toEqual(['match-live']);
      setMatchLive(false);
      setRecordingSessionActive(true);
      expect(updateBlockers()).toEqual(['recording']);
      setRecordingSessionActive(false);
      addDialog();
      expect(updateBlockers()).toEqual(['dialog-open']);
      document.body.innerHTML = '';
      const input = document.createElement('input');
      document.body.appendChild(input);
      input.focus();
      expect(updateBlockers()).toEqual(['typing']);
    });

    it('a visible dialog, sheet or alert counts as open', () => {
      addDialog();
      expect(dialogOpen()).toBe(true);
      document.body.innerHTML = '';
      const alert = document.createElement('div');
      alert.setAttribute('role', 'alertdialog');
      document.body.appendChild(alert);
      expect(dialogOpen()).toBe(true);
      document.body.innerHTML = '';
      const sheet = document.createElement('section');
      sheet.setAttribute('aria-modal', 'true');
      document.body.appendChild(sheet);
      expect(dialogOpen()).toBe(true);
    });

    /**
     * The reported bug class: a closed sheet left mounted in the page held every
     * update back until the app was closed and opened again.
     * @critical
     */
    it.each([
      ['hidden attribute', (el: HTMLElement) => el.setAttribute('hidden', '')],
      ['display:none', (el: HTMLElement) => { el.style.display = 'none'; }],
      ['visibility:hidden', (el: HTMLElement) => { el.style.visibility = 'hidden'; }],
      ['aria-hidden', (el: HTMLElement) => el.setAttribute('aria-hidden', 'true')],
      ['inert', (el: HTMLElement) => el.setAttribute('inert', '')],
    ])('a closed dialog left in the page does not count (%s)', (_label, setup) => {
      addDialog(setup);
      expect(dialogOpen()).toBe(false);
    });

    it('a dialog inside a hidden container does not count', () => {
      const wrapper = document.createElement('div');
      wrapper.style.display = 'none';
      const el = document.createElement('div');
      el.setAttribute('role', 'dialog');
      wrapper.appendChild(el);
      document.body.appendChild(wrapper);
      expect(dialogOpen()).toBe(false);
    });

    it('uses the browser visibility check where there is one', () => {
      const proto = HTMLElement.prototype as unknown as { checkVisibility?: () => boolean };
      const check = jest.fn(() => false);
      proto.checkVisibility = check;
      try {
        addDialog();
        expect(dialogOpen()).toBe(false);
        expect(check).toHaveBeenCalled();
        check.mockReturnValue(true);
        expect(dialogOpen()).toBe(true);
      } finally {
        delete proto.checkVisibility;
      }
    });

    it('focus left on a hidden field is not typing', () => {
      setHomeShowing(true);
      const input = document.createElement('input');
      document.body.appendChild(input);
      input.focus();
      input.style.display = 'none';
      expect(updateBlockers()).toEqual([]);
    });

    /** @critical */
    it('applies on Home with a closed sheet still mounted', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;
      addDialog((el) => { el.style.display = 'none'; });
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('logs at debug level what holds the update back', async () => {
      const worker = makeWorker('new');
      registration.waiting = worker;
      addDialog();
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('dialog-open'));
      expect(worker.postMessage).not.toHaveBeenCalled();
    });
  });

  describe('an update is never stranded', () => {
    /** @critical */
    it('a version waiting at launch applies even when the update check never answers', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;
      registration.update.mockReturnValue(new Promise(() => {}));
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      expect(worker.postMessage).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(UPDATE_CHECK_TIMEOUT_MS);
      });
      await flush();
      expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('a version waiting at launch applies once Home shows', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;

      render(<ServiceWorkerRegistration />);
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      act(() => setHomeShowing(true));
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    /** @edge-case - the old cap stopped the poll for good */
    it('after repeated failed attempts the poll slows down but still applies later', async () => {
      const worker = makeWorker('slow'); // does not take over at first
      registration.waiting = worker;
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      for (let i = 0; i < MAX_POLL_ATTEMPTS + 2; i++) {
        await act(async () => {
          jest.advanceTimersByTime(CONTROLLER_CHANGE_TIMEOUT_MS + PENDING_CHECK_MS);
        });
        await flush();
      }
      const attempts = (worker.postMessage as jest.Mock).mock.calls.length;
      expect(attempts).toBeGreaterThanOrEqual(MAX_POLL_ATTEMPTS);

      // Now it would take over.
      activateOnSkipWaiting(worker);
      await act(async () => {
        jest.advanceTimersByTime(SLOW_RETRY_MS + PENDING_CHECK_MS);
      });
      await flush();
      expect((worker.postMessage as jest.Mock).mock.calls.length).toBeGreaterThan(attempts);
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('took over without a controllerchange event: still reloads', async () => {
      const worker = makeWorker('new');
      (worker.postMessage as jest.Mock).mockImplementation((msg: { type: string }) => {
        if (msg.type !== 'SKIP_WAITING') return;
        registration.waiting = null;
        setController(worker); // no event
      });
      registration.waiting = worker;
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
      await act(async () => {
        jest.advanceTimersByTime(CONTROLLER_CHANGE_TIMEOUT_MS);
      });
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    /** @edge-case - back from the background before the network is up */
    it('a failed check on resume is retried and the new version applied', async () => {
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();

      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.update
        .mockRejectedValueOnce(new Error('network down'))
        .mockImplementation(async () => {
          registration.waiting = worker;
        });
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      await act(async () => {
        jest.advanceTimersByTime(CHECK_RETRY_DELAYS_MS[0]);
      });
      await flush();
      expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });
  });

  describe('"Updated" banner', () => {
    const changelog = (releases: unknown[]) => {
      (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ releases }) });
    };
    // The "Uutta: Treenit" intro has been answered on this device: the banner works as before.
    beforeEach(() => {
      resetTreenitIntroForTests();
      localStorage.setItem(TREENIT_INTRO_KEY, 'seen');
    });

    it('fresh install: no banner, starts counting from this release', async () => {
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
      expect(localStorage.getItem(SEEN_RELEASE_KEY)).toBe('10');
    });

    /** @critical */
    it('shows once, with the merged notes of every release since the last one seen', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '7');
      changelog([
        { seq: 10, notes: { fi: ['Uusin muutos.'], en: ['Newest.'] } },
        { seq: 9, notes: { fi: ['Pieniä korjauksia ja parannuksia.'], en: ['Small fixes and improvements.'] } },
        { seq: 8, notes: { fi: ['Pieniä korjauksia ja parannuksia.', 'Toinen muutos.'], en: ['x'] } },
        { seq: 7, notes: { fi: ['Jo nähty.'], en: ['Seen.'] } },
      ]);
      setHomeShowing(true);
      const { unmount } = render(<ServiceWorkerRegistration />);
      await flush();

      expect(screen.getByTestId('update-banner')).toHaveTextContent(
        'Uusin muutos. | Toinen muutos. | Pieniä korjauksia ja parannuksia.',
      );
      fireEvent.click(screen.getByText('Selvä'));
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
      expect(localStorage.getItem(SEEN_RELEASE_KEY)).toBe('10');

      unmount();
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
    });

    it('waits for Home: never over a match', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '9');
      changelog([{ seq: 10, notes: { fi: ['Uusi.'], en: ['New.'] } }]);
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();

      act(() => setHomeShowing(true));
      expect(screen.getByTestId('update-banner')).toHaveTextContent('Uusi.');
    });

    /** @critical */
    it('internal-only updates are silent', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '8');
      changelog([
        { seq: 10, internal: true, notes: { fi: ['a'], en: ['a'] } },
        { seq: 9, internal: true, notes: { fi: ['b'], en: ['b'] } },
      ]);
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
      expect(localStorage.getItem(SEEN_RELEASE_KEY)).toBe('10');
    });

    /** @edge-case - a broken changelog never hides an update */
    it('changelog unreadable: still one banner, with the generic message', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '9');
      (global.fetch as jest.Mock).mockRejectedValue(new Error('offline'));
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
      expect(screen.getByTestId('update-banner')).toHaveTextContent('GENERIC');
    });

    it('no banner when nothing changed since the last one seen', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '10');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(global.fetch).not.toHaveBeenCalled();
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
    });
  });
  describe('"Uutta: Treenit" replaces the "Updated" note (r25)', () => {
    beforeEach(() => {
      resetTreenitIntroForTests();
      (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ releases: [{ seq: 10, notes: { fi: ['Uusi.'], en: ['New.'] } }] }) });
    });

    /** @critical an existing coach's update: the intro is due and the note does not show (they never stack) */
    it('an existing device updating: the intro becomes due and no banner shows', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '9');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('due');
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
      expect(localStorage.getItem(SEEN_RELEASE_KEY)).toBe('10');
    });

    /** @critical new sign-ups never see it */
    it('a fresh install: never due, not even after a later update', async () => {
      setHomeShowing(true);
      const { unmount } = render(<ServiceWorkerRegistration />);
      await flush();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('seen');
      unmount();
      localStorage.setItem(SEEN_RELEASE_KEY, '9');
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('seen');
      expect(screen.getByTestId('update-banner')).toHaveTextContent('Uusi.');
    });

    it('while the intro is still due, a further update shows no note either', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '9');
      localStorage.setItem(TREENIT_INTRO_KEY, 'due');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await flush();
      expect(screen.queryByTestId('update-banner')).not.toBeInTheDocument();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('due');
    });
  });
});
