/**
 * LocalDataStore
 *
 * IndexedDB-backed implementation of the DataStore interface.
 * Uses direct storage access via @/utils/storage (no manager delegation).
 */

import type {
  Player,
  Team,
  TeamPlayer,
  Season,
  Tournament,
  TournamentSeries,
  PlayerStatAdjustment,
} from '@/types';
import type { AppState, SavedGamesCollection, GameEvent } from '@/types/game';
import { knownPositionIds } from '@/config/positions';
import { asAdjustmentGameType, asAdjustmentGender, asAdjustmentAgeGroup } from '@/utils/adjustmentScope';
import type { Personnel, PersonnelCollection } from '@/types/personnel';
import type { WarmupPlan } from '@/types/warmupPlan';
import { DEFAULT_APP_SETTINGS, STATS_NAME_STYLES } from '@/types/settings';
import type { AppSettings } from '@/types/settings';
import type { TimerState } from '@/utils/timerStateManager';
import type { DataStore, EntityReferences } from '@/interfaces/DataStore';
import { createLocalPlanStore, type LocalPlanStore } from '@/utils/playtimePlanner/localPlanStore';
import { createLocalGameThemeStore, type LocalGameThemeStore, type TakeCloudGameThemesOptions } from '@/playbook/localGameThemeStore';
import { createLocalTrainingStore, type LocalTrainingStore } from '@/training/localTrainingStore';
import { createLocalOwnConceptStore, type LocalOwnConceptStore } from '@/playbook/localOwnConceptStore';
import type { OwnConcept } from '@/playbook/ownConcepts';
import type { Drill, TrainingSession, TrainingSessionRange } from '@/training/types';
import type { ActiveTimeRecord } from '@/training/activeTime';
import type { GameTheme, GameThemesCollection } from '@/playbook/gameThemeTypes';
import { emptyClubAccess, type ClubAccess, type ClubCoach } from '@/types/club';
import type { PlaytimePlan, PlaytimePlanCollection } from '@/utils/playtimePlanner/types';
import type { PlanLink, PlanLinksCollection } from '@/utils/playtimePlanner/planLinks';
import type { PlannedGameSub, GameSubsCollection } from '@/utils/playtimePlanner/gameSubs';
import {
  AlreadyExistsError,
  NotInitializedError,
  ValidationError,
} from '@/interfaces/DataStoreErrors';
import { validateGame, normalizeOptionalString, isNewCompositeDuplicate, normalizeCompetitionRecord } from '@/datastore/validation';
import { normalizeWarmupPlanForSave } from '@/datastore/normalizers';
import { adjustScoreForRemovedEvent } from '@/datastore/gameEventScore';
import { validateUserId } from '@/datastore/userDatabase';
import {
  APP_SETTINGS_KEY,
  LAST_HOME_TEAM_NAME_KEY,
  MASTER_ROSTER_KEY,
  SAVED_GAMES_KEY,
  SEASONS_LIST_KEY,
  TOURNAMENTS_LIST_KEY,
  PLAYER_ADJUSTMENTS_KEY,
  TEAMS_INDEX_KEY,
  TEAM_ROSTERS_KEY,
  PERSONNEL_KEY,
  WARMUP_PLAN_KEY,
  TIMER_STATE_KEY,
} from '@/config/storageKeys';
import { AGE_GROUPS } from '@/config/gameOptions';
import { VALIDATION_LIMITS } from '@/config/validationLimits';
import {
  migrateAssessmentSliders,
  migrateAssessmentSliderScale,
  ASSESSMENT_SLIDER_SCALE_VERSION,
} from '@/config/assessmentMetrics';
import {
  clearAdapterCacheWithCleanup,
  isIndexedDBAvailable,
  getUserStorageAdapter,
  closeUserStorageAdapter,
  getStorageAdapter,
} from '@/utils/storage';
import type { StorageAdapter } from '@/utils/storageAdapter';
import { StorageError, StorageErrorType } from '@/utils/storageAdapter';
import { withKeyLock } from '@/utils/storageKeyLock';
import { generateId } from '@/utils/idGenerator';
import logger from '@/utils/logger';
import { normalizeName, normalizeNameForCompare } from '@/utils/normalization';
import { getClubSeasonForDate } from '@/utils/clubSeason';
import { withoutFairPlayCard } from '@/utils/playerStats';
// Club season defaults are accessed via DEFAULT_APP_SETTINGS from '@/types/settings'

// Team index storage format: { [teamId: string]: Team }
type TeamsIndex = Record<string, Team>;

// Team rosters storage format: { [teamId: string]: TeamPlayer[] }
type TeamRostersIndex = Record<string, TeamPlayer[]>;

// Player adjustments storage format: { [playerId: string]: PlayerStatAdjustment[] }
type PlayerAdjustmentsIndex = Record<string, PlayerStatAdjustment[]>;

/**
 * Calculate club season label from a date string.
 * Uses provided season dates or falls back to defaults.
 *
 * @param gameDate - ISO date string (e.g., "2024-11-15")
 * @param seasonStartDate - Season start date (defaults from DEFAULT_APP_SETTINGS)
 * @param seasonEndDate - Season end date (defaults from DEFAULT_APP_SETTINGS)
 * @returns Club season label (e.g., "24/25") or undefined if no date provided
 */
const calculateClubSeason = (
  gameDate?: string,
  seasonStartDate?: string,
  seasonEndDate?: string
): string | undefined => {
  if (!gameDate) return undefined;
  const result = getClubSeasonForDate(
    gameDate,
    seasonStartDate ?? DEFAULT_APP_SETTINGS.clubSeasonStartDate!,
    seasonEndDate ?? DEFAULT_APP_SETTINGS.clubSeasonEndDate!
  );
  return result;
};

/**
 * Type guard for checking if a value is a plain object (Record).
 *
 * Note: This is a weak structural check that only verifies the value is
 * a non-null, non-array object. It does not validate content or shape.
 */
const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

/**
 * Type guard for AppSettings with basic field validation.
 * Prevents settings corruption that could break the app.
 */
const isValidAppSettings = (value: unknown): value is Partial<AppSettings> => {
  if (!isRecord(value)) return false;

  // Validate language if present (check type before value)
  if (value.language !== undefined &&
      (typeof value.language !== 'string' || !['en', 'fi'].includes(value.language))) {
    return false;
  }

  // Validate currentGameId if present (must be string or null)
  if (value.currentGameId !== undefined && value.currentGameId !== null && typeof value.currentGameId !== 'string') {
    return false;
  }

  // Validate boolean fields if present
  if (value.hasSeenAppGuide !== undefined && typeof value.hasSeenAppGuide !== 'boolean') {
    return false;
  }

  if (value.useDemandCorrection !== undefined && typeof value.useDemandCorrection !== 'boolean') {
    return false;
  }

  return true;
};

/**
 * Drop a stats name style that is not one of the known values (an older
 * build's spelling, a hand-edited backup): unset reads as 'full', the same as
 * the cloud reader does with an unknown column value. Checked, never trusted.
 */
const withCheckedStatsNameStyle = <T extends Partial<AppSettings>>(settings: T): T => {
  if (settings.statsNameStyle === undefined || STATS_NAME_STYLES.includes(settings.statsNameStyle)) {
    return settings;
  }
  const { statsNameStyle: _invalid, ...rest } = settings;
  return rest as T;
};

/**
 * Type guard for WarmupPlanSection with field validation.
 */
const isValidWarmupPlanSection = (value: unknown): boolean => {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string' || value.id.length === 0) return false;
  if (typeof value.title !== 'string') return false;
  if (typeof value.content !== 'string') return false;
  return true;
};

/**
 * Type guard for WarmupPlan with structure validation.
 * Validates that sections is an array and each section has required fields.
 */
const isValidWarmupPlan = (value: unknown): boolean => {
  if (!isRecord(value)) return false;
  if (typeof value.id !== 'string') return false;
  if (typeof value.version !== 'number') return false;
  if (!('sections' in value) || !Array.isArray(value.sections)) return false;

  // Validate each section has required structure
  for (const section of value.sections) {
    if (!isValidWarmupPlanSection(section)) return false;
  }

  return true;
};

// Team-specific aliases for semantic clarity (use shared normalization utilities)
const normalizeTeamName = normalizeName;
const normalizeTeamNameForCompare = normalizeNameForCompare;

/**
 * Creates a composite key for team uniqueness comparison.
 * Teams with the same name can coexist if they have different context bindings.
 *
 * Key structure: normalizedName[::season:id][::tournament:id][::type:gameType]
 * - Parts are ordered deterministically: name → season → tournament → gameType
 * - Empty/undefined values are omitted (not included in key)
 *
 * Entity reference validation note:
 * - boundSeasonId/boundTournamentId are NOT validated against existing entities
 * - Seasons/tournaments can be deleted after teams reference them
 * - Display layer handles missing references gracefully (see getTeamContextDisplay)
 * - This is intentional: binding persists even if referenced entity is deleted
 *
 * @param name - Normalized team name
 * @param boundSeasonId - Optional season ID for context
 * @param boundTournamentId - Optional tournament ID for context
 * @param boundTournamentSeriesId - Optional tournament series ID for context
 * @param gameType - Optional game type for context
 * @returns Composite key string for uniqueness check
 */
const createTeamCompositeKey = (
  name: string,
  boundSeasonId?: string,
  boundTournamentId?: string,
  boundTournamentSeriesId?: string,
  gameType?: string
): string => {
  // Always include all fields to match SupabaseDataStore behavior
  // Empty string '' used for missing values (matches DB COALESCE default)
  const parts = [
    normalizeTeamNameForCompare(name),
    `season:${boundSeasonId ?? ''}`,
    `tournament:${boundTournamentId ?? ''}`,
    `series:${boundTournamentSeriesId ?? ''}`,
    `type:${gameType ?? ''}`,
  ];
  return parts.join('::');
};

/**
 * Creates a composite key for season uniqueness checking.
 * Allows same name if any distinguishing factor differs.
 *
 * @param name - Season name
 * @param clubSeason - Club season (e.g., "24/25", "off-season", or undefined)
 * @param gameType - Sport type (soccer/futsal)
 * @param gender - Gender (boys/girls)
 * @param ageGroup - Age group (e.g., "U12", "U14")
 * @param leagueId - League ID
 * @returns Composite key string for uniqueness check
 *
 * @example
 * // These are all DIFFERENT seasons despite same name:
 * "Spring League" + "24/25" + soccer + boys + U12 + sm-sarja
 * "Spring League" + "24/25" + soccer + girls + U12 + sm-sarja  // different gender
 * "Spring League" + "24/25" + futsal + boys + U12 + sm-sarja   // different gameType
 * "Spring League" + "24/25" + soccer + boys + U14 + sm-sarja   // different ageGroup
 */
const createSeasonCompositeKey = (
  name: string,
  clubSeason?: string,
  gameType?: string,
  gender?: string,
  ageGroup?: string,
  leagueId?: string
): string => {
  // Always include all fields to match SupabaseDataStore behavior
  // Empty string '' used for missing values (matches DB COALESCE default)
  const parts = [
    normalizeNameForCompare(name),
    `clubSeason:${clubSeason ?? ''}`,
    `gameType:${gameType ?? ''}`,
    `gender:${gender ?? ''}`,
    `ageGroup:${ageGroup ?? ''}`,
    `leagueId:${leagueId ?? ''}`,
  ];
  return parts.join('::');
};

/**
 * Creates a composite key for tournament uniqueness checking.
 * Allows same name if any distinguishing factor differs.
 *
 * @param name - Tournament name
 * @param clubSeason - Club season (e.g., "24/25", "off-season", or undefined)
 * @param gameType - Sport type (soccer/futsal)
 * @param gender - Gender (boys/girls)
 * @param ageGroup - Age group (e.g., "U12", "U14")
 * @returns Composite key string for uniqueness check
 *
 * @example
 * // These are all DIFFERENT tournaments despite same name:
 * "Helsinki Cup" + "24/25" + soccer + boys + U12
 * "Helsinki Cup" + "24/25" + soccer + girls + U12  // different gender
 * "Helsinki Cup" + "24/25" + futsal + boys + U12   // different gameType
 */
const createTournamentCompositeKey = (
  name: string,
  clubSeason?: string,
  gameType?: string,
  gender?: string,
  ageGroup?: string
): string => {
  // Always include all fields to match SupabaseDataStore behavior
  // Empty string '' used for missing values (matches DB COALESCE default)
  const parts = [
    normalizeNameForCompare(name),
    `clubSeason:${clubSeason ?? ''}`,
    `gameType:${gameType ?? ''}`,
    `gender:${gender ?? ''}`,
    `ageGroup:${ageGroup ?? ''}`,
  ];
  return parts.join('::');
};

const convertMonthToDate = (month: number): string => {
  const monthStr = month.toString().padStart(2, '0');
  return `2000-${monthStr}-01`;
};

const generateGameId = (): string => generateId('game');

const migrateTournamentLevel = (tournament: Tournament): Tournament => {
  if (tournament.series && tournament.series.length > 0) {
    return tournament;
  }

  if (tournament.level) {
    const newSeries: TournamentSeries = {
      id: `series_${tournament.id}_${tournament.level.toLowerCase().replace(/\s+/g, '-')}`,
      level: tournament.level,
    };

    return {
      ...tournament,
      series: [newSeries],
    };
  }

  return tournament;
};

// Type for parsed settings with legacy month fields
type ParsedSettingsWithLegacy = AppSettings & {
  clubSeasonStartMonth?: number;
  clubSeasonEndMonth?: number;
};

/**
 * LocalDataStore - IndexedDB-backed implementation of DataStore.
 *
 * ## Immutability Contract
 *
 * Methods that accept entity objects (upsertPlayer, upsertTeam, saveGame, etc.)
 * perform shallow copies of the input data. Callers MUST NOT mutate input objects
 * after method calls return, as this could corrupt stored data.
 *
 * This is a deliberate design choice for performance - deep cloning large game
 * objects (with hundreds of events) would be expensive. The current usage in
 * the codebase is safe as callers create fresh objects or use spread operators.
 */
export class LocalDataStore implements DataStore {
  private initialized = false;
  private savedGamesCorruptionQuarantined = false;
  private settingsMigrated = false;
  private settingsMigrationPromise: Promise<void> | null = null;
  private seasonDatesCache: { start: string; end: string } | null = null;

