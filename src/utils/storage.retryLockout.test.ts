/**
 * CR-H8: storage adapter retry-lockout recovery.
 *
 * After MAX_RETRY_ATTEMPTS consecutive adapter-creation failures, getStorageAdapter()
 * used to be permanently locked out — the retry state only reset on a successful
 * creation, which could never happen while locked, so the whole app stayed wedged
 * ("Storage is temporarily unavailable") until a full page reload. The TTL-based
 * lockout reset must clear that state after a cooldown so the app can recover.
 *
 * This file mocks ./storageFactory to force creation failures, which is why it lives
 * separately from storage.test.ts (that suite exercises the real fake-indexeddb path).
 */

jest.mock('./storageFactory', () => {
  const actual = jest.requireActual('./storageFactory');
  return {
    createStorageAdapter: jest.fn(),
    createUserAdapter: jest.fn(),
    isTransientStorageError: actual.isTransientStorageError,
    TransientStorageError: actual.TransientStorageError,
  };
});

jest.mock('./logger', () => {
  const fns = { info: jest.fn(), warn: jest.fn(), error: jest.fn(), debug: jest.fn() };
  return {
    __esModule: true,
    default: fns,
    createLogger: jest.fn(() => fns),
  };
});

jest.mock('@sentry/nextjs', () => ({
  setContext: jest.fn(),
  captureException: jest.fn(),
  addBreadcrumb: jest.fn(),
}));

import i18n from 'i18next';
import { getStorageAdapter, clearAdapterCache, getStorageItem, setStorageItem, removeStorageItem, clearStorage, getIndexedDBErrorMessage } from './storage';
import { createStorageAdapter, TransientStorageError } from './storageFactory';
import logger from './logger';
import type { StorageAdapter } from './storageAdapter';

const mockCreate = createStorageAdapter as jest.Mock;

// Minimal stand-in adapter — getStorageAdapter only returns it, doesn't call into it.
const fakeAdapter = { getItem: jest.fn(), setItem: jest.fn() } as unknown as StorageAdapter;

describe('getStorageAdapter retry lockout recovery (CR-H8)', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(0);
    clearAdapterCache(); // reset module-global retry state between tests
    mockCreate.mockReset();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('clears the lockout after the cooldown so the adapter can recover without a reload', async () => {
    mockCreate.mockRejectedValue(new Error('IndexedDB unavailable'));

    // Failure 1 (no prior failure → allowed immediately).
    await expect(getStorageAdapter()).rejects.toThrow();
    // Failure 2 — advance past the backoff for retryCount=1 (2s).
    jest.advanceTimersByTime(2000);
    await expect(getStorageAdapter()).rejects.toThrow();
    // Failure 3 — advance past the backoff for retryCount=2 (4s). Now at MAX.
    jest.advanceTimersByTime(4000);
    await expect(getStorageAdapter()).rejects.toThrow();

    const callsAfterLockout = mockCreate.mock.calls.length;

    // Locked out: the next call is rejected WITHOUT attempting creation.
    await expect(getStorageAdapter()).rejects.toThrow(/temporarily unavailable/i);
    expect(mockCreate.mock.calls.length).toBe(callsAfterLockout);

    // After the 30s cooldown, the lockout clears and a fresh attempt is made.
    jest.advanceTimersByTime(30000);
    mockCreate.mockResolvedValueOnce(fakeAdapter);

    const adapter = await getStorageAdapter();
    expect(adapter).toBe(fakeAdapter);
    expect(mockCreate.mock.calls.length).toBe(callsAfterLockout + 1);
  });
});

/**
 * Review 10.6: the item operations returned the adapter's promise without awaiting
 * it, so a rejection skipped the retry loop - the first transient IndexedDB failure
 * was final and the user-friendly error mapping never ran.
 * @critical
 */
describe('storage item operations retry a transient failure', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    clearAdapterCache();
    mockCreate.mockReset();
  });
  afterEach(() => {
    jest.useRealTimers();
  });

  const flakyAdapter = () => {
    const transient = () => Promise.reject(new Error('Transaction aborted'));
    return {
      getItem: jest.fn().mockImplementationOnce(transient).mockResolvedValue('value'),
      setItem: jest.fn().mockImplementationOnce(transient).mockResolvedValue(undefined),
      removeItem: jest.fn().mockImplementationOnce(transient).mockResolvedValue(undefined),
      clear: jest.fn().mockImplementationOnce(transient).mockResolvedValue(undefined),
    } as unknown as StorageAdapter & Record<'getItem' | 'setItem' | 'removeItem' | 'clear', jest.Mock>;
  };

  it.each([
    ['getStorageItem', (a: ReturnType<typeof flakyAdapter>) => a.getItem, () => getStorageItem('k')],
    ['setStorageItem', (a: ReturnType<typeof flakyAdapter>) => a.setItem, () => setStorageItem('k', 'v')],
    ['removeStorageItem', (a: ReturnType<typeof flakyAdapter>) => a.removeItem, () => removeStorageItem('k')],
    ['clearStorage', (a: ReturnType<typeof flakyAdapter>) => a.clear, () => clearStorage()],
  ] as const)('%s succeeds on the retry', async (_name, op, call) => {
    const adapter = flakyAdapter();
    mockCreate.mockResolvedValue(adapter);
    const pending = call();
    await jest.advanceTimersByTimeAsync(5000);
    await pending; // rejects - and fails the test - if the retry did not happen
    expect(op(adapter)).toHaveBeenCalledTimes(2);
  });

  it('does not retry a full disk, and keeps the error name for callers', async () => {
    const quota = Object.assign(new Error('The quota has been exceeded.'), { name: 'QuotaExceededError' });
    const adapter = { setItem: jest.fn().mockRejectedValue(quota) } as unknown as StorageAdapter;
    mockCreate.mockResolvedValue(adapter);
    const error = (await setStorageItem('k', 'v').catch((e: unknown) => e)) as Error;
    expect((adapter as unknown as { setItem: jest.Mock }).setItem).toHaveBeenCalledTimes(1);
    expect(error.name).toBe('QuotaExceededError');
    expect(error.message).toMatch(/storage is full/i);
    expect(error.cause).toBe(quota);
  });

  it('gives up with a user-friendly error after the last attempt', async () => {
    const adapter = { getItem: jest.fn().mockRejectedValue(new Error('Operation timed out')) } as unknown as StorageAdapter;
    mockCreate.mockResolvedValue(adapter);
    const pending = getStorageItem('k');
    const settled = pending.catch((e: unknown) => e);
    await jest.advanceTimersByTimeAsync(20000);
    const error = (await settled) as Error;
    expect(error).toBeInstanceOf(Error);
    expect(error.message).toMatch(/took too long/i); // the user-friendly mapping ran
    expect((adapter as unknown as { getItem: jest.Mock }).getItem).toHaveBeenCalledTimes(3);
  });
});

