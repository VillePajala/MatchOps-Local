/**
 * The Settings -> Data error-reporting switch as Sentry reads it: account
 * value -> in-memory flag + per-device cache + listeners.
 * @critical
 */
import {
  applyDiagnosticsPreference,
  diagnosticsEnabledFromSettings,
  DIAGNOSTICS_OFF_COOKIE,
  isDiagnosticsEnabled,
  isSessionReplayEnabled,
  onDiagnosticsPreferenceChange,
  onSessionReplayPreferenceChange,
  resetDiagnosticsPreferenceForTests,
  setSessionReplayEnabled,
} from '../diagnosticsPreference';

const CACHE_KEY = 'matchops_diagnostics_enabled';

beforeEach(() => {
  localStorage.clear();
  resetDiagnosticsPreferenceForTests();
});

describe('diagnosticsEnabledFromSettings', () => {
  it('is on unless the account explicitly turned it off', () => {
    expect(diagnosticsEnabledFromSettings(undefined)).toBe(true);
    expect(diagnosticsEnabledFromSettings(null)).toBe(true);
    expect(diagnosticsEnabledFromSettings({})).toBe(true);
    expect(diagnosticsEnabledFromSettings({ diagnosticsEnabled: true })).toBe(true);
    expect(diagnosticsEnabledFromSettings({ diagnosticsEnabled: false })).toBe(false);
  });
});

describe('applyDiagnosticsPreference', () => {
  it('defaults to on with nothing cached', () => {
    expect(isDiagnosticsEnabled()).toBe(true);
  });

  it('turns off immediately, caches the choice and tells listeners once', () => {
    const listener = jest.fn();
    onDiagnosticsPreferenceChange(listener);

    applyDiagnosticsPreference(false);
    applyDiagnosticsPreference(false);

    expect(isDiagnosticsEnabled()).toBe(false);
    expect(localStorage.getItem(CACHE_KEY)).toBe('false');
    expect(listener).toHaveBeenCalledTimes(1);
    expect(listener).toHaveBeenCalledWith(false);
  });

  /** @edge-case - the next app start must not report before settings load */
  it('starts off on the next start when the device last saw it off', () => {
    localStorage.setItem(CACHE_KEY, 'false');
    resetDiagnosticsPreferenceForTests();
    expect(isDiagnosticsEnabled()).toBe(false);
  });

  it('turns back on and notifies', () => {
    applyDiagnosticsPreference(false);
    const listener = jest.fn();
    const unsubscribe = onDiagnosticsPreferenceChange(listener);
    applyDiagnosticsPreference(true);
    expect(isDiagnosticsEnabled()).toBe(true);
    expect(listener).toHaveBeenCalledWith(true);

    unsubscribe();
    applyDiagnosticsPreference(false);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  /** @edge-case */
  it('a throwing listener does not stop the switch', () => {
    onDiagnosticsPreferenceChange(() => {
      throw new Error('boom');
    });
    const second = jest.fn();
    onDiagnosticsPreferenceChange(second);
    applyDiagnosticsPreference(false);
    expect(isDiagnosticsEnabled()).toBe(false);
    expect(second).toHaveBeenCalledWith(false);
  });
});

/** Legal review P6: CSP reports follow the switch through a cookie. */
describe('diagnostics-off cookie', () => {
  const hasOffCookie = () => document.cookie.split('; ').includes(`${DIAGNOSTICS_OFF_COOKIE}=1`);

  /** @critical */
  it('is set while error reporting is off and cleared when it is on again', () => {
    expect(hasOffCookie()).toBe(false);
    applyDiagnosticsPreference(false);
    expect(hasOffCookie()).toBe(true);
    applyDiagnosticsPreference(true);
    expect(hasOffCookie()).toBe(false);
  });

  /** @edge-case - a device that last saw it off sets the cookie at start. */
  it('is restored from the device cache at start', () => {
    localStorage.setItem(CACHE_KEY, 'false');
    resetDiagnosticsPreferenceForTests();
    expect(hasOffCookie()).toBe(true);
  });
});

/** Legal review P7: session replays are a separate, per-device opt-in. */
describe('session replay preference', () => {
  const REPLAY_KEY = 'matchops_session_replay_enabled';

  /** @critical - off unless the coach allowed it on this device. */
  it('is off by default, even while error reporting is on', () => {
    expect(isDiagnosticsEnabled()).toBe(true);
    expect(isSessionReplayEnabled()).toBe(false);
  });

  it('stores the choice on this device and notifies once per change', () => {
    const listener = jest.fn();
    onSessionReplayPreferenceChange(listener);
    setSessionReplayEnabled(true);
    setSessionReplayEnabled(true);
    expect(isSessionReplayEnabled()).toBe(true);
    expect(localStorage.getItem(REPLAY_KEY)).toBe('true');
    expect(listener).toHaveBeenCalledTimes(1);

    setSessionReplayEnabled(false);
    expect(localStorage.getItem(REPLAY_KEY)).toBe('false');
    expect(listener).toHaveBeenLastCalledWith(false);
  });

  it('is read back from the device at the next start', () => {
    localStorage.setItem(REPLAY_KEY, 'true');
    resetDiagnosticsPreferenceForTests();
    expect(isSessionReplayEnabled()).toBe(true);
  });

  /** @edge-case - changing the replay choice never touches error reporting. */
  it('is independent of the error-reporting switch', () => {
    const diagnostics = jest.fn();
    onDiagnosticsPreferenceChange(diagnostics);
    setSessionReplayEnabled(true);
    expect(diagnostics).not.toHaveBeenCalled();
    expect(isDiagnosticsEnabled()).toBe(true);
  });
});
