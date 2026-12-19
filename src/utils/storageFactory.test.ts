/**
 * Comprehensive Storage Factory tests with all identified issues fixed
 */

// Polyfill structuredClone for Node.js < 17
if (typeof structuredClone === 'undefined') {
  global.structuredClone = (obj: unknown) => JSON.parse(JSON.stringify(obj));
}

// Import fake-indexeddb BEFORE any other imports to polyfill IndexedDB
import 'fake-indexeddb/auto';

import {
  StorageFactory,
  createStorageAdapter,
  getStorageConfig,
  updateStorageConfig,
  MAX_MIGRATION_FAILURES,
  TransientStorageError,
  TRANSIENT_STORAGE_OPEN_MESSAGE,
  isTransientStorageError,
} from './storageFactory';
import { StorageError, StorageErrorType } from './storageAdapter';
import * as Sentry from '@sentry/nextjs';

jest.mock('@sentry/nextjs', () => ({
  addBreadcrumb: jest.fn(),
  captureException: jest.fn(),
}));

// Create fresh store for each test
let testStore: { [key: string]: string } = {};

// Note: fake-indexeddb provides full IndexedDB implementation in global scope
// Tests can now use real IndexedDB operations

// Mock IndexedDBKvAdapter with proper storage behavior
jest.mock('./indexedDbKvAdapter', () => {
  return {
    IndexedDBKvAdapter: jest.fn().mockImplementation(() => {
      // Create a fresh mock store for each adapter instance
      const mockStore = new Map<string, string>();

      // Create a new object instance each time to support cache invalidation testing
      return {
        getItem: jest.fn().mockImplementation(async (key: string) => {
          return mockStore.get(key) || null;
        }),
        setItem: jest.fn().mockImplementation(async (key: string, value: string) => {
          mockStore.set(key, value);
        }),
        removeItem: jest.fn().mockImplementation(async (key: string) => {
          mockStore.delete(key);
        }),
        clear: jest.fn().mockImplementation(async () => {
          mockStore.clear();
        }),
        getAllKeys: jest.fn().mockImplementation(async () => {
          return Array.from(mockStore.keys());
        }),
        getBackendName: jest.fn().mockReturnValue('indexedDB'),
        // close method for proper disposal (optional per interface)
        close: jest.fn().mockImplementation(async () => {
          mockStore.clear();
        }),
        // Add a unique ID to ensure different instances
        _mockId: Math.random()
      };
    })
  };
});

// Mock localStorage utilities
jest.mock('./localStorage', () => ({
  getLocalStorageItem: jest.fn((key: string) => testStore[key] || null),
  setLocalStorageItem: jest.fn((key: string, value: string) => {
    testStore[key] = value;
  }),
  removeLocalStorageItem: jest.fn((key: string) => {
    delete testStore[key];
  }),
  clearLocalStorage: jest.fn(() => {
    testStore = {};
  }),
  getStorage: jest.fn(() => ({
    getItem: (key: string) => testStore[key] || null,
    setItem: (key: string, value: string) => { testStore[key] = value; },
    removeItem: (key: string) => { delete testStore[key]; },
    clear: () => { testStore = {}; },
    length: Object.keys(testStore).length,
    key: (index: number) => Object.keys(testStore)[index] || null
  }))
}));

// Mock logger
jest.mock('./logger', () => ({
  createLogger: jest.fn(() => ({
    debug: jest.fn(),
    log: jest.fn(),
    info: jest.fn(),
    warn: jest.fn(),
    error: jest.fn()
  }))
}));