  /**
   * User ID for user-scoped storage.
   * If set, this LocalDataStore uses a user-specific IndexedDB database.
   * If undefined, uses the legacy global database (anonymous mode).
   */
  private readonly userId?: string;

  /**
   * Storage adapter for this LocalDataStore instance.
   * Set during initialize() based on userId.
   */
  private planStore: LocalPlanStore | null = null;
  private gameThemeStore: LocalGameThemeStore | null = null;
  private trainingStore: LocalTrainingStore | null = null;
  private ownConceptStore: LocalOwnConceptStore | null = null;
  private adapter: StorageAdapter | null = null;

  /**
   * Creates a new LocalDataStore instance.
   *
   * @param userId - Optional user ID for user-scoped storage.
   *                 If provided, uses database `matchops_user_{userId}`.
   *                 If omitted, uses legacy global database `MatchOpsLocal`.
   * @throws {ValidationError} If userId is provided but invalid (empty, whitespace-only,
   *                           too long, or contains invalid characters).
   */
  constructor(userId?: string) {
    // Validate userId early if provided (fail fast)
    // This catches invalid userIds at construction time rather than deferring to initialize()
    if (userId !== undefined) {
      // Use shared validation from userDatabase.ts to avoid duplication
      const validationResult = validateUserId(userId);
      if (!validationResult.valid) {
        throw new ValidationError(validationResult.error ?? 'Invalid userId');
      }
    }
    this.userId = userId;
  }

  /**
   * Gets cached season dates or loads from settings.
   * Used by season/tournament creation to use user-configured dates for clubSeason calculation.
   *
   * @cached - Results are cached until invalidateSettingsCache() is called.
   * Cache is automatically invalidated when updateSettings() modifies season dates.
   */
  private async getSeasonDates(): Promise<{ start: string; end: string }> {
    if (this.seasonDatesCache) {
      return this.seasonDatesCache;
    }

    // Load settings to get user-configured dates
    const settings = await this.getSettings();
    this.seasonDatesCache = {
      start: settings.clubSeasonStartDate ?? DEFAULT_APP_SETTINGS.clubSeasonStartDate!,
      end: settings.clubSeasonEndDate ?? DEFAULT_APP_SETTINGS.clubSeasonEndDate!,
    };
    return this.seasonDatesCache;
  }

  /**
   * Invalidates the season dates cache.
   * Called automatically by updateSettings() when clubSeasonStartDate or clubSeasonEndDate changes.
   * Next call to getSeasonDates() will reload fresh values from storage.
   */
  public invalidateSettingsCache(): void {
    this.seasonDatesCache = null;
  }

  /**
   * Migrate legacy month-based season date fields to date format.
   * Used by both getSettings and updateSettings to ensure consistent migration.
   * @param parsed - Parsed settings from storage (may contain legacy fields)
   * @returns Object with migrated settings and flag indicating if migration occurred
   */
  private migrateSeasonDates(parsed: ParsedSettingsWithLegacy): {
    settings: AppSettings;
    needsMigration: boolean;
  } {
    const settings: AppSettings = { ...DEFAULT_APP_SETTINGS, ...parsed };
    let needsMigration = false;

    if (parsed.clubSeasonStartMonth !== undefined && !parsed.clubSeasonStartDate) {
      settings.clubSeasonStartDate = convertMonthToDate(parsed.clubSeasonStartMonth);
      settings.hasConfiguredSeasonDates = true;
      needsMigration = true;
    }

    if (parsed.clubSeasonEndMonth !== undefined && !parsed.clubSeasonEndDate) {
      settings.clubSeasonEndDate = convertMonthToDate(parsed.clubSeasonEndMonth);
      settings.hasConfiguredSeasonDates = true;
      needsMigration = true;
    }

    return { settings, needsMigration };
  }

  /**
   * Remove legacy month fields from settings before saving.
   * @param settings - Settings object that may contain legacy fields
   * @returns Clean settings object without legacy fields
   */
  private removeLegacyMonthFields(settings: AppSettings): AppSettings {
    const clean = { ...settings } as ParsedSettingsWithLegacy;
    delete clean.clubSeasonStartMonth;
    delete clean.clubSeasonEndMonth;
    return clean;
  }

  /**
   * Merge parsed settings with defaults.
   * @param parsed - Parsed settings from storage (may be null)
   * @returns Complete settings with defaults applied
   */
  private mergeWithDefaults(parsed: Partial<AppSettings> | null): AppSettings {
    return parsed ? { ...DEFAULT_APP_SETTINGS, ...parsed } : { ...DEFAULT_APP_SETTINGS };
  }

  async initialize(): Promise<void> {
    if (this.initialized) {
      return;
    }

    // Get the appropriate storage adapter based on userId
    if (this.userId) {
      // User-scoped storage: each user gets their own IndexedDB database
      this.adapter = await getUserStorageAdapter(this.userId);
      logger.info('[LocalDataStore] Initialized with user-scoped storage', { userId: this.userId });
    } else {
      // Legacy anonymous mode: use global database
      this.adapter = await getStorageAdapter();
      logger.info('[LocalDataStore] Initialized with legacy global storage');
    }

    // Planner store bound to THIS instance's adapter, so plans live in the
    // same database as every other entity (per-user when signed in). The
    // earlier module-global store wrote the legacy shared DB unconditionally -
    // leaking plans across accounts and escaping clearAllUserData.
    // Retry parity with utils/storage's getStorageItem (retryCount=2 +
    // backoff): mobile IndexedDB has transient failures (CLAUDE.md #262), and
    // planner writes are read-modify-write - a flaky read must not surface as
    // a throw the write path aborts on when one retry would have succeeded.
    const withIoRetry = async <T,>(op: () => Promise<T>): Promise<T> => {
      let lastError: unknown;
      for (let attempt = 0; attempt <= 2; attempt++) {
        try {
          return await op();
        } catch (error) {
          lastError = error;
          if (attempt < 2) {
            await new Promise((resolve) => setTimeout(resolve, 100 * Math.pow(2, attempt)));
          }
        }
      }
      throw lastError;
    };
    const jsonIO = {
      getJSON: async <T,>(key: string, defaultValue: T): Promise<T> => {
        const raw = await withIoRetry(() => this.storageGetItem(key));
        if (raw === null) return defaultValue;
        try {
          return JSON.parse(raw) as T;
        } catch (error) {
          logger.warn(`[LocalDataStore] Corrupt JSON for key "${key}", using default`, { error });
          return defaultValue;
        }
      },
      setJSON: async (key: string, value: unknown): Promise<void> => {
        await withIoRetry(() => this.storageSetItem(key, JSON.stringify(value)));
      },
      // Raw string access (the training store's unchanged-collection snapshot, T4).
      getRaw: (key: string): Promise<string | null> => withIoRetry(() => this.storageGetItem(key)),
      setRaw: async (key: string, value: string): Promise<void> => {
        await withIoRetry(() => this.storageSetItem(key, value));
      },
    };
    this.planStore = createLocalPlanStore(jsonIO);
    // Playbook game themes: the same per-instance database and IO rules.
    this.gameThemeStore = createLocalGameThemeStore(jsonIO);
    // Training planner drills + sessions: the same database and IO rules.
    this.trainingStore = createLocalTrainingStore(jsonIO);
    // Pelikirja own concepts (089): the same database and IO rules.
    this.ownConceptStore = createLocalOwnConceptStore(jsonIO);

    this.initialized = true;
  }

  /**
   * Close the DataStore and release resources.
   *
   * This method delegates IndexedDB connection cleanup to the storage layer:
   * - For user-scoped mode: calls closeUserStorageAdapter() to close user's database
   * - For legacy mode: calls clearAdapterCacheWithCleanup() to close global database
   *
   * The storage layer manages the actual IndexedDB connections and caching.
   * LocalDataStore just tracks initialization state and delegates cleanup.
   */
  async close(): Promise<void> {
    if (!this.initialized) {
      return;
    }

    this.initialized = false;
    this.settingsMigrated = false;
    this.settingsMigrationPromise = null;
    this.seasonDatesCache = null;

    // Delegate IndexedDB connection cleanup to the storage layer
    // The storage layer manages connection caching and proper disposal
    if (this.userId) {
      // User-scoped: close this user's specific database connection
      await closeUserStorageAdapter(this.userId);
      this.adapter = null;
    } else {
      // Legacy mode: clear the global adapter cache
      await clearAdapterCacheWithCleanup();
      this.adapter = null;
    }
  }

  getBackendName(): string {
    return 'local';
  }

  async isAvailable(): Promise<boolean> {
    return isIndexedDBAvailable();
  }

  isInitialized(): boolean {
    return this.initialized;
  }

  // ==========================================================================
  // PRIVATE STORAGE HELPERS
  // These methods use the instance adapter when available (user-scoped mode)
  // or fall back to global storage functions (legacy mode).
  // ==========================================================================

  /**
   * Get an item from storage.
   * Uses user-scoped adapter if available, otherwise falls back to global.
   *
   * ## When is adapter null?
   *
   * The adapter should NEVER be null at runtime after successful initialize().
   * All public methods call ensureInitialized() which throws if not initialized.
   *
   * The fallback exists for:
   * 1. **Test scenarios**: Some tests may call private methods directly
   * 2. **Defensive coding**: Ensures graceful behavior if adapter is unexpectedly null
   *
   * If this fallback is ever hit in production, it indicates a bug where a method
   * was called without proper initialization. The global storage fallback prevents
   * a crash but could cause data isolation issues (reading wrong user's data).
   *
   * @see ensureInitialized() - throws NotInitializedError if not initialized
   */
  private async storageGetItem(key: string): Promise<string | null> {
    // Defensive: DataStore may have been closed while operation was waiting for lock
    if (!this.initialized || !this.adapter) {
      throw new NotInitializedError(
        'DataStore was closed during operation (expected during user logout/switch)'
      );
    }
    return this.adapter.getItem(key);
  }

  /**
   * Set an item in storage.
   * Uses user-scoped adapter if available, otherwise falls back to global.
   *
   * Note: Checks both `initialized` and `adapter` because there's a race condition
   * where operations can start before close() but complete after:
   * 1. Operation starts, passes ensureInitialized() (initialized=true, adapter exists)
   * 2. Operation waits for key lock
   * 3. User logout triggers close() - sets initialized=false, adapter=null
   * 4. Operation gets lock, tries to use adapter - null!
   *
   * This is expected behavior during user transitions, not a bug.
   */
  private async storageSetItem(key: string, value: string): Promise<void> {
    // Defensive: DataStore may have been closed while operation was waiting for lock
    if (!this.initialized || !this.adapter) {
      throw new NotInitializedError(
        'DataStore was closed during operation (expected during user logout/switch)'
      );
    }
    return this.adapter.setItem(key, value);
  }

  /**
   * Remove an item from storage.
   * Uses user-scoped adapter if available, otherwise falls back to global.
   */
  private async storageRemoveItem(key: string): Promise<void> {
    // Defensive: DataStore may have been closed while operation was waiting for lock
    if (!this.initialized || !this.adapter) {
      throw new NotInitializedError(
        'DataStore was closed during operation (expected during user logout/switch)'
      );
    }
    return this.adapter.removeItem(key);
  }

  /**
   * Clear all items from storage.
   * Uses user-scoped adapter if available, otherwise falls back to global.
   */
  private async storageClear(): Promise<void> {
    if (!this.adapter) {
      throw new NotInitializedError('Storage adapter is null - LocalDataStore bug detected');
    }
    return this.adapter.clear();
  }

  /**
   * Get and parse JSON from storage.
   */
  private async storageGetJSON<T>(key: string): Promise<T | null> {
    if (!this.adapter) {
      throw new NotInitializedError('Storage adapter is null - LocalDataStore bug detected');
    }
    const value = await this.adapter.getItem(key);
    if (value === null) return null;
    try {
      return JSON.parse(value) as T;
    } catch (parseError) {
      // Log at warn level so corrupted data is visible in production.
      // Without this, corrupted storage silently appears as "empty" to the user.
      logger.warn(`[LocalDataStore] JSON parse error for key "${key}" - data may be corrupted`, parseError);
      return null;
    }
  }

  /**
   * Set JSON value in storage.
   */
  private async storageSetJSON<T>(key: string, value: T): Promise<void> {
    if (!this.adapter) {
      throw new NotInitializedError('Storage adapter is null - LocalDataStore bug detected');
    }
    return this.adapter.setItem(key, JSON.stringify(value));
  }

  async getPlayers(): Promise<Player[]> {
    this.ensureInitialized();
    return this.loadPlayers();
  }

