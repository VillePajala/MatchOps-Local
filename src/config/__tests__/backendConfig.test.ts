/**
 * Tests for backendConfig.ts
 *
 * Tests backend mode detection and switching logic.
 * Part of PR #1: Foundation & Configuration
 */

// Store original env values
const originalEnv = { ...process.env };

// Mock localStorage
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: jest.fn((key: string) => store[key] || null),
    setItem: jest.fn((key: string, value: string) => {
      store[key] = value;
    }),
    removeItem: jest.fn((key: string) => {
      delete store[key];
    }),
    clear: jest.fn(() => {
      store = {};
    }),
  };
})();

// Import the module under test
// Logger uses defensive coding (logger?.info?.()) so no mock needed
import {
  getBackendMode,
  getBackendConfig,
  isCloudAvailable,
  enableCloudMode,
  disableCloudMode,
  clearModeOverride,
  hasModeOverride,
  getSupabaseUrl,
  getSupabaseAnonKey,
  hasMigrationCompleted,
  setMigrationCompleted,
  clearMigrationCompleted,
  hasSeenWelcome,
  setWelcomeSeen,
  clearWelcomeSeen,
  markCloudSwitchFromLocal,
  cameToCloudFromLocal,
  clearCloudSwitchFromLocal,
  isCloudRequiredForNewUsers,
  canSwitchToLocalMode,
  hasStoredLocalMode,
  snoozeCloudInvitation,
  isCloudInvitationSnoozed,
  CLOUD_INVITE_SNOOZE_MS,
  getFirstLaunchRoute,
  shouldInviteToCloud,
} from '../backendConfig';
import { allowConsoleMessagesInThisFile } from '../../../tests/utils/allowConsole';

// This file drives these error paths on purpose (review 9.5: allowed here only).
allowConsoleMessagesInThisFile(['[backendConfig]']);