describe('StorageFactory Core Functionality', () => {
  let factory: StorageFactory;

  beforeEach(async () => {
    // Clear test store and reset to defaults
    testStore = {};
    factory = new StorageFactory();
    // Reset to default configuration
    await factory.resetToDefaults();
    jest.clearAllMocks();
  });

  describe('Configuration Management', () => {
    test('should return default configuration', async () => {
      const config = await factory.getStorageConfig();

      expect(config.mode).toBe('localStorage'); // Starts with localStorage, triggers migration check
      expect(config.version).toBe('1.0.0');
      expect(config.migrationState).toBe('not-started');
      expect(config.migrationFailureCount).toBe(0);
    });

    test('should update configuration', async () => {
      await factory.updateStorageConfig({
        mode: 'indexedDB',
        version: '2.0.0'
      });

      const config = await factory.getStorageConfig();
      expect(config.mode).toBe('indexedDB');
      expect(config.version).toBe('2.0.0');
    });
  });

  describe('Adapter Creation', () => {
    test('should create IndexedDB adapter by default', async () => {
      const adapter = await factory.createAdapter('indexedDB');

      // Check that adapter has the expected interface instead of instanceof (since it's mocked)
      expect(adapter).toBeDefined();
      expect(typeof adapter.getItem).toBe('function');
      expect(typeof adapter.setItem).toBe('function');
      expect(adapter.getBackendName()).toBe('indexedDB');
    });

    test('should reject localStorage adapter creation', async () => {
      await expect(factory.createAdapter('localStorage')).rejects.toThrow(
        'localStorage mode not supported. This application requires IndexedDB to function.'
      );
    });

    test('should detect IndexedDB support', async () => {
      // Mock IndexedDB as not available
      const originalIndexedDB = (global as { indexedDB?: unknown }).indexedDB;
      delete (global as { indexedDB?: unknown }).indexedDB;

      const isSupported = await factory.isIndexedDBSupported();
      expect(isSupported).toBe(false);

      // Restore
      (global as { indexedDB?: unknown }).indexedDB = originalIndexedDB;
    });
  });

  describe('Error Handling', () => {
    test('should throw error when IndexedDB is not available', async () => {
      const originalIndexedDB = (global as { indexedDB?: unknown }).indexedDB;
      delete (global as { indexedDB?: unknown }).indexedDB;

      await factory.updateStorageConfig({ mode: 'indexedDB' });

      await expect(factory.createAdapter()).rejects.toThrow(
        'IndexedDB not supported. This application requires IndexedDB to function.'
      );

      // Restore
      (global as { indexedDB?: unknown }).indexedDB = originalIndexedDB;
    });
  });

  describe('Reset Functionality', () => {
    test('should reset configuration', async () => {
      // Ensure we start with default state (localStorage, triggers migration check)
      await factory.resetToDefaults();
      const initialConfig = await factory.getStorageConfig();
      expect(initialConfig.mode).toBe('localStorage'); // Starts with localStorage, triggers migration check

      // Update some other config value to test reset
      await factory.updateStorageConfig({ version: '2.0.0' });
      const updatedConfig = await factory.getStorageConfig();
      expect(updatedConfig.version).toBe('2.0.0');

      // Reset back to defaults
      await factory.resetToDefaults();
      const resetConfig = await factory.getStorageConfig();
      expect(resetConfig.mode).toBe('localStorage'); // Starts with localStorage, triggers migration check
      expect(resetConfig.version).toBe('1.0.0'); // Version should reset too
    });
  });
});

describe('Convenience Functions', () => {
  beforeEach(async () => {
    // Clear test store and reset global factory instance
    testStore = {};
    // Reset the singleton factory to defaults
    const factory = new StorageFactory();
    await factory.resetToDefaults();
    jest.clearAllMocks();
  });

  test('should work with convenience functions', async () => {
    const adapter = await createStorageAdapter('indexedDB');

    // Check that adapter has the expected interface instead of instanceof (since it's mocked)
    expect(adapter).toBeDefined();
    expect(typeof adapter.getItem).toBe('function');
    expect(typeof adapter.setItem).toBe('function');
    expect(adapter.getBackendName()).toBe('indexedDB');

    const config = await getStorageConfig();
    expect(config.mode).toBe('localStorage'); // Config starts with localStorage, creating adapter doesn't change config

    await updateStorageConfig({ version: '2.0.0' });
    const updatedConfig = await getStorageConfig();
    expect(updatedConfig.version).toBe('2.0.0');
  });
});