/**
 * Sentry triage 2026-12: a slow or interrupted IndexedDB open used to read as
 * "your browser does not support storage" (English only) and to send an error
 * at several layers. Now: the coach sees "close and reopen" in their language,
 * and one Sentry error goes out only after the last retry, with diagnostics.
 * @critical
 */
describe('transient storage open failures', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.setSystemTime(0);
    clearAdapterCache();
    mockCreate.mockReset();
    jest.clearAllMocks();
  });

  afterEach(async () => {
    await i18n.changeLanguage('en');
    jest.useRealTimers();
  });

  const transient = () =>
    new Error('Failed to create storage adapter: IndexedDB temporarily unavailable (probe timed out after 5000ms)', {
      cause: new TransientStorageError('probe timed out after 5000ms'),
    });

  it('tells the coach to reopen the app, not that the browser is unsupported', async () => {
    mockCreate.mockRejectedValue(transient());
    const error = (await getStorageAdapter().catch((e: unknown) => e)) as Error;
    expect(error.message).toMatch(/Close the app and open it again/);
    expect(error.message).not.toMatch(/does not support|private/i);
  });

  it('shows the message in Finnish when the app is in Finnish', async () => {
    await i18n.changeLanguage('fi');
    mockCreate.mockRejectedValue(transient());
    const error = (await getStorageAdapter().catch((e: unknown) => e)) as Error;
    expect(error.message).toMatch(/^Tallennustilaa ei saatu auki\. Sulje sovellus ja avaa se uudelleen\./);
  });

  it('warns on the early attempts and sends one error after the last, with diagnostics', async () => {
    mockCreate.mockRejectedValue(transient());

    await expect(getStorageAdapter()).rejects.toThrow();
    jest.advanceTimersByTime(2000);
    await expect(getStorageAdapter()).rejects.toThrow();
    expect(logger.error).not.toHaveBeenCalled();
    expect(logger.warn).toHaveBeenCalledTimes(2);

    jest.advanceTimersByTime(4000);
    await expect(getStorageAdapter()).rejects.toThrow();
    await jest.runAllTimersAsync(); // let the diagnostics promise settle

    expect(logger.error).toHaveBeenCalledTimes(1);
    const [message, err, extra] = (logger.error as jest.Mock).mock.calls[0];
    expect(message).toMatch(/attempt 3\/3/);
    expect(err).toBeInstanceOf(Error);
    expect(extra).toEqual({ storageDiagnostics: expect.objectContaining({ indexedDBExists: expect.any(Boolean) }) });
  });

  it('keeps the private-mode message for a genuine SecurityError', () => {
    expect(getIndexedDBErrorMessage('IndexedDB not supported (SecurityError). This application requires IndexedDB to function.'))
      .toMatch(/private browsing/);
  });

  it('keeps the private-mode message in Finnish too', async () => {
    await i18n.changeLanguage('fi');
    expect(getIndexedDBErrorMessage('IndexedDB not supported (InvalidStateError).'))
      .toMatch(/yksityisessä selaustilassa/);
  });

  it('keeps the unsupported-browser message when the API exists and the probe found no reason', () => {
    const g = global as { indexedDB?: unknown };
    const original = g.indexedDB;
    g.indexedDB = {};
    try {
      expect(getIndexedDBErrorMessage('IndexedDB not supported. This application requires IndexedDB to function.'))
        .toMatch(/does not support/);
    } finally {
      g.indexedDB = original;
    }
  });

  it('uses the private-mode message when the API is missing entirely', () => {
    const g = global as { indexedDB?: unknown };
    const original = g.indexedDB;
    delete g.indexedDB;
    try {
      expect(getIndexedDBErrorMessage('IndexedDB not supported.')).toMatch(/private browsing/);
    } finally {
      g.indexedDB = original;
    }
  });
});