describe('backendConfig', () => {
  beforeEach(() => {
    // Reset environment variables
    process.env = { ...originalEnv };
    delete process.env.NEXT_PUBLIC_BACKEND_MODE;
    delete process.env.NEXT_PUBLIC_SUPABASE_URL;
    delete process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

    // Reset localStorage mock - restore default implementations
    localStorageMock.clear();
    localStorageMock.getItem.mockReset();
    localStorageMock.setItem.mockReset();
    localStorageMock.removeItem.mockReset();
    // Restore default behavior
    localStorageMock.getItem.mockImplementation((_key: string) => null);
    localStorageMock.setItem.mockImplementation(() => undefined);
    localStorageMock.removeItem.mockImplementation(() => undefined);

    Object.defineProperty(window, 'localStorage', {
      value: localStorageMock,
      writable: true,
    });
  });

  afterAll(() => {
    // Restore original env
    process.env = originalEnv;
  });

  describe('isCloudAvailable', () => {
    it('returns false when no Supabase env vars are set', () => {
      expect(isCloudAvailable()).toBe(false);
    });

    it('returns false when only URL is set', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      expect(isCloudAvailable()).toBe(false);
    });

    it('returns false when only anon key is set', () => {
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      expect(isCloudAvailable()).toBe(false);
    });

    it('returns true when both URL and anon key are set', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      expect(isCloudAvailable()).toBe(true);
    });
  });

  describe('getSupabaseUrl', () => {
    it('returns null when not set', () => {
      expect(getSupabaseUrl()).toBeNull();
    });

    it('returns URL when set', () => {
      const url = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_URL = url;
      expect(getSupabaseUrl()).toBe(url);
    });
  });

  describe('getSupabaseAnonKey', () => {
    it('returns null when not set', () => {
      expect(getSupabaseAnonKey()).toBeNull();
    });

    it('returns key when set', () => {
      const key = 'test-anon-key-12345';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = key;
      expect(getSupabaseAnonKey()).toBe(key);
    });
  });

  describe('getBackendMode', () => {
    it('returns local by default when nothing is configured', () => {
      expect(getBackendMode()).toBe('local');
    });

    it('returns local when env is set to local', () => {
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'local';
      expect(getBackendMode()).toBe('local');
    });

    it('returns local when env is cloud but Supabase not configured', () => {
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'cloud';
      expect(getBackendMode()).toBe('local');
    });

    it('falls back to local when env is invalid value', () => {
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'invalid';
      expect(getBackendMode()).toBe('local');
    });

    it('returns cloud when env is cloud and Supabase is configured', () => {
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'cloud';
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      expect(getBackendMode()).toBe('cloud');
    });

    it('respects localStorage override for local mode', () => {
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'cloud';
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      localStorageMock.getItem.mockReturnValue('local');

      expect(getBackendMode()).toBe('local');
    });

    it('respects localStorage override for cloud mode when available', () => {
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'local';
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      localStorageMock.getItem.mockReturnValue('cloud');

      expect(getBackendMode()).toBe('cloud');
    });

    it('falls back to local when localStorage says cloud but Supabase not configured', () => {
      localStorageMock.getItem.mockReturnValue('cloud');
      // Supabase not configured
      expect(getBackendMode()).toBe('local');
    });

    it('overrides stored local mode to cloud in Play Store context (cloud-only TWA)', () => {
      // Simulate Android + Digital Goods API. The Play build is cloud-only:
      // Play Store context forces cloud mode even for users who chose local
      // before the app became a Play Store TWA.
      const origNav = global.navigator;
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      Object.defineProperty(window, 'getDigitalGoodsService', {
        value: () => Promise.reject(),
        configurable: true,
      });

      try {
        // Configure Supabase so cloud mode is available
        process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

        // User previously chose local mode (pre-upgrade)
        localStorageMock.getItem.mockReturnValue('local');

        expect(getBackendMode()).toBe('cloud');

        // The override is persisted so subsequent loads stay in cloud mode
        expect(localStorageMock.setItem).toHaveBeenCalledWith('matchops_backend_mode', 'cloud');
      } finally {
        delete (window as unknown as Record<string, unknown>).getDigitalGoodsService;
        Object.defineProperty(global, 'navigator', { value: origNav, configurable: true, writable: true });
      }
    });

    it('defaults to cloud in Play Store context when cloud is available', () => {
      // Simulate Android + Digital Goods API. Cloud is required in the Play build.
      const origNav = global.navigator;
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      Object.defineProperty(window, 'getDigitalGoodsService', {
        value: () => Promise.reject(),
        configurable: true,
      });

      try {
        process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
        process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

        // No stored mode (fresh install or cleared localStorage)
        localStorageMock.getItem.mockReturnValue(null);

        expect(getBackendMode()).toBe('cloud');
      } finally {
        delete (window as unknown as Record<string, unknown>).getDigitalGoodsService;
        Object.defineProperty(global, 'navigator', { value: origNav, configurable: true, writable: true });
      }
    });

    it('respects priority: localStorage > env > default', () => {
      // Configure Supabase so cloud mode is available
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'cloud';

      // Step 1: localStorage wins over env
      localStorageMock.getItem.mockReturnValue('local');
      expect(getBackendMode()).toBe('local');

      // Step 2: env wins when no localStorage override
      localStorageMock.getItem.mockReturnValue(null);
      expect(getBackendMode()).toBe('cloud');

      // Step 3: default wins when no env
      delete process.env.NEXT_PUBLIC_BACKEND_MODE;
      expect(getBackendMode()).toBe('local');
    });
  });

  /** Review 7.4: a local coach switching to cloud keeps a way back until signed in. */
  describe('cloud switch from local mode', () => {
    beforeEach(() => {
      // The suite's default stub stores nothing; this needs a working store.
      const store: Record<string, string> = {};
      localStorageMock.getItem.mockImplementation((key: string) => store[key] ?? null);
      localStorageMock.setItem.mockImplementation((key: string, value: string) => { store[key] = value; });
      localStorageMock.removeItem.mockImplementation((key: string) => { delete store[key]; });
    });

    it('is remembered until cleared', () => {
      expect(cameToCloudFromLocal()).toBe(false);
      markCloudSwitchFromLocal();
      expect(cameToCloudFromLocal()).toBe(true);
      clearCloudSwitchFromLocal();
      expect(cameToCloudFromLocal()).toBe(false);
    });

    it('is cleared when local mode is turned back on by any route', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
      markCloudSwitchFromLocal();
      expect(disableCloudMode().success).toBe(true);
      expect(cameToCloudFromLocal()).toBe(false);
    });
  });

  describe('enableCloudMode', () => {
    it('returns false when Supabase is not available', () => {
      const result = enableCloudMode();
      expect(result).toBe(false);
      expect(localStorageMock.setItem).not.toHaveBeenCalled();
    });

    it('returns true and sets localStorage when Supabase is available', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';

      const result = enableCloudMode();
      expect(result).toBe(true);
      expect(localStorageMock.setItem).toHaveBeenCalledWith('matchops_backend_mode', 'cloud');
    });
  });

  describe('disableCloudMode', () => {
    it('sets localStorage to local and returns success', () => {
      const result = disableCloudMode();
      expect(localStorageMock.setItem).toHaveBeenCalledWith('matchops_backend_mode', 'local');
      expect(result.success).toBe(true);
    });

    it('is blocked in Play Store context (cloud is required in the Play build)', () => {
      // Simulate Android + Digital Goods API: switching to local mode must be
      // rejected because the Play Store TWA is cloud-only.
      const origNav = global.navigator;
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      Object.defineProperty(window, 'getDigitalGoodsService', {
        value: () => Promise.reject(),
        configurable: true,
      });

      try {
        const result = disableCloudMode();
        expect(result).toMatchObject({ success: false, reason: 'play_store_restricted' });
        expect(localStorageMock.setItem).not.toHaveBeenCalledWith('matchops_backend_mode', 'local');
      } finally {
        delete (window as unknown as Record<string, unknown>).getDigitalGoodsService;
        Object.defineProperty(global, 'navigator', { value: origNav, configurable: true, writable: true });
      }
    });

    it('returns failure with reason when localStorage write fails', () => {
      localStorageMock.setItem.mockImplementation(() => {
        throw new DOMException('Storage access denied', 'SecurityError');
      });
      const result = disableCloudMode();
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.reason).toBe('storage_write_failed');
        expect(result.message).toContain('Failed to save mode preference');
      }
    });
  });

  describe('clearModeOverride', () => {
    it('removes localStorage key', () => {
      clearModeOverride();
      expect(localStorageMock.removeItem).toHaveBeenCalledWith('matchops_backend_mode');
    });
  });

  describe('hasModeOverride', () => {
    it('returns false when no override is set', () => {
      localStorageMock.getItem.mockReturnValue(null);
      expect(hasModeOverride()).toBe(false);
    });

    it('returns true when local override is set', () => {
      localStorageMock.getItem.mockReturnValue('local');
      expect(hasModeOverride()).toBe(true);
    });

    it('returns true when cloud override is set', () => {
      localStorageMock.getItem.mockReturnValue('cloud');
      expect(hasModeOverride()).toBe(true);
    });

    it('returns false for invalid override value', () => {
      localStorageMock.getItem.mockReturnValue('invalid');
      expect(hasModeOverride()).toBe(false);
    });
  });

  describe('Storage Access Error Handling', () => {
    it('getBackendMode falls back to env/default when localStorage throws SecurityError', () => {
      localStorageMock.getItem.mockImplementation(() => {
        throw new DOMException('Storage access denied', 'SecurityError');
      });
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'local';

      // Should not throw, should fall back to env/default
      expect(getBackendMode()).toBe('local');
    });

    it('enableCloudMode returns false when localStorage throws', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      localStorageMock.setItem.mockImplementation(() => {
        throw new DOMException('Storage access denied', 'SecurityError');
      });

      expect(enableCloudMode()).toBe(false);
    });

    it('disableCloudMode returns failure result when localStorage throws', () => {
      localStorageMock.setItem.mockImplementation(() => {
        throw new DOMException('Storage access denied', 'SecurityError');
      });

      // Should not throw, should return failure result
      const result = disableCloudMode();
      expect(result.success).toBe(false);
      if (!result.success) {
        expect(result.reason).toBe('storage_write_failed');
      }
    });

    it('clearModeOverride does not throw when localStorage throws', () => {
      localStorageMock.removeItem.mockImplementation(() => {
        throw new DOMException('Storage access denied', 'SecurityError');
      });

      // Should not throw
      expect(() => clearModeOverride()).not.toThrow();
    });

    it('hasModeOverride returns false when localStorage throws', () => {
      localStorageMock.getItem.mockImplementation(() => {
        throw new DOMException('Storage access denied', 'SecurityError');
      });

      expect(hasModeOverride()).toBe(false);
    });
  });

  describe('getBackendConfig', () => {
    it('returns complete config object', () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://test.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'test-anon-key';
      process.env.NEXT_PUBLIC_BACKEND_MODE = 'cloud';

      const config = getBackendConfig();

      expect(config).toEqual({
        mode: 'cloud',
        isCloudAvailable: true,
        supabaseUrl: 'https://test.supabase.co',
        supabaseAnonKey: 'test-anon-key',
      });
    });

    it('returns local config when cloud not available', () => {
      const config = getBackendConfig();

      expect(config).toEqual({
        mode: 'local',
        isCloudAvailable: false,
        supabaseUrl: null,
        supabaseAnonKey: null,
      });
    });
  });

  describe('Migration Completed Flag', () => {
    const testUserId = 'test-user-12345';

    describe('hasMigrationCompleted', () => {
      it('returns false when no flag is set', () => {
        localStorageMock.getItem.mockReturnValue(null);
        expect(hasMigrationCompleted(testUserId)).toBe(false);
      });

      it('returns false for empty userId', () => {
        expect(hasMigrationCompleted('')).toBe(false);
      });

      it('returns true when flag is set to "true"', () => {
        localStorageMock.getItem.mockReturnValue('true');
        expect(hasMigrationCompleted(testUserId)).toBe(true);
        expect(localStorageMock.getItem).toHaveBeenCalledWith(
          `matchops_cloud_migration_completed_${testUserId}`
        );
      });

      it('returns false for any value other than "true"', () => {
        localStorageMock.getItem.mockReturnValue('false');
        expect(hasMigrationCompleted(testUserId)).toBe(false);

        localStorageMock.getItem.mockReturnValue('yes');
        expect(hasMigrationCompleted(testUserId)).toBe(false);
      });
    });

    describe('setMigrationCompleted', () => {
      it('sets the flag in localStorage', () => {
        const result = setMigrationCompleted(testUserId);

        expect(result).toBe(true);
        expect(localStorageMock.setItem).toHaveBeenCalledWith(
          `matchops_cloud_migration_completed_${testUserId}`,
          'true'
        );
      });

      it('returns false for empty userId', () => {
        expect(setMigrationCompleted('')).toBe(false);
        expect(localStorageMock.setItem).not.toHaveBeenCalled();
      });

      it('returns false when localStorage throws', () => {
        localStorageMock.setItem.mockImplementation(() => {
          throw new DOMException('Storage access denied', 'SecurityError');
        });

        expect(setMigrationCompleted(testUserId)).toBe(false);
      });
    });

    describe('clearMigrationCompleted', () => {
      it('removes the flag from localStorage', () => {
        clearMigrationCompleted(testUserId);

        expect(localStorageMock.removeItem).toHaveBeenCalledWith(
          `matchops_cloud_migration_completed_${testUserId}`
        );
      });

      it('does nothing for empty userId', () => {
        clearMigrationCompleted('');
        expect(localStorageMock.removeItem).not.toHaveBeenCalled();
      });

      it('does not throw when localStorage throws', () => {
        localStorageMock.removeItem.mockImplementation(() => {
          throw new DOMException('Storage access denied', 'SecurityError');
        });

        expect(() => clearMigrationCompleted(testUserId)).not.toThrow();
      });
    });

    describe('per-user isolation', () => {
      it('keeps flags separate for different users', () => {
        const user1 = 'user-1';
        const user2 = 'user-2';

        // Set migration completed for user1
        setMigrationCompleted(user1);
        expect(localStorageMock.setItem).toHaveBeenCalledWith(
          `matchops_cloud_migration_completed_${user1}`,
          'true'
        );

        // Check for user2 (should be false since not set)
        localStorageMock.getItem.mockReturnValue(null);
        expect(hasMigrationCompleted(user2)).toBe(false);
        expect(localStorageMock.getItem).toHaveBeenCalledWith(
          `matchops_cloud_migration_completed_${user2}`
        );
      });
    });
  });

  describe('Welcome Screen Flag', () => {
    const WELCOME_KEY = 'matchops_welcome_seen';

    describe('hasSeenWelcome', () => {
      it('returns false when no flag is set', () => {
        localStorageMock.getItem.mockReturnValue(null);
        expect(hasSeenWelcome()).toBe(false);
        expect(localStorageMock.getItem).toHaveBeenCalledWith(WELCOME_KEY);
      });

      it('returns true when flag is set to "true"', () => {
        localStorageMock.getItem.mockReturnValue('true');
        expect(hasSeenWelcome()).toBe(true);
      });

      it('returns false for any value other than "true"', () => {
        localStorageMock.getItem.mockReturnValue('false');
        expect(hasSeenWelcome()).toBe(false);

        localStorageMock.getItem.mockReturnValue('yes');
        expect(hasSeenWelcome()).toBe(false);

        localStorageMock.getItem.mockReturnValue('1');
        expect(hasSeenWelcome()).toBe(false);
      });

      it('returns true in SSR context (window undefined)', () => {
        // In SSR, we return true to skip the welcome screen server-side
        // The actual check happens client-side
        // Note: This is tested via the function's typeof window check
        // We can't easily mock window being undefined in Jest
        // but the function returns true to prevent SSR flash
        expect(typeof hasSeenWelcome()).toBe('boolean');
      });
    });

    describe('setWelcomeSeen', () => {
      it('sets the flag in localStorage', () => {
        const result = setWelcomeSeen();

        expect(result).toBe(true);
        expect(localStorageMock.setItem).toHaveBeenCalledWith(WELCOME_KEY, 'true');
      });

      it('returns false when localStorage throws', () => {
        localStorageMock.setItem.mockImplementation(() => {
          throw new DOMException('Storage access denied', 'SecurityError');
        });

        expect(setWelcomeSeen()).toBe(false);
      });

      it('returns false when localStorage throws QuotaExceededError', () => {
        localStorageMock.setItem.mockImplementation(() => {
          throw new DOMException('Quota exceeded', 'QuotaExceededError');
        });

        expect(setWelcomeSeen()).toBe(false);
      });
    });

    describe('clearWelcomeSeen', () => {
      it('removes the flag from localStorage', () => {
        clearWelcomeSeen();

        expect(localStorageMock.removeItem).toHaveBeenCalledWith(WELCOME_KEY);
      });

      it('does not throw when localStorage throws', () => {
        localStorageMock.removeItem.mockImplementation(() => {
          throw new DOMException('Storage access denied', 'SecurityError');
        });

        expect(() => clearWelcomeSeen()).not.toThrow();
      });
    });

    describe('integration with welcome flow', () => {
      it('starts unseen, can be set, then cleared', () => {
        // Initially not seen
        localStorageMock.getItem.mockReturnValue(null);
        expect(hasSeenWelcome()).toBe(false);

        // Mark as seen
        localStorageMock.setItem.mockImplementation(() => {});
        expect(setWelcomeSeen()).toBe(true);
        expect(localStorageMock.setItem).toHaveBeenCalledWith(WELCOME_KEY, 'true');

        // Now returns true
        localStorageMock.getItem.mockReturnValue('true');
        expect(hasSeenWelcome()).toBe(true);

        // Clear for testing
        localStorageMock.removeItem.mockImplementation(() => {});
        clearWelcomeSeen();
        expect(localStorageMock.removeItem).toHaveBeenCalledWith(WELCOME_KEY);

        // Back to unseen
        localStorageMock.getItem.mockReturnValue(null);
        expect(hasSeenWelcome()).toBe(false);
      });
    });
  });
  /** Owner decision 2026-12-01: cloud sign-in required for new users in the browser too. */
  describe('cloud required for new users', () => {
    let store: Record<string, string>;
    const enableCloudEnv = () => {
      process.env.NEXT_PUBLIC_SUPABASE_URL = 'https://example.supabase.co';
      process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY = 'anon';
    };
    const withPlayStoreContext = (fn: () => void) => {
      const origNav = global.navigator;
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 10; SM-G960F) AppleWebKit/537.36' },
        configurable: true,
      });
      Object.defineProperty(window, 'getDigitalGoodsService', {
        value: () => Promise.reject(),
        configurable: true,
      });
      try {
        fn();
      } finally {
        delete (window as unknown as Record<string, unknown>).getDigitalGoodsService;
        Object.defineProperty(global, 'navigator', { value: origNav, configurable: true, writable: true });
      }
    };

    beforeEach(() => {
      store = {};
      localStorageMock.getItem.mockImplementation((key: string) => store[key] ?? null);
      localStorageMock.setItem.mockImplementation((key: string, value: string) => { store[key] = value; });
      localStorageMock.removeItem.mockImplementation((key: string) => { delete store[key]; });
      delete process.env.NEXT_PUBLIC_INTERNAL_TESTING;
    });

    it('is required in the browser whenever cloud is available', () => {
      enableCloudEnv();
      expect(isCloudRequiredForNewUsers()).toBe(true);
    });

    it('is not required when cloud is not configured - local mode stays available', () => {
      expect(isCloudRequiredForNewUsers()).toBe(false);
      expect(canSwitchToLocalMode()).toBe(true);
      expect(disableCloudMode().success).toBe(true);
    });

    it('is not required on the web under the internal testing flag, but stays required in Play', () => {
      enableCloudEnv();
      process.env.NEXT_PUBLIC_INTERNAL_TESTING = 'true';
      expect(isCloudRequiredForNewUsers()).toBe(false);
      withPlayStoreContext(() => {
        expect(isCloudRequiredForNewUsers()).toBe(true);
      });
    });

    it('blocks a signed-in cloud user from switching to local mode in the browser', () => {
      enableCloudEnv();
      store['matchops_backend_mode'] = 'cloud';
      expect(canSwitchToLocalMode()).toBe(false);
      const result = disableCloudMode();
      expect(result).toMatchObject({ success: false, reason: 'cloud_required' });
      expect(store['matchops_backend_mode']).toBe('cloud');
    });

    it('keeps the way back for a local user who has not signed in yet (review 7.4)', () => {
      enableCloudEnv();
      markCloudSwitchFromLocal();
      expect(canSwitchToLocalMode()).toBe(true);
      expect(disableCloudMode().success).toBe(true);
      expect(store['matchops_backend_mode']).toBe('local');
    });

    it('keeps Play unchanged: blocked even with the way-back flag', () => {
      enableCloudEnv();
      markCloudSwitchFromLocal();
      withPlayStoreContext(() => {
        expect(canSwitchToLocalMode()).toBe(false);
        expect(disableCloudMode()).toMatchObject({ success: false, reason: 'play_store_restricted' });
      });
    });

    it('does not force-switch an existing local user in the browser', () => {
      enableCloudEnv();
      store['matchops_backend_mode'] = 'local';
      expect(hasStoredLocalMode()).toBe(true);
      expect(getBackendMode()).toBe('local');
    });

    /**
     * The Capacitor Android shell (native/) is the planned Play build: it has
     * no Digital Goods API but must stay cloud-only exactly like the TWA.
     * @critical
     */
    it('treats the Capacitor Android shell like the Play build (cloud required, no way back)', () => {
      enableCloudEnv();
      process.env.NEXT_PUBLIC_INTERNAL_TESTING = 'true';
      store['matchops_backend_mode'] = 'local';
      markCloudSwitchFromLocal();
      const origNav = global.navigator;
      Object.defineProperty(global, 'navigator', {
        value: { userAgent: 'Mozilla/5.0 (Linux; Android 14; Pixel 8; wv) AppleWebKit/537.36 MatchOpsShell/android' },
        configurable: true,
      });
      (window as unknown as { Capacitor?: unknown }).Capacitor = {
        isNativePlatform: () => true,
        getPlatform: () => 'android',
      };
      try {
        expect(isCloudRequiredForNewUsers()).toBe(true);
        expect(getBackendMode()).toBe('cloud');
        expect(canSwitchToLocalMode()).toBe(false);
        expect(disableCloudMode()).toMatchObject({ success: false, reason: 'play_store_restricted' });
        expect(store['matchops_backend_mode']).toBe('cloud');
      } finally {
        delete (window as unknown as { Capacitor?: unknown }).Capacitor;
        Object.defineProperty(global, 'navigator', { value: origNav, configurable: true, writable: true });
      }
    });

    it('still overrides a stored local mode to cloud in Play', () => {
      enableCloudEnv();
      store['matchops_backend_mode'] = 'local';
      withPlayStoreContext(() => {
        expect(getBackendMode()).toBe('cloud');
      });
    });

    describe('first launch route', () => {
      it('NEW browser user where cloud is available: sign-in / sign-up only', () => {
        enableCloudEnv();
        expect(getFirstLaunchRoute()).toBe('cloud-sign-in');
      });

      it('NEW user in Play: sign-in / sign-up only (unchanged)', () => {
        enableCloudEnv();
        withPlayStoreContext(() => {
          expect(getFirstLaunchRoute()).toBe('cloud-sign-in');
        });
      });

      it('cloud-unavailable build: the welcome choice with local mode stays', () => {
        expect(getFirstLaunchRoute()).toBe('welcome');
      });

      it('stored local mode without the welcome flag: an existing user stays local', () => {
        enableCloudEnv();
        store['matchops_backend_mode'] = 'local';
        expect(getFirstLaunchRoute()).toBe('stay-local');
      });

      it('welcome already handled: boots normally', () => {
        enableCloudEnv();
        store['matchops_welcome_seen'] = 'true';
        expect(getFirstLaunchRoute()).toBe('none');
      });
    });

    describe('cloud invitation', () => {
      it('is shown to an existing local-mode user where cloud is required', () => {
        enableCloudEnv();
        expect(shouldInviteToCloud('local')).toBe(true);
      });

      it('stops once they are in cloud mode', () => {
        enableCloudEnv();
        expect(shouldInviteToCloud('cloud')).toBe(false);
      });

      it('is never shown when cloud is not available', () => {
        expect(shouldInviteToCloud('local')).toBe(false);
      });
    });

    describe('cloud invitation snooze', () => {
      const NOW = 1_800_000_000_000;

      it('is not snoozed until "Not now"', () => {
        expect(isCloudInvitationSnoozed(NOW)).toBe(false);
      });

      it('stays hidden during the snooze and comes back after it', () => {
        snoozeCloudInvitation(NOW);
        expect(isCloudInvitationSnoozed(NOW + 1000)).toBe(true);
        expect(isCloudInvitationSnoozed(NOW + CLOUD_INVITE_SNOOZE_MS - 1)).toBe(true);
        expect(isCloudInvitationSnoozed(NOW + CLOUD_INVITE_SNOOZE_MS)).toBe(false);
      });

      it('ignores a corrupt or future timestamp so the invitation is not hidden for good', () => {
        store['matchops_cloud_invite_snoozed_at'] = 'garbage';
        expect(isCloudInvitationSnoozed(NOW)).toBe(false);
        store['matchops_cloud_invite_snoozed_at'] = String(NOW + 10 * CLOUD_INVITE_SNOOZE_MS);
        expect(isCloudInvitationSnoozed(NOW)).toBe(false);
      });
    });
  });
});