describe('Advanced Features', () => {
  beforeEach(async () => {
    // Clear test store and reset to defaults
    testStore = {};
    const factory = new StorageFactory();
    await factory.resetToDefaults();
    jest.clearAllMocks();
  });

  test('should throw error when IndexedDB adapter creation fails', async () => {
    const factory = new StorageFactory();

    // Remove IndexedDB to simulate unavailability
    const originalIndexedDB = (global as { indexedDB?: unknown }).indexedDB;
    delete (global as { indexedDB?: unknown }).indexedDB;

    await factory.updateStorageConfig({
      mode: 'indexedDB',
      migrationFailureCount: MAX_MIGRATION_FAILURES
    });

    // Should throw error instead of falling back to localStorage
    await expect(factory.createAdapter()).rejects.toThrow(
      'IndexedDB not supported. This application requires IndexedDB to function.'
    );

    // Restore IndexedDB
    (global as { indexedDB?: unknown }).indexedDB = originalIndexedDB;
  });

  test('should invalidate cache when configuration changes', async () => {
    const factory = new StorageFactory();

    // First, create an adapter with default mode (indexedDB)
    const adapter1 = await factory.createAdapter('indexedDB');

    // Force cache invalidation by temporarily changing mode and back
    // Since we're in IndexedDB-only mode, we can simulate this by updating
    // the config in a way that triggers cache invalidation
    await factory.updateStorageConfig({ mode: 'indexedDB', version: '2.0.0' });

    // Since cache is only invalidated on mode change, let's force disposal
    await factory.disposeAdapter();

    // Cache should be invalidated after disposal
    const adapter2 = await factory.createAdapter();
    expect(adapter1).not.toBe(adapter2);
  });

  test('should dispose adapter properly', async () => {
    const factory = new StorageFactory();
    const adapter = await factory.createAdapter('indexedDB');

    // Spy on the close method to verify it's called
    const closeSpy = jest.spyOn(adapter as { close?: () => Promise<void> }, 'close');

    await factory.disposeAdapter();

    // Verify close() was called on the adapter
    expect(closeSpy).toHaveBeenCalled();

    // After dispose, should create new adapter
    const newAdapter = await factory.createAdapter('indexedDB');
    expect(newAdapter).not.toBe(adapter);
  });

  test('should validate version format', async () => {
    const factory = new StorageFactory();

    // Set invalid version
    testStore['storage-version'] = 'invalid-version';

    const config = await factory.getStorageConfig();
    expect(config.version).toBe('1.0.0'); // Should use default
  });

  test('should handle concurrent adapter creation', async () => {
    const factory = new StorageFactory();

    // Ensure clean state
    await factory.resetToDefaults();

    // Create multiple adapters concurrently - they should all be handled correctly
    const [adapter1, adapter2, adapter3] = await Promise.all([
      factory.createAdapter('indexedDB'),
      factory.createAdapter('indexedDB'),
      factory.createAdapter('indexedDB')
    ]);

    // All should be the same type
    expect(adapter1.getBackendName()).toBe('indexedDB');
    expect(adapter2.getBackendName()).toBe('indexedDB');
    expect(adapter3.getBackendName()).toBe('indexedDB');

    // Verify that the mutex pattern prevents race conditions
    // At least one should have succeeded, and all should work
    await Promise.all([
      adapter1.setItem('test1', 'value1'),
      adapter2.setItem('test2', 'value2'),
      adapter3.setItem('test3', 'value3')
    ]);

    const values = await Promise.all([
      adapter1.getItem('test1'),
      adapter2.getItem('test2'),
      adapter3.getItem('test3')
    ]);

    expect(values).toEqual(['value1', 'value2', 'value3']);
  });

  test('should close adapter when mode changes (resource leak fix)', async () => {
    const factory = new StorageFactory();

    // Create initial adapter
    const adapter1 = await factory.createAdapter('indexedDB');

    // Spy on close method
    const closeSpy = jest.spyOn(adapter1 as { close?: () => Promise<void> }, 'close');

    // Change mode (in real scenario this would switch between localStorage and indexedDB,
    // but in IndexedDB-only mode we simulate by changing the config)
    await factory.updateStorageConfig({ mode: 'indexedDB', version: '2.0.0' });

    // Verify that close() was called on the OLD adapter
    // This was the bug: adapter was nulled before disposal, so close() was never called
    expect(closeSpy).toHaveBeenCalled();

    // New adapter should be created
    const adapter2 = await factory.createAdapter();
    expect(adapter2).not.toBe(adapter1);
  });
});