  async createPlayer(player: Omit<Player, 'id'>): Promise<Player> {
    this.ensureInitialized();

    const trimmedName = player.name?.trim();
    if (!trimmedName) {
      throw new ValidationError('Player name cannot be empty', 'name', player.name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.PLAYER_NAME_MAX) {
      throw new ValidationError(`Player name cannot exceed ${VALIDATION_LIMITS.PLAYER_NAME_MAX} characters (got ${trimmedName.length})`, 'name', player.name);
    }

    return withKeyLock(MASTER_ROSTER_KEY, async () => {
      const roster = await this.loadPlayers();
      const newPlayer: Player = {
        ...player,
        id: generateId('player'),
        name: trimmedName,
        nickname: player.nickname?.trim() || undefined,
        isGoalie: player.isGoalie ?? false,
        receivedFairPlayCard: false, // per-game only - never stored on a roster row
      };

      roster.push(newPlayer);
      await this.storageSetItem(MASTER_ROSTER_KEY, JSON.stringify(roster));
      return newPlayer;
    });
  }

  async updatePlayer(id: string, updates: Partial<Player>): Promise<Player | null> {
    this.ensureInitialized();

    if (updates.name !== undefined) {
      const trimmedName = updates.name.trim();
      if (!trimmedName) {
        throw new ValidationError('Player name cannot be empty', 'name', updates.name);
      }
      if (trimmedName.length > VALIDATION_LIMITS.PLAYER_NAME_MAX) {
        throw new ValidationError(`Player name cannot exceed ${VALIDATION_LIMITS.PLAYER_NAME_MAX} characters (got ${trimmedName.length})`, 'name', updates.name);
      }
    }

    return withKeyLock(MASTER_ROSTER_KEY, async () => {
      const roster = await this.loadPlayers();
      const playerIndex = roster.findIndex((player) => player.id === id);

      if (playerIndex === -1) {
        return null;
      }

      const updatedPlayer: Player = {
        ...roster[playerIndex],
        ...updates,
        receivedFairPlayCard: false, // per-game only - never stored on a roster row
      };

      if (updatedPlayer.name) {
        updatedPlayer.name = updatedPlayer.name.trim();
      }
      // Normalize nickname: trim whitespace, convert empty to undefined
      if (updatedPlayer.nickname !== undefined) {
        const trimmed = updatedPlayer.nickname.trim();
        updatedPlayer.nickname = trimmed || undefined;
      }

      roster[playerIndex] = updatedPlayer;
      await this.storageSetItem(MASTER_ROSTER_KEY, JSON.stringify(roster));

      return updatedPlayer;
    });
  }

  async deletePlayer(id: string): Promise<boolean> {
    this.ensureInitialized();

    const deleted = await withKeyLock(MASTER_ROSTER_KEY, async () => {
      const roster = await this.loadPlayers();
      const updatedRoster = roster.filter((player) => player.id !== id);

      if (updatedRoster.length === roster.length) {
        return false;
      }

      await this.storageSetItem(MASTER_ROSTER_KEY, JSON.stringify(updatedRoster));
      return true;
    });
    if (deleted) {
      // Training sessions: the player leaves attendance and station groups
      // (plan section 4.2). After the delete, which stands even if this fails.
      await this.cascadeTraining('player', id);
    }
    return deleted;
  }

  /**
   * Take a deleted player / personnel member out of the training sessions.
   * Never fails the delete it follows: a leftover id only names someone who no
   * longer exists (the views show the roster's players / the coaches that
   * exist), and the next delete of the same id is not possible - so it is
   * logged for follow-up.
   */
  private async cascadeTraining(kind: 'player' | 'personnel', id: string): Promise<void> {
    try {
      if (kind === 'player') await this.training().removePlayerFromSessions(id);
      else await this.training().removeCoachFromSessions(id);
    } catch (error) {
      logger.warn(`[LocalDataStore] Could not remove a deleted ${kind} from training sessions`, { id, error });
    }
  }

  /**
   * Upsert a player (insert or update if exists).
   * Used by reverse migration to preserve IDs from cloud.
   *
   * @param player - Player data to upsert. Caller must not mutate this object
   *   after the call returns, as timestamp fields are shallow-copied.
   * @returns The upserted player with normalized fields
   */
  async upsertPlayer(player: Player): Promise<Player> {
    this.ensureInitialized();

    const trimmedName = player.name?.trim();
    if (!trimmedName) {
      throw new ValidationError('Player name cannot be empty', 'name', player.name);
    }

    return withKeyLock(MASTER_ROSTER_KEY, async () => {
      const roster = await this.loadPlayers();
      const existingIndex = roster.findIndex((p) => p.id === player.id);
      const now = new Date().toISOString();

      const normalizedPlayer: Player = {
        ...player,
        name: trimmedName,
        nickname: player.nickname?.trim() || undefined,
        isGoalie: player.isGoalie ?? false,
        receivedFairPlayCard: false, // per-game only - never stored on a roster row
        // Set timestamps: preserve createdAt if exists, always update updatedAt
        createdAt: player.createdAt ?? (existingIndex !== -1 ? roster[existingIndex].createdAt : now),
        updatedAt: now,
      };

      if (existingIndex !== -1) {
        roster[existingIndex] = normalizedPlayer;
      } else {
        roster.push(normalizedPlayer);
      }

      await this.storageSetItem(MASTER_ROSTER_KEY, JSON.stringify(roster));
      return normalizedPlayer;
    });
  }

  async getTeams(includeArchived = false): Promise<Team[]> {
    this.ensureInitialized();

    return Object.values(await this.loadTeamsIndex()).filter(
      (team) => includeArchived || !team.archived
    );
  }

  async getTeamById(id: string): Promise<Team | null> {
    this.ensureInitialized();

    const teamsIndex = await this.loadTeamsIndex();
    return teamsIndex[id] || null;
  }

  async createTeam(team: Omit<Team, 'id' | 'createdAt' | 'updatedAt'>): Promise<Team> {
    this.ensureInitialized();

    const trimmedName = normalizeTeamName(team.name);
    if (!trimmedName) {
      throw new ValidationError('Team name cannot be empty', 'name', team.name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.TEAM_NAME_MAX) {
      throw new ValidationError(`Team name cannot exceed ${VALIDATION_LIMITS.TEAM_NAME_MAX} characters (got ${trimmedName.length})`, 'name', team.name);
    }

    const normalizedAgeGroup = normalizeOptionalString(team.ageGroup);
    if (normalizedAgeGroup && !AGE_GROUPS.includes(normalizedAgeGroup)) {
      throw new ValidationError('Invalid age group', 'ageGroup', team.ageGroup);
    }

    const normalizedNotes = normalizeOptionalString(team.notes);
    if (normalizedNotes && normalizedNotes.length > VALIDATION_LIMITS.TEAM_NOTES_MAX) {
      throw new ValidationError(`Team notes cannot exceed ${VALIDATION_LIMITS.TEAM_NOTES_MAX} characters (got ${normalizedNotes.length})`, 'notes', team.notes);
    }

    // Validate series binding requires tournament binding
    if (team.boundTournamentSeriesId && !team.boundTournamentId) {
      throw new ValidationError('Cannot bind to tournament series without binding to tournament', 'boundTournamentSeriesId', team.boundTournamentSeriesId);
    }

    return withKeyLock(TEAMS_INDEX_KEY, async () => {
      const teamsIndex = await this.loadTeamsIndex();

      // Use composite key for uniqueness: name + context bindings
      const compositeKey = createTeamCompositeKey(
        trimmedName,
        team.boundSeasonId,
        team.boundTournamentId,
        team.boundTournamentSeriesId,
        team.gameType
      );
      const duplicateExists = Object.values(teamsIndex).some(existing =>
        createTeamCompositeKey(
          existing.name,
          existing.boundSeasonId,
          existing.boundTournamentId,
          existing.boundTournamentSeriesId,
          existing.gameType
        ) === compositeKey
      );

      if (duplicateExists) {
        throw new AlreadyExistsError('team', trimmedName);
      }

      const now = new Date().toISOString();
      const newTeam: Team = {
        id: generateId('team'),
        name: trimmedName,
        boundSeasonId: team.boundSeasonId,
        boundTournamentId: team.boundTournamentId,
        boundTournamentSeriesId: team.boundTournamentSeriesId,
        gameType: team.gameType,
        color: team.color,
        ageGroup: normalizedAgeGroup,
        notes: normalizedNotes,
        archived: team.archived,
        // Club layer: present only for a club team's MatchOps team.
        ...(team.clubTeamId ? { clubTeamId: team.clubTeamId } : {}),
        createdAt: now,
        updatedAt: now,
      };

      // Read rosters BEFORE the first write: a read failure here must abort
      // the whole create, not leave a team persisted without roster init
      // (a retry would then hit AlreadyExistsError). Initialize the roster
      // directly — do NOT call this.setTeamRoster() here because it acquires
      // the TEAMS_INDEX_KEY lock, causing a deadlock (lock is not reentrant).
      const rostersIndex = await this.loadTeamRosters();

      teamsIndex[newTeam.id] = newTeam;
      await this.storageSetItem(TEAMS_INDEX_KEY, JSON.stringify(teamsIndex));

      rostersIndex[newTeam.id] = [];
      await this.storageSetItem(TEAM_ROSTERS_KEY, JSON.stringify(rostersIndex));

      return newTeam;
    });
  }

  async updateTeam(id: string, updates: Partial<Team>): Promise<Team | null> {
    this.ensureInitialized();

    if (updates.name !== undefined) {
      const trimmedName = normalizeTeamName(updates.name);
      if (!trimmedName) {
        throw new ValidationError('Team name cannot be empty', 'name', updates.name);
      }

      if (trimmedName.length > VALIDATION_LIMITS.TEAM_NAME_MAX) {
        throw new ValidationError(`Team name cannot exceed ${VALIDATION_LIMITS.TEAM_NAME_MAX} characters (got ${trimmedName.length})`, 'name', updates.name);
      }

      updates.name = trimmedName;
    }

    if (updates.notes !== undefined) {
      const normalizedNotes = normalizeOptionalString(updates.notes);
      if (normalizedNotes && normalizedNotes.length > VALIDATION_LIMITS.TEAM_NOTES_MAX) {
        throw new ValidationError(`Team notes cannot exceed ${VALIDATION_LIMITS.TEAM_NOTES_MAX} characters (got ${normalizedNotes.length})`, 'notes', updates.notes);
      }
      updates.notes = normalizedNotes;
    }

    if (updates.ageGroup !== undefined) {
      const normalizedAgeGroup = normalizeOptionalString(updates.ageGroup);
      if (normalizedAgeGroup && !AGE_GROUPS.includes(normalizedAgeGroup)) {
        throw new ValidationError('Invalid age group', 'ageGroup', updates.ageGroup);
      }
      updates.ageGroup = normalizedAgeGroup;
    }

    return withKeyLock(TEAMS_INDEX_KEY, async () => {
      const teamsIndex = await this.loadTeamsIndex();
      const existing = teamsIndex[id];

      if (!existing) {
        return null;
      }

      // Check for duplicates using composite key (final state after updates)
      // Use 'key' in updates to detect explicit undefined values (e.g., clearing a field)
      const finalName = updates.name || existing.name;
      const finalSeasonId = 'boundSeasonId' in updates ? updates.boundSeasonId : existing.boundSeasonId;
      const finalTournamentId = 'boundTournamentId' in updates ? updates.boundTournamentId : existing.boundTournamentId;
      const finalSeriesId = 'boundTournamentSeriesId' in updates ? updates.boundTournamentSeriesId : existing.boundTournamentSeriesId;
      const finalGameType = 'gameType' in updates ? updates.gameType : existing.gameType;

      // Validate series binding requires tournament binding
      if (finalSeriesId && !finalTournamentId) {
        throw new ValidationError('Cannot bind to tournament series without binding to tournament', 'boundTournamentSeriesId', finalSeriesId);
      }

      const compositeKey = createTeamCompositeKey(finalName, finalSeasonId, finalTournamentId, finalSeriesId, finalGameType);
      // Only a key CHANGE onto another record's key is a duplicate (review 3.21b) - see isNewCompositeDuplicate.
      const keyOf = (team: Team) => createTeamCompositeKey(
        team.name,
        team.boundSeasonId,
        team.boundTournamentId,
        team.boundTournamentSeriesId,
        team.gameType,
      );
      const duplicateExists = isNewCompositeDuplicate(Object.values(teamsIndex), id, compositeKey, keyOf);

      if (duplicateExists) {
        throw new AlreadyExistsError('team', finalName);
      }

      const updatedTeam: Team = {
        ...existing,
        ...updates,
        // A club team link is never changed or cleared by an edit (server rule, 070).
        ...(existing.clubTeamId ? { clubTeamId: existing.clubTeamId } : {}),
        updatedAt: new Date().toISOString(),
      };

      teamsIndex[id] = updatedTeam;
      await this.storageSetItem(TEAMS_INDEX_KEY, JSON.stringify(teamsIndex));
      return updatedTeam;
    });
  }

  async deleteTeam(id: string): Promise<boolean> {
    this.ensureInitialized();

    return withKeyLock(TEAMS_INDEX_KEY, async () => {
      const teamsIndex = await this.loadTeamsIndex();
      if (!teamsIndex[id]) {
        return false;
      }

      delete teamsIndex[id];
      await this.storageSetItem(TEAMS_INDEX_KEY, JSON.stringify(teamsIndex));
      return true;
    });
  }

  /**
   * Upsert a team (insert or update if exists).
   * Used by reverse migration to preserve IDs from cloud.
   */
  async upsertTeam(team: Team): Promise<Team> {
    this.ensureInitialized();

    const trimmedName = normalizeTeamName(team.name);
    if (!trimmedName) {
      throw new ValidationError('Team name cannot be empty', 'name', team.name);
    }

    return withKeyLock(TEAMS_INDEX_KEY, async () => {
      const teamsIndex = await this.loadTeamsIndex();

      const normalizedTeam: Team = {
        ...team,
        name: trimmedName,
        notes: normalizeOptionalString(team.notes),
        ageGroup: normalizeOptionalString(team.ageGroup),
      };

      teamsIndex[team.id] = normalizedTeam;
      await this.storageSetItem(TEAMS_INDEX_KEY, JSON.stringify(teamsIndex));
      return normalizedTeam;
    });
  }

  /**
   * Get team roster. Raw storage operation - no locking.
   * Callers (teams.ts) are responsible for atomicity via withRosterLock.
   */
  async getTeamRoster(teamId: string): Promise<TeamPlayer[]> {
    this.ensureInitialized();

    const rostersIndex = await this.loadTeamRosters();
    return rostersIndex[teamId] || [];
  }

  /**
   * Set team roster. Raw storage operation - no locking for roster key.
   * Callers (teams.ts) are responsible for roster atomicity via withRosterLock.
   *
   * Also updates the parent Team's updatedAt timestamp for conflict resolution.
   * The teams index update IS locked to prevent race conditions with other
   * operations that modify the teams index.
   */
  async setTeamRoster(teamId: string, roster: TeamPlayer[]): Promise<void> {
    this.ensureInitialized();

    // Update both team timestamp and roster under the SAME lock to prevent race conditions.
    // Without this, another operation could modify the team between releasing the teams lock
    // and saving the roster, causing the timestamp to not reflect the actual roster state.
    await withKeyLock(TEAMS_INDEX_KEY, async () => {
      const teamsIndex = await this.loadTeamsIndex();
      const rostersIndex = await this.loadTeamRosters();

      if (teamsIndex[teamId]) {
        teamsIndex[teamId] = {
          ...teamsIndex[teamId],
          updatedAt: new Date().toISOString(),
        };
      } else {
        // Team not found - will still save roster but log warning
        // This could indicate orphaned roster data or race condition during team creation
        logger.warn('[LocalDataStore] Cannot update roster timestamp - team not found', { teamId });
      }

      rostersIndex[teamId] = withoutFairPlayCard(roster);

      // Save both atomically under the same lock
      await this.storageSetItem(TEAMS_INDEX_KEY, JSON.stringify(teamsIndex));
      await this.storageSetItem(TEAM_ROSTERS_KEY, JSON.stringify(rostersIndex));
    });
  }

  /**
   * Get all team rosters as an index.
   */
  async getAllTeamRosters(): Promise<Record<string, TeamPlayer[]>> {
    this.ensureInitialized();
    return await this.loadTeamRosters();
  }

  async getSeasons(includeArchived = false): Promise<Season[]> {
    this.ensureInitialized();

    const seasons = await this.loadSeasons();
    const { start, end } = await this.getSeasonDates();
    return seasons
      .filter((season) => includeArchived || !season.archived)
      .map((season) => ({
        ...season,
        ageGroup: season.ageGroup ?? undefined,
        // Compute clubSeason on-the-fly for backward compatibility
        clubSeason: season.clubSeason ?? calculateClubSeason(season.startDate, start, end),
      }));
  }

  async createSeason(name: string, extra?: Partial<Omit<Season, 'id' | 'name'>>): Promise<Season> {
    this.ensureInitialized();

    const trimmedName = name.trim();
    if (!trimmedName) {
      throw new ValidationError('Season name cannot be empty', 'name', name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.SEASON_NAME_MAX) {
      throw new ValidationError(`Season name cannot exceed ${VALIDATION_LIMITS.SEASON_NAME_MAX} characters (got ${trimmedName.length})`, 'name', name);
    }

    const normalizedAgeGroup = normalizeOptionalString(extra?.ageGroup);
    if (normalizedAgeGroup && !AGE_GROUPS.includes(normalizedAgeGroup)) {
      throw new ValidationError('Invalid age group', 'ageGroup', extra?.ageGroup);
    }

    // Get user-configured season dates before acquiring lock
    const { start, end } = await this.getSeasonDates();

    return withKeyLock(SEASONS_LIST_KEY, async () => {
      const currentSeasons = await this.loadSeasons();

      // Calculate clubSeason first to use in uniqueness check
      const newClubSeason = calculateClubSeason(extra?.startDate, start, end);

      // Allow same name if any distinguishing factor differs
      const compositeKey = createSeasonCompositeKey(
        trimmedName,
        newClubSeason,
        extra?.gameType,
        extra?.gender,
        extra?.ageGroup,
        extra?.leagueId
      );
      const duplicateExists = currentSeasons.some(
        (season) => createSeasonCompositeKey(
          season.name,
          // Compute clubSeason when missing (legacy rows), matching getSeasons()/the UI
          // and SupabaseDataStore — without this, a legacy season with a blank clubSeason
          // is treated as distinct here (so Local allows a create that Cloud rejects).
          season.clubSeason ?? calculateClubSeason(season.startDate, start, end),
          season.gameType,
          season.gender,
          season.ageGroup,
          season.leagueId
        ) === compositeKey
      );

      if (duplicateExists) {
        throw new AlreadyExistsError('season', trimmedName);
      }

      const newSeason: Season = normalizeCompetitionRecord({
        id: generateId('season'),
        name: trimmedName,
        ...(extra || {}),
        clubSeason: newClubSeason,
      }, 'Season');

      await this.storageSetItem(SEASONS_LIST_KEY, JSON.stringify([...currentSeasons, newSeason]));
      return newSeason;
    });
  }

  async updateSeason(season: Season): Promise<Season | null> {
    this.ensureInitialized();

    const trimmedName = season.name?.trim();
    if (!season.id || !trimmedName) {
      throw new ValidationError('Season name cannot be empty', 'name', season.name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.SEASON_NAME_MAX) {
      throw new ValidationError(`Season name cannot exceed ${VALIDATION_LIMITS.SEASON_NAME_MAX} characters (got ${trimmedName.length})`, 'name', season.name);
    }

    const normalizedAgeGroup = normalizeOptionalString(season.ageGroup);
    if (normalizedAgeGroup && !AGE_GROUPS.includes(normalizedAgeGroup)) {
      throw new ValidationError('Invalid age group', 'ageGroup', season.ageGroup);
    }

    // Get user-configured season dates before acquiring lock
    const { start, end } = await this.getSeasonDates();

    return withKeyLock(SEASONS_LIST_KEY, async () => {
      const currentSeasons = await this.loadSeasons();
      const seasonIndex = currentSeasons.findIndex((item) => item.id === season.id);

      if (seasonIndex === -1) {
        return null;
      }

      // Recalculate clubSeason from startDate
      const newClubSeason = calculateClubSeason(season.startDate, start, end);

      // Allow same name if any distinguishing factor differs
      const compositeKey = createSeasonCompositeKey(
        trimmedName,
        newClubSeason,
        season.gameType,
        season.gender,
        season.ageGroup,
        season.leagueId
      );
      // Only a key CHANGE onto another record's key is a duplicate (review 3.21b) - see isNewCompositeDuplicate.
      // clubSeason is computed when missing (legacy rows), matching getSeasons()/the UI
      // and SupabaseDataStore - keeps Local/Cloud uniqueness consistent.
      const keyOf = (item: (typeof currentSeasons)[number]) => createSeasonCompositeKey(
        item.name,
        item.clubSeason ?? calculateClubSeason(item.startDate, start, end),
        item.gameType,
        item.gender,
        item.ageGroup,
        item.leagueId,
      );
      const duplicateExists = isNewCompositeDuplicate(currentSeasons, season.id, compositeKey, keyOf);

      if (duplicateExists) {
        throw new AlreadyExistsError('season', trimmedName);
      }

      const updatedSeason: Season = normalizeCompetitionRecord({
        ...season,
        name: trimmedName,
        clubSeason: newClubSeason,
      }, 'Season');
      currentSeasons[seasonIndex] = updatedSeason;
      await this.storageSetItem(SEASONS_LIST_KEY, JSON.stringify(currentSeasons));

      return updatedSeason;
    });
  }

  async deleteSeason(id: string): Promise<boolean> {
    this.ensureInitialized();

    const deleted = await withKeyLock(SEASONS_LIST_KEY, async () => {
      const currentSeasons = await this.loadSeasons();
      const nextSeasons = currentSeasons.filter((season) => season.id !== id);

      if (nextSeasons.length === currentSeasons.length) {
        return false;
      }

      await this.storageSetItem(SEASONS_LIST_KEY, JSON.stringify(nextSeasons));
      return true;
    });
    if (deleted) await this.unlinkAdjustments('seasonId', id);
    return deleted;
  }

  /**
   * Upsert a season - insert if not exists, update if exists.
   * Used for reverse migration to preserve cloud IDs.
   *
   * @param season - The season to upsert (must have an ID)
   * @returns The upserted season
   */
  async upsertSeason(season: Season): Promise<Season> {
    this.ensureInitialized();

    const trimmedName = season.name?.trim();
    if (!trimmedName) {
      throw new ValidationError('Season name cannot be empty', 'name', season.name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.SEASON_NAME_MAX) {
      throw new ValidationError(
        `Season name cannot exceed ${VALIDATION_LIMITS.SEASON_NAME_MAX} characters (got ${trimmedName.length})`,
        'name',
        season.name
      );
    }

    const normalizedAgeGroup = normalizeOptionalString(season.ageGroup);
    if (normalizedAgeGroup && !AGE_GROUPS.includes(normalizedAgeGroup)) {
      throw new ValidationError('Invalid age group', 'ageGroup', season.ageGroup);
    }

    const { start, end } = await this.getSeasonDates();

    return withKeyLock(SEASONS_LIST_KEY, async () => {
      const currentSeasons = await this.loadSeasons();
      const existingIndex = currentSeasons.findIndex((s) => s.id === season.id);
      const now = new Date().toISOString();

      // Keep the label the record arrives with (review 10.8): a restore writes seasons
      // and tournaments BEFORE the backup's settings, so recomputing here used the
      // device's previous club-season dates and gave e.g. '24/25' for a '25/26' item.
      // Only a record without a label is computed.
      const clubSeason = season.clubSeason ?? calculateClubSeason(season.startDate, start, end);

      const normalizedSeason: Season = normalizeCompetitionRecord({
        ...season,
        name: trimmedName,
        ageGroup: normalizedAgeGroup ?? undefined,
        notes: normalizeOptionalString(season.notes) ?? undefined,
        clubSeason,
        // Set timestamps: preserve createdAt if exists, always update updatedAt
        createdAt: season.createdAt ?? (existingIndex !== -1 ? currentSeasons[existingIndex].createdAt : now),
        updatedAt: now,
      }, 'Season');

      if (existingIndex !== -1) {
        // Update existing
        currentSeasons[existingIndex] = normalizedSeason;
      } else {
        // Insert new
        currentSeasons.push(normalizedSeason);
      }

      await this.storageSetItem(SEASONS_LIST_KEY, JSON.stringify(currentSeasons));
      return normalizedSeason;
    });
  }

  async getTournaments(includeArchived = false): Promise<Tournament[]> {
    this.ensureInitialized();

    const tournaments = await this.loadTournaments();
    const { start, end } = await this.getSeasonDates();
    // Filter first, then map - avoids migrating tournaments that will be filtered out
    return tournaments
      .filter((tournament) => includeArchived || !tournament.archived)
      .map((tournament) =>
        migrateTournamentLevel({
          ...tournament,
          level: tournament.level ?? undefined,
          ageGroup: tournament.ageGroup ?? undefined,
          // Compute clubSeason on-the-fly for backward compatibility
          clubSeason: tournament.clubSeason ?? calculateClubSeason(tournament.startDate, start, end),
        })
      );
  }

  async createTournament(
    name: string,
    extra?: Partial<Omit<Tournament, 'id' | 'name'>>
  ): Promise<Tournament> {
    this.ensureInitialized();

    const trimmedName = name.trim();
    if (!trimmedName) {
      throw new ValidationError('Tournament name cannot be empty', 'name', name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.TOURNAMENT_NAME_MAX) {
      throw new ValidationError(`Tournament name cannot exceed ${VALIDATION_LIMITS.TOURNAMENT_NAME_MAX} characters (got ${trimmedName.length})`, 'name', name);
    }

    const normalizedAgeGroup = normalizeOptionalString(extra?.ageGroup);
    if (normalizedAgeGroup && !AGE_GROUPS.includes(normalizedAgeGroup)) {
      throw new ValidationError('Invalid age group', 'ageGroup', extra?.ageGroup);
    }

    // Get user-configured season dates before acquiring lock
    const { start, end } = await this.getSeasonDates();

    return withKeyLock(TOURNAMENTS_LIST_KEY, async () => {
      const currentTournaments = await this.loadTournaments();

      // Calculate clubSeason first to use in uniqueness check
      const newClubSeason = calculateClubSeason(extra?.startDate, start, end);

      // Allow same name if any distinguishing factor differs
      const compositeKey = createTournamentCompositeKey(
        trimmedName,
        newClubSeason,
        extra?.gameType,
        extra?.gender,
        extra?.ageGroup
      );
      const duplicateExists = currentTournaments.some(
        (tournament) => createTournamentCompositeKey(
          tournament.name,
          tournament.clubSeason,
          tournament.gameType,
          tournament.gender,
          tournament.ageGroup
        ) === compositeKey
      );

      if (duplicateExists) {
        throw new AlreadyExistsError('tournament', trimmedName);
      }

      const { level, ageGroup, ...rest } = extra || {};
      const newTournament: Tournament = normalizeCompetitionRecord({
        id: generateId('tournament'),
        name: trimmedName,
        ...rest,
        ...(level ? { level } : {}),
        ...(ageGroup ? { ageGroup } : {}),
        clubSeason: newClubSeason,
      }, 'Tournament');

      await this.storageSetItem(TOURNAMENTS_LIST_KEY, JSON.stringify([...currentTournaments, newTournament]));
      return newTournament;
    });
  }

  async updateTournament(tournament: Tournament): Promise<Tournament | null> {
    this.ensureInitialized();

    const trimmedName = tournament.name?.trim();
    if (!tournament.id || !trimmedName) {
      throw new ValidationError('Tournament name cannot be empty', 'name', tournament.name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.TOURNAMENT_NAME_MAX) {
      throw new ValidationError(`Tournament name cannot exceed ${VALIDATION_LIMITS.TOURNAMENT_NAME_MAX} characters (got ${trimmedName.length})`, 'name', tournament.name);
    }

    const normalizedAgeGroup = normalizeOptionalString(tournament.ageGroup);
    if (normalizedAgeGroup && !AGE_GROUPS.includes(normalizedAgeGroup)) {
      throw new ValidationError('Invalid age group', 'ageGroup', tournament.ageGroup);
    }

    // Get user-configured season dates before acquiring lock
    const { start, end } = await this.getSeasonDates();

    return withKeyLock(TOURNAMENTS_LIST_KEY, async () => {
      const currentTournaments = await this.loadTournaments();
      const tournamentIndex = currentTournaments.findIndex((item) => item.id === tournament.id);

      if (tournamentIndex === -1) {
        return null;
      }

      // Recalculate clubSeason from startDate
      const newClubSeason = calculateClubSeason(tournament.startDate, start, end);

      // Allow same name if any distinguishing factor differs
      const compositeKey = createTournamentCompositeKey(
        trimmedName,
        newClubSeason,
        tournament.gameType,
        tournament.gender,
        tournament.ageGroup
      );
      // Only a key CHANGE onto another record's key is a duplicate (review 3.21b) - see isNewCompositeDuplicate.
      const keyOf = (item: (typeof currentTournaments)[number]) => createTournamentCompositeKey(item.name, item.clubSeason, item.gameType, item.gender, item.ageGroup);
      const duplicateExists = isNewCompositeDuplicate(currentTournaments, tournament.id, compositeKey, keyOf);

      if (duplicateExists) {
        throw new AlreadyExistsError('tournament', trimmedName);
      }

      const updatedTournament: Tournament = normalizeCompetitionRecord({
        ...currentTournaments[tournamentIndex],
        ...tournament,
        name: trimmedName,
        clubSeason: newClubSeason,
      }, 'Tournament');

      currentTournaments[tournamentIndex] = updatedTournament;
      await this.storageSetItem(TOURNAMENTS_LIST_KEY, JSON.stringify(currentTournaments));

      return updatedTournament;
    });
  }

  async deleteTournament(id: string): Promise<boolean> {
    this.ensureInitialized();

    const deleted = await withKeyLock(TOURNAMENTS_LIST_KEY, async () => {
      const currentTournaments = await this.loadTournaments();
      const nextTournaments = currentTournaments.filter((tournament) => tournament.id !== id);

      if (nextTournaments.length === currentTournaments.length) {
        return false;
      }

      await this.storageSetItem(TOURNAMENTS_LIST_KEY, JSON.stringify(nextTournaments));
      return true;
    });
    if (deleted) await this.unlinkAdjustments('tournamentId', id);
    return deleted;
  }

  /**
   * External games that pointed at a deleted season/tournament are unlinked
   * (review 3.19) - as the delete dialog promises and as the cloud does itself
   * (ON DELETE SET NULL). Left linked, their next edit carried the deleted id and the
   * cloud rejected it (23503), so the edit never synced.
   */
  private async unlinkAdjustments(field: 'seasonId' | 'tournamentId', id: string): Promise<void> {
    // The season/tournament is already deleted: a failure here must not make that
    // delete look failed. The bulk push still repairs a dangling link later.
    try {
      await this.unlinkAdjustmentsLocked(field, id);
    } catch (error) {
      logger.warn('[LocalDataStore] Could not unlink external games from a deleted season/tournament', { field, error });
    }
  }

  private async unlinkAdjustmentsLocked(field: 'seasonId' | 'tournamentId', id: string): Promise<void> {
    await withKeyLock(PLAYER_ADJUSTMENTS_KEY, async () => {
      const all = await this.loadPlayerAdjustments();
      let changed = false;
      for (const [playerId, list] of Object.entries(all)) {
        all[playerId] = list.map((adjustment) => {
          if (adjustment[field] !== id) return adjustment;
          changed = true;
          return { ...adjustment, [field]: undefined };
        });
      }
      if (changed) await this.storageSetItem(PLAYER_ADJUSTMENTS_KEY, JSON.stringify(all));
    });
  }

  /**
   * Upsert a tournament - insert if not exists, update if exists.
   * Used for reverse migration to preserve cloud IDs.
   *
   * @param tournament - The tournament to upsert (must have an ID)
   * @returns The upserted tournament
   */
  async upsertTournament(tournament: Tournament): Promise<Tournament> {
    this.ensureInitialized();

    const trimmedName = tournament.name?.trim();
    if (!trimmedName) {
      throw new ValidationError('Tournament name cannot be empty', 'name', tournament.name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.TOURNAMENT_NAME_MAX) {
      throw new ValidationError(
        `Tournament name cannot exceed ${VALIDATION_LIMITS.TOURNAMENT_NAME_MAX} characters (got ${trimmedName.length})`,
        'name',
        tournament.name
      );
    }

    const normalizedAgeGroup = normalizeOptionalString(tournament.ageGroup);
    if (normalizedAgeGroup && !AGE_GROUPS.includes(normalizedAgeGroup)) {
      throw new ValidationError('Invalid age group', 'ageGroup', tournament.ageGroup);
    }

    const { start, end } = await this.getSeasonDates();

    return withKeyLock(TOURNAMENTS_LIST_KEY, async () => {
      const currentTournaments = await this.loadTournaments();
      const existingIndex = currentTournaments.findIndex((t) => t.id === tournament.id);
      const now = new Date().toISOString();

      // Keep the label the record arrives with (review 10.8): a restore writes seasons
      // and tournaments BEFORE the backup's settings, so recomputing here used the
      // device's previous club-season dates and gave e.g. '24/25' for a '25/26' item.
      // Only a record without a label is computed.
      const clubSeason = tournament.clubSeason ?? calculateClubSeason(tournament.startDate, start, end);

      const normalizedTournament: Tournament = normalizeCompetitionRecord({
        ...tournament,
        name: trimmedName,
        ageGroup: normalizedAgeGroup ?? undefined,
        level: normalizeOptionalString(tournament.level) ?? undefined,
        notes: normalizeOptionalString(tournament.notes) ?? undefined,
        clubSeason,
        // Set timestamps: preserve createdAt if exists, always update updatedAt
        createdAt: tournament.createdAt ?? (existingIndex !== -1 ? currentTournaments[existingIndex].createdAt : now),
        updatedAt: now,
      }, 'Tournament');

      if (existingIndex !== -1) {
        // Update existing
        currentTournaments[existingIndex] = normalizedTournament;
      } else {
        // Insert new
        currentTournaments.push(normalizedTournament);
      }

      await this.storageSetItem(TOURNAMENTS_LIST_KEY, JSON.stringify(currentTournaments));
      return normalizedTournament;
    });
  }

  async getAllPersonnel(): Promise<Personnel[]> {
    this.ensureInitialized();

    const collection = await this.loadPersonnelCollection();
    return Object.values(collection).sort(
      (a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );
  }

  async getPersonnelById(id: string): Promise<Personnel | null> {
    this.ensureInitialized();

    const collection = await this.loadPersonnelCollection();
    return collection[id] || null;
  }

  async addPersonnelMember(
    data: Omit<Personnel, 'id' | 'createdAt' | 'updatedAt'>
  ): Promise<Personnel> {
    this.ensureInitialized();

    const trimmedName = data.name?.trim();
    if (!trimmedName) {
      throw new ValidationError('Personnel name cannot be empty', 'name', data.name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.PERSONNEL_NAME_MAX) {
      throw new ValidationError(`Personnel name cannot exceed ${VALIDATION_LIMITS.PERSONNEL_NAME_MAX} characters (got ${trimmedName.length})`, 'name', data.name);
    }

    return withKeyLock(PERSONNEL_KEY, async () => {
      const collection = await this.loadPersonnelCollection();
      const existingPersonnel = Object.values(collection);
      const normalizedName = normalizeNameForCompare(trimmedName);
      const nameExists = existingPersonnel.some(
        (person) => normalizeNameForCompare(person.name) === normalizedName
      );

      if (nameExists) {
        throw new AlreadyExistsError('personnel', trimmedName);
      }

      const now = new Date().toISOString();
      const newPersonnel: Personnel = {
        ...data,
        id: generateId('personnel'),
        name: trimmedName,
        createdAt: now,
        updatedAt: now,
      };

      collection[newPersonnel.id] = newPersonnel;
      await this.storageSetItem(PERSONNEL_KEY, JSON.stringify(collection));
      return newPersonnel;
    });
  }

  async updatePersonnelMember(
    id: string,
    updates: Partial<Personnel>
  ): Promise<Personnel | null> {
    this.ensureInitialized();

    return withKeyLock(PERSONNEL_KEY, async () => {
      const collection = await this.loadPersonnelCollection();
      const existing = collection[id];

      if (!existing) {
        return null;
      }

      if (updates.name !== undefined) {
        const trimmedName = updates.name.trim();
        if (!trimmedName) {
          throw new ValidationError('Personnel name cannot be empty', 'name', updates.name);
        }

        if (trimmedName.length > VALIDATION_LIMITS.PERSONNEL_NAME_MAX) {
          throw new ValidationError(`Personnel name cannot exceed ${VALIDATION_LIMITS.PERSONNEL_NAME_MAX} characters (got ${trimmedName.length})`, 'name', updates.name);
        }

        const normalizedName = normalizeNameForCompare(trimmedName);
        const nameExists = Object.values(collection).some(
          (person) => person.id !== id && normalizeNameForCompare(person.name) === normalizedName
        );

        if (nameExists) {
          throw new AlreadyExistsError('personnel', trimmedName);
        }

        updates.name = trimmedName;
      }

      const updated: Personnel = {
        ...existing,
        ...updates,
        id,
        createdAt: existing.createdAt,
        updatedAt: new Date().toISOString(),
      };

      collection[id] = updated;
      await this.storageSetItem(PERSONNEL_KEY, JSON.stringify(collection));
      return updated;
    });
  }

  /**
   * Upsert a personnel member - insert if not exists, update if exists.
   * Used for reverse migration to preserve cloud IDs.
   *
   * @param personnel - The personnel to upsert (must have an ID)
   * @returns The upserted personnel
   */
  async upsertPersonnelMember(personnel: Personnel): Promise<Personnel> {
    this.ensureInitialized();

    const trimmedName = personnel.name?.trim();
    if (!trimmedName) {
      throw new ValidationError('Personnel name cannot be empty', 'name', personnel.name);
    }

    if (trimmedName.length > VALIDATION_LIMITS.PERSONNEL_NAME_MAX) {
      throw new ValidationError(
        `Personnel name cannot exceed ${VALIDATION_LIMITS.PERSONNEL_NAME_MAX} characters (got ${trimmedName.length})`,
        'name',
        personnel.name
      );
    }

    return withKeyLock(PERSONNEL_KEY, async () => {
      const collection = await this.loadPersonnelCollection();
      const existing = collection[personnel.id];

      const now = new Date().toISOString();

      const normalizedPersonnel: Personnel = {
        ...personnel,
        name: trimmedName,
        createdAt: existing?.createdAt ?? personnel.createdAt ?? now,
        updatedAt: now,
      };

      collection[personnel.id] = normalizedPersonnel;
      await this.storageSetItem(PERSONNEL_KEY, JSON.stringify(collection));
      return normalizedPersonnel;
    });
  }

  /**
   * Remove a personnel member and cascade delete references.
   *
   * @remarks
   * CASCADE DELETE: Removes personnel ID from all games' gamePersonnel arrays.
   * Uses atomic backup/rollback pattern for data integrity - if any operation
   * fails, both personnel and games are restored to their pre-deletion state.
   *
   * @param id - The personnel member ID to remove
   * @returns true if deleted, false if not found
   * @throws Error if cascade delete fails and rollback also fails (data may be inconsistent)
   */
  async removePersonnelMember(id: string): Promise<boolean> {
    this.ensureInitialized();

    const removed = await this.removePersonnelAndGameRefs(id);
    // Training sessions: out of the session and station coaches (plan section 4.2).
    if (removed) await this.cascadeTraining('personnel', id);
    return removed;
  }

  private async removePersonnelAndGameRefs(id: string): Promise<boolean> {
    return withKeyLock(PERSONNEL_KEY, async () => {
      return withKeyLock(SAVED_GAMES_KEY, async () => {
        // Backup for rollback: Personnel IDs are only referenced in games via gamePersonnel[].
        // Seasons, tournaments, and teams have free-text notes fields (not ID references),
        // so they are unaffected by cascade delete and don't need backup.
        const backup = {
          personnel: await this.loadPersonnelCollection(),
          // strict: if games are corrupt, abort before any write/rollback (which
          // would otherwise persist an empty backup and wipe the collection).
          games: await this.loadSavedGames({ strict: true }),
        };

        try {
          const collection = await this.loadPersonnelCollection();
          if (!collection[id]) {
            return false;
          }

          const games = await this.loadSavedGames();
          let gamesUpdated = 0;

          for (const [gameId, gameState] of Object.entries(games)) {
            if (gameState.gamePersonnel?.includes(id)) {
              gameState.gamePersonnel = gameState.gamePersonnel.filter((personnelId) => personnelId !== id);
              games[gameId] = gameState;
              gamesUpdated++;
            }
          }

          if (gamesUpdated > 0) {
            await this.storageSetItem(SAVED_GAMES_KEY, JSON.stringify(games));
          }

          delete collection[id];
          await this.storageSetItem(PERSONNEL_KEY, JSON.stringify(collection));

          return true;
        } catch (error) {
          try {
            await this.storageSetItem(PERSONNEL_KEY, JSON.stringify(backup.personnel));
            await this.storageSetItem(SAVED_GAMES_KEY, JSON.stringify(backup.games));

            // Verify rollback succeeded by re-reading data
            const restoredPersonnel = await this.loadPersonnelCollection();
            const restoredGames = await this.loadSavedGames();

            const personnelRestored = Object.keys(restoredPersonnel).length === Object.keys(backup.personnel).length;
            const gamesRestored = Object.keys(restoredGames).length === Object.keys(backup.games).length;

            if (!personnelRestored || !gamesRestored) {
              logger.error('Rollback verification failed - data may be inconsistent', {
                originalError: error,
                personnelId: id,
                expectedPersonnelCount: Object.keys(backup.personnel).length,
                actualPersonnelCount: Object.keys(restoredPersonnel).length,
                expectedGamesCount: Object.keys(backup.games).length,
                actualGamesCount: Object.keys(restoredGames).length,
              });
              throw new Error('CASCADE DELETE rollback verification failed - data may be inconsistent');
            }
          } catch (rollbackError) {
            logger.error('Rollback failed after personnel deletion error', {
              originalError: error,
              rollbackError,
              personnelId: id,
            });
            throw new Error(`CASCADE DELETE failed and rollback also failed: ${rollbackError}`);
          }

          logger.error('Error removing personnel member (rolled back):', error);
          throw error;
        }
      });
    });
  }

  async getGames(): Promise<SavedGamesCollection> {
    this.ensureInitialized();
    return this.loadSavedGames();
  }

  async getGameById(id: string): Promise<AppState | null> {
    this.ensureInitialized();

    const games = await this.loadSavedGames();
    return games[id] || null;
  }

  async createGame(game: Partial<AppState>): Promise<{ gameId: string; gameData: AppState }> {
    this.ensureInitialized();

    if (game.gameNotes && game.gameNotes.length > VALIDATION_LIMITS.GAME_NOTES_MAX) {
      throw new ValidationError(`Game notes cannot exceed ${VALIDATION_LIMITS.GAME_NOTES_MAX} characters (got ${game.gameNotes.length})`, 'gameNotes', game.gameNotes);
    }

    if (game.ageGroup && !AGE_GROUPS.includes(game.ageGroup)) {
      throw new ValidationError('Invalid age group', 'ageGroup', game.ageGroup);
    }

    const gameId = generateGameId();
    // Defaults-then-spread pattern: provide defaults for absent keys,
    // then override with any values provided in the game partial.
    const newGame: AppState = {
      playersOnField: [],
      opponents: [],
      drawings: [],
      availablePlayers: [],
      showPlayerNames: true,
      teamName: 'My Team',
      gameEvents: [],
      opponentName: 'Opponent',
      gameDate: new Date().toISOString().split('T')[0],
      homeScore: 0,
      awayScore: 0,
      gameNotes: '',
      homeOrAway: 'home',
      numberOfPeriods: 2,
      periodDurationMinutes: 10,
      currentPeriod: 1,
      gameStatus: 'notStarted',
      isPlayed: true,
      selectedPlayerIds: [],
      assessments: {},
      seasonId: '',
      tournamentId: '',
      tournamentLevel: '',
      ageGroup: '',
      gameLocation: '',
      gameTime: '',
      tacticalDiscs: [],
      tacticalDrawings: [],
      tacticalBallPosition: { relX: 0.5, relY: 0.5 },
      subIntervalMinutes: 5,
      completedIntervalDurations: [],
      lastSubConfirmationTimeSeconds: 0,
      gamePersonnel: [],
      ...game,
    };

    const savedGame = await this.saveGame(gameId, newGame);
    return { gameId, gameData: savedGame };
  }

  async saveGame(id: string, game: AppState): Promise<AppState> {
    this.ensureInitialized();

    // Validate using shared helper (defense in depth - TypeScript doesn't guarantee runtime presence)
    validateGame(game);

    return withKeyLock(SAVED_GAMES_KEY, async () => {
      // strict: never overwrite a corrupt blob — that would wipe every other game.
      const games = await this.loadSavedGames({ strict: true });
      const now = new Date().toISOString();
      const existingGame = games[id];

      // Set timestamps: preserve createdAt if exists, always update updatedAt
      const gameWithTimestamps: AppState = {
        ...game,
        createdAt: game.createdAt ?? existingGame?.createdAt ?? now,
        updatedAt: now,
      };

      games[id] = gameWithTimestamps;
      await this.storageSetItem(SAVED_GAMES_KEY, JSON.stringify(games));
      return gameWithTimestamps;
    });
  }

  async saveAllGames(games: SavedGamesCollection): Promise<void> {
    this.ensureInitialized();

    if (!games || typeof games !== 'object' || Array.isArray(games)) {
      throw new ValidationError('Invalid games collection', 'games', games);
    }

    // Defense in depth: validate each game using shared helper.
    // Note: importGamesFromJson validates with Zod schema (more comprehensive - validates
    // format, types, ranges). This validation protects against future callers that bypass Zod.
    for (const [gameId, game] of Object.entries(games)) {
      if (!game || typeof game !== 'object') {
        throw new ValidationError(`Invalid game data for ${gameId}`, 'games', game);
      }
      // Use shared validation (required fields, gameNotes length, ageGroup)
      validateGame(game, gameId);
    }

    return withKeyLock(SAVED_GAMES_KEY, async () => {
      await this.storageSetItem(SAVED_GAMES_KEY, JSON.stringify(games));
    });
  }

  async deleteGame(id: string): Promise<boolean> {
    this.ensureInitialized();

    return withKeyLock(SAVED_GAMES_KEY, async () => {
      // Lenient read (no `strict`): returns early WITHOUT writing when the game is
      // missing, so a corrupt blob (-> {}) can't cause an overwrite. Do NOT add
      // `strict: true` here — it would throw instead of the documented false-on-missing.
      const games = await this.loadSavedGames();
      if (!games[id]) {
        return false;
      }

      delete games[id];
      await this.storageSetItem(SAVED_GAMES_KEY, JSON.stringify(games));
      return true;
    });
  }

  async addGameEvent(gameId: string, event: GameEvent): Promise<AppState | null> {
    this.ensureInitialized();

    return withKeyLock(SAVED_GAMES_KEY, async () => {
      // Lenient read (no `strict`): returns early WITHOUT writing when the game is
      // missing, so a corrupt blob (-> {}) can't cause an overwrite. Do NOT add
      // `strict: true` here — it would throw instead of the documented null-on-missing.
      const games = await this.loadSavedGames();
      const game = games[gameId];

      if (!game) {
        return null;
      }

      const updatedGame: AppState = {
        ...game,
        gameEvents: [...(game.gameEvents || []), event],
      };

      games[gameId] = updatedGame;
      await this.storageSetItem(SAVED_GAMES_KEY, JSON.stringify(games));

      return updatedGame;
    });
  }

  async updateGameEvent(
    gameId: string,
    eventIndex: number,
    event: GameEvent
  ): Promise<AppState | null> {
    this.ensureInitialized();

    return withKeyLock(SAVED_GAMES_KEY, async () => {
      // Lenient read (no `strict`): returns early WITHOUT writing when the game is
      // missing, so a corrupt blob (-> {}) can't cause an overwrite. Do NOT add
      // `strict: true` here — it would throw instead of the documented null-on-missing.
      const games = await this.loadSavedGames();
      const game = games[gameId];

      if (!game) {
        return null;
      }

      const events = [...(game.gameEvents || [])];
      if (eventIndex < 0 || eventIndex >= events.length) {
        return null;
      }

      events[eventIndex] = event;
      const updatedGame: AppState = {
        ...game,
        gameEvents: events,
      };

      games[gameId] = updatedGame;
      await this.storageSetItem(SAVED_GAMES_KEY, JSON.stringify(games));

      return updatedGame;
    });
  }

  async removeGameEvent(gameId: string, eventIndex: number): Promise<AppState | null> {
    this.ensureInitialized();

    return withKeyLock(SAVED_GAMES_KEY, async () => {
      // Lenient read (no `strict`): returns early WITHOUT writing when the game is
      // missing, so a corrupt blob (-> {}) can't cause an overwrite. Do NOT add
      // `strict: true` here — it would throw instead of the documented null-on-missing.
      const games = await this.loadSavedGames();
      const game = games[gameId];

      if (!game) {
        return null;
      }

      const events = [...(game.gameEvents || [])];
      if (eventIndex < 0 || eventIndex >= events.length) {
        return null;
      }

      const removed = events[eventIndex];
      events.splice(eventIndex, 1);

      // Decrement the score for a removed goal so the stored score stays
      // consistent with the events. Mirrors DELETE_GAME_EVENT_WITH_SCORE in the
      // reducer; homeScore/awayScore are positional, so "our" goal maps via
      // homeOrAway. Without this the event vanishes but the score never drops.
      const { homeScore, awayScore } = adjustScoreForRemovedEvent(game, removed);

      const updatedGame: AppState = {
        ...game,
        gameEvents: events,
        homeScore,
        awayScore,
      };

      games[gameId] = updatedGame;
      await this.storageSetItem(SAVED_GAMES_KEY, JSON.stringify(games));

      return updatedGame;
    });
  }

  /**
   * Gets application settings from storage.
   *
   * NOTE: Reads are unlocked for performance. Migration writes (one-time) use
   * locking for consistency. For atomic read-modify-write operations, use
   * updateSettings() instead of get-modify-save patterns.
   */
  async getSettings(): Promise<AppSettings> {
    this.ensureInitialized();

    try {
      const settingsJson = await this.storageGetItem(APP_SETTINGS_KEY);
      if (!settingsJson) {
        this.settingsMigrated = false; // Reset so migration runs when settings restored
        return { ...DEFAULT_APP_SETTINGS };
      }

      let parsed: (AppSettings & {
        clubSeasonStartMonth?: number;
        clubSeasonEndMonth?: number;
      }) | null = null;

      try {
        parsed = JSON.parse(settingsJson) as AppSettings & {
          clubSeasonStartMonth?: number;
          clubSeasonEndMonth?: number;
        };
      } catch (parseError) {
        logger.error('[LocalDataStore] Failed to parse app settings, using defaults', parseError);
        this.settingsMigrated = false; // Reset so migration runs when valid settings restored
        return { ...DEFAULT_APP_SETTINGS };
      }

      if (!parsed || !isValidAppSettings(parsed)) {
        logger.warn('[LocalDataStore] Invalid app settings structure, using defaults');
        this.settingsMigrated = false; // Reset so migration runs when valid settings restored
        return { ...DEFAULT_APP_SETTINGS };
      }

      // Migrate legacy month fields if needed (skip if already migrated this session)
      let settings: AppSettings;
      if (this.settingsMigrated) {
        // Already migrated - just merge with defaults
        settings = this.mergeWithDefaults(parsed);
      } else {
        // Wait for any in-progress migration to complete
        if (this.settingsMigrationPromise) {
          await this.settingsMigrationPromise;
          // After waiting, check if migration completed
          if (this.settingsMigrated) {
            settings = this.mergeWithDefaults(parsed);
          } else {
            // Migration failed, proceed with in-memory migration
            const { settings: migratedSettings } = this.migrateSeasonDates(parsed);
            settings = migratedSettings;
          }
        } else {
          const { settings: migratedSettings, needsMigration } = this.migrateSeasonDates(parsed);
          settings = migratedSettings;

          if (needsMigration) {
            const toSave = this.removeLegacyMonthFields(settings);

            // Create migration promise to synchronize concurrent calls
            this.settingsMigrationPromise = withKeyLock(APP_SETTINGS_KEY, async () => {
              try {
                await this.storageSetItem(APP_SETTINGS_KEY, JSON.stringify(toSave));
                logger.info('[LocalDataStore] Successfully migrated app settings to new format');
                this.settingsMigrated = true;
              } catch (saveError) {
                // Don't re-throw: app can still work with in-memory migrated values.
                // Old format is preserved, so migration will retry on next startup.
                logger.warn(
                  '[LocalDataStore] Failed to persist migrated app settings - will retry on next startup',
                  { error: saveError }
                );
                // Don't set settingsMigrated - retry on next call
              }
            }).finally(() => {
              this.settingsMigrationPromise = null;
            });

            await this.settingsMigrationPromise;
          } else {
            // No legacy fields - mark as migrated to skip future checks
            this.settingsMigrated = true;
          }
        }
      }

      if (!settings.lastHomeTeamName) {
        try {
          const legacyValue = await this.storageGetItem(LAST_HOME_TEAM_NAME_KEY);
          if (legacyValue) {
            settings.lastHomeTeamName = legacyValue;
          }
        } catch (error) {
          logger.debug('[LocalDataStore] Failed to read legacy lastHomeTeamName', error);
        }
      }

      return withCheckedStatsNameStyle(settings);
    } catch (error) {
      logger.error('[LocalDataStore] Error reading app settings', error);
      return { ...DEFAULT_APP_SETTINGS };
    }
  }

  async saveSettings(settings: AppSettings): Promise<void> {
    this.ensureInitialized();

    await withKeyLock(APP_SETTINGS_KEY, async () => {
      // Set updatedAt for conflict resolution
      const toSave = { ...settings, updatedAt: new Date().toISOString() };
      await this.storageSetItem(APP_SETTINGS_KEY, JSON.stringify(toSave));
    });

    // Invalidate season dates cache in case dates were changed
    this.invalidateSettingsCache();
  }

  async updateSettings(updates: Partial<AppSettings>): Promise<AppSettings> {
    this.ensureInitialized();

    if (Object.keys(updates).length === 0) {
      throw new ValidationError('Cannot update with empty object', 'updates', updates);
    }

    return withKeyLock(APP_SETTINGS_KEY, async () => {
      // Read directly from storage (avoid nested lock)
      const stored = await this.storageGetItem(APP_SETTINGS_KEY);

      // Parse with validation - fall back to defaults on corruption
      // Use same validation as getSettings() for consistency
      let parsed: ParsedSettingsWithLegacy | null = null;
      if (stored) {
        try {
          const rawParsed = JSON.parse(stored);
          // Full validation: object type + isValidAppSettings (matches getSettings behavior)
          if (rawParsed && typeof rawParsed === 'object' && !Array.isArray(rawParsed) && isValidAppSettings(rawParsed)) {
            parsed = rawParsed as ParsedSettingsWithLegacy;
          } else {
            logger.warn('[LocalDataStore.updateSettings] Invalid settings structure, using defaults');
          }
        } catch (parseError) {
          logger.warn('[LocalDataStore.updateSettings] Corrupted settings JSON, using defaults', { error: parseError });
        }
      }

      // Get current settings - skip migration if already done this session
      let current: AppSettings;
      if (this.settingsMigrated || !parsed) {
        current = this.mergeWithDefaults(parsed);
      } else {
        current = this.migrateSeasonDates(parsed).settings;
      }

      // Preserve cloud timestamp if present (cloud-wins scenario), otherwise generate new
      // Destructure updatedAt to handle explicit undefined from spread operators
      // (e.g., updates = { ...obj, updatedAt: undefined } would overwrite before nullish coalescing)
      const { updatedAt: newUpdatedAt, ...restUpdates } = updates;
      const updated = {
        ...current,
        ...restUpdates,
        updatedAt: newUpdatedAt ?? current.updatedAt ?? new Date().toISOString(),
      };

      // Remove legacy fields before saving
      const toSave = this.removeLegacyMonthFields(updated);

      await this.storageSetItem(APP_SETTINGS_KEY, JSON.stringify(toSave));
      // Legacy fields removed from storage - mark as migrated
      this.settingsMigrated = true;

      // Invalidate season dates cache if season dates were changed
      if (updates.clubSeasonStartDate !== undefined || updates.clubSeasonEndDate !== undefined) {
        this.invalidateSettingsCache();
      }

      return withCheckedStatsNameStyle(updated);
    });
  }

  async getPlayerAdjustments(playerId: string): Promise<PlayerStatAdjustment[]> {
    this.ensureInitialized();

    const all = await this.loadPlayerAdjustments();
    return all[playerId] || [];
  }

  /**
   * Helper to build a PlayerStatAdjustment with defaults.
   * Extracted to avoid duplication between add and upsert methods.
   */
  private buildPlayerAdjustment(
    adjustment: Omit<PlayerStatAdjustment, 'id' | 'appliedAt'> & { id?: string; appliedAt?: string }
  ): PlayerStatAdjustment {
    return {
      id: adjustment.id || generateId('adj'),
      appliedAt: adjustment.appliedAt || new Date().toISOString(),
      playerId: adjustment.playerId,
      seasonId: adjustment.seasonId,
      teamId: adjustment.teamId,
      tournamentId: adjustment.tournamentId,
      externalTeamName: adjustment.externalTeamName,
      opponentName: adjustment.opponentName,
      scoreFor: adjustment.scoreFor,
      scoreAgainst: adjustment.scoreAgainst,
      gameDate: adjustment.gameDate,
      homeOrAway: adjustment.homeOrAway,
      includeInSeasonTournament: adjustment.includeInSeasonTournament,
      gamesPlayedDelta: adjustment.gamesPlayedDelta || 0,
      goalsDelta: adjustment.goalsDelta || 0,
      assistsDelta: adjustment.assistsDelta || 0,
      fairPlayCardsDelta: adjustment.fairPlayCardsDelta,
      // 053: positions and scope; an empty list is "not recorded".
      positions: knownPositionIds(adjustment.positions),
      // Guarded like the cloud table's CHECK constraints, so a bad value can
      // never sit in IndexedDB and jam the sync queue on its way up.
      gameType: asAdjustmentGameType(adjustment.gameType),
      gender: asAdjustmentGender(adjustment.gender),
      ageGroup: asAdjustmentAgeGroup(adjustment.ageGroup),
      note: adjustment.note,
      createdBy: adjustment.createdBy,
    };
  }

  /**
   * Validate adjustment note length.
   */
  private validateAdjustmentNote(note: string | undefined): void {
    if (note && note.length > VALIDATION_LIMITS.ADJUSTMENT_NOTES_MAX) {
      throw new ValidationError(
        `Adjustment note cannot exceed ${VALIDATION_LIMITS.ADJUSTMENT_NOTES_MAX} characters (got ${note.length})`,
        'note',
        note
      );
    }
  }

  async addPlayerAdjustment(
    adjustment: Omit<PlayerStatAdjustment, 'id' | 'appliedAt'> & { id?: string; appliedAt?: string }
  ): Promise<PlayerStatAdjustment> {
    this.ensureInitialized();
    this.validateAdjustmentNote(adjustment.note);

    return withKeyLock(PLAYER_ADJUSTMENTS_KEY, async () => {
      const all = await this.loadPlayerAdjustments();
      const newAdjustment = this.buildPlayerAdjustment(adjustment);

      const list = all[newAdjustment.playerId] || [];
      all[newAdjustment.playerId] = [...list, newAdjustment];
      await this.storageSetItem(PLAYER_ADJUSTMENTS_KEY, JSON.stringify(all));

      return newAdjustment;
    });
  }

  async upsertPlayerAdjustment(
    adjustment: Omit<PlayerStatAdjustment, 'id' | 'appliedAt'> & { id?: string; appliedAt?: string }
  ): Promise<PlayerStatAdjustment> {
    this.ensureInitialized();
    this.validateAdjustmentNote(adjustment.note);

    return withKeyLock(PLAYER_ADJUSTMENTS_KEY, async () => {
      const all = await this.loadPlayerAdjustments();
      const newAdjustment = this.buildPlayerAdjustment(adjustment);

      const list = all[newAdjustment.playerId] || [];
      // Upsert: Replace existing if found, otherwise append
      const existingIndex = list.findIndex((item) => item.id === newAdjustment.id);
      if (existingIndex !== -1) {
        list[existingIndex] = newAdjustment;
      } else {
        list.push(newAdjustment);
      }
      all[newAdjustment.playerId] = list;
      await this.storageSetItem(PLAYER_ADJUSTMENTS_KEY, JSON.stringify(all));

      return newAdjustment;
    });
  }

  async updatePlayerAdjustment(
    playerId: string,
    adjustmentId: string,
    patch: Partial<PlayerStatAdjustment>
  ): Promise<PlayerStatAdjustment | null> {
    this.ensureInitialized();

    if (patch.note !== undefined && patch.note && patch.note.length > VALIDATION_LIMITS.ADJUSTMENT_NOTES_MAX) {
      throw new ValidationError(`Adjustment note cannot exceed ${VALIDATION_LIMITS.ADJUSTMENT_NOTES_MAX} characters (got ${patch.note.length})`, 'note', patch.note);
    }

    return withKeyLock(PLAYER_ADJUSTMENTS_KEY, async () => {
      const all = await this.loadPlayerAdjustments();
      const list = all[playerId] || [];
      const index = list.findIndex((item) => item.id === adjustmentId);

      if (index === -1) {
        return null;
      }

      const updated = { ...list[index], ...patch } as PlayerStatAdjustment;
      // 053: the same normalisation as the add path, so an update cannot
      // smuggle in an unknown position id or an untrimmed age group.
      updated.positions = knownPositionIds(updated.positions);
      updated.gameType = asAdjustmentGameType(updated.gameType);
      updated.gender = asAdjustmentGender(updated.gender);
      updated.ageGroup = asAdjustmentAgeGroup(updated.ageGroup);
      list[index] = updated;
      all[playerId] = list;
      await this.storageSetItem(PLAYER_ADJUSTMENTS_KEY, JSON.stringify(all));

      return updated;
    });
  }

  async deletePlayerAdjustment(playerId: string, adjustmentId: string): Promise<boolean> {
    this.ensureInitialized();

    return withKeyLock(PLAYER_ADJUSTMENTS_KEY, async () => {
      const all = await this.loadPlayerAdjustments();
      const list = all[playerId] || [];
      const nextList = list.filter((item) => item.id !== adjustmentId);

      if (nextList.length === list.length) {
        return false;
      }

      all[playerId] = nextList;
      await this.storageSetItem(PLAYER_ADJUSTMENTS_KEY, JSON.stringify(all));
      return true;
    });
  }

  /**
   * Get all player adjustments in a single batch operation.
   * Returns a Map of playerId -> PlayerStatAdjustment[] for efficient bulk access.
   * Used by migration services to avoid N+1 queries when fetching adjustments for all players.
   */
  async getAllPlayerAdjustments(): Promise<Map<string, PlayerStatAdjustment[]>> {
    this.ensureInitialized();

    const adjustmentsIndex = await this.loadPlayerAdjustments();
    const result = new Map<string, PlayerStatAdjustment[]>();

    for (const [playerId, adjustments] of Object.entries(adjustmentsIndex)) {
      if (adjustments.length > 0) {
        result.set(playerId, adjustments);
      }
    }

    return result;
  }

  async getWarmupPlan(): Promise<WarmupPlan | null> {
    this.ensureInitialized();

    try {
      const planJson = await this.storageGetItem(WARMUP_PLAN_KEY);
      if (!planJson) {
        return null;
      }

      let parsed: unknown;
      try {
        parsed = JSON.parse(planJson);
      } catch (parseError) {
        logger.error('[LocalDataStore] Failed to parse warmup plan', parseError);
        return null;
      }

      if (!isValidWarmupPlan(parsed)) {
        logger.error('[LocalDataStore] Invalid warmup plan structure');
        return null;
      }

      return parsed as WarmupPlan;
    } catch (error) {
      logger.error('[LocalDataStore] Error reading warmup plan', error);
      return null;
    }
  }

  async saveWarmupPlan(plan: WarmupPlan): Promise<boolean> {
    this.ensureInitialized();

    return withKeyLock(WARMUP_PLAN_KEY, async () => {
      // Let storage errors propagate so callers (React Query mutations) can
      // handle them via onError — silently returning false masks real failures.
      const planToSave = normalizeWarmupPlanForSave(plan);
      await this.storageSetItem(WARMUP_PLAN_KEY, JSON.stringify(planToSave));
      return true;
    });
  }

  async deleteWarmupPlan(): Promise<boolean> {
    this.ensureInitialized();

    return withKeyLock(WARMUP_PLAN_KEY, async () => {
      // Let storage errors propagate so callers can handle them properly.
      await this.storageSetItem(WARMUP_PLAN_KEY, '');
      return true;
    });
  }

  async getTimerState(): Promise<TimerState | null> {
    this.ensureInitialized();

    try {
      return await this.storageGetJSON<TimerState>(TIMER_STATE_KEY);
    } catch (error) {
      logger.debug('[LocalDataStore] Failed to load timer state', error);
      return null;
    }
  }

  async saveTimerState(state: TimerState): Promise<void> {
    this.ensureInitialized();

    try {
      await this.storageSetJSON(TIMER_STATE_KEY, state);
    } catch (error) {
      // Use warn level so timer save failures are visible in production logs and Sentry.
      // Timer state during active games is important — loss means timer resets on reload.
      logger.warn('[LocalDataStore] Failed to save timer state', error);
    }
  }

  async clearTimerState(): Promise<void> {
    this.ensureInitialized();

    try {
      await this.storageRemoveItem(TIMER_STATE_KEY);
    } catch (error) {
      logger.debug('[LocalDataStore] Failed to clear timer state', error);
    }
  }

  // ==========================================================================
  // DATA MANAGEMENT
  // ==========================================================================

  /**
   * Clear all user data from local storage.
   *
   * Deletes all data from IndexedDB for this user's database.
   * Does NOT clear localStorage settings (backend mode, migration flags).
   *
   * IMPORTANT: Uses this instance's adapter (user-scoped or legacy) to ensure
   * the correct database is cleared. Previously this called the global
   * clearStorage() which would clear the wrong database for user-scoped instances.
   *
   * @throws {NotInitializedError} If DataStore not initialized
   * @throws {Error} If deletion fails
   */
  async clearAllUserData(): Promise<void> {
    this.ensureInitialized();

    // Use the instance's adapter to clear the correct database
    // - User-scoped mode: clears matchops_user_{userId} database
    // - Legacy mode: clears MatchOpsLocal database
    await this.storageClear();
    // The cached club-season dates belonged to the settings just cleared (review 10.8).
    this.seasonDatesCache = null;

    logger.info('[LocalDataStore] All user data cleared from local storage', {
      userId: this.userId ?? '(legacy)',
    });
  }

  // ==========================================================================
  // ENTITY REFERENCE CHECKS
  // ==========================================================================

  /**
   * Check if a season can be safely deleted (no game/team references).
   * Player adjustments use SET NULL and don't block deletion.
   */
  async getSeasonReferences(seasonId: string): Promise<EntityReferences> {
    this.ensureInitialized();

    const games = await this.getGames();
    const teams = await this.getTeams(true); // include archived

    const gameCount = Object.values(games).filter(g => g.seasonId === seasonId).length;
    const teamCount = teams.filter(t => t.boundSeasonId === seasonId).length;

    // Adjustments: count for info, but don't block (SET NULL handles deletion gracefully)
    const adjustments = await this.getAllPlayerAdjustments();
    let adjustmentCount = 0;
    for (const [, playerAdj] of adjustments) {
      adjustmentCount += playerAdj.filter(a => a.seasonId === seasonId).length;
    }

    const counts = { games: gameCount, teams: teamCount, adjustments: adjustmentCount };

    // Only GAMES and TEAMS block deletion (hard references)
    const canDelete = gameCount === 0 && teamCount === 0;

    const parts: string[] = [];
    if (gameCount > 0) parts.push(`${gameCount} game${gameCount > 1 ? 's' : ''}`);
    if (teamCount > 0) parts.push(`${teamCount} team${teamCount > 1 ? 's' : ''}`);
    // Show adjustments in summary for awareness, but they don't block
    if (adjustmentCount > 0) parts.push(`${adjustmentCount} stat adjustment${adjustmentCount > 1 ? 's' : ''} (will be unlinked)`);

    return {
      canDelete,
      counts,
      summary: parts.length > 0 ? `Used by ${parts.join(' and ')}` : 'Not used by any other data',
    };
  }

  /**
   * Check if a tournament can be safely deleted (no game/team references).
   * Player adjustments use SET NULL and don't block deletion.
   */
  async getTournamentReferences(tournamentId: string): Promise<EntityReferences> {
    this.ensureInitialized();

    const games = await this.getGames();
    const teams = await this.getTeams(true); // include archived

    // Get the tournament's actual series IDs (don't rely on naming pattern)
    // Series created via TournamentSeriesManager use arbitrary IDs like series_${timestamp}_${uuid}
    const tournaments = await this.getTournaments(true);
    const tournament = tournaments.find(t => t.id === tournamentId);
    const seriesIds = new Set(tournament?.series?.map((s: { id: string }) => s.id) ?? []);

    // A game references the tournament directly (tournamentId) OR via one of its
    // series. The second clause previously re-checked tournamentId (dead code), so a
    // game linked ONLY by series did not block deletion → orphaned game on delete.
    // Match the teams check below (and SupabaseDataStore) by testing seriesIds.
    const gameCount = Object.values(games).filter(
      g => g.tournamentId === tournamentId || (!!g.tournamentSeriesId && seriesIds.has(g.tournamentSeriesId))
    ).length;
    const teamCount = teams.filter(
      t => t.boundTournamentId === tournamentId ||
           (t.boundTournamentSeriesId && seriesIds.has(t.boundTournamentSeriesId))
    ).length;

    // Adjustments: count for info, but don't block
    const adjustments = await this.getAllPlayerAdjustments();
    let adjustmentCount = 0;
    for (const [, playerAdj] of adjustments) {
      adjustmentCount += playerAdj.filter(a => a.tournamentId === tournamentId).length;
    }

    const counts = { games: gameCount, teams: teamCount, adjustments: adjustmentCount };

    // Only GAMES and TEAMS block deletion
    const canDelete = gameCount === 0 && teamCount === 0;

    const parts: string[] = [];
    if (gameCount > 0) parts.push(`${gameCount} game${gameCount > 1 ? 's' : ''}`);
    if (teamCount > 0) parts.push(`${teamCount} team${teamCount > 1 ? 's' : ''}`);
    if (adjustmentCount > 0) parts.push(`${adjustmentCount} stat adjustment${adjustmentCount > 1 ? 's' : ''} (will be unlinked)`);

    return {
      canDelete,
      counts,
      summary: parts.length > 0 ? `Used by ${parts.join(' and ')}` : 'Not used by any other data',
    };
  }

  /**
   * Check if a team can be safely deleted (no game references).
   * Team rosters CASCADE delete and don't block deletion.
   */
  // ==========================================================================
  // PLAYING-TIME PLANNER
  // Delegates to the planner's key-locked IndexedDB backend (localPlanStore) -
  // the same code the feature used before it was routed through the DataStore.
  // ==========================================================================

  private plans(): LocalPlanStore {
    if (!this.planStore) {
      throw new NotInitializedError('LocalDataStore');
    }
    return this.planStore;
  }

  async getPlaytimePlans(): Promise<PlaytimePlanCollection> {
    return this.plans().getPlans();
  }

  async savePlaytimePlan(plan: PlaytimePlan): Promise<PlaytimePlan | null> {
    return this.plans().savePlan(plan);
  }

  async deletePlaytimePlan(id: string): Promise<boolean> {
    return this.plans().deletePlan(id);
  }

  async getPlaytimePlanLinks(): Promise<PlanLinksCollection> {
    return this.plans().getAllPlanLinks();
  }

  async setPlaytimePlanLink(gameId: string, link: PlanLink): Promise<boolean> {
    return this.plans().setPlanLink(gameId, link);
  }

  async deletePlaytimePlanLink(gameId: string): Promise<boolean> {
    return this.plans().deletePlanLink(gameId);
  }

  async deletePlaytimePlanLinksForPlan(planId: string): Promise<boolean> {
    return this.plans().deletePlanLinksForPlan(planId);
  }

  async getPlaytimeGameSubs(gameId: string): Promise<PlannedGameSub[]> {
    return this.plans().getGameSubs(gameId);
  }

  async setPlaytimeGameSubs(gameId: string, subs: PlannedGameSub[]): Promise<boolean> {
    return this.plans().setGameSubs(gameId, subs);
  }

  async deletePlaytimeGameSubs(gameId: string): Promise<boolean> {
    return this.plans().deleteGameSubs(gameId);
  }

  // Class-level extras (not on the DataStore interface): bulk paths and the
  // hydration/restore flows need whole-collection access and verbatim writes.

  /** Whole planned-subs collection - bulk sync must not miss unlinked games. */
  async getAllPlaytimeGameSubs(): Promise<GameSubsCollection> {
    return this.plans().getAllGameSubs();
  }

  /** Timestamp-preserving merges (cloud hydration / reverse migration). */
  async restorePlaytimePlans(incoming: PlaytimePlanCollection): Promise<number> {
    return this.plans().restorePlans(incoming);
  }

  async restorePlaytimePlanLinks(incoming: PlanLinksCollection): Promise<number> {
    return this.plans().restorePlanLinks(incoming);
  }

  async restorePlaytimeGameSubs(incoming: GameSubsCollection): Promise<number> {
    return this.plans().restoreGameSubs(incoming);
  }

  // ==========================================================================
  // PLAYBOOK GAME THEMES (key-locked IndexedDB collection, localGameThemeStore)
  // ==========================================================================

  private themes(): LocalGameThemeStore {
    if (!this.gameThemeStore) {
      throw new NotInitializedError('LocalDataStore');
    }
    return this.gameThemeStore;
  }

  async getGameThemes(gameId: string): Promise<GameTheme[]> {
    return this.themes().getGameThemes(gameId);
  }

  async getAllGameThemes(): Promise<GameThemesCollection> {
    return this.themes().getAllGameThemes();
  }

  async setGameThemes(gameId: string, themes: GameTheme[]): Promise<boolean> {
    return this.themes().setGameThemes(gameId, themes);
  }

  async deleteGameThemes(gameId: string): Promise<boolean> {
    return this.themes().deleteGameThemes(gameId);
  }

  /** Cloud hydration / reverse migration: fill in games with no local entry (local edits win). */
  async restoreGameThemes(incoming: GameThemesCollection): Promise<number> {
    return this.themes().restoreGameThemes(incoming);
  }

  /** Cloud hydration: the cloud's list wins for a game with no change on its way (final review D3). */
  async takeCloudGameThemes(cloud: GameThemesCollection, options: TakeCloudGameThemesOptions): Promise<number> {
    return this.themes().takeCloudGameThemes(cloud, options);
  }

  // ==========================================================================
  // CLUB LAYER - cloud-only (migration 070). Local mode has no clubs.
  // ==========================================================================

  async getClubAccess(): Promise<ClubAccess> {
    return emptyClubAccess();
  }

  async getClubCoaches(_clubId: string): Promise<ClubCoach[]> {
    return [];
  }

  // ==========================================================================
  // TRAINING PLANNER (key-locked IndexedDB collections, localTrainingStore)
  // ==========================================================================

  private training(): LocalTrainingStore {
    if (!this.trainingStore) {
      throw new NotInitializedError('LocalDataStore');
    }
    return this.trainingStore;
  }

  async getDrills(): Promise<Drill[]> {
    return this.training().getDrills();
  }

  async saveDrill(drill: Drill): Promise<Drill> {
    return this.training().saveDrill(drill);
  }

  async deleteDrill(id: string): Promise<boolean> {
    return this.training().deleteDrill(id);
  }

  async getTrainingSessions(range?: TrainingSessionRange): Promise<TrainingSession[]> {
    return this.training().getTrainingSessions(range);
  }

  async saveTrainingSession(session: TrainingSession): Promise<TrainingSession> {
    return this.training().saveTrainingSession(session);
  }

  async deleteTrainingSession(id: string): Promise<boolean> {
    return this.training().deleteTrainingSession(id);
  }

  /** Cloud hydration / reverse migration: timestamp-preserving, the newer copy wins. */
  async restoreDrills(incoming: Drill[]): Promise<number> {
    return this.training().restoreDrills(incoming);
  }

  async restoreTrainingSessions(incoming: TrainingSession[]): Promise<number> {
    return this.training().restoreTrainingSessions(incoming);
  }

  // Aktiivinen aika measurements (086): the same key-locked collection store.
  async getActiveTimeRecords(): Promise<ActiveTimeRecord[]> {
    return this.training().getActiveTimeRecords();
  }

  async saveActiveTimeRecord(record: ActiveTimeRecord): Promise<ActiveTimeRecord> {
    return this.training().saveActiveTimeRecord(record);
  }

  async deleteActiveTimeRecord(id: string): Promise<boolean> {
    return this.training().deleteActiveTimeRecord(id);
  }

  /** Cloud hydration / reverse migration: timestamp-preserving, the newer copy wins. */
  async restoreActiveTimeRecords(incoming: ActiveTimeRecord[]): Promise<number> {
    return this.training().restoreActiveTimeRecords(incoming);
  }

  // ==========================================================================
  // PELIKIRJA OWN CONCEPTS (089; key-locked IndexedDB collection, localOwnConceptStore)
  // ==========================================================================

  private ownConcepts(): LocalOwnConceptStore {
    if (!this.ownConceptStore) {
      throw new NotInitializedError('LocalDataStore');
    }
    return this.ownConceptStore;
  }

  async getOwnConcepts(): Promise<OwnConcept[]> {
    return this.ownConcepts().getOwnConcepts();
  }

  async saveOwnConcept(record: OwnConcept): Promise<OwnConcept> {
    return this.ownConcepts().saveOwnConcept(record);
  }

  async deleteOwnConcept(id: string): Promise<boolean> {
    return this.ownConcepts().deleteOwnConcept(id);
  }

  async getDeletedOwnConceptTitles(): Promise<Record<string, string>> {
    return this.ownConcepts().getDeletedOwnConceptTitles();
  }

  /** Cloud hydration / reverse migration / backup restore: timestamp-preserving, the newer copy wins; invalid ones skipped. */
  async restoreOwnConcepts(incoming: unknown[]): Promise<number> {
    return this.ownConcepts().restoreOwnConcepts(incoming);
  }

  async getTeamReferences(teamId: string): Promise<EntityReferences> {
    this.ensureInitialized();

    const games = await this.getGames();
    const gameCount = Object.values(games).filter(g => g.teamId === teamId).length;

    const counts = { games: gameCount };

    // Only GAMES block deletion (rosters CASCADE delete with team)
    const canDelete = gameCount === 0;

    const parts: string[] = [];
    if (gameCount > 0) parts.push(`${gameCount} game${gameCount > 1 ? 's' : ''}`);

    return {
      canDelete,
      counts,
      summary: parts.length > 0 ? `Used by ${parts.join(' and ')}` : 'Not used by any other data',
    };
  }

  private ensureInitialized(): void {
    if (!this.initialized) {
      throw new NotInitializedError();
    }
  }

  // NOTE for all load* helpers below: storage READ errors must propagate.
  // Swallowing them would make a transient IndexedDB failure look like
  // "no data exists", and every read-modify-write caller (saveGame,
  // upsertPlayer, setTeamRoster, ...) would then persist the empty
  // collection over the user's real data (code review CR-C2).
  // Only JSON corruption is tolerated: that data is unrecoverable anyway,
  // so treating it as empty is the established recovery behavior.

  private async loadPlayers(): Promise<Player[]> {
    const rosterJson = await this.storageGetItem(MASTER_ROSTER_KEY);
    if (!rosterJson) {
      return [];
    }

    try {
      const parsed = JSON.parse(rosterJson);
      // Older app versions stored the fair-play award on the roster; it is per-game only.
      // Cleared on read, and the cleared value is what the next roster write saves.
      return Array.isArray(parsed) ? withoutFairPlayCard(parsed as Player[]) : [];
    } catch (error) {
      logger.error('[LocalDataStore] Corrupted master roster JSON - treating as empty', error);
      return [];
    }
  }

  private async loadTeamsIndex(): Promise<TeamsIndex> {
    const json = await this.storageGetItem(TEAMS_INDEX_KEY);
    if (!json) {
      return {};
    }

    try {
      const parsed = JSON.parse(json);
      if (!isRecord(parsed)) {
        return {};
      }

      return parsed as TeamsIndex;
    } catch (error) {
      logger.warn('[LocalDataStore] Corrupted teams index JSON - treating as empty', { error });
      return {};
    }
  }

  private async loadTeamRosters(): Promise<TeamRostersIndex> {
    const json = await this.storageGetItem(TEAM_ROSTERS_KEY);
    if (!json) {
      return {};
    }

    try {
      const parsed = JSON.parse(json);
      if (!isRecord(parsed)) {
        return {};
      }

      // Same stale fair-play flag as the master roster (see loadPlayers).
      const rosters = parsed as TeamRostersIndex;
      for (const teamId of Object.keys(rosters)) {
        if (Array.isArray(rosters[teamId])) rosters[teamId] = withoutFairPlayCard(rosters[teamId]);
      }
      return rosters;
    } catch (error) {
      logger.warn('[LocalDataStore] Corrupted team rosters JSON - treating as empty', { error });
      return {};
    }
  }

  private async loadSeasons(): Promise<Season[]> {
    const seasonsJson = await this.storageGetItem(SEASONS_LIST_KEY);
    if (!seasonsJson) {
      return [];
    }

    try {
      const parsed = JSON.parse(seasonsJson);
      return Array.isArray(parsed) ? (parsed as Season[]) : [];
    } catch (error) {
      logger.error('[LocalDataStore] Corrupted seasons JSON - treating as empty', error);
      return [];
    }
  }

  private async loadTournaments(): Promise<Tournament[]> {
    const tournamentsJson = await this.storageGetItem(TOURNAMENTS_LIST_KEY);
    if (!tournamentsJson) {
      return [];
    }

    try {
      const parsed = JSON.parse(tournamentsJson);
      return Array.isArray(parsed) ? (parsed as Tournament[]) : [];
    } catch (error) {
      logger.error('[LocalDataStore] Corrupted tournaments JSON - treating as empty', error);
      return [];
    }
  }

  private async loadPersonnelCollection(): Promise<PersonnelCollection> {
    const personnelJson = await this.storageGetItem(PERSONNEL_KEY);
    if (!personnelJson) {
      return {};
    }

    try {
      const parsed = JSON.parse(personnelJson);
      if (!isRecord(parsed)) {
        return {};
      }

      return parsed as PersonnelCollection;
    } catch (error) {
      logger.error('[LocalDataStore] Corrupted personnel JSON - treating as empty', error);
      return {};
    }
  }

  /**
   * Load the saved-games collection.
   *
   * Corruption handling (review finding H2): every mutating method does a
   * read-modify-write of the WHOLE SAVED_GAMES_KEY object. If a corrupt blob were
   * silently treated as empty, the next `saveGame()` would overwrite the key with
   * just the active game and PERMANENTLY destroy every other saved game (a whole
   * season). So when the stored blob exists but is unreadable we:
   *   1. preserve the raw blob under a quarantine key (once) so it is never silently lost;
   *   2. in `strict` mode (write paths) THROW so the destructive overwrite is aborted.
   * Read paths stay lenient (empty collection) — the real blob remains in storage
   * and in quarantine for recovery.
   */
  /**
   * Normalize stored assessments on read: map legacy metric ids onto the
   * current set (set A) and legacy 1-10 slider values onto the 1-5 scale.
   * Non-destructive: rows adopt the current ids/scale the next time the game is
   * saved. Applied at the single load choke point so both read and
   * read-modify-write paths see normalized assessments. See assessmentMetrics.ts.
   */
  private normalizeLoadedAssessments(games: SavedGamesCollection): SavedGamesCollection {
    for (const game of Object.values(games)) {
      const assessments = game?.assessments;
      if (!assessments) continue;
      for (const playerId of Object.keys(assessments)) {
        const a = assessments[playerId];
        const sliders = migrateAssessmentSliderScale(
          migrateAssessmentSliders(a.sliders),
          a.sliderScaleVersion,
        );
        assessments[playerId] = {
          ...a,
          sliders,
          sliderScaleVersion: ASSESSMENT_SLIDER_SCALE_VERSION,
        };
      }
    }
    return games;
  }

  private async loadSavedGames(options?: { strict?: boolean }): Promise<SavedGamesCollection> {
    const gamesJson = await this.storageGetItem(SAVED_GAMES_KEY);
    if (!gamesJson) {
      return {};
    }

    let reason: string | null = null;
    try {
      const parsed = JSON.parse(gamesJson);
      if (isRecord(parsed)) {
        return this.normalizeLoadedAssessments(parsed as SavedGamesCollection);
      }
      reason = 'not an object';
    } catch {
      reason = 'invalid JSON';
    }

    await this.quarantineCorruptSavedGames(gamesJson, reason);

    if (options?.strict) {
      throw new StorageError(
        StorageErrorType.CORRUPTED_DATA,
        `Saved games data is corrupted (${reason}); aborting write to prevent data loss`
      );
    }
    return {};
  }

  /**
   * Copy an unreadable saved-games blob to a timestamped quarantine key so it can
   * be recovered instead of being silently overwritten. Runs at most once per
   * instance to avoid key sprawl on repeated reads.
   */
  private async quarantineCorruptSavedGames(rawBlob: string, reason: string | null): Promise<void> {
    logger.error(`[LocalDataStore] Corrupted saved games JSON (${reason})`);
    if (this.savedGamesCorruptionQuarantined) {
      return;
    }
    this.savedGamesCorruptionQuarantined = true;
    try {
      const quarantineKey = `${SAVED_GAMES_KEY}__corrupt_${Date.now()}`;
      await this.storageSetItem(quarantineKey, rawBlob);
      logger.warn(`[LocalDataStore] Quarantined corrupt saved-games blob to "${quarantineKey}" for recovery`);
    } catch (e) {
      logger.error('[LocalDataStore] Failed to quarantine corrupt saved-games blob', e);
    }
  }

  private async loadPlayerAdjustments(): Promise<PlayerAdjustmentsIndex> {
    const json = await this.storageGetItem(PLAYER_ADJUSTMENTS_KEY);
    if (!json) {
      return {};
    }

    try {
      const parsed = JSON.parse(json);
      if (!isRecord(parsed)) {
        return {};
      }

      return parsed as PlayerAdjustmentsIndex;
    } catch (error) {
      logger.warn('[LocalDataStore] Corrupted player adjustments JSON - treating as empty', { error });
      return {};
    }
  }
}
