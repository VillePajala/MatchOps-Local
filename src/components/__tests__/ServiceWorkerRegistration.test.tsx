import { render, screen, act, fireEvent } from '@testing-library/react';
import ServiceWorkerRegistration, {
  SEEN_RELEASE_KEY,
  NOTES_SEEN_KEY,
  PENDING_CHECK_MS,
  CONTROLLER_CHANGE_TIMEOUT_MS,
  SERVER_ANSWER_TIMEOUT_MS,
  UPDATE_CHECK_TIMEOUT_MS,
  CHECK_RETRY_DELAYS_MS,
  LATER_REARM_MS,
  MANUAL_INSTALL_WAIT_MS,
  checkForUpdateNow,
  dialogOpen,
  isSafeToApplyUpdate,
  updateBlockers,
} from '../ServiceWorkerRegistration';
import { setHomeShowing } from '../setupWizardActive';
import { setUpdateSlot } from '../noticeStore';
import { setMatchLive } from '@/utils/matchTimerSignal';
import { setReloadPending } from '@/utils/reloadPendingSignal';
import { setRecordingSessionActive } from '@/utils/recordingSessionSignal';
import logger from '@/utils/logger';
import { navigateToAppRoot } from '@/utils/reloadApp';
import { registerBeforeReload } from '@/utils/beforeReload';
import { TREENIT_INTRO_KEY, resetTreenitIntroForTests } from '@/training/treenitIntro';
import { TREENIT_INTRO_CHECK_MS, useTreenitIntro } from '@/training/TreenitIntroSheet';
import InstallPrompt, { INSTALL_PROMPT_CHECK_MS } from '../InstallPrompt';

// Signed out is enough here; the real modules pull in the storage and auth stacks.
jest.mock('@/contexts/AuthProvider', () => ({ useOptionalAuth: () => null }));
jest.mock('@/utils/appSettings', () => ({
  getInstallPromptDismissedTime: jest.fn().mockResolvedValue(null),
  setInstallPromptDismissed: jest.fn().mockResolvedValue(undefined),
}));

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
jest.mock('../UpdateBanner', () => ({
  __esModule: true,
  default: function MockUpdateBanner(props: {
    phase: string;
    notes?: string[];
    notReady?: boolean;
    testVersion?: boolean;
    onUpdate: () => void;
    onLater: () => void;
  }) {
    return (
      <div data-testid="update-banner" data-phase={props.phase} data-not-ready={String(!!props.notReady)}>
        {(props.notes ?? [props.testVersion ? 'TEST VERSION' : 'GENERIC']).join(' | ')}
        {props.phase !== 'updated' && <button onClick={props.onUpdate}>Päivitä nyt</button>}
        <button onClick={props.onLater}>{props.phase === 'updated' ? 'Selvä' : 'Myöhemmin'}</button>
      </div>
    );
  },
}));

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

/** Promises settle, then the prompt's deferred calm-moment check runs. */
const settle = async () => {
  await flush();
  await act(async () => {
    jest.advanceTimersByTime(0);
  });
  await flush();
};

const advance = async (ms: number) => {
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  await flush();
};

const prompt = () => screen.queryByTestId('update-banner');