describe('Integration Tests', () => {
  beforeEach(async () => {
    // Clear test store and reset to defaults
    testStore = {};
    const factory = new StorageFactory();
    await factory.resetToDefaults();
    jest.clearAllMocks();
  });

  test('should work end-to-end with IndexedDB', async () => {
    const adapter = await createStorageAdapter('indexedDB');

    await adapter.setItem('test-key', 'test-value');
    const value = await adapter.getItem('test-key');
    expect(value).toBe('test-value');

    await adapter.removeItem('test-key');
    const afterRemove = await adapter.getItem('test-key');
    expect(afterRemove).toBeNull();
  });

  test('should handle IndexedDB mode configuration (IndexedDB-only)', async () => {
    const factory = new StorageFactory();

    // IndexedDB-only architecture: no fallbacks, must use IndexedDB
    await factory.updateStorageConfig({ mode: 'indexedDB' });
    const adapter = await factory.createAdapter();

    // Should create IndexedDB adapter only (no localStorage fallback)
    expect(adapter.getBackendName()).toBe('indexedDB');

    // Verify the adapter works correctly
    await adapter.setItem('test-indexeddb', 'test-value');
    const value = await adapter.getItem('test-indexeddb');
    expect(value).toBe('test-value');

    // Configuration should remain IndexedDB
    const config = await factory.getStorageConfig();
    expect(config.mode).toBe('indexedDB');
  });
});
/**
 * Sentry triage 2026-12: the probe answered "not supported" for a slow or
 * interrupted open (1 s timeout, AbortError on resume), and one recovered
 * hiccup became 4-6 Sentry issues. Only a missing API, SecurityError or
 * InvalidStateError means unsupported; everything else is transient.
 * @critical
 */
