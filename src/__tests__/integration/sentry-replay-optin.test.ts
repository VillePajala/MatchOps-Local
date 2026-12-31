/**
 * Legal review P7 (owner 2026-12-17): Sentry in the browser sends error
 * reports only. Performance tracing is gone, and session replay is a separate
 * per-device opt-in, off by default. Exercises src/instrumentation-client.ts
 * with the SDK mocked: what Sentry.init receives and how the two Settings ->
 * Data switches drive the replay without a reload.
 * @critical
 */

const replayInstance = {
  stop: jest.fn(() => Promise.resolve()),
  startBuffering: jest.fn(),
};
let sentryEnabled = false;
let activeReplay: typeof replayInstance | undefined;

const mockSentry = {
  init: jest.fn((options: { integrations?: unknown[] }) => {
    sentryEnabled = true;
    activeReplay = options.integrations?.includes(replayInstance) ? replayInstance : undefined;
  }),
  close: jest.fn(() => {
    sentryEnabled = false;
    activeReplay = undefined;
    return Promise.resolve(true);
  }),
  isEnabled: jest.fn(() => sentryEnabled),
  getReplay: jest.fn(() => activeReplay),
  addIntegration: jest.fn((integration: unknown) => {
    if (integration === replayInstance) activeReplay = replayInstance;
  }),
  replayIntegration: jest.fn(() => replayInstance),
  browserTracingIntegration: jest.fn(),
  captureRouterTransitionStart: jest.fn(),
};

type Prefs = typeof import('@/utils/diagnosticsPreference');

function loadClient(): Prefs {
  let prefs!: Prefs;
  jest.isolateModules(() => {
    prefs = jest.requireActual<Prefs>('@/utils/diagnosticsPreference');
    // The client module subscribes to the same preference module instance.
    jest.doMock('@/utils/diagnosticsPreference', () => prefs);
    // setupTests.mjs stubs @sentry/nextjs globally (and a local jest.mock does
    // not replace it), so extend that stub with the calls this module makes.
    Object.assign(require('@sentry/nextjs'), mockSentry);
    require('@/instrumentation-client');
  });
  return prefs;
}

describe('Sentry client: error reports only, replay on opt-in', () => {
  const env = { ...process.env };

  beforeEach(() => {
    jest.clearAllMocks();
    localStorage.clear();
    sentryEnabled = false;
    activeReplay = undefined;
    process.env = {
      ...env,
      NEXT_PUBLIC_SENTRY_DSN: 'https://key@o1.ingest.de.sentry.io/1',
      NEXT_PUBLIC_SENTRY_FORCE_ENABLE: 'true',
    };
  });

  afterAll(() => {
    process.env = env;
  });

  it('starts with no tracing and no replay by default', () => {
    loadClient();
    expect(mockSentry.init).toHaveBeenCalledTimes(1);
    const options = mockSentry.init.mock.calls[0][0] as Record<string, unknown>;
    expect(options.integrations).toEqual([]);
    expect(options).not.toHaveProperty('tracesSampleRate');
    expect(options).not.toHaveProperty('tracesSampler');
    expect((options.beforeSendTransaction as () => unknown)()).toBeNull();
    expect(mockSentry.browserTracingIntegration).not.toHaveBeenCalled();
    expect(mockSentry.replayIntegration).not.toHaveBeenCalled();
  });

  it('a device that allowed replays starts with the replay integration', () => {
    localStorage.setItem('matchops_session_replay_enabled', 'true');
    loadClient();
    const options = mockSentry.init.mock.calls[0][0] as { integrations: unknown[] };
    expect(options.integrations).toEqual([replayInstance]);
  });

  /** @edge-case - the sequence the review asked for: on -> off -> on, no reload. */
  it('replay on -> off -> on without a reload', () => {
    const prefs = loadClient();

    prefs.setSessionReplayEnabled(true);
    expect(mockSentry.addIntegration).toHaveBeenCalledWith(replayInstance);

    prefs.setSessionReplayEnabled(false);
    expect(replayInstance.stop).toHaveBeenCalledWith({ flush: false });

    prefs.setSessionReplayEnabled(true);
    expect(replayInstance.startBuffering).toHaveBeenCalledTimes(1);
    expect(mockSentry.addIntegration).toHaveBeenCalledTimes(1);
  });

  /** @edge-case - error reporting off then on re-creates the client with the replay. */
  it('error reporting off -> on re-initialises with the allowed replay', () => {
    const prefs = loadClient();
    prefs.setSessionReplayEnabled(true);

    prefs.applyDiagnosticsPreference(false);
    expect(replayInstance.stop).toHaveBeenCalledWith({ flush: false });
    expect(mockSentry.close).toHaveBeenCalled();

    // While reporting is off, allowing replays does not start anything.
    prefs.setSessionReplayEnabled(false);
    prefs.setSessionReplayEnabled(true);
    expect(mockSentry.addIntegration).toHaveBeenCalledTimes(1);

    prefs.applyDiagnosticsPreference(true);
    expect(mockSentry.init).toHaveBeenCalledTimes(2);
    expect((mockSentry.init.mock.calls[1][0] as { integrations: unknown[] }).integrations).toEqual([
      replayInstance,
    ]);
  });
});