/** The app goes to the background for `ms`, then comes back. */
const backgroundFor = async (ms: number) => {
  const setVisibility = (state: DocumentVisibilityState) =>
    Object.defineProperty(document, 'visibilityState', { value: state, configurable: true });
  setVisibility('hidden');
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await act(async () => {
    jest.advanceTimersByTime(ms);
  });
  setVisibility('visible');
  await act(async () => {
    document.dispatchEvent(new Event('visibilitychange'));
  });
  await settle();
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
    sessionStorage.clear();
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

    // The newest deploy's changelog: one visible release after the running 10.
    global.fetch = jest.fn().mockResolvedValue({
      ok: true,
      json: async () => ({
        releases: [
          { seq: 11, notes: { fi: ['Uusi asia.'], en: ['New thing.'] } },
          { seq: 10, notes: { fi: ['Jo käytössä.'], en: ['Running.'] } },
        ],
      }),
    });
  });

  afterEach(() => {
    jest.useRealTimers();
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    // Still mounted here (cleanup runs after): the store update re-renders it.
    act(() => setHomeShowing(false));
    setMatchLive(false);
    setRecordingSessionActive(false);
    setReloadPending(false);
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

  describe('the prompt', () => {
    /** @critical */
    it('asks on Home when a new version waits, with what changed since the running release', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await settle();
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
      expect(prompt()).toHaveTextContent('Uusi asia.');
      expect(prompt()).not.toHaveTextContent('Jo käytössä.');
      expect(prompt()).toHaveAttribute('data-phase', 'available');
    });

    /**
     * Owner 2026-12-17: the app reloaded by itself while a list was being browsed.
     * Nothing reloads or activates a worker without "Päivitä nyt".
     * @critical
     */
    it('never reloads by itself, whatever happens', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await settle();
      await advance(PENDING_CHECK_MS * 10);
      act(() => setHomeShowing(false));
      act(() => setHomeShowing(true));
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
        window.dispatchEvent(new Event('online'));
      });
      await advance(60 * 60_000);

      expect(prompt()).toBeInTheDocument();
      expect(worker.postMessage).not.toHaveBeenCalled();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
    });

    /** @edge-case */
    it('appears when a version finishes downloading while the app is on Home', async () => {
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).not.toBeInTheDocument();

      const worker = makeWorker('new', 'installing');
      registration.installing = worker;
      act(() => registration.onupdatefound?.());
      registration.installing = null;
      registration.waiting = worker;
      act(() => worker.setState('installed'));
      await settle();
      expect(prompt()).toHaveTextContent('Uusi asia.');
      expect(navigateToAppRoot).not.toHaveBeenCalled();
    });

    /** @critical - internal releases ask nothing; the next cold launch applies them */
    it('internal-only update: no prompt, nothing activated', async () => {
      const worker = makeWorker('new');
      registration.waiting = worker;
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({
          releases: [
            { seq: 12, internal: true, notes: { fi: ['a'], en: ['a'] } },
            { seq: 11, internal: true, notes: { fi: ['b'], en: ['b'] } },
          ],
        }),
      });
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await settle();
      await advance(PENDING_CHECK_MS * 3);
      expect(prompt()).not.toBeInTheDocument();
      expect(worker.postMessage).not.toHaveBeenCalled();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
    });

    /** @edge-case - a broken changelog never hides an update */
    it('changelog unreadable: still one prompt, with the generic message', async () => {
      registration.waiting = makeWorker('new');
      (global.fetch as jest.Mock).mockRejectedValue(new Error('offline'));
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await settle();
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
      expect(prompt()).toHaveTextContent('GENERIC');
    });
  });

  describe('the place on Home', () => {
    let slot: HTMLElement;
    beforeEach(() => {
      slot = document.createElement('div');
      document.body.appendChild(slot);
      act(() => setUpdateSlot(slot));
    });
    afterEach(() => act(() => setUpdateSlot(null)));

    it("sits in Home's notices, not over the page", async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
      expect(slot).toContainElement(prompt());
    });

    /** A window over Home would hide it: it lies on top until the window closes. @critical */
    it('stays visible over a window opened on Home, and goes back after', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();

      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      await act(async () => {
        document.body.appendChild(dialog);
      });
      await settle();
      expect(prompt()).toBeInTheDocument();
      expect(slot).not.toContainElement(prompt());

      await act(async () => {
        dialog.remove();
      });
      await settle();
      expect(slot).toContainElement(prompt());
    });

    /** @edge-case */
    it('"Päivitetään…" stays visible when the coach leaves Home', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      fireEvent.click(screen.getByText('Päivitä nyt'));
      await settle();
      act(() => {
        setHomeShowing(false);
        setUpdateSlot(null);
      });
      expect(prompt()).toHaveAttribute('data-phase', 'updating');
    });
  });

  describe('"Päivitä nyt"', () => {
    /**
     * The 2026-12-02 bug, kept fixed: a worker that has waited since an earlier
     * session was offered as-is, and every newer deploy then came as its own
     * prompt. "Päivitä nyt" checks again first and activates only the newest.
     * @critical
     */
    it('two deploys: ONE prompt, and it activates the NEWEST version with one reload', async () => {
      const stale = makeWorker('deploy-1');
      const newest = makeWorker('deploy-2', 'installing');
      activateOnSkipWaiting(newest);
      registration.waiting = stale;
      let calls = 0;
      registration.update.mockImplementation(async () => {
        calls += 1;
        // The launch check does not see deploy 2 yet; the re-check on the tap does.
        if (calls < 2 || registration.installing || registration.waiting === newest) return;
        registration.installing = newest;
        void Promise.resolve().then(() => {
          registration.installing = null;
          registration.waiting = newest;
          newest.setState('installed');
        });
      });
      setHomeShowing(true);

      render(<ServiceWorkerRegistration />);
      await settle();
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);

      await act(async () => {
        fireEvent.click(screen.getByText('Päivitä nyt'));
      });
      await settle();

      expect(stale.postMessage).not.toHaveBeenCalled();
      expect(newest.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(newest.postMessage).toHaveBeenCalledTimes(1);
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
    });

    /** @critical */
    it('a newer deploy arriving while the prompt is up refreshes it, never a second prompt', async () => {
      registration.waiting = makeWorker('deploy-1');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).toHaveTextContent('Uusi asia.');

      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({
          releases: [
            { seq: 12, notes: { fi: ['Vielä uudempi.'], en: ['Newer.'] } },
            { seq: 11, notes: { fi: ['Uusi asia.'], en: ['New thing.'] } },
          ],
        }),
      });
      const newest = makeWorker('deploy-2', 'installing');
      activateOnSkipWaiting(newest);
      registration.installing = newest;
      act(() => registration.onupdatefound?.());
      registration.installing = null;
      registration.waiting = newest;
      act(() => newest.setState('installed'));
      await settle();

      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
      expect(prompt()).toHaveTextContent('Vielä uudempi. | Uusi asia.');

      await act(async () => {
        fireEvent.click(screen.getByText('Päivitä nyt'));
      });
      await settle();
      expect(newest.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    /** @edge-case */
    it('waits for a newer version that is still installing, then activates that one', async () => {
      const stale = makeWorker('deploy-1');
      registration.waiting = stale;
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();

      const newest = makeWorker('deploy-2', 'installing');
      activateOnSkipWaiting(newest);
      registration.update.mockImplementation(async () => {
        if (registration.installing || registration.waiting === newest) return;
        registration.installing = newest;
        // Still downloading for a few seconds.
        setTimeout(() => {
          registration.installing = null;
          registration.waiting = newest;
          newest.setState('installed');
        }, 5_000);
      });

      await act(async () => {
        fireEvent.click(screen.getByText('Päivitä nyt'));
      });
      await flush();
      expect(prompt()).toHaveAttribute('data-phase', 'updating');
      expect(stale.postMessage).not.toHaveBeenCalled();
      expect(newest.postMessage).not.toHaveBeenCalled();

      await advance(5_000);
      await settle();
      expect(stale.postMessage).not.toHaveBeenCalled();
      expect(newest.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
    });

    it('a stalled server check does not stop it: the waiting version is activated', async () => {
      const worker = makeWorker('new');
      activateOnSkipWaiting(worker);
      registration.waiting = worker;
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();

      registration.update.mockReturnValue(new Promise(() => {}));
      await act(async () => {
        fireEvent.click(screen.getByText('Päivitä nyt'));
      });
      await flush();
      expect(prompt()).toHaveAttribute('data-phase', 'updating');
      expect(worker.postMessage).not.toHaveBeenCalled();

      await advance(UPDATE_CHECK_TIMEOUT_MS);
      expect(worker.postMessage).toHaveBeenCalledWith({ type: 'SKIP_WAITING' });
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    /** The server does not answer: the changelog cannot be read, whatever onLine says. */
    const serverDown = () => (global.fetch as jest.Mock).mockRejectedValue(new Error('Failed to fetch'));
    const tapUpdate = async () => {
      await act(async () => {
        fireEvent.click(screen.getByText('Päivitä nyt'));
      });
      await flush();
    };
    const showStuckUpdate = async () => {
      const worker = makeWorker('stuck'); // never fires controllerchange
      registration.waiting = worker;
      setHomeShowing(true);
      const view = render(<ServiceWorkerRegistration />);
      await settle();
      return { worker, view };
    };

    /**
     * Owner 2026-12-31 (seen on the phone): the card used to answer "not ready yet, try
     * again" and the coach was stuck. Now the page reloads: under the old worker too, a
     * page load is network-first and opens the new version.
     * @critical
     */
    it('when the new version does not take over in time: saves first, then reloads anyway, once', async () => {
      const { worker } = await showStuckUpdate();
      let saved: () => void = () => {};
      const unregister = registerBeforeReload(() => new Promise<void>((resolve) => { saved = resolve; }));
      try {
        await tapUpdate();
        await advance(CONTROLLER_CHANGE_TIMEOUT_MS - 1);
        expect(navigateToAppRoot).not.toHaveBeenCalled();
        await advance(1);
        // The unsaved work is still being written.
        expect(navigateToAppRoot).not.toHaveBeenCalled();
        expect(prompt()).toHaveAttribute('data-phase', 'updating');
        await act(async () => saved());
        await flush();
        expect(navigateToAppRoot).toHaveBeenCalledTimes(1);

        // The takeover arrives while the page is already leaving: still one reload.
        setController(worker);
        act(() => controllerChange?.());
        await settle();
        expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
      } finally {
        unregister();
      }
    });

    /** @critical - the reload would only open the old version again from the cache */
    it.each([
      ['the device is offline', () => { Object.defineProperty(navigator, 'onLine', { value: false, configurable: true, writable: true }); }],
      ['the server cannot be reached', serverDown],
      ['the server is too slow', () => { (global.fetch as jest.Mock).mockReturnValue(new Promise(() => {})); }],
    ])('no takeover and %s: no reload, the prompt can be used again', async (_label, breakNetwork) => {
      const { worker } = await showStuckUpdate();
      breakNetwork();
      await tapUpdate();
      expect(prompt()).toHaveAttribute('data-not-ready', 'false');
      await advance(CONTROLLER_CHANGE_TIMEOUT_MS);
      await advance(SERVER_ANSWER_TIMEOUT_MS);
      expect(navigateToAppRoot).not.toHaveBeenCalled();
      expect(prompt()).toHaveAttribute('data-phase', 'available');
      expect(prompt()).toHaveAttribute('data-not-ready', 'true');

      activateOnSkipWaiting(worker);
      await tapUpdate();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    /** @edge-case - the coach's own request, not another tab */
    it('a takeover that comes only after giving up still reloads, once', async () => {
      const { worker } = await showStuckUpdate();
      serverDown();
      await tapUpdate();
      await advance(CONTROLLER_CHANGE_TIMEOUT_MS);
      expect(prompt()).toHaveAttribute('data-not-ready', 'true');
      expect(navigateToAppRoot).not.toHaveBeenCalled();

      // It takes over a moment later.
      registration.waiting = null;
      setController(worker);
      act(() => controllerChange?.());
      await settle();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    describe('after a reload that did not wait for the takeover', () => {
      const originalEnv = process.env.NEXT_PUBLIC_VERCEL_ENV;
      afterEach(() => {
        if (originalEnv === undefined) delete process.env.NEXT_PUBLIC_VERCEL_ENV;
        else process.env.NEXT_PUBLIC_VERCEL_ENV = originalEnv;
      });

      /** The reload is done; the next page runs `seq`, its worker still waits. */
      const reloadInto = async (seq: string) => {
        const { worker, view } = await showStuckUpdate();
        await tapUpdate();
        await advance(CONTROLLER_CHANGE_TIMEOUT_MS);
        expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
        view.unmount();
        process.env.NEXT_PUBLIC_RELEASE_SEQ = seq;
        localStorage.setItem(NOTES_SEEN_KEY, '11'); // the card was on screen
        render(<ServiceWorkerRegistration />);
        await settle();
        return worker;
      };

      /** @critical - no loop, no second question about the version now running */
      it.each(['production', 'preview'])('the new version neither asks nor reloads, also when its worker takes over later (%s)', async (env) => {
        process.env.NEXT_PUBLIC_VERCEL_ENV = env;
        const worker = await reloadInto('11');
        expect(prompt()).not.toBeInTheDocument();
        await expect(checkForUpdateNow()).resolves.toBe('up-to-date');

        registration.waiting = null;
        registration.active = worker;
        setController(worker);
        act(() => controllerChange?.());
        await settle();
        await advance(PENDING_CHECK_MS * 3);
        expect(prompt()).not.toBeInTheDocument();
        await expect(checkForUpdateNow()).resolves.toBe('up-to-date');
        expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
      });

      it('a newer version downloaded afterwards is asked about as usual', async () => {
        process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
        await reloadInto('11');
        const newer = makeWorker('newer', 'installing');
        registration.installing = newer;
        act(() => registration.onupdatefound?.());
        registration.installing = null;
        registration.waiting = newer;
        act(() => newer.setState('installed'));
        await settle();
        expect(prompt()).toHaveTextContent('TEST VERSION');
      });

      it('if the old version opened after all, it asks again and does not reload by itself', async () => {
        await reloadInto('10');
        expect(prompt()).toHaveTextContent('Uusi asia.');
        await advance(CONTROLLER_CHANGE_TIMEOUT_MS * 3);
        expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
      });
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
      await settle();

      await act(async () => {
        fireEvent.click(screen.getByText('Päivitä nyt'));
      });
      await flush();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
      await advance(CONTROLLER_CHANGE_TIMEOUT_MS);
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });
  });

  describe('"Myöhemmin"', () => {
    /** @critical */
    it('hides the prompt for the rest of the session, even when a newer version arrives', async () => {
      registration.waiting = makeWorker('deploy-1');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();

      fireEvent.click(screen.getByText('Myöhemmin'));
      expect(prompt()).not.toBeInTheDocument();

      await advance(PENDING_CHECK_MS * 6);
      act(() => setHomeShowing(false));
      act(() => setHomeShowing(true));
      const newest = makeWorker('deploy-2', 'installing');
      registration.installing = newest;
      act(() => registration.onupdatefound?.());
      registration.installing = null;
      registration.waiting = newest;
      act(() => newest.setState('installed'));
      await settle();
      await advance(PENDING_CHECK_MS);

      expect(prompt()).not.toBeInTheDocument();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
    });

    it('a quick app switch keeps it hidden', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      fireEvent.click(screen.getByText('Myöhemmin'));

      await backgroundFor(60_000);
      expect(prompt()).not.toBeInTheDocument();
      // Just under the threshold still counts as the same session.
      await backgroundFor(LATER_REARM_MS - 1);
      await advance(PENDING_CHECK_MS);
      expect(prompt()).not.toBeInTheDocument();
    });

    it('asks again when the app returns after a long time in the background', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      fireEvent.click(screen.getByText('Myöhemmin'));
      expect(prompt()).not.toBeInTheDocument();

      await backgroundFor(LATER_REARM_MS);
      expect(prompt()).toBeInTheDocument();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
    });

    it('asks again at the next launch', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      const { unmount } = render(<ServiceWorkerRegistration />);
      await settle();
      fireEvent.click(screen.getByText('Myöhemmin'));
      unmount();

      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).toBeInTheDocument();
    });
  });

  describe('when the prompt waits', () => {
    /** @critical */
    it('never over the match view: shows once back on Home', async () => {
      registration.waiting = makeWorker('new');
      // Match view in front (Home not showing).
      render(<ServiceWorkerRegistration />);
      await settle();
      await advance(PENDING_CHECK_MS * 3);
      expect(prompt()).not.toBeInTheDocument();

      act(() => setHomeShowing(true));
      await settle();
      expect(prompt()).toBeInTheDocument();
    });

    /** @critical */
    it('never while a match or its timer is live, even with Home flagged', async () => {
      registration.waiting = makeWorker('new');
      setMatchLive(true);
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      await advance(PENDING_CHECK_MS * 3);
      expect(prompt()).not.toBeInTheDocument();

      setMatchLive(false);
      await advance(PENDING_CHECK_MS);
      expect(prompt()).toBeInTheDocument();
    });

    it('never during a recording', async () => {
      registration.waiting = makeWorker('new');
      setRecordingSessionActive(true);
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      await advance(PENDING_CHECK_MS * 2);
      expect(prompt()).not.toBeInTheDocument();

      setRecordingSessionActive(false);
      await advance(PENDING_CHECK_MS);
      expect(prompt()).toBeInTheDocument();
    });

    it('waits while a dialog is open on Home, shows after it closes', async () => {
      registration.waiting = makeWorker('new');
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).not.toBeInTheDocument();
      expect(logger.debug).toHaveBeenCalledWith(expect.stringContaining('dialog-open'));

      dialog.remove();
      await advance(PENDING_CHECK_MS);
      expect(prompt()).toBeInTheDocument();
    });

    it('a closed sheet left mounted does not hold it back', async () => {
      registration.waiting = makeWorker('new');
      const sheet = document.createElement('div');
      sheet.setAttribute('role', 'dialog');
      sheet.style.display = 'none';
      document.body.appendChild(sheet);
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).toBeInTheDocument();
    });

    it('once up, it hides when the coach leaves Home or a match goes live', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).toBeInTheDocument();

      act(() => setHomeShowing(false));
      expect(prompt()).not.toBeInTheDocument();
      act(() => setHomeShowing(true));
      await settle();
      expect(prompt()).toBeInTheDocument();

      setMatchLive(true);
      await advance(PENDING_CHECK_MS);
      expect(prompt()).not.toBeInTheDocument();
    });

    /** @edge-case - back on Home the full calm-moment check applies again */
    it('after leaving Home, it comes back only when no dialog is open', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).toBeInTheDocument();

      act(() => setHomeShowing(false));
      await settle();
      const dialog = document.createElement('div');
      dialog.setAttribute('role', 'dialog');
      document.body.appendChild(dialog);
      act(() => setHomeShowing(true));
      await settle();
      expect(prompt()).not.toBeInTheDocument();

      dialog.remove();
      await advance(PENDING_CHECK_MS);
      expect(prompt()).toBeInTheDocument();
    });
  });

  /**
   * T19 (r35 rule 30): Settings' "Tarkista päivitykset" gets one outcome from the
   * same check and the same classification as the Home card. One test per row of
   * the outcome table.
   */
  describe('checkForUpdateNow (the manual check)', () => {
    /** Runs the check while fake timers advance; resolves with its outcome. */
    const runCheck = async (advanceMs = 0) => {
      let outcome: string | undefined;
      const done = checkForUpdateNow().then((o) => {
        outcome = o;
      });
      await flush();
      if (advanceMs) await advance(advanceMs);
      await act(async () => {
        await done;
      });
      return outcome;
    };

    it('no service worker in the browser: unsupported', async () => {
      delete (navigator as unknown as { serviceWorker?: unknown }).serviceWorker;
      expect('serviceWorker' in navigator).toBe(false);
      expect(await runCheck()).toBe('unsupported');
    });

    it('no registration: no-registration', async () => {
      (navigator.serviceWorker.getRegistration as jest.Mock).mockResolvedValue(undefined);
      expect(await runCheck()).toBe('no-registration');
    });

    it('update() throws (offline, login wall): check-failed', async () => {
      registration.update.mockRejectedValue(new Error('offline'));
      expect(await runCheck()).toBe('check-failed');
    });

    it('nothing installing or waiting (also an identical sw.js): up-to-date', async () => {
      expect(await runCheck()).toBe('up-to-date');
      expect(registration.update).toHaveBeenCalledTimes(1);
    });

    /** @critical - the owner's case: "installing" was called downloaded without waiting */
    it('an installing worker that installs with a visible release: update-ready', async () => {
      const worker = makeWorker('new', 'installing');
      registration.update.mockImplementation(async () => {
        registration.installing = worker;
      });
      let outcome: string | undefined;
      const done = checkForUpdateNow().then((o) => {
        outcome = o;
      });
      await flush();
      expect(outcome).toBeUndefined(); // waits, does not guess
      registration.installing = null;
      registration.waiting = worker;
      act(() => worker.setState('installed'));
      await act(async () => {
        await done;
      });
      expect(outcome).toBe('update-ready');
    });

    it('a visible update already waiting from before: update-ready', async () => {
      registration.waiting = makeWorker('old-download');
      expect(await runCheck()).toBe('update-ready');
    });

    it('only internal releases are newer: internal-update (no Home card)', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({
          releases: [
            { seq: 11, internal: true, notes: { fi: ['Sisäinen.'], en: ['Internal.'] } },
            { seq: 10, notes: { fi: ['Jo käytössä.'], en: ['Running.'] } },
          ],
        }),
      });
      registration.waiting = makeWorker('internal');
      expect(await runCheck()).toBe('internal-update');
    });

    /** The page reloaded by itself onto the newest version while its worker still waited (owner 2027-01-01). */
    it('a waiting worker with no release newer than this one: up-to-date, no "small fix downloaded"', async () => {
      (global.fetch as jest.Mock).mockResolvedValue({
        ok: true,
        json: async () => ({ releases: [{ seq: 10, notes: { fi: ['Jo käytössä.'], en: ['Running.'] } }] }),
      });
      registration.waiting = makeWorker('same');
      expect(await runCheck()).toBe('up-to-date');
    });

    it('the new version already took over (another tab): update-ready', async () => {
      render(<ServiceWorkerRegistration />);
      await settle();
      act(() => controllerChange?.());
      await settle();
      expect(await runCheck()).toBe('update-ready');
    });

    /** Q6: a newer version exists but did not install - never "up to date". */
    it('the install ends redundant: install-failed', async () => {
      const worker = makeWorker('broken', 'installing');
      registration.update.mockImplementation(async () => {
        registration.installing = worker;
      });
      let outcome: string | undefined;
      const done = checkForUpdateNow().then((o) => {
        outcome = o;
      });
      await flush();
      registration.installing = null;
      act(() => worker.setState('redundant'));
      await act(async () => {
        await done;
      });
      expect(outcome).toBe('install-failed');
    });

    it('still installing after 30 s: still-installing', async () => {
      expect(MANUAL_INSTALL_WAIT_MS).toBe(30_000);
      const worker = makeWorker('slow', 'installing');
      registration.update.mockImplementation(async () => {
        registration.installing = worker;
      });
      let outcome: string | undefined;
      const done = checkForUpdateNow().then((o) => {
        outcome = o;
      });
      await flush();
      await advance(MANUAL_INSTALL_WAIT_MS - 1);
      expect(outcome).toBeUndefined();
      await advance(1);
      await act(async () => {
        await done;
      });
      expect(outcome).toBe('still-installing');
    });
  });

  describe('another tab, first install, failed checks', () => {
    it('another tab activated the new version: no reload by itself; the prompt reloads', async () => {
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      act(() => controllerChange?.());
      await settle();
      await advance(PENDING_CHECK_MS * 6);
      act(() => setHomeShowing(false));
      act(() => setHomeShowing(true));
      await settle();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
      expect(prompt()).toBeInTheDocument();

      await act(async () => {
        fireEvent.click(screen.getByText('Päivitä nyt'));
      });
      await flush();
      expect(navigateToAppRoot).toHaveBeenCalledTimes(1);
    });

    it('a first install taking control of the page is not an update', async () => {
      setController(null);
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      act(() => controllerChange?.());
      await settle();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
      expect(prompt()).not.toBeInTheDocument();
    });

    /** @edge-case - back from the background before the network is up */
    it('a failed check on resume is retried and the new version offered', async () => {
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();

      registration.update
        .mockRejectedValueOnce(new Error('network down'))
        .mockImplementation(async () => {
          registration.waiting = makeWorker('new');
        });
      await act(async () => {
        document.dispatchEvent(new Event('visibilitychange'));
      });
      await settle();
      expect(prompt()).not.toBeInTheDocument();

      await advance(CHECK_RETRY_DELAYS_MS[0]);
      await settle();
      expect(prompt()).toBeInTheDocument();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
    });
  });

  describe('release bookkeeping', () => {
    it('fresh install: starts counting from this release', async () => {
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(localStorage.getItem(SEEN_RELEASE_KEY)).toBe('10');
      expect(prompt()).not.toBeInTheDocument();
    });

    /** @critical - a device from before NOTES_SEEN_KEY: the card may have said it already */
    it('first launch of the version that tracks seen notes: advances to the running release and shows nothing', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '7');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(localStorage.getItem(SEEN_RELEASE_KEY)).toBe('10');
      expect(prompt()).not.toBeInTheDocument();
      expect(global.fetch).not.toHaveBeenCalled();
    });

    it('never moves backwards', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '12');
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(localStorage.getItem(SEEN_RELEASE_KEY)).toBe('12');
    });
  });

  describe('the one-time "Päivitetty" note (2026-12-29)', () => {
    const changelog = (...releases: { seq: number; internal?: boolean; notes: { fi: string[]; en: string[] } }[]) =>
      (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ releases }) });
    const rel = (seq: number, line: string, internal = false) => ({ seq, internal, notes: { fi: [line], en: [line] } });
    const seenNotes = () => localStorage.getItem(NOTES_SEEN_KEY);
    const launch = async () => {
      const view = render(<ServiceWorkerRegistration />);
      await settle();
      return view;
    };

    beforeEach(() => {
      localStorage.setItem(SEEN_RELEASE_KEY, '9');
      localStorage.setItem(NOTES_SEEN_KEY, '9');
      changelog(rel(11, 'Yksitoista.'), rel(10, 'Kymmenen.'), rel(9, 'Yhdeksän.'));
    });

    /** @critical */
    it('notes never on screen: shown once on Home, and only up to the running release', async () => {
      setHomeShowing(true);
      const first = await launch();
      expect(prompt()).toHaveAttribute('data-phase', 'updated');
      expect(prompt()).toHaveTextContent('Kymmenen.');
      expect(prompt()).not.toHaveTextContent('Yksitoista.');
      expect(prompt()).not.toHaveTextContent('Yhdeksän.');
      expect(seenNotes()).toBe('9');
      fireEvent.click(screen.getByText('Selvä'));
      await settle();
      expect(seenNotes()).toBe('10');
      expect(prompt()).not.toBeInTheDocument();
      expect(navigateToAppRoot).not.toHaveBeenCalled();
      first.unmount();

      await launch();
      await advance(PENDING_CHECK_MS * 2);
      expect(prompt()).not.toBeInTheDocument();
    });

    it('several missed updates come as one note', async () => {
      localStorage.setItem(NOTES_SEEN_KEY, '8');
      setHomeShowing(true);
      await launch();
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
      expect(prompt()).toHaveTextContent('Kymmenen. | Yhdeksän.');
    });

    it('internal releases only: nothing, and nothing left for later', async () => {
      changelog(rel(10, 'Sisäinen.', true));
      setHomeShowing(true);
      await launch();
      expect(prompt()).not.toBeInTheDocument();
      expect(seenNotes()).toBe('10');
    });

    it('fresh install, or a device from before the tracking: starts from here without a note', async () => {
      localStorage.removeItem(NOTES_SEEN_KEY);
      setHomeShowing(true);
      await launch();
      expect(prompt()).not.toBeInTheDocument();
      expect(seenNotes()).toBe('10');
    });

    /** @critical - closing the app before a calm moment does not lose it */
    it('waits for a calm moment; closed before it, the next launch shows it', async () => {
      setHomeShowing(true);
      setMatchLive(true);
      const first = await launch();
      await advance(PENDING_CHECK_MS);
      expect(prompt()).not.toBeInTheDocument();
      expect(seenNotes()).toBe('9');
      first.unmount();
      setMatchLive(false);
      await launch();
      expect(prompt()).toHaveTextContent('Kymmenen.');
    });

    it('changelog unreadable: no empty note; a later launch tries again', async () => {
      (global.fetch as jest.Mock).mockRejectedValueOnce(new Error('offline'));
      setHomeShowing(true);
      const first = await launch();
      expect(prompt()).not.toBeInTheDocument();
      expect(seenNotes()).toBe('9');
      first.unmount();
      changelog(rel(10, 'Kymmenen.'));
      await launch();
      expect(prompt()).toHaveTextContent('Kymmenen.');
    });

    it('a note left without an answer comes back at the next launch', async () => {
      setHomeShowing(true);
      const first = await launch();
      expect(prompt()).toHaveTextContent('Kymmenen.');
      first.unmount();
      await launch();
      expect(prompt()).toHaveTextContent('Kymmenen.');
    });

    /** @critical - owner, 2027-01-01: the card flashed, the app reloaded, and the news was gone */
    it('a card up when the app reloads by itself: the note follows, with the same news', async () => {
      localStorage.setItem(NOTES_SEEN_KEY, '10');
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      const first = await launch();
      expect(prompt()).toHaveAttribute('data-phase', 'available');
      first.unmount(); // The reload after an hour in the background.

      registration.waiting = null;
      process.env.NEXT_PUBLIC_RELEASE_SEQ = '11';
      await launch();
      expect(prompt()).toHaveAttribute('data-phase', 'updated');
      expect(prompt()).toHaveTextContent('Yksitoista.');
    });

    it('no card comes up while the app is about to reload', async () => {
      localStorage.setItem(NOTES_SEEN_KEY, '10');
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      setReloadPending(true);
      await launch();
      expect(prompt()).not.toBeInTheDocument();
      setReloadPending(false); // The reload was called off: the card after all.
      await advance(PENDING_CHECK_MS);
      expect(prompt()).toHaveTextContent('Yksitoista.');
    });

    /** @critical - the same news never twice: whatever the answer on the card was */
    it.each(['Myöhemmin', 'Päivitä nyt'])('an answered card ("%s") counts as seen', async (answer) => {
      localStorage.setItem(NOTES_SEEN_KEY, '10');
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      const first = await launch();
      expect(prompt()).toHaveTextContent('Yksitoista.');
      fireEvent.click(screen.getByText(answer));
      await flush();
      expect(seenNotes()).toBe('11');
      first.unmount();

      registration.waiting = null;
      process.env.NEXT_PUBLIC_RELEASE_SEQ = '11';
      await launch();
      expect(prompt()).not.toBeInTheDocument();
    });

    /** @critical - the silence the owner reported */
    it('a card offered but never on screen does not count: the note follows the update', async () => {
      localStorage.setItem(NOTES_SEEN_KEY, '10');
      registration.waiting = makeWorker('new');
      const first = await launch(); // Home never in front.
      expect(prompt()).not.toBeInTheDocument();
      first.unmount();

      registration.waiting = null;
      process.env.NEXT_PUBLIC_RELEASE_SEQ = '11';
      setHomeShowing(true);
      await launch();
      expect(prompt()).toHaveAttribute('data-phase', 'updated');
      expect(prompt()).toHaveTextContent('Yksitoista.');
    });

    it('a waiting update too: the note first, then the card; one at a time', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      await launch();
      expect(screen.getAllByTestId('update-banner')).toHaveLength(1);
      expect(prompt()).toHaveAttribute('data-phase', 'updated');
      fireEvent.click(screen.getByText('Selvä'));
      await settle();
      expect(seenNotes()).toBe('10');
      expect(prompt()).toHaveAttribute('data-phase', 'available');
      expect(prompt()).toHaveTextContent('Yksitoista.');
    });

    it('a due Treenit intro waits for "Selvä"', async () => {
      resetTreenitIntroForTests();
      function IntroProbe() {
        return useTreenitIntro(true).open ? <div data-testid="intro-open" /> : null;
      }
      setHomeShowing(true);
      render(
        <>
          <ServiceWorkerRegistration />
          <IntroProbe />
        </>,
      );
      await settle();
      await advance(TREENIT_INTRO_CHECK_MS * 3);
      expect(prompt()).toHaveAttribute('data-phase', 'updated');
      expect(screen.queryByTestId('intro-open')).not.toBeInTheDocument();
      fireEvent.click(screen.getByText('Selvä'));
      await advance(TREENIT_INTRO_CHECK_MS);
      expect(screen.getByTestId('intro-open')).toBeInTheDocument();
    });
  });

  /**
   * One prompt at a time (merge check 2026-12-29: a late beforeinstallprompt opened the
   * install screen on top of the Treenit intro). What is open stays; the other waits
   * and is not lost.
   */
  describe('the install prompt with the other prompts', () => {
    function Intro() {
      const { open, answer } = useTreenitIntro(true);
      return open ? <div role="dialog" data-testid="intro-open"><button onClick={answer}>Intro later</button></div> : null;
    }
    const install = () => screen.queryByRole('alertdialog');
    const intro = () => screen.queryByTestId('intro-open');
    const launch = async () => {
      render(
        <>
          <ServiceWorkerRegistration />
          <InstallPrompt />
          <Intro />
        </>,
      );
      await settle();
    };
    /** Chrome offers the install, whenever it likes. */
    const offerInstall = async () => {
      await act(async () => {
        window.dispatchEvent(new Event('beforeinstallprompt', { cancelable: true }));
      });
      await settle();
    };
    const dismissInstall = async () => {
      const buttons = install()!.querySelectorAll('button');
      await act(async () => {
        fireEvent.click(buttons[buttons.length - 1]);
      });
      await settle();
    };

    beforeEach(() => {
      resetTreenitIntroForTests();
      Object.defineProperty(window, 'matchMedia', {
        writable: true,
        configurable: true,
        value: jest.fn().mockReturnValue({ matches: false, addEventListener: jest.fn(), removeEventListener: jest.fn() }),
      });
    });

    /** @critical */
    it('the Treenit intro is open: the install prompt waits, and shows after it', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '7');
      setHomeShowing(true);
      await launch();
      await advance(TREENIT_INTRO_CHECK_MS);
      expect(intro()).toBeInTheDocument();
      await offerInstall();
      await advance(INSTALL_PROMPT_CHECK_MS * 5);
      expect(intro()).toBeInTheDocument();
      expect(install()).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Intro later'));
      await advance(INSTALL_PROMPT_CHECK_MS);
      expect(intro()).not.toBeInTheDocument();
      expect(install()).toBeInTheDocument();
    });

    /** @critical */
    it('the install prompt is open: the intro waits, and shows after it', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '7');
      setHomeShowing(true);
      await launch();
      await offerInstall();
      expect(install()).toBeInTheDocument();
      await advance(TREENIT_INTRO_CHECK_MS * 5);
      expect(install()).toBeInTheDocument();
      expect(intro()).not.toBeInTheDocument();

      await dismissInstall();
      await advance(TREENIT_INTRO_CHECK_MS);
      expect(install()).not.toBeInTheDocument();
      expect(intro()).toBeInTheDocument();
    });

    /** @critical */
    it('the update card is open: the install prompt waits for its answer', async () => {
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      await launch();
      expect(prompt()).toHaveAttribute('data-phase', 'available');
      await offerInstall();
      await advance(INSTALL_PROMPT_CHECK_MS * 5);
      expect(prompt()).toBeInTheDocument();
      expect(install()).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Myöhemmin'));
      await advance(INSTALL_PROMPT_CHECK_MS);
      expect(prompt()).not.toBeInTheDocument();
      expect(install()).toBeInTheDocument();
    });

    /** @critical */
    it('the "Päivitetty" note is open: the install prompt waits for "Selvä"', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '10');
      localStorage.setItem(NOTES_SEEN_KEY, '9');
      setHomeShowing(true);
      await launch();
      expect(prompt()).toHaveAttribute('data-phase', 'updated');
      await offerInstall();
      await advance(INSTALL_PROMPT_CHECK_MS * 5);
      expect(prompt()).toBeInTheDocument();
      expect(install()).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Selvä'));
      await advance(INSTALL_PROMPT_CHECK_MS);
      expect(prompt()).not.toBeInTheDocument();
      expect(install()).toBeInTheDocument();
    });

    it('the install prompt is open: the update card waits for it', async () => {
      setHomeShowing(true);
      await launch();
      await offerInstall();
      expect(install()).toBeInTheDocument();
      registration.waiting = makeWorker('new');
      await backgroundFor(LATER_REARM_MS);
      await advance(PENDING_CHECK_MS * 2);
      expect(install()).toBeInTheDocument();
      expect(prompt()).not.toBeInTheDocument();

      await dismissInstall();
      await advance(PENDING_CHECK_MS);
      expect(install()).not.toBeInTheDocument();
      expect(prompt()).toHaveAttribute('data-phase', 'available');
    });

    it('on the sign-in screen (not Home) it shows, also when an update waits for Home', async () => {
      registration.waiting = makeWorker('new');
      await launch();
      await offerInstall();
      expect(prompt()).not.toBeInTheDocument();
      expect(install()).toBeInTheDocument();
    });

    it('waits for a live match to end', async () => {
      setMatchLive(true);
      await launch();
      await offerInstall();
      await advance(INSTALL_PROMPT_CHECK_MS * 3);
      expect(install()).not.toBeInTheDocument();
      setMatchLive(false);
      await advance(INSTALL_PROMPT_CHECK_MS);
      expect(install()).toBeInTheDocument();
    });
  });

  describe('test versions (Vercel preview builds)', () => {
    const originalEnv = process.env.NEXT_PUBLIC_VERCEL_ENV;
    afterEach(() => {
      if (originalEnv === undefined) delete process.env.NEXT_PUBLIC_VERCEL_ENV;
      else process.env.NEXT_PUBLIC_VERCEL_ENV = originalEnv;
    });
    const noNews = (releases: unknown[]) =>
      (global.fetch as jest.Mock).mockResolvedValue({ ok: true, json: async () => ({ releases }) });

    /** @critical */
    it.each([
      ['no newer release', [{ seq: 10, notes: { fi: ['Jo.'], en: ['Old.'] } }]],
      ['internal only', [{ seq: 11, internal: true, notes: { fi: ['x'], en: ['x'] } }]],
    ])('always asks, and Settings agrees (%s)', async (_label, releases) => {
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
      noNews(releases);
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).toHaveTextContent('TEST VERSION');
      await expect(checkForUpdateNow()).resolves.toBe('update-ready');
    });

    it('with news, the card lists the news', async () => {
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'preview';
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).toHaveTextContent('Uusi asia.');
    });

    /** @critical */
    it('production stays silent', async () => {
      process.env.NEXT_PUBLIC_VERCEL_ENV = 'production';
      noNews([{ seq: 11, internal: true, notes: { fi: ['x'], en: ['x'] } }]);
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(prompt()).not.toBeInTheDocument();
      await expect(checkForUpdateNow()).resolves.toBe('internal-update');
    });
  });

  describe('"Uutta: Treenit" decided at launch (r25)', () => {
    beforeEach(() => resetTreenitIntroForTests());

    /** @critical an existing coach's first launch of a new release: the intro becomes due */
    it('an existing device updating: the intro becomes due, the release marker still advances', async () => {
      localStorage.setItem(SEEN_RELEASE_KEY, '7');
      setHomeShowing(true);
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('due');
      expect(localStorage.getItem(SEEN_RELEASE_KEY)).toBe('10');
      expect(prompt()).not.toBeInTheDocument();
    });

    /**
     * r30 verifier FAIL 2: after a restore both waited, and the intro opened on top of
     * the prompt (the prompt is role="status", so the dialog check let it through).
     * @critical
     */
    it('a waiting update and a due intro: only the prompt; after "Myöhemmin" the intro', async () => {
      function IntroProbe() {
        const intro = useTreenitIntro(true);
        return intro.open ? <div data-testid="intro-open" /> : null;
      }
      localStorage.setItem(SEEN_RELEASE_KEY, '7'); // an existing device: the intro is due
      registration.waiting = makeWorker('new');
      setHomeShowing(true);
      render(
        <>
          <ServiceWorkerRegistration />
          <IntroProbe />
        </>,
      );
      await settle();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('due');
      await advance(TREENIT_INTRO_CHECK_MS * 4);
      expect(prompt()).toBeInTheDocument();
      expect(screen.queryByTestId('intro-open')).not.toBeInTheDocument();

      fireEvent.click(screen.getByText('Myöhemmin'));
      await advance(TREENIT_INTRO_CHECK_MS);
      expect(prompt()).not.toBeInTheDocument();
      expect(screen.getByTestId('intro-open')).toBeInTheDocument();
    });

    it('"Päivitä nyt": no intro before the reload (it stays due for after it)', async () => {
      function IntroProbe() {
        const intro = useTreenitIntro(true);
        return intro.open ? <div data-testid="intro-open" /> : null;
      }
      localStorage.setItem(SEEN_RELEASE_KEY, '7');
      const worker = makeWorker('new');
      registration.waiting = worker;
      setHomeShowing(true);
      render(
        <>
          <ServiceWorkerRegistration />
          <IntroProbe />
        </>,
      );
      await settle();
      fireEvent.click(screen.getByText('Päivitä nyt'));
      await advance(TREENIT_INTRO_CHECK_MS * 4);
      expect(screen.queryByTestId('intro-open')).not.toBeInTheDocument();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('due');
    });

    /** @critical new sign-ups never see it */
    it('a fresh install: never due, not even after a later update', async () => {
      setHomeShowing(true);
      const { unmount } = render(<ServiceWorkerRegistration />);
      await settle();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('seen');
      unmount();
      localStorage.setItem(SEEN_RELEASE_KEY, '7');
      render(<ServiceWorkerRegistration />);
      await settle();
      expect(localStorage.getItem(TREENIT_INTRO_KEY)).toBe('seen');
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

    it('nothing on Home: no blockers, a calm moment', () => {
      setHomeShowing(true);
      expect(updateBlockers()).toEqual([]);
      expect(isSafeToApplyUpdate()).toBe(true);
      setMatchLive(true);
      expect(isSafeToApplyUpdate()).toBe(false);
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
  });
});