describe('isIndexedDBSupported classification', () => {
  type FakeRequest = {
    result?: { close: jest.Mock };
    error: { name: string; message: string } | null;
    onerror?: () => void;
    onsuccess?: () => void;
    onblocked?: () => void;
  };

  const realIndexedDB = (global as { indexedDB?: unknown }).indexedDB;
  let request: FakeRequest;
  let open: jest.Mock;
  let deleteDatabase: jest.Mock;
  let factory: StorageFactory;

  const flushMicrotasks = async () => {
    for (let i = 0; i < 20; i++) await Promise.resolve();
  };
  const fail = (name: string) => {
    request.error = { name, message: `${name} happened` };
    request.onerror?.();
  };
  const succeed = () => {
    request.result = { close: jest.fn() };
    request.onsuccess?.();
  };

  beforeEach(() => {
    jest.useFakeTimers();
    jest.clearAllMocks();
    request = { error: null };
    open = jest.fn(() => request);
    deleteDatabase = jest.fn();
    (global as { indexedDB?: unknown }).indexedDB = { open, deleteDatabase };
    factory = new StorageFactory();
  });

  afterEach(() => {
    (global as { indexedDB?: unknown }).indexedDB = realIndexedDB;
    jest.useRealTimers();
  });

  test('a successful open is supported, and the probe database is removed', async () => {
    const probe = factory.isIndexedDBSupported();
    succeed();
    await expect(probe).resolves.toBe(true);
    expect(request.result?.close).toHaveBeenCalled();
    expect(deleteDatabase).toHaveBeenCalledWith(open.mock.calls[0][0]);
  });

  test('waits 5 s, not 1 s, before calling a slow open transient', async () => {
    const probe = factory.isIndexedDBSupported();
    const outcome = probe.then(() => 'resolved', (e: unknown) => e);

    jest.advanceTimersByTime(4999);
    await flushMicrotasks();
    let settled = false;
    void outcome.then(() => { settled = true; });
    await flushMicrotasks();
    expect(settled).toBe(false);

    jest.advanceTimersByTime(1);
    const error = await outcome;
    expect(error).toBeInstanceOf(TransientStorageError);
    expect(isTransientStorageError(error)).toBe(true);
    expect((error as Error).message).toContain(TRANSIENT_STORAGE_OPEN_MESSAGE);
    expect((error as Error).message).not.toMatch(/not supported/i);
  });

  test('a slow open that finishes after the timeout still closes and deletes the probe', async () => {
    const outcome = factory.isIndexedDBSupported().catch((e: unknown) => e);
    jest.advanceTimersByTime(5000);
    await outcome;
    succeed();
    expect(request.result?.close).toHaveBeenCalled();
    expect(deleteDatabase).toHaveBeenCalled();
  });

  test('a late AbortError after the timeout does not change the answer', async () => {
    const outcome = factory.isIndexedDBSupported().catch((e: unknown) => e);
    jest.advanceTimersByTime(5000);
    expect(await outcome).toBeInstanceOf(TransientStorageError);
    expect(() => fail('AbortError')).not.toThrow();
  });

  test.each(['AbortError', 'UnknownError', 'VersionError'])('%s is transient, not unsupported', async (name) => {
    const probe = factory.isIndexedDBSupported();
    fail(name);
    const error = await probe.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(TransientStorageError);
    expect((error as Error).message).toContain(name);
  });

  test('a blocked open is transient', async () => {
    const probe = factory.isIndexedDBSupported();
    request.onblocked?.();
    await expect(probe).rejects.toBeInstanceOf(TransientStorageError);
  });

  test.each(['SecurityError', 'InvalidStateError'])('%s means storage is really unavailable', async (name) => {
    const probe = factory.isIndexedDBSupported();
    fail(name);
    await expect(probe).resolves.toBe(false);
  });

  test('open() throwing SecurityError synchronously is unavailable, not transient', async () => {
    open.mockImplementation(() => {
      throw Object.assign(new Error('denied'), { name: 'SecurityError' });
    });
    await expect(factory.isIndexedDBSupported()).resolves.toBe(false);
  });

  test('a missing indexedDB API is unavailable', async () => {
    delete (global as { indexedDB?: unknown }).indexedDB;
    await expect(factory.isIndexedDBSupported()).resolves.toBe(false);
  });

  test('a transient probe failure reaches the user adapter caller as transient, with no Sentry event', async () => {
    const creation = factory.createUserAdapter('user-1').catch((e: unknown) => e);
    fail('AbortError');
    const error = await creation;
    await flushMicrotasks();

    expect(error).toBeInstanceOf(StorageError);
    expect(isTransientStorageError(error)).toBe(true);
    expect((error as Error).message).not.toMatch(/not supported/i);
    expect(Sentry.captureException).not.toHaveBeenCalled();
  });

  test('a genuine SecurityError still reports to Sentry and names the reason', async () => {
    const creation = factory.createUserAdapter('user-1').catch((e: unknown) => e);
    fail('SecurityError');
    const error = await creation;
    await flushMicrotasks();

    expect(isTransientStorageError(error)).toBe(false);
    expect((error as Error).message).toContain('IndexedDB not supported (SecurityError)');
    expect(Sentry.captureException).toHaveBeenCalledTimes(1);
  });

  test('a timeout in the legacy adapter path stays transient through the wrappers', async () => {
    const creation = factory.createAdapter('indexedDB').catch((e: unknown) => e);
    await flushMicrotasks();
    jest.advanceTimersByTime(5000);
    const error = await creation;
    expect(isTransientStorageError(error)).toBe(true);
  });
});

describe('isTransientStorageError', () => {
  test('finds a transient error wrapped as a cause', () => {
    const inner = new TransientStorageError('probe timed out after 5000ms');
    const outer = new StorageError(StorageErrorType.ACCESS_DENIED, 'Failed to create user-scoped storage', inner);
    expect(isTransientStorageError(outer)).toBe(true);
  });

  test('does not match other errors', () => {
    expect(isTransientStorageError(new Error('IndexedDB not supported (SecurityError).'))).toBe(false);
    expect(isTransientStorageError('timeout')).toBe(false);
    expect(isTransientStorageError(undefined)).toBe(false);
  });
});
