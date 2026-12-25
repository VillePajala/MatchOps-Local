// src/utils/fullBackup.test.ts
import "@/i18n";
import i18n from "i18next";
import { importFullBackup, exportFullBackup, prewarmBackup, trySharePrewarmedBackup, generateFullBackupJson } from "./fullBackup";
import {
  SAVED_GAMES_KEY,
  APP_SETTINGS_KEY,
  SEASONS_LIST_KEY,
  TOURNAMENTS_LIST_KEY,
  MASTER_ROSTER_KEY,
  TEAMS_INDEX_KEY,
  TEAM_ROSTERS_KEY,
  WARMUP_PLAN_KEY,
  LAST_OFF_DEVICE_BACKUP_KEY,
  PLAYTIME_PLANS_KEY,
  PLAYTIME_GAME_SUBS_KEY,
  PLAYTIME_PLAN_LINKS_KEY,
  TRAINING_DRILLS_KEY,
  TRAINING_SESSIONS_KEY,
  ACTIVE_TIME_RECORDS_KEY,
  OWN_CONCEPTS_KEY,
} from "@/config/storageKeys";
import { DEFAULT_GAME_ID } from "@/config/constants";
import { TestFixtures } from "../../tests/fixtures";
import type { SavedGamesCollection, AppState } from "@/types/game";
import type { AppSettings } from "./appSettings";
import type { Season, Tournament, Player, Team, TeamPlayer, PlayerStatAdjustment } from "@/types";
import type { TeamsIndex, TeamRostersIndex } from "./teams";
import type { WarmupPlan } from "@/types/warmupPlan";
import type { Personnel } from "@/types/personnel";
import type { DataStore } from "@/interfaces/DataStore";
import { copyAsOwnConcept, type OwnConcept } from "@/playbook/ownConcepts";
import { DEMO_CONCEPT } from "@/playbook/__tests__/demoConcept.fixture";

/** A deterministic Pelikirja own concept (schema 4). */
const ownConceptFixture = (id = "own_1"): OwnConcept => {
  const copy = copyAsOwnConcept(DEMO_CONCEPT, { playbookId: "matchops-8v8" });
  return { ...copy, id, concept: { ...copy.concept, id }, createdAt: "2026-12-20T10:00:00.000Z", updatedAt: "2026-12-21T10:00:00.000Z" };
};

// Mock the DataStore factory
jest.mock("@/datastore/factory");

// Also mock storage for backward-compatible test assertions
// (will be removed when tests are fully migrated to DataStore patterns in Step 11)
jest.mock("./storage");

import { getDataStore, getAuthService } from "@/datastore/factory";
import logger from "@/utils/logger";
import type { AuthService } from "@/interfaces/AuthService";
import { getStorageJSON, setStorageJSON, setStorageItem } from "./storage";

/** r30: a rejected file shows the coach a plain message; the technical reason goes to the log only. */
let loggerErrorSpy: jest.SpyInstance;
beforeEach(() => {
  loggerErrorSpy = jest.spyOn(logger, 'error');
});
function expectRejectedFile(alertMock: jest.SpyInstance, detail: string, key = 'fullBackup.invalidFile') {
  expect(alertMock).toHaveBeenCalledWith(i18n.t(key));
  expect(alertMock).not.toHaveBeenCalledWith(expect.stringContaining(detail));
  const logged = loggerErrorSpy.mock.calls
    .flat()
    .map((a: unknown) => (a instanceof Error ? a.message : typeof a === 'string' ? a : JSON.stringify(a)))
    .join('\n');
  expect(logged).toContain(detail);
}


// Create mock store for DataStore data
const mockStore: Record<string, unknown> = {};

// Create a mock DataStore implementation
function createMockDataStore(): DataStore {
  return {
    initialize: jest.fn().mockResolvedValue(undefined),
    close: jest.fn().mockResolvedValue(undefined),
    getBackendName: jest.fn().mockReturnValue('local'),
    isAvailable: jest.fn().mockResolvedValue(true),
    isInitialized: jest.fn().mockReturnValue(true),
    clearUserCaches: jest.fn(),

    // Players
    getPlayers: jest.fn().mockImplementation(async () => {
      return mockStore[MASTER_ROSTER_KEY] || [];
    }),
    createPlayer: jest.fn(),
    updatePlayer: jest.fn(),
    deletePlayer: jest.fn(),
    upsertPlayer: jest.fn().mockImplementation(async (player: Player) => {
      const players = (mockStore[MASTER_ROSTER_KEY] as Player[]) || [];
      const existingIndex = players.findIndex(p => p.id === player.id);
      if (existingIndex >= 0) {
        players[existingIndex] = player;
      } else {
        players.push(player);
      }
      mockStore[MASTER_ROSTER_KEY] = players;
      return player;
    }),

    // Teams
    getTeams: jest.fn().mockImplementation(async () => {
      const teamsIndex = (mockStore[TEAMS_INDEX_KEY] as TeamsIndex) || {};
      return Object.values(teamsIndex);
    }),
    getTeamById: jest.fn(),
    createTeam: jest.fn(),
    updateTeam: jest.fn(),
    deleteTeam: jest.fn(),
    upsertTeam: jest.fn().mockImplementation(async (team: Team) => {
      const teamsIndex = (mockStore[TEAMS_INDEX_KEY] as TeamsIndex) || {};
      teamsIndex[team.id] = team;
      mockStore[TEAMS_INDEX_KEY] = teamsIndex;
      return team;
    }),

    // Team Rosters
    getTeamRoster: jest.fn(),
    setTeamRoster: jest.fn().mockImplementation(async (teamId: string, roster: TeamPlayer[]) => {
      const rosters = (mockStore[TEAM_ROSTERS_KEY] as TeamRostersIndex) || {};
      rosters[teamId] = roster;
      mockStore[TEAM_ROSTERS_KEY] = rosters;
    }),
    getAllTeamRosters: jest.fn().mockImplementation(async () => {
      return mockStore[TEAM_ROSTERS_KEY] || {};
    }),

    // Seasons
    getSeasons: jest.fn().mockImplementation(async () => {
      return mockStore[SEASONS_LIST_KEY] || [];
    }),
    createSeason: jest.fn(),
    updateSeason: jest.fn(),
    deleteSeason: jest.fn(),
    upsertSeason: jest.fn().mockImplementation(async (season: Season) => {
      const seasons = (mockStore[SEASONS_LIST_KEY] as Season[]) || [];
      const existingIndex = seasons.findIndex(s => s.id === season.id);
      if (existingIndex >= 0) {
        seasons[existingIndex] = season;
      } else {
        seasons.push(season);
      }
      mockStore[SEASONS_LIST_KEY] = seasons;
      return season;
    }),

    // Tournaments
    getTournaments: jest.fn().mockImplementation(async () => {
      return mockStore[TOURNAMENTS_LIST_KEY] || [];
    }),
    createTournament: jest.fn(),
    updateTournament: jest.fn(),
    deleteTournament: jest.fn(),
    upsertTournament: jest.fn().mockImplementation(async (tournament: Tournament) => {
      const tournaments = (mockStore[TOURNAMENTS_LIST_KEY] as Tournament[]) || [];
      const existingIndex = tournaments.findIndex(t => t.id === tournament.id);
      if (existingIndex >= 0) {
        tournaments[existingIndex] = tournament;
      } else {
        tournaments.push(tournament);
      }
      mockStore[TOURNAMENTS_LIST_KEY] = tournaments;
      return tournament;
    }),

    // Personnel
    getAllPersonnel: jest.fn().mockImplementation(async () => {
      const personnelCollection = mockStore['matchops_personnel'] as Record<string, Personnel> | undefined;
      return personnelCollection ? Object.values(personnelCollection) : [];
    }),
    getPersonnelById: jest.fn(),
    addPersonnelMember: jest.fn(),
    updatePersonnelMember: jest.fn(),
    removePersonnelMember: jest.fn(),
    upsertPersonnelMember: jest.fn().mockImplementation(async (personnel: Personnel) => {
      const collection = (mockStore['matchops_personnel'] as Record<string, Personnel>) || {};
      collection[personnel.id] = personnel;
      mockStore['matchops_personnel'] = collection;
      return personnel;
    }),

    // Games
    getGames: jest.fn().mockImplementation(async () => {
      return mockStore[SAVED_GAMES_KEY] || {};
    }),
    getGameById: jest.fn(),
    createGame: jest.fn(),
    saveGame: jest.fn(),
    saveAllGames: jest.fn().mockImplementation(async (games: SavedGamesCollection) => {
      mockStore[SAVED_GAMES_KEY] = games;
    }),
    deleteGame: jest.fn(),

    // Game Events
    addGameEvent: jest.fn(),
    updateGameEvent: jest.fn(),
    removeGameEvent: jest.fn(),

    // Settings
    getSettings: jest.fn().mockImplementation(async () => {
      return mockStore[APP_SETTINGS_KEY] || {};
    }),
    saveSettings: jest.fn().mockImplementation(async (settings: AppSettings) => {
      mockStore[APP_SETTINGS_KEY] = settings;
    }),
    updateSettings: jest.fn().mockImplementation(async (updates: Partial<AppSettings>) => {
      const current = (mockStore[APP_SETTINGS_KEY] as AppSettings) || {};
      const updated = { ...current, ...updates };
      mockStore[APP_SETTINGS_KEY] = updated;
      return updated;
    }),

    // Player Adjustments
    getPlayerAdjustments: jest.fn().mockResolvedValue([]),
    getAllPlayerAdjustments: jest.fn().mockImplementation(async () => {
      return new Map<string, PlayerStatAdjustment[]>();
    }),
    addPlayerAdjustment: jest.fn(),
    upsertPlayerAdjustment: jest.fn(),
    updatePlayerAdjustment: jest.fn(),
    deletePlayerAdjustment: jest.fn(),

    // Warmup Plan
    getWarmupPlan: jest.fn().mockImplementation(async () => {
      return mockStore[WARMUP_PLAN_KEY] || null;
    }),
    saveWarmupPlan: jest.fn().mockImplementation(async (plan: WarmupPlan) => {
      mockStore[WARMUP_PLAN_KEY] = plan;
      return true;
    }),
    deleteWarmupPlan: jest.fn(),

    // Timer State
    getTimerState: jest.fn().mockResolvedValue(null),
    saveTimerState: jest.fn().mockResolvedValue(undefined),
    clearTimerState: jest.fn().mockResolvedValue(undefined),

    // Data Management
    clearAllUserData: jest.fn().mockImplementation(async () => {
      // Clear all app data from mockStore
      delete mockStore[SAVED_GAMES_KEY];
      delete mockStore[APP_SETTINGS_KEY];
      delete mockStore[SEASONS_LIST_KEY];
      delete mockStore[TOURNAMENTS_LIST_KEY];
      delete mockStore[MASTER_ROSTER_KEY];
      delete mockStore[TEAMS_INDEX_KEY];
      delete mockStore[TEAM_ROSTERS_KEY];
      delete mockStore['matchops_personnel'];
      delete mockStore[WARMUP_PLAN_KEY];
    }),

    // Entity Reference Checks
    getSeasonReferences: jest.fn().mockResolvedValue({ canDelete: true, counts: {}, summary: 'Not used' }),
    getTournamentReferences: jest.fn().mockResolvedValue({ canDelete: true, counts: {}, summary: 'Not used' }),
    getTeamReferences: jest.fn().mockResolvedValue({ canDelete: true, counts: {}, summary: 'Not used' }),
    getPlaytimePlans: jest.fn().mockResolvedValue({}),
    savePlaytimePlan: jest.fn(async (p: never) => p),
    deletePlaytimePlan: jest.fn().mockResolvedValue(true),
    getPlaytimePlanLinks: jest.fn().mockResolvedValue({}),
    setPlaytimePlanLink: jest.fn().mockResolvedValue(true),
    deletePlaytimePlanLink: jest.fn().mockResolvedValue(true),
    deletePlaytimePlanLinksForPlan: jest.fn().mockResolvedValue(true),
    getPlaytimeGameSubs: jest.fn().mockResolvedValue([]),
    getAllPlaytimeGameSubs: jest.fn().mockResolvedValue({}),
    setPlaytimeGameSubs: jest.fn().mockResolvedValue(true),
    deletePlaytimeGameSubs: jest.fn().mockResolvedValue(true),
    getGameThemes: jest.fn().mockResolvedValue([]),
    getAllGameThemes: jest.fn().mockResolvedValue({}),
    setGameThemes: jest.fn().mockResolvedValue(true),
    deleteGameThemes: jest.fn().mockResolvedValue(true),
    getClubAccess: jest.fn().mockResolvedValue({ clubs: [], clubTeams: [], clubMembers: [], teamAccess: [] }),
    getClubCoaches: jest.fn().mockResolvedValue([]),
    getDrills: jest.fn().mockResolvedValue([]),
    saveDrill: jest.fn(async (d: never) => d),
    deleteDrill: jest.fn().mockResolvedValue(true),
    getTrainingSessions: jest.fn().mockResolvedValue([]),
    saveTrainingSession: jest.fn(async (t: never) => t),
    deleteTrainingSession: jest.fn().mockResolvedValue(true),
    getActiveTimeRecords: jest.fn().mockResolvedValue([]),
    saveActiveTimeRecord: jest.fn(async (r: never) => r),
    deleteActiveTimeRecord: jest.fn().mockResolvedValue(true),
    getOwnConcepts: jest.fn().mockResolvedValue([]),
    saveOwnConcept: jest.fn(async (r: never) => r),
    deleteOwnConcept: jest.fn().mockResolvedValue(true),
    getDeletedOwnConceptTitles: jest.fn().mockResolvedValue({}),
  };
}

// Create a mock DataStore instance for tests
let mockDataStore: DataStore;

// Setup getDataStore mock
(getDataStore as jest.Mock).mockImplementation(async () => {
  if (!mockDataStore) {
    mockDataStore = createMockDataStore();
  }
  return mockDataStore;
});

// Setup storage mock implementations (for backward-compatible test assertions)
(getStorageJSON as jest.Mock).mockImplementation(async (key: string) => {
  return mockStore[key] || null;
});

(setStorageJSON as jest.Mock).mockImplementation(async (key: string, value: unknown) => {
  mockStore[key] = value;
});

// Mock localStorage for legacy compatibility
const localStorageMock = (() => {
  let store: Record<string, string> = {};
  return {
    getItem: jest.fn((key: string) => store[key] || null),
    setItem: jest.fn((key: string, value: string) => {
      store[key] = String(value);
    }),
    removeItem: jest.fn((key: string) => {
      delete store[key];
    }),
    clear: jest.fn(() => {
      store = {};
    }),
    getAll: jest.fn(() => store), // Expose method to check the whole store
    // Add mockImplementation to clear mocks
    mockClear: jest.fn(() => {
      store = {}; // Ensure store is cleared
      localStorageMock.getItem.mockClear();
      localStorageMock.setItem.mockClear();
      localStorageMock.removeItem.mockClear();
      localStorageMock.clear.mockClear();
      localStorageMock.getAll.mockClear();
    }),
    // Fix any type - use unknown for generic error
    throwErrorOnSet: jest.fn(
      (key: string, error: unknown = new Error("Storage error")) => {
        localStorageMock.setItem.mockImplementationOnce((k, v) => {
          if (k === key) throw error;
          store[k] = String(v);
        });
      },
    ),
    getQuotaExceededError: jest.fn(() => {
      // Simulate DOMException for quota exceeded by creating a similar object
      const error = {
        name: "QuotaExceededError",
        message: "Simulated Quota Exceeded", // Add a message
        // code: 22, // code is often read-only, might not be needed for checks
      };
      return error; // Return the mock error object
    }),
    length: {
      // Mock length property if needed by code under test
      get: jest.fn(() => Object.keys(store).length),
    },
    key: jest.fn((index: number) => Object.keys(store)[index] || null),
  };
})();

Object.defineProperty(window, "localStorage", { value: localStorageMock });

// Define an interface for Blob that we expect to have a .text() method in tests
interface BlobWithText extends Blob {
  text: () => Promise<string>;
}

// Mock URL.createObjectURL and revokeObjectURL
const mockBlobStore: Record<string, BlobWithText> = {}; // Store BlobWithText
window.URL.createObjectURL = jest.fn((blob: Blob): string => {
  const url = `blob:mock/${Math.random()}`;
  const blobToAugment = blob as BlobWithText; // Cast to our test-specific type

  // Augment the blob with a text() method if it's missing for testing purposes
  if (typeof blobToAugment.text !== "function") {
    blobToAugment.text = jest.fn(async () => {
      return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onloadend = () => resolve(reader.result as string);
        reader.onerror = reject;
        reader.readAsText(blob); // Use original blob for readAsText
      });
    });
  }
  mockBlobStore[url] = blobToAugment; // Store the (potentially augmented) blob
  return url;
});
window.URL.revokeObjectURL = jest.fn((url: string) => {
  delete mockBlobStore[url];
});

// Mock document.body.appendChild/removeChild
document.body.appendChild = jest.fn();
document.body.removeChild = jest.fn();

// Mock window.alert
window.alert = jest.fn();

// Mock window.confirm
Object.defineProperty(window, "confirm", { value: jest.fn() });

// Note: window.location.reload is mocked per-test in beforeEach to avoid global side-effects

// Mock setTimeout/clearTimeout - Let Jest infer the spy types
const setTimeoutSpy = jest.spyOn(global, "setTimeout");
const clearTimeoutSpy = jest.spyOn(global, "clearTimeout");

// Define test data types using unknown
// Remove unused types
// REMOVE: interface GameData extends Record<string, unknown> {}
// REMOVE: interface SettingsData extends Record<string, unknown> {}

// More specific types for array elements
interface SeasonObject extends Record<string, unknown> {
  id: string;
  name: string;
}
interface TournamentObject extends Record<string, unknown> {
  id?: string;
  name?: string;
}
interface RosterPlayer extends Record<string, unknown> {
  id: string;
  name?: string;
}

// REMOVE: type SeasonData = Array<SeasonObject>;
// REMOVE: type TournamentData = Array<TournamentObject>;
// REMOVE: type RosterData = Array<RosterPlayer>;

/**
 * Test factory to create backup data objects with consistent structure.
 * Reduces boilerplate in test cases by providing sensible defaults.
 *
 * @param overrides - Typed overrides for backup data fields
 * @returns Properly structured backup data object for testing
 *
 * @future If other test files need backup data, consider moving to
 * tests/fixtures/backup.ts for centralized reuse.
 */
function createBackupData(overrides: {
  games?: SavedGamesCollection;
  settings?: AppSettings;
  seasons?: Season[];
  tournaments?: Tournament[];
  roster?: Player[];
  teams?: TeamsIndex;
  teamRosters?: TeamRostersIndex;
  warmupPlan?: WarmupPlan;
} = {}) {
  return {
    meta: { schema: 1, exportedAt: new Date().toISOString() },
    localStorage: {
      ...(overrides.games !== undefined && { [SAVED_GAMES_KEY]: overrides.games }),
      ...(overrides.settings !== undefined && { [APP_SETTINGS_KEY]: overrides.settings }),
      ...(overrides.seasons !== undefined && { [SEASONS_LIST_KEY]: overrides.seasons }),
      ...(overrides.tournaments !== undefined && { [TOURNAMENTS_LIST_KEY]: overrides.tournaments }),
      ...(overrides.roster !== undefined && { [MASTER_ROSTER_KEY]: overrides.roster }),
      ...(overrides.teams !== undefined && { [TEAMS_INDEX_KEY]: overrides.teams }),
      ...(overrides.teamRosters !== undefined && { [TEAM_ROSTERS_KEY]: overrides.teamRosters }),
      ...(overrides.warmupPlan !== undefined && { [WARMUP_PLAN_KEY]: overrides.warmupPlan }),
    },
  };
}

/**
 * Creates a valid AppState object with all required fields for testing.
 * Only the provided overrides will differ from defaults.
 */
function createTestAppState(overrides: Partial<AppState> = {}): AppState {
  return {
    playersOnField: [],
    availablePlayers: [],
    selectedPlayerIds: [],
    gameEvents: [],
    drawings: [],
    opponents: [],
    showPlayerNames: true,
    teamName: 'Test Team',
    opponentName: 'Test Opponent',
    gameDate: '2024-01-01',
    homeScore: 0,
    awayScore: 0,
    gameNotes: '',
    homeOrAway: 'home',
    numberOfPeriods: 2,
    periodDurationMinutes: 45,
    currentPeriod: 1,
    gameStatus: 'notStarted',
    isPlayed: false,
    seasonId: '',
    tournamentId: '',
    tacticalDiscs: [],
    tacticalDrawings: [],
    tacticalBallPosition: null,
    ...overrides,
  };
}

describe("importFullBackup", () => {
  let consoleErrorSpy: jest.SpyInstance;
  let consoleWarnSpy: jest.SpyInstance;
  let consoleLogSpy: jest.SpyInstance;

  beforeEach(() => {
    // Clear mock store
    Object.keys(mockStore).forEach(key => delete mockStore[key]);
    jest.clearAllMocks();

    // Reset the mock DataStore to a fresh instance
    mockDataStore = createMockDataStore();
    (getDataStore as jest.Mock).mockImplementation(async () => mockDataStore);

    // Call the mockClear method we added to reset everything
    localStorageMock.mockClear();
    // Ensure window object uses the fresh mock (might be redundant but safe)
    Object.defineProperty(window, "localStorage", {
      value: localStorageMock,
      writable: true,
      configurable: true,
    });

    // Reset other mocks used in this suite
    (window.confirm as jest.Mock)?.mockReset();
    (window.alert as jest.Mock)?.mockReset();
    
    // Always mock reload in each beforeEach and avoid global state
    try {
      const mockReload = jest.fn();
      Object.defineProperty(window.location, 'reload', {
        value: mockReload,
        configurable: true,
        writable: true
      });
    } catch {
      // Degrade gracefully if property cannot be redefined in some environments
      // Skip reload assertions in tests that require it
    }
    
    setTimeoutSpy.mockClear();
    clearTimeoutSpy.mockClear();
    // Keep timers consistent per test - default to real timers
    jest.useRealTimers();

    // Mock console methods for this describe block
    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    consoleWarnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    // Guard console spies in afterEach - only restore if they exist
    if (consoleErrorSpy) consoleErrorSpy.mockRestore();
    if (consoleWarnSpy) consoleWarnSpy.mockRestore();
    if (consoleLogSpy) consoleLogSpy.mockRestore();
    
    // Clear reload mock if it exists and has mockClear
    if (window.location.reload && 'mockClear' in window.location.reload) {
      (window.location.reload as jest.Mock).mockClear();
    }
    // Ensure no stray timers keep the suite alive
    try {
      jest.clearAllTimers();
      jest.useRealTimers();
    } catch {}
  });

  // No explicit afterAll restoration here; global setupTests will restore
  // window.location if it was redefined with a configurable descriptor.

  describe("Success Scenarios", () => {
    it("should successfully restore valid backup data and overwrite localStorage", async () => {
      // Arrange: Define valid backup data
      const validBackupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {
            game1: {
              id: "game1",
              teamName: "Test",
              opponentName: "Opponent",
              homeScore: 1,
              awayScore: 0,
            },
          },
          [APP_SETTINGS_KEY]: { currentGameId: "game1" },
          [SEASONS_LIST_KEY]: [{ id: "s1", name: "Test Season" }],
          [TOURNAMENTS_LIST_KEY]: null, // Test null value
          [MASTER_ROSTER_KEY]: [{ id: "p1", name: "Player 1" }],
        },
      };
      const backupJson = JSON.stringify(validBackupData);

      // Pre-populate mockStore with some different data to ensure overwrite
      mockStore[SAVED_GAMES_KEY] = { gameX: { id: "gameX" } };
      mockStore[APP_SETTINGS_KEY] = { currentGameId: "gameX" };

      // Mock window.confirm to return true (user confirms)
      (window.confirm as jest.Mock).mockReturnValue(true);

      // Act: Call the import function
      const result = await importFullBackup(backupJson);

      // Assert: Check results
      expect(result).not.toBeNull();
      expect(result?.success).toBe(true); // Function should indicate success (before reload)

      // Verify mockStore content matches the backup data (DataStore writes to mockStore)
      expect(mockStore[SAVED_GAMES_KEY]).toEqual(
        validBackupData.localStorage[SAVED_GAMES_KEY],
      );
      expect(mockStore[APP_SETTINGS_KEY]).toEqual(
        validBackupData.localStorage[APP_SETTINGS_KEY],
      );
      expect(mockStore[SEASONS_LIST_KEY]).toEqual(
        validBackupData.localStorage[SEASONS_LIST_KEY],
      );
      // Null values in backup are not restored (tournaments list is omitted)
      expect(mockStore[TOURNAMENTS_LIST_KEY]).toBeUndefined();
      expect(mockStore[MASTER_ROSTER_KEY]).toEqual(
        validBackupData.localStorage[MASTER_ROSTER_KEY],
      );

      // Verify confirmation was called
      expect(window.confirm).toHaveBeenCalledTimes(1);

      // Verify reload was scheduled via setTimeout
      expect(setTimeoutSpy).toHaveBeenCalledTimes(1);
      expect(setTimeoutSpy).toHaveBeenLastCalledWith(expect.any(Function), 500);

      // Verify the function passed to setTimeout calls reload
      const reloadCallback = setTimeoutSpy.mock.calls[0][0]; // Get the callback function
      reloadCallback(); // Execute the callback
      if (jest.isMockFunction(window.location.reload)) {
        expect(window.location.reload).toHaveBeenCalledTimes(1);
      } else {
        // In environments where reload cannot be mocked, just assert it's callable
        expect(typeof window.location.reload).toBe('function');
      }
    });

    it("should successfully import partial backup data with only some keys present", async () => {
      jest.useFakeTimers(); // Use FAKE timers for this test
      // Arrange: Define partial backup data with valid structure but only some keys
      const partialBackupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          // Only include games and settings, omit roster, seasons, and tournaments
          [SAVED_GAMES_KEY]: {
            game1: { id: "game1", teamName: "Partial Test" },
          },
          [APP_SETTINGS_KEY]: { currentGameId: "game1" },
          // Intentionally omitting: MASTER_ROSTER_KEY, SEASONS_LIST_KEY, TOURNAMENTS_LIST_KEY
        },
      };
      const backupJson = JSON.stringify(partialBackupData);

      // Pre-populate mockStore with some existing data
      // With clean restore behavior, this should be CLEARED (not preserved)
      const existingRoster = [{ id: "existing1", name: "Existing Player" }];
      mockStore[MASTER_ROSTER_KEY] = existingRoster;

      // Mock window.confirm to return true (user confirms)
      (window.confirm as jest.Mock).mockReturnValue(true);

      // Alert is globally mocked
      // REMOVE: const alertMock = jest.spyOn(window, 'alert').mockImplementation(() => {});

      // Act: Call the import function
      const result = await importFullBackup(backupJson);

      // Assert: Check results
      expect(result).not.toBeNull();
      expect(result?.success).toBe(true); // Function should indicate success

      // Verify backup keys were imported to mockStore
      expect(mockStore[SAVED_GAMES_KEY]).toEqual(
        partialBackupData.localStorage[SAVED_GAMES_KEY],
      );
      expect(mockStore[APP_SETTINGS_KEY]).toEqual(
        partialBackupData.localStorage[APP_SETTINGS_KEY],
      );

      // Verify keys not in backup were CLEARED (clean restore behavior)
      expect(mockStore[MASTER_ROSTER_KEY]).toBeUndefined();

      // Note: Alert is no longer shown on success when showToast is not provided
      // Success is indicated via the returned result object

      // Advance timers to see if reload would have been called
      jest.advanceTimersByTime(500);
      if (jest.isMockFunction(window.location.reload)) {
        expect(window.location.reload).toHaveBeenCalledTimes(1);
      } else {
        expect(typeof window.location.reload).toBe('function');
      }

      // Restore mocks and timers
      // REMOVE: alertMock.mockRestore(); // Handled in afterEach
      jest.useRealTimers(); // Restore real timers
    });

    /**
     * Tests cross-device team backup and restore scenario
     * Ensures teams and team rosters are included in backups for device transfers
     * @integration @critical
     */
    it("should successfully backup and restore teams and team rosters (cross-device scenario)", async () => {
      // Arrange: Simulate Device A with teams and games linked to teams
      const teamsData = {
        team_1: { id: "team_1", name: "FC United", color: "#FF0000", createdAt: "2024-01-01", updatedAt: "2024-01-02" },
        team_2: { id: "team_2", name: "FC Barcelona", color: "#0000FF", createdAt: "2024-01-03", updatedAt: "2024-01-03" }
      };
      const teamRostersData = {
        team_1: [{ id: "p1", name: "Player One", jerseyNumber: "10", isGoalkeeper: false }],
        team_2: [{ id: "p2", name: "Player Two", jerseyNumber: "7", isGoalkeeper: false }]
      };
      const gamesData = {
        game1: {
          id: "game1",
          teamId: "team_1",  // Linked to team
          teamName: "FC United",  // Snapshot at creation
          opponentName: "Opponent A"
        },
        game2: {
          id: "game2",
          teamId: "team_2",  // Linked to team
          teamName: "FC Barcelona",  // Snapshot at creation
          opponentName: "Opponent B"
        }
      };

      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: gamesData,
          [TEAMS_INDEX_KEY]: teamsData,
          [TEAM_ROSTERS_KEY]: teamRostersData,
          [SEASONS_LIST_KEY]: [],
          [TOURNAMENTS_LIST_KEY]: [],
          [MASTER_ROSTER_KEY]: []
        }
      };
      const backupJson = JSON.stringify(backupData);

      // Mock window.confirm to return true (user confirms)
      (window.confirm as jest.Mock).mockReturnValue(true);

      // Act: Import on Device B (clean mockStore simulates new device)
      const result = await importFullBackup(backupJson);

      // Assert: Verify teams were restored
      expect(result).not.toBeNull();
      expect(result?.success).toBe(true);
      expect(mockStore[TEAMS_INDEX_KEY]).toEqual(teamsData);
      expect(mockStore[TEAM_ROSTERS_KEY]).toEqual(teamRostersData);
      expect(mockStore[SAVED_GAMES_KEY]).toEqual(gamesData);

      // Verify game references to teams are intact
      const restoredGames = mockStore[SAVED_GAMES_KEY] as typeof gamesData;
      expect(restoredGames.game1.teamId).toBe("team_1");
      expect(restoredGames.game2.teamId).toBe("team_2");

      // Verify restore success message
      // Note: Alert no longer shown on success - result object indicates success
    });

    it("backs up and restores the Playing-Time Planner local-only stores (plans, subs, links)", async () => {
      // The planner stores live outside the DataStore; without explicit handling a
      // restore on a new device silently lost every plan + linked-game bookkeeping.
      const plansData = {
        plan_1: { id: "plan_1", name: "Cup plan", version: 1, createdAt: "x", updatedAt: "x", players: [], games: [] },
      };
      const gameSubsData = {
        game_1: [{ id: "s1", timeSeconds: 720, slotId: "s0", inPlayerId: "p2", outPlayerId: "p1" }],
      };
      const planLinksData = { game_1: { planId: "plan_1", planGameId: "g1" } };

      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {},
          [PLAYTIME_PLANS_KEY]: plansData,
          [PLAYTIME_GAME_SUBS_KEY]: gameSubsData,
          [PLAYTIME_PLAN_LINKS_KEY]: planLinksData,
        },
      };
      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(backupData));

      expect(result?.success).toBe(true);
      // Restore now routes through the DataStore so the write lands in the
      // SAME (per-user) database as everything else being restored.
      expect(mockDataStore.savePlaytimePlan).toHaveBeenCalledWith(plansData.plan_1);
      expect(mockDataStore.setPlaytimeGameSubs).toHaveBeenCalledWith('game_1', gameSubsData.game_1);
      expect(mockDataStore.setPlaytimePlanLink).toHaveBeenCalledWith('game_1', planLinksData.game_1);
    });

    /**
     * Training planner (schema 2, plan T11): drills - own copies of starter
     * drills included - and sessions with blocks and attendance are restored.
     * @critical
     */
    it("restores the training planner's drills and sessions (schema 2)", async () => {
      const ownDrill = TestFixtures.training.drill({ id: 'd_own' });
      const starterCopy = TestFixtures.training.drill({ id: 'd_copy', name: 'Rondo (copy)' });
      const session = TestFixtures.training.session();
      const backupData = {
        meta: { schema: 2, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {},
          [TRAINING_DRILLS_KEY]: [
            ownDrill,
            starterCopy,
            // Never stored per user: skipped, not a reason to fail the restore.
            TestFixtures.training.drill({ id: 'd_starter', source: 'starter' }),
            { id: '', name: '' },
          ],
          [TRAINING_SESSIONS_KEY]: [session, { id: 'broken' }],
        },
      };
      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(backupData));

      expect(result?.success).toBe(true);
      expect((mockDataStore.saveDrill as jest.Mock).mock.calls.map(([d]) => d.id)).toEqual(['d_own', 'd_copy']);
      expect(mockDataStore.saveTrainingSession).toHaveBeenCalledTimes(1);
      expect(mockDataStore.saveTrainingSession).toHaveBeenCalledWith(
        expect.objectContaining({ id: session.id, attendance: session.attendance, blocks: session.blocks }),
      );      // r28 O4: the restore summary counts what was written - the dropped entries are not counted.
      expect(result?.statistics.drillsImported).toBe(2);
      expect(result?.statistics.trainingSessionsImported).toBe(1);
    });

    /**
     * 086: Aktiivinen aika measurements come back from a schema 3 backup; a broken one
     * is skipped and not counted.
     * @critical
     */
    it("restores the active-time measurements (schema 3)", async () => {
      const m = {
        id: "active_1", source: "clock", startedAt: 1_766_000_000_000, endedAt: 1_766_003_600_000,
        pauses: [{ from: 1_766_000_100_000, to: 1_766_000_200_000 }], plannedMinutes: 60,
        createdAt: "2026-12-17T16:00:00.000Z", updatedAt: "2026-12-17T17:00:00.000Z",
      };
      const backupData = {
        meta: { schema: 3, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {},
          [ACTIVE_TIME_RECORDS_KEY]: [m, { id: "broken", startedAt: "x" }],
        },
      };
      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(backupData));

      expect(result?.success).toBe(true);
      expect(mockDataStore.saveActiveTimeRecord).toHaveBeenCalledTimes(1);
      expect(mockDataStore.saveActiveTimeRecord).toHaveBeenCalledWith(
        expect.objectContaining({ id: "active_1", startedAt: m.startedAt, pauses: m.pauses, plannedMinutes: 60 }),
      );
      expect(result?.statistics.activeTimeRecordsImported).toBe(1);
    });

    /**
     * 089: Pelikirja own concepts come back from a schema 4 backup; an invalid one is
     * skipped, counted and named in a warning, never failing the restore.
     * @critical
     */
    it("restores the own concepts (schema 4) and skips an invalid one with a warning", async () => {
      const good = ownConceptFixture();
      const backupData = {
        meta: { schema: 4, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {},
          [OWN_CONCEPTS_KEY]: [good, { id: "broken", concept: { title: "x" } }, { ...good, id: "mismatch" }],
        },
      };
      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(backupData));

      expect(result?.success).toBe(true);
      expect(mockDataStore.saveOwnConcept).toHaveBeenCalledTimes(1);
      expect(mockDataStore.saveOwnConcept).toHaveBeenCalledWith(good);
      expect(result?.statistics.ownConceptsImported).toBe(1);
      expect(result?.warnings).toContain(i18n.t("fullBackup.ownConceptsSkipped", { count: 2 }));
      expect(result?.warnings?.some((w) => /2 own game concepts were not restored/.test(w))).toBe(true);
    });

    /** @edge-case a record the store's save check refuses (a 37-char step title) is skipped, not a failed restore */
    it("skips an own concept whose step title the store would refuse, and the restore still succeeds", async () => {
      const good = ownConceptFixture();
      const longStep = {
        ...good,
        id: "long_step",
        concept: { ...good.concept, id: "long_step", steps: good.concept.steps.map((st, i) => (i === 0 ? { ...st, title: "a".repeat(37) } : st)) },
      };
      const backupData = {
        meta: { schema: 4, exportedAt: new Date().toISOString() },
        localStorage: { [SAVED_GAMES_KEY]: {}, [OWN_CONCEPTS_KEY]: [longStep, good] },
      };
      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(backupData));

      expect(result?.success).toBe(true);
      expect(mockDataStore.saveOwnConcept).toHaveBeenCalledTimes(1);
      expect(mockDataStore.saveOwnConcept).toHaveBeenCalledWith(good);
      expect(result?.warnings).toContain(i18n.t("fullBackup.ownConceptsSkipped", { count: 1 }));
    });

    it("a backup without own concepts imports none and warns nothing about them", async () => {
      const backupData = {
        meta: { schema: 3, exportedAt: new Date().toISOString() },
        localStorage: { [SAVED_GAMES_KEY]: {} },
      };
      (window.confirm as jest.Mock).mockReturnValue(true);
      const result = await importFullBackup(JSON.stringify(backupData));
      expect(result?.success).toBe(true);
      expect(mockDataStore.saveOwnConcept).not.toHaveBeenCalled();
      expect(result?.statistics.ownConceptsImported).toBe(0);
      expect(result?.warnings?.some((w) => /own concept/.test(w)) ?? false).toBe(false);
    });

    /**
     * r29 O10: a drill's Tekninen / Taktinen sisältö lists come back from a backup (no schema bump:
     * optional fields of a drill); an older file's points heading is ignored, not an error.
     */
    it("restores a drill's technical and tactical lists; an old points heading is ignored", async () => {
      const rich = { ...TestFixtures.training.drill({ id: 'd_rich' }), technicalPoints: ['Sisäsyrjä'], tacticalPoints: ['Kolmio auki'] };
      const old = { ...TestFixtures.training.drill({ id: 'd_old' }), pointsHeading: 'tactical' };
      const backupData = {
        meta: { schema: 2, exportedAt: new Date().toISOString() },
        localStorage: { [SAVED_GAMES_KEY]: {}, [TRAINING_DRILLS_KEY]: [rich, old] },
      };
      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(backupData));

      expect(result?.success).toBe(true);
      const saved = (mockDataStore.saveDrill as jest.Mock).mock.calls.map(([d]) => d);
      expect(saved[0]).toMatchObject({ id: 'd_rich', technicalPoints: ['Sisäsyrjä'], tacticalPoints: ['Kolmio auki'] });
      expect(saved[1].id).toBe('d_old');
      expect(saved[1]).not.toHaveProperty('pointsHeading');
    });

    /**
     * Each tournament level (taso) keeps its opponent list through a backup
     * and restore: the restore hands the tournament to the DataStore whole.
     * @critical
     */
    it("restores each tournament level's opponent list", async () => {
      const tournament: Tournament = {
        id: 't_cup',
        name: 'Cup',
        series: [
          { id: 'series_kilpa', level: 'Kilpa', opponents: ['IPS Punainen', 'KuPS'] },
          { id: 'series_harraste', level: 'Harraste' },
        ],
      };
      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(createBackupData({ games: {}, tournaments: [tournament] })));

      expect(result?.success).toBe(true);
      expect(mockDataStore.upsertTournament).toHaveBeenCalledWith(tournament);
      expect((mockStore[TOURNAMENTS_LIST_KEY] as Tournament[])[0].series).toEqual(tournament.series);
    });

    it("still restores an older schema 1 backup (no training data)", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: { [SAVED_GAMES_KEY]: {} },
      };
      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(backupData));

      expect(result?.success).toBe(true);
      expect(mockDataStore.saveDrill).not.toHaveBeenCalled();
      expect(mockDataStore.saveTrainingSession).not.toHaveBeenCalled();      expect(result?.statistics.drillsImported).toBe(0);
      expect(result?.statistics.trainingSessionsImported).toBe(0);
    });

    it("rejects a backup whose drills are not an array, before clearing anything", async () => {
      const backupData = {
        meta: { schema: 2, exportedAt: new Date().toISOString() },
        localStorage: { [TRAINING_DRILLS_KEY]: { d1: {} } },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      expectRejectedFile(alertMock, 'Drills (trainingDrills) must be an array');
      alertMock.mockRestore();
    });

    it("remaps players for a LEGACY backup that stores games under the old 'savedGames' key (CR-M7)", async () => {
      // Current roster present before clear (read via getPlayers → currentRosterBeforeClear).
      // 'Alice' exists with a DIFFERENT id than the legacy game references.
      mockStore[MASTER_ROSTER_KEY] = [{ id: "currentAlice", name: "Alice" }];

      // Legacy backup: games under the OLD 'savedGames' key, and NO roster in the backup.
      const legacyGame = createTestAppState({
        availablePlayers: [{ id: "oldAlice", name: "Alice" } as Player],
      });
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          savedGames: { game1: legacyGame }, // legacy key, NOT SAVED_GAMES_KEY
        },
      };

      (window.confirm as jest.Mock).mockReturnValue(true);
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      // The legacy key must be normalized BEFORE the player-mapping step, so remapping
      // runs and produces a mapping report. Without the fix, SAVED_GAMES_KEY is empty at
      // mapping time and the remap is skipped (mappingReport would be undefined).
      expect(result?.success).toBe(true);
      expect(result?.mappingReport).toBeDefined();
      // Games were normalized onto the canonical key and restored.
      expect(mockStore[SAVED_GAMES_KEY]).toBeDefined();
    });
  });

  describe("Concurrent restore guard (CR-H6)", () => {
    it("rejects a second restore while one is already in progress", async () => {
      const validBackupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: [{ id: "p1", name: "Player 1" }],
        },
      };
      const json = JSON.stringify(validBackupData);

      const clearSpy = mockDataStore.clearAllUserData as jest.Mock;
      clearSpy.mockClear();

      // Fire both before awaiting — simulates a double-trigger / double-tapped confirm.
      // confirmed=true skips window.confirm so both proceed past validation synchronously
      // until the first hits an await (by then the in-flight flag is set).
      const p1 = importFullBackup(json, undefined, undefined, true);
      const p2 = importFullBackup(json, undefined, undefined, true);
      const [r1, r2] = await Promise.all([p1, p2]);

      // First runs; the concurrent second is rejected by the guard.
      expect(r1).not.toBeNull();
      expect(r2).toBeNull();
      // Data was cleared exactly once — no interleaved double clear+write.
      expect(clearSpy).toHaveBeenCalledTimes(1);
    });
  });

  describe("Restore failure recovery (CR-H6b-2)", () => {
    it("recovers the user's original data when the restore write fails after clearing", async () => {
      // Original data the user already has.
      mockStore[MASTER_ROSTER_KEY] = [{ id: "origP", name: "Original Player" }];
      mockStore[SAVED_GAMES_KEY] = { origGame: { id: "origGame", teamName: "Orig" } } as unknown as SavedGamesCollection;

      // A different backup the user is restoring.
      const backupB = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: [{ id: "newP", name: "New Player" }],
          [SAVED_GAMES_KEY]: { newGame: { id: "newGame", teamName: "New" } },
        },
      };

      // Inject a failure on the FIRST upsertPlayer call — the forward write of the
      // backup — so the restore fails AFTER clearAllUserData already wiped data.
      // Subsequent upsertPlayer calls (the recovery) use the default implementation.
      (mockDataStore.upsertPlayer as jest.Mock).mockRejectedValueOnce(new Error("simulated write failure"));

      const showToast = jest.fn();
      const result = await importFullBackup(JSON.stringify(backupB), undefined, showToast, true);

      // Import failed...
      expect(result).toBeNull();
      // ...but the ORIGINAL data was recovered — not lost, and not the failed backup's.
      expect(mockStore[MASTER_ROSTER_KEY]).toEqual([{ id: "origP", name: "Original Player" }]);
      expect(mockStore[SAVED_GAMES_KEY]).toEqual({ origGame: { id: "origGame", teamName: "Orig" } });
      // User was told recovery succeeded.
      expect(showToast).toHaveBeenCalledWith(
        expect.stringMatching(/original data was recovered/i),
        'error'
      );
    });

    it("reports recovery failure when the rollback itself cannot complete", async () => {
      mockStore[MASTER_ROSTER_KEY] = [{ id: "origP", name: "Original Player" }];

      const backupB = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: [{ id: "newP", name: "New Player" }],
        },
      };

      // upsertPlayer ALWAYS fails — the forward write fails AND every recovery
      // attempt fails, so the rollback cannot complete.
      (mockDataStore.upsertPlayer as jest.Mock).mockRejectedValue(new Error("persistent write failure"));

      const showToast = jest.fn();
      const result = await importFullBackup(JSON.stringify(backupB), undefined, showToast, true);

      expect(result).toBeNull();
      expect(showToast).toHaveBeenCalledWith(
        expect.stringMatching(/recovery did not complete/i),
        'error'
      );
    }, 15000);
  });

  describe("User Cancellation", () => {
    it("should return false and not modify localStorage when user cancels import", async () => {
      // Arrange
      const validBackupData = {
        meta: { schema: 1 },
        localStorage: { [SAVED_GAMES_KEY]: { game1: {} } },
      };
      const backupJson = JSON.stringify(validBackupData);
      const initialSavedGames = { gameX: { id: "gameX" } };
      localStorageMock.setItem(
        SAVED_GAMES_KEY,
        JSON.stringify(initialSavedGames),
      ); // Set initial data
      // const initialStoreState = { ...localStorageMock.getAll() }; // Capture initial state (removed as unused for now)

      (window.confirm as jest.Mock).mockReturnValue(false); // User cancels
      const alertMock = jest
        .spyOn(window, "alert")
        .mockImplementation(() => {});

      // Act
      const result = await importFullBackup(backupJson);

      // Assert
      expect(result).toBeNull();
      expect(window.confirm).toHaveBeenCalledTimes(1);
      // Assert that no modification methods were called beyond the initial setup
      expect(localStorageMock.setItem).toHaveBeenCalledTimes(1); // Only the initial setup call
      expect(localStorageMock.removeItem).not.toHaveBeenCalled();
      expect(localStorageMock.clear).not.toHaveBeenCalled();
      if (jest.isMockFunction(window.location.reload)) {
        expect(window.location.reload).not.toHaveBeenCalled();
      } else {
        expect(typeof window.location.reload).toBe('function');
      }
      expect(alertMock).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it('updates currentGameId to the latest imported game when backup settings are stale', async () => {
      const latestGameId = 'game_1700000200000_latest';
      const earlierGameId = 'game_1700000100000_old';
      const backupData = createBackupData({
        games: {
          [earlierGameId]: { teamName: 'Old', opponentName: 'First', gameDate: '2024-01-10' } as AppState,
          [latestGameId]: { teamName: 'Latest', opponentName: 'Final', gameDate: '2024-01-12' } as AppState,
        },
        settings: { currentGameId: DEFAULT_GAME_ID },
      });

      (window.confirm as jest.Mock).mockReturnValue(true);

      await importFullBackup(JSON.stringify(backupData));

      expect(mockStore[APP_SETTINGS_KEY]).toEqual({ currentGameId: latestGameId });
      // Note: Alert no longer shown on success - result object indicates success
    });

    it('preserves currentGameId when backup points to an existing game', async () => {
      const validGameId = 'game_1700000100000_valid';
      const backupData = createBackupData({
        games: {
          [validGameId]: { teamName: 'Valid', opponentName: 'Match', gameDate: '2024-01-11' } as AppState,
        },
        settings: { currentGameId: validGameId },
      });

      (window.confirm as jest.Mock).mockReturnValue(true);

      await importFullBackup(JSON.stringify(backupData));

      expect(mockStore[APP_SETTINGS_KEY]).toEqual({ currentGameId: validGameId });
    });

    it('handles backups with no saved games without crashing', async () => {
      const backupData = createBackupData({
        games: {},
        settings: { currentGameId: DEFAULT_GAME_ID },
      });

      (window.confirm as jest.Mock).mockReturnValue(true);

      await importFullBackup(JSON.stringify(backupData));

      expect(mockStore[APP_SETTINGS_KEY]).toEqual({ currentGameId: DEFAULT_GAME_ID });
      // Note: Alert no longer shown on success - result object indicates success
    });
  });

  describe("Current Game Sync", () => {
    it("does not update currentGameId when no latest game id can be derived", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {
            [DEFAULT_GAME_ID]: { id: DEFAULT_GAME_ID, teamName: 'Default', opponentName: 'Fallback' },
          },
          [APP_SETTINGS_KEY]: { currentGameId: DEFAULT_GAME_ID },
        },
      };

      (window.confirm as jest.Mock).mockReturnValue(true);

      const result = await importFullBackup(JSON.stringify(backupData));

      expect(result).not.toBeNull();
      expect(result?.success).toBe(true);
      // Verify settings were saved via DataStore (the saveSettings mock)
      expect(mockDataStore.saveSettings).toHaveBeenCalled();
      // currentGameId should remain as DEFAULT_GAME_ID since no valid latest game
      expect(mockStore[APP_SETTINGS_KEY]).toEqual({ currentGameId: DEFAULT_GAME_ID });
    });

    it("continues import when setting currentGameId fails post-restore", async () => {
      const latestGameId = 'game_1700000300000_new';
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {
            [latestGameId]: { id: latestGameId, teamName: 'Next', opponentName: 'Opponent', gameDate: '2024-02-01' },
            'game_1700000100000_old': { id: 'game_1700000100000_old', teamName: 'Old', opponentName: 'First', gameDate: '2024-01-01' },
          },
          [APP_SETTINGS_KEY]: { currentGameId: DEFAULT_GAME_ID },
        },
      };

      (window.confirm as jest.Mock).mockReturnValue(true);

      // Mock updateSettings to throw error (simulates failure when updating currentGameId)
      const originalUpdateSettings = mockDataStore.updateSettings;
      (mockDataStore.updateSettings as jest.Mock).mockRejectedValueOnce(new Error('intentional settings failure'));

      try {
        const result = await importFullBackup(JSON.stringify(backupData));
        expect(result).not.toBeNull();
        expect(result?.success).toBe(true);
        // Verify warnings are included in the result object
        expect(result?.warnings).toBeDefined();
        expect(result?.warnings?.length).toBeGreaterThan(0);
        expect(result?.warnings?.[0]).toContain('could not update the current game selection');
      } finally {
        // Restore original mock
        (mockDataStore.updateSettings as jest.Mock).mockImplementation(originalUpdateSettings);
      }
    });

    it("rejects backup when savedGames is not an object", async () => {
      // Backup validation now rejects invalid game formats before import starts
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: "not-an-object",
          [APP_SETTINGS_KEY]: { currentGameId: DEFAULT_GAME_ID },
        },
      };

      (window.confirm as jest.Mock).mockReturnValue(true);

      // Mock alert for error handling
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      try {
        const result = await importFullBackup(JSON.stringify(backupData));
        // Validation should reject the backup before any data is modified
        expect(result).toBeNull();
        // Verify error was shown
        expectRejectedFile(alertMock, 'Games');
      } finally {
        alertMock.mockRestore();
      }
    });

    it("resets currentGameId when it points to a missing game", async () => {
      const validGameId = 'game_1700000100000_valid';
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {
            [validGameId]: { id: validGameId, teamName: 'Valid', opponentName: 'Match', gameDate: '2024-01-11' },
          },
          [APP_SETTINGS_KEY]: { currentGameId: 'game_orphaned' },
        },
      };

      (window.confirm as jest.Mock).mockReturnValue(true);

      await importFullBackup(JSON.stringify(backupData));

      expect(mockStore[APP_SETTINGS_KEY]).toEqual({ currentGameId: validGameId });
    });
  });

  /**
   * r32: the "before restore" point is taken only once the file has passed every
   * check - a rejected file used to leave one behind (and it blocked the day's
   * automatic point).
   * @critical
   */
  describe("beforeWrite (the before-restore point)", () => {
    it("is not called for a file rejected before anything is written", async () => {
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});
      const beforeWrite = jest.fn().mockResolvedValue(undefined);

      for (const content of ["{ not json", JSON.stringify({ localStorage: {} }), JSON.stringify({
        meta: { schema: 2, exportedAt: new Date().toISOString() },
        localStorage: { [TRAINING_DRILLS_KEY]: { d1: {} } },
      })]) {
        const result = await importFullBackup(content, undefined, undefined, true, true, undefined, { beforeWrite });
        expect(result).toBeNull();
      }

      expect(beforeWrite).not.toHaveBeenCalled();
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("is called once for a good file, before the data is cleared", async () => {
      const order: string[] = [];
      const beforeWrite = jest.fn(async () => { order.push('beforeWrite'); });
      (mockDataStore.clearAllUserData as jest.Mock).mockImplementationOnce(async () => { order.push('clear'); });
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: { [SAVED_GAMES_KEY]: {} },
      };

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true, true, undefined, { beforeWrite });

      expect(result?.success).toBe(true);
      expect(beforeWrite).toHaveBeenCalledTimes(1);
      expect(order).toEqual(['beforeWrite', 'clear']);
    });

    it("a failing beforeWrite does not stop the restore", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: { [SAVED_GAMES_KEY]: {} },
      };
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true, true, undefined, {
        beforeWrite: () => Promise.reject(new Error('idb gone')),
      });
      expect(result?.success).toBe(true);
    });
  });

  describe("Validation Errors", () => {
    it("should return false and not modify localStorage for invalid JSON input", async () => {
      // Arrange
      const invalidJson = "{ invalid json";

      // Mock window.alert to suppress it during test
      const alertMock = jest
        .spyOn(window, "alert")
        .mockImplementation(() => {});

      // Act
      const result = await importFullBackup(invalidJson);

      // Assert
      expect(result).toBeNull();
      expect(localStorageMock.getAll()).toEqual({}); // Storage unchanged
      expect(window.confirm).not.toHaveBeenCalled(); // Confirmation shouldn't be reached
      expectRejectedFile(alertMock, 'not JSON'); // Check alert
      if (jest.isMockFunction(window.location.reload)) {
        expect(window.location.reload).not.toHaveBeenCalled();
      } else {
        expect(typeof window.location.reload).toBe('function');
      }

      // Restore alert mock
      alertMock.mockRestore();
    });

    it("should return false and show error for missing meta field", async () => {
      // Arrange
      const backupData = { localStorage: {} }; // Missing meta
      const backupJson = JSON.stringify(backupData);

      // Mock window.alert to suppress it during test
      const alertMock = jest
        .spyOn(window, "alert")
        .mockImplementation(() => {});

      // Act
      const result = await importFullBackup(backupJson);

      // Assert
      expect(result).toBeNull();
      expect(localStorageMock.getAll()).toEqual({});
      expect(window.confirm).not.toHaveBeenCalled();
      expectRejectedFile(alertMock, "Missing 'meta' information");
      if (jest.isMockFunction(window.location.reload)) {
        expect(window.location.reload).not.toHaveBeenCalled();
      } else {
        expect(typeof window.location.reload).toBe('function');
      }
      alertMock.mockRestore();
    });

    /** 089: schema 4 is the newest this app reads; a schema 5 file is refused as "newer". @critical */
    it("refuses a schema 5 file as made by a newer app", async () => {
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});
      const backupData = { meta: { schema: 5 }, localStorage: { [OWN_CONCEPTS_KEY]: [ownConceptFixture()] } };
      const result = await importFullBackup(JSON.stringify(backupData));
      expect(result).toBeNull();
      expect(window.confirm).not.toHaveBeenCalled();
      expect(mockDataStore.saveOwnConcept).not.toHaveBeenCalled();
      expectRejectedFile(alertMock, "Unsupported schema version: 5", "fullBackup.newerBackup");
      alertMock.mockRestore();
    });

    it("rejects own concepts that are not a list", async () => {
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});
      const backupData = { meta: { schema: 4 }, localStorage: { [SAVED_GAMES_KEY]: {}, [OWN_CONCEPTS_KEY]: { own_1: ownConceptFixture() } } };
      const result = await importFullBackup(JSON.stringify(backupData));
      expect(result).toBeNull();
      expect(mockDataStore.saveOwnConcept).not.toHaveBeenCalled();
      expectRejectedFile(alertMock, "Own concepts (pelikirjaOwnConcepts) must be an array");
      alertMock.mockRestore();
    });

    it("should return false and show error for unsupported schema version", async () => {
      // Arrange
      // A file from a NEWER app (it may hold data this version would drop).
      const backupData = { meta: { schema: 99 }, localStorage: {} };
      const backupJson = JSON.stringify(backupData);

      // Mock window.alert to suppress it during test
      const alertMock = jest
        .spyOn(window, "alert")
        .mockImplementation(() => {});

      // Act
      const result = await importFullBackup(backupJson);

      // Assert
      expect(result).toBeNull();
      expect(localStorageMock.getAll()).toEqual({});
      expect(window.confirm).not.toHaveBeenCalled();
      expectRejectedFile(alertMock, "Unsupported schema version: 99", "fullBackup.newerBackup");
      if (jest.isMockFunction(window.location.reload)) {
        expect(window.location.reload).not.toHaveBeenCalled();
      } else {
        expect(typeof window.location.reload).toBe('function');
      }
      alertMock.mockRestore();
    });

    it("should return false and show error for missing localStorage field", async () => {
      // Arrange
      const backupData = { meta: { schema: 1 } }; // Missing localStorage
      const backupJson = JSON.stringify(backupData);

      // Mock window.alert to suppress it during test
      const alertMock = jest
        .spyOn(window, "alert")
        .mockImplementation(() => {});

      // Act
      const result = await importFullBackup(backupJson);

      // Assert
      expect(result).toBeNull();
      expect(localStorageMock.getAll()).toEqual({});
      expect(window.confirm).not.toHaveBeenCalled();
      expectRejectedFile(alertMock, "Missing 'localStorage' data object");
      if (jest.isMockFunction(window.location.reload)) {
        expect(window.location.reload).not.toHaveBeenCalled();
      } else {
        expect(typeof window.location.reload).toBe('function');
      }
      alertMock.mockRestore();
    });
  });

  /**
   * Tests for validateBackupData pre-flight validation.
   * This function validates backup structure BEFORE clearing existing data,
   * preventing data loss from partially invalid backups.
   */
  describe("Pre-flight Data Validation (validateBackupData)", () => {
    it("should reject backup when players is not an array", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: { not: "an array" }, // Invalid - object instead of array
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Players (masterRoster) must be an array');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled(); // Data NOT cleared
      alertMock.mockRestore();
    });

    it("should reject backup when seasons is not an array", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SEASONS_LIST_KEY]: "not an array", // Invalid - string instead of array
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Seasons must be an array');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should reject backup when tournaments is not an array", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [TOURNAMENTS_LIST_KEY]: 123, // Invalid - number instead of array
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Tournaments must be an array');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should reject backup when games is an array instead of object", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: [{ id: "game1" }], // Invalid - array instead of object
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Games (savedSoccerGames) must be an object');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should reject backup when teams is an array instead of object", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [TEAMS_INDEX_KEY]: [{ id: "team1", name: "Team" }], // Invalid - array
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Teams must be an object');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should reject backup with duplicate player IDs", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: [
            { id: "player-1", name: "Alice" },
            { id: "player-1", name: "Bob" }, // Duplicate ID
          ],
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Duplicate player ID: player-1');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should reject backup with duplicate season IDs", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SEASONS_LIST_KEY]: [
            { id: "season-1", name: "Spring 2024" },
            { id: "season-1", name: "Fall 2024" }, // Duplicate ID
          ],
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Duplicate season ID: season-1');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should reject backup with duplicate tournament IDs", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [TOURNAMENTS_LIST_KEY]: [
            { id: "tourney-1", name: "Cup 2024" },
            { id: "tourney-1", name: "League 2024" }, // Duplicate ID
          ],
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Duplicate tournament ID: tourney-1');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should reject backup with player missing required id field", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: [
            { name: "Alice" }, // Missing id
          ],
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Player is missing required "id" field');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should reject backup with season missing required id field", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SEASONS_LIST_KEY]: [
            { name: "Spring 2024" }, // Missing id
          ],
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      expectRejectedFile(alertMock, 'Season is missing required "id" field');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });

    it("should accept valid backup and proceed with import", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: [
            { id: "player-1", name: "Alice", isGoalie: false, jerseyNumber: "10", notes: "" },
          ],
          [SEASONS_LIST_KEY]: [
            { id: "season-1", name: "Spring 2024" },
          ],
          [SAVED_GAMES_KEY]: {
            "game-1": createTestAppState({ teamName: "Test Team" }),
          },
        },
      };

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).not.toBeNull();
      expect(result?.success).toBe(true);
      expect(mockDataStore.clearAllUserData).toHaveBeenCalled(); // Data WAS cleared (passed validation)
    });

    /**
     * Review 3.16: in cloud mode the cloud is cleared first; if that fails the restore
     * stops with NOTHING changed on the device, and says so.
     * @critical
     */
    it("cloud mode: stops with nothing changed when the cloud cannot be cleared", async () => {
      const cloudLike = mockDataStore as DataStore & { pushAllToCloud?: jest.Mock };
      cloudLike.pushAllToCloud = jest.fn();
      (mockDataStore.clearAllUserData as jest.Mock).mockRejectedValueOnce(new Error('cloud unreachable'));
      const before = JSON.stringify(mockStore);
      const showToast = jest.fn();
      try {
        const backupData = {
          meta: { schema: 1, exportedAt: new Date().toISOString() },
          localStorage: {
            [MASTER_ROSTER_KEY]: [{ id: "player-9", name: "Restored", isGoalie: false, jerseyNumber: "9", notes: "" }],
          },
        };
        const result = await importFullBackup(JSON.stringify(backupData), undefined, showToast, true);
        expect(result).toBeNull();
        expect(mockDataStore.clearAllUserData).toHaveBeenCalledWith({ requireCloud: true });
        expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/nothing was changed/i), 'error');
        expect(showToast).toHaveBeenCalledTimes(1);
        expect(JSON.stringify(mockStore)).toBe(before);
        expect(cloudLike.pushAllToCloud).not.toHaveBeenCalled();
      } finally {
        delete cloudLike.pushAllToCloud;
      }
    });

    it("cloud mode: never says 'nothing was changed' when the cloud may already be cleared", async () => {
      const cloudLike = mockDataStore as DataStore & { pushAllToCloud?: jest.Mock };
      cloudLike.pushAllToCloud = jest.fn();
      // A failure that may have cleared the cloud (non-transient message: no retry).
      (mockDataStore.clearAllUserData as jest.Mock).mockRejectedValue(
        Object.assign(new Error('rejected'), { cloudCleared: 'maybe' }));
      const showToast = jest.fn();
      try {
        const backupData = {
          meta: { schema: 1, exportedAt: new Date().toISOString() },
          localStorage: { [MASTER_ROSTER_KEY]: [{ id: "player-9", name: "Restored", isGoalie: false, jerseyNumber: "9", notes: "" }] },
        };
        const result = await importFullBackup(JSON.stringify(backupData), undefined, showToast, true);
        expect(result).toBeNull();
        expect(showToast).toHaveBeenCalledWith(expect.stringMatching(/did not finish/i), 'error');
        expect(showToast).not.toHaveBeenCalledWith(expect.stringMatching(/nothing was changed/i), 'error');
      } finally {
        delete cloudLike.pushAllToCloud;
        (mockDataStore.clearAllUserData as jest.Mock).mockReset();
      }
    });

    it("should accept backup with null/undefined fields (optional data)", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: null, // Explicitly null - allowed
          [SEASONS_LIST_KEY]: undefined, // Not present - allowed
          [SAVED_GAMES_KEY]: {
            "game-1": createTestAppState({ teamName: "Test Team" }),
          },
        },
      };

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).not.toBeNull();
      expect(result?.success).toBe(true);
    });

    it("should collect multiple validation errors", async () => {
      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [MASTER_ROSTER_KEY]: "not an array", // Error 1
          [SEASONS_LIST_KEY]: { not: "array" }, // Error 2
          [SAVED_GAMES_KEY]: ["wrong type"], // Error 3
        },
      };
      const alertMock = jest.spyOn(window, "alert").mockImplementation(() => {});

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result).toBeNull();
      // Should mention multiple errors in the message
      expectRejectedFile(alertMock, 'Backup validation failed');
      expect(mockDataStore.clearAllUserData).not.toHaveBeenCalled();
      alertMock.mockRestore();
    });
  });

  describe("Runtime Errors", () => {
    it("should return false and show error when storage quota is exceeded", async () => {
      // Arrange: Define valid backup data
      const validBackupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {
            game1: { id: "game1", teamName: "Test", opponentName: "Opponent" },
          },
          [APP_SETTINGS_KEY]: { currentGameId: "game1" },
        },
      };
      const backupJson = JSON.stringify(validBackupData);

      // Mock window.confirm to return true (user confirms)
      (window.confirm as jest.Mock).mockReturnValue(true);

      // Mock DataStore saveAllGames to throw quota exceeded error
      const originalSaveAllGames = mockDataStore.saveAllGames;
      (mockDataStore.saveAllGames as jest.Mock).mockRejectedValueOnce(
        new DOMException('QuotaExceededError', 'QuotaExceededError')
      );

      // Mock alert
      const alertMock = jest
        .spyOn(window, "alert")
        .mockImplementation(() => {});

      try {
        // Act: Call the import function
        const result = await importFullBackup(backupJson);

        // Assert: Check results
        expect(result).toBeNull(); // Function should indicate failure
        expect(mockDataStore.saveAllGames).toHaveBeenCalled();
        // CR-H6b-2: the write failure now triggers recovery from the pre-restore
        // snapshot (the injected rejection is one-shot, so the rollback's saveAllGames
        // succeeds). The user is told their original data was recovered.
        expect(alertMock).toHaveBeenCalledWith(
          expect.stringMatching(/original data was recovered/i),
        );
        if (jest.isMockFunction(window.location.reload)) {
          expect(window.location.reload).not.toHaveBeenCalled();
        } else {
          expect(typeof window.location.reload).toBe('function');
        }
      } finally {
        // Always restore the mock
        (mockDataStore.saveAllGames as jest.Mock).mockImplementation(originalSaveAllGames);
        alertMock.mockRestore();
      }
    });
  });
});

describe("generateFullBackupJson - planner stores", () => {
  beforeEach(() => {
    Object.keys(mockStore).forEach(key => delete mockStore[key]);
    jest.clearAllMocks();
    mockDataStore = createMockDataStore();
    (getDataStore as jest.Mock).mockImplementation(async () => mockDataStore);
  });

  it("includes the planner's local-only stores in the export", async () => {
    const plansData = {
      plan_1: { id: "plan_1", name: "Cup plan", version: 1, createdAt: "x", updatedAt: "x", players: [], games: [] },
    };
    const planLinksData = { game_1: { planId: "plan_1", planGameId: "g1" } };
    // Export now reads through the DataStore (right database per user).
    (mockDataStore.getPlaytimePlans as jest.Mock).mockResolvedValue(plansData);
    (mockDataStore.getPlaytimePlanLinks as jest.Mock).mockResolvedValue(planLinksData);
    (mockDataStore.getAllPlaytimeGameSubs as jest.Mock).mockResolvedValue({});

    const json = JSON.parse(await generateFullBackupJson());

    expect(json.localStorage[PLAYTIME_PLANS_KEY]).toEqual(plansData);
    expect(json.localStorage[PLAYTIME_PLAN_LINKS_KEY]).toEqual(planLinksData);
    // Empty store exports as null (same convention as the other entities).
    expect(json.localStorage[PLAYTIME_GAME_SUBS_KEY]).toBeNull();
  });

  /** Training planner in the export (schema 2, plan T11). @critical */
  it("includes the training planner's drills and sessions, as schema 2", async () => {
    const drills = [TestFixtures.training.drill()];
    const sessions = [TestFixtures.training.session()];
    (mockDataStore.getDrills as jest.Mock).mockResolvedValue(drills);
    (mockDataStore.getTrainingSessions as jest.Mock).mockResolvedValue(sessions);

    const json = JSON.parse(await generateFullBackupJson());

    expect(json.meta.schema).toBe(2);
    expect(json.localStorage[TRAINING_DRILLS_KEY]).toEqual(drills);
    expect(json.localStorage[TRAINING_SESSIONS_KEY]).toEqual(sessions);
  });

  /**
   * 086: measurements ride in the backup as schema 3; a file without any stays schema 2
   * so an app from before 086 still restores it.
   * @critical
   */
  it("includes the active-time measurements as schema 3, and stays schema 2 without them", async () => {
    const m = {
      id: "active_1", source: "clock" as const, startedAt: 1_766_000_000_000, endedAt: 1_766_003_600_000,
      pauses: [], createdAt: "2026-12-17T16:00:00.000Z", updatedAt: "2026-12-17T17:00:00.000Z",
    };
    expect(JSON.parse(await generateFullBackupJson()).meta.schema).toBe(2);

    (mockDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue([m]);
    const json = JSON.parse(await generateFullBackupJson());
    expect(json.meta.schema).toBe(3);
    expect(json.localStorage[ACTIVE_TIME_RECORDS_KEY]).toEqual([m]);
  });

  /**
   * 089: own concepts ride in the backup as schema 4, written ONLY when there are some:
   * else 3 (measurements) or 2, so an older app still restores every other file.
   * @critical
   */
  it("writes schema 4 only with own concepts, else 3 with measurements, else 2", async () => {
    const m = {
      id: "active_1", source: "clock" as const, startedAt: 1_766_000_000_000, endedAt: 1_766_003_600_000,
      pauses: [], createdAt: "2026-12-17T16:00:00.000Z", updatedAt: "2026-12-17T17:00:00.000Z",
    };
    const concepts = [ownConceptFixture()];

    let json = JSON.parse(await generateFullBackupJson());
    expect(json.meta.schema).toBe(2);
    expect(json.localStorage[OWN_CONCEPTS_KEY]).toBeNull();

    (mockDataStore.getOwnConcepts as jest.Mock).mockResolvedValue(concepts);
    json = JSON.parse(await generateFullBackupJson());
    expect(json.meta.schema).toBe(4);
    expect(json.localStorage[OWN_CONCEPTS_KEY]).toEqual(concepts);

    (mockDataStore.getActiveTimeRecords as jest.Mock).mockResolvedValue([m]);
    expect(JSON.parse(await generateFullBackupJson()).meta.schema).toBe(4);

    (mockDataStore.getOwnConcepts as jest.Mock).mockResolvedValue([]);
    json = JSON.parse(await generateFullBackupJson());
    expect(json.meta.schema).toBe(3);
    expect(json.localStorage[OWN_CONCEPTS_KEY]).toBeNull();
  });

  it("exports no training data as null", async () => {
    const json = JSON.parse(await generateFullBackupJson());
    expect(json.localStorage[TRAINING_DRILLS_KEY]).toBeNull();
    expect(json.localStorage[TRAINING_SESSIONS_KEY]).toBeNull();
    expect(json.localStorage[ACTIVE_TIME_RECORDS_KEY]).toBeNull();
  });

  it("fails a device backup whose training data cannot be read (never silently without it)", async () => {
    (mockDataStore.getTrainingSessions as jest.Mock).mockRejectedValue(new Error('IDB read failed'));
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    await expect(generateFullBackupJson()).rejects.toThrow('IDB read failed');
    errorSpy.mockRestore();
  });

  it("the cloud-data download leaves training out when the cloud cannot list it", async () => {
    (mockDataStore.getDrills as jest.Mock).mockRejectedValue(new Error('relation does not exist'));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const json = JSON.parse(await generateFullBackupJson(undefined, mockDataStore, { trainingBestEffort: true }));
    warnSpy.mockRestore();

    expect(json.localStorage[TRAINING_DRILLS_KEY]).toBeUndefined();
    expect(json.localStorage[SAVED_GAMES_KEY]).toBeNull();
  });

  /** @edge-case a failed own-concepts read never takes the drills out of the cloud download */
  it("the cloud-data download keeps the drills when only the own concepts cannot be read", async () => {
    (mockDataStore.getDrills as jest.Mock).mockResolvedValue([TestFixtures.training.drill()]);
    (mockDataStore.getOwnConcepts as jest.Mock).mockRejectedValue(new Error('own concepts read failed'));
    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});

    const json = JSON.parse(await generateFullBackupJson(undefined, mockDataStore, { trainingBestEffort: true }));
    warnSpy.mockRestore();

    expect(json.localStorage[TRAINING_DRILLS_KEY]).toHaveLength(1);
    expect(json.localStorage[OWN_CONCEPTS_KEY]).toBeUndefined();
  });

  /**
   * @critical - a backup is exported, shared and stored wherever the coach puts
   * it. The AI provider key must never travel in one.
   *
   * The export builds from an allowlist of keys, so the key is excluded by
   * construction today. This test exists so that a future change to "back up
   * everything on the device" fails here instead of shipping a file with the
   * coach's provider credentials in it.
   */
  it("never carries the AI provider key, its consent flag or the usage counter", async () => {
    // Present on the device, the way they are after the coach connects a provider.
    localStorage.setItem('matchops_ai_key', 'sk-proj-secret-value-0000');
    localStorage.setItem('matchops_ai_consent', '2026-09');
    localStorage.setItem('matchops_ai_usage', '{"since":"2026-09-05","drafts":3}');

    const json = await generateFullBackupJson();

    expect(json).not.toContain('sk-proj-secret-value-0000');
    expect(json).not.toContain('matchops_ai_key');
    expect(json).not.toContain('matchops_ai_consent');
    expect(json).not.toContain('matchops_ai_usage');
    // The device keeps them; only the backup file is free of them.
    expect(localStorage.getItem('matchops_ai_key')).toBe('sk-proj-secret-value-0000');
  });
});

/**
 * The export carries the account's own record (GDPR Art. 15/20): its email and
 * its consent history. A restore ignores it.
 * @critical
 */
describe("generateFullBackupJson - account record", () => {
  const consents = [
    { consentType: 'terms_and_privacy', policyVersion: '2026-09', status: 'granted', consentedAt: '2026-09-01T10:00:00Z', ipAddress: null, userAgent: 'UA' },
    { consentType: 'marketing', policyVersion: '2026-11', status: 'withdrawn', consentedAt: '2026-11-19T10:00:00Z', ipAddress: null, userAgent: 'UA' },
  ];

  function mockAuth(overrides: Partial<AuthService> = {}): void {
    const auth = {
      getMode: jest.fn().mockReturnValue('cloud'),
      getCurrentUser: jest.fn().mockResolvedValue({ id: 'user-1', email: 'coach@example.com' }),
      getConsentRecords: jest.fn().mockResolvedValue(consents),
      ...overrides,
    };
    (getAuthService as jest.Mock).mockResolvedValue(auth);
  }

  beforeEach(() => {
    Object.keys(mockStore).forEach(key => delete mockStore[key]);
    jest.clearAllMocks();
    mockDataStore = createMockDataStore();
    (getDataStore as jest.Mock).mockImplementation(async () => mockDataStore);
  });

  afterEach(() => {
    (getAuthService as jest.Mock).mockReset();
  });

  it("includes the signed-in account's email and every consent record", async () => {
    mockAuth();
    const json = JSON.parse(await generateFullBackupJson('user-1'));
    expect(json.account).toEqual({ email: 'coach@example.com', consentRecords: consents });
  });

  it("leaves the account out for a different user's data or in local mode", async () => {
    mockAuth();
    expect(JSON.parse(await generateFullBackupJson('someone-else')).account).toBeUndefined();

    mockAuth({ getMode: jest.fn().mockReturnValue('local') } as Partial<AuthService>);
    expect(JSON.parse(await generateFullBackupJson('user-1')).account).toBeUndefined();
  });

  /** @edge-case - the backup itself must never fail because of the account read */
  it("still exports, with the email only, when the consent read fails", async () => {
    const warnSpy = jest.spyOn(logger, 'warn').mockImplementation(() => undefined);
    mockAuth({ getConsentRecords: jest.fn().mockRejectedValue(new Error('offline')) } as Partial<AuthService>);
    const json = JSON.parse(await generateFullBackupJson('user-1'));
    expect(json.account).toEqual({ email: 'coach@example.com' });
    expect(json.localStorage).toBeDefined();
    warnSpy.mockRestore();
  });

  it("a restore ignores the account section", async () => {
    const backup = {
      meta: { schema: 1, exportedAt: new Date().toISOString() },
      account: { email: 'coach@example.com', consentRecords: consents },
      localStorage: { [MASTER_ROSTER_KEY]: [{ id: 'p1', name: 'Aada', isGoalie: false, receivedFairPlayCard: false }] },
    };
    const result = await importFullBackup(JSON.stringify(backup), undefined, undefined, true, true);
    expect(result).not.toBeNull();
    expect(mockDataStore.upsertPlayer).toHaveBeenCalled();
    const allCalls = JSON.stringify((mockDataStore.upsertPlayer as jest.Mock).mock.calls)
      + JSON.stringify((mockDataStore.saveSettings as jest.Mock | undefined)?.mock?.calls ?? []);
    expect(allCalls).not.toContain('coach@example.com');
  });
});

// --- New Describe Block for exportFullBackup ---
describe("exportFullBackup", () => {
  let consoleErrorSpy: jest.SpyInstance;
  let consoleWarnSpy: jest.SpyInstance;
  let consoleLogSpy: jest.SpyInstance;
  let clickSpy: jest.Mock;
  let originalCreateElement: typeof document.createElement;
  let dateSpy: jest.SpyInstance; // To hold the Date spy instance

  beforeEach(() => {
    // Clear mock store
    Object.keys(mockStore).forEach(key => delete mockStore[key]);
    jest.clearAllMocks();

    // Reset the mock DataStore to a fresh instance for each test
    mockDataStore = createMockDataStore();
    (getDataStore as jest.Mock).mockImplementation(async () => mockDataStore);

    localStorageMock.mockClear();
    Object.defineProperty(window, "localStorage", {
      value: localStorageMock,
      writable: true,
    });

    (window.URL.createObjectURL as jest.Mock).mockClear();
    (window.URL.revokeObjectURL as jest.Mock).mockClear();
    (document.body.appendChild as jest.Mock).mockClear();
    (document.body.removeChild as jest.Mock).mockClear();
    (window.alert as jest.Mock)?.mockClear();

    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    consoleWarnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {});

    clickSpy = jest.fn();
    originalCreateElement = document.createElement;
    document.createElement = jest.fn((tagName: string): HTMLElement => {
      if (tagName.toLowerCase() === "a") {
        const mockAnchor = originalCreateElement.call(
          document,
          "a",
        ) as HTMLAnchorElement;
        mockAnchor.click = clickSpy;
        Object.defineProperty(mockAnchor, "href", {
          writable: true,
          value: "",
        });
        Object.defineProperty(mockAnchor, "download", {
          writable: true,
          value: "",
        });
        Object.defineProperty(mockAnchor, "style", {
          writable: true,
          value: {},
        });
        return mockAnchor;
      }
      return originalCreateElement.call(document, tagName);
    }) as jest.Mock;
  });

  afterEach(() => {
    consoleErrorSpy.mockRestore();
    consoleWarnSpy.mockRestore();
    consoleLogSpy.mockRestore();
    document.createElement = originalCreateElement;
    if (dateSpy) {
      dateSpy.mockRestore(); // Restore Date spy if it was created
    }
  });

  it("should trigger download with correct filename and content type", async () => {
    localStorageMock.setItem(SAVED_GAMES_KEY, JSON.stringify({ test: "data" }));
    const expectedDate = new Date(2023, 0, 15, 10, 30, 0); // Fixed date
    // Store the spy instance to restore it in afterEach
    dateSpy = jest.spyOn(global, "Date").mockImplementation(() => expectedDate);

    await exportFullBackup();

    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    expect(document.createElement).toHaveBeenCalledWith("a");

    const mockAnchor = (document.createElement as jest.Mock).mock.results[0]
      .value;
    expect(mockAnchor.download).toBe("MatchOpsLocal_Backup_20230115_103000.json"); // Check filename
    expect(document.body.appendChild).toHaveBeenCalledWith(mockAnchor);
    expect(clickSpy).toHaveBeenCalledTimes(1);
    expect(document.body.removeChild).toHaveBeenCalledWith(mockAnchor);
    // Not revoked straight after the click: iOS reads the blob late
    // (downloadBlob revokes it after BLOB_URL_REVOKE_DELAY_MS).
    expect(window.URL.revokeObjectURL).not.toHaveBeenCalled();

    // Success path no longer shows alert — it silently returns the JSON string
    // (error path still alerts via i18n.t("fullBackup.exportError"))

    // No need to restore dateSpy here, afterEach will handle it.
  });

  it("records the off-device backup time after a download (drives the reminder)", async () => {
    await exportFullBackup();
    expect(setStorageItem).toHaveBeenCalledWith(LAST_OFF_DEVICE_BACKUP_KEY, expect.any(String));
  });

  describe("Web Share (mobile)", () => {
    let originalCanShare: PropertyDescriptor | undefined;
    let originalShare: PropertyDescriptor | undefined;
    let shareMock: jest.Mock;
    let canShareMock: jest.Mock;

    beforeEach(() => {
      originalCanShare = Object.getOwnPropertyDescriptor(navigator, 'canShare');
      originalShare = Object.getOwnPropertyDescriptor(navigator, 'share');
      canShareMock = jest.fn().mockReturnValue(true);
      shareMock = jest.fn().mockResolvedValue(undefined);
      Object.defineProperty(navigator, 'canShare', { value: canShareMock, configurable: true });
      Object.defineProperty(navigator, 'share', { value: shareMock, configurable: true });
    });

    afterEach(() => {
      if (originalCanShare) Object.defineProperty(navigator, 'canShare', originalCanShare);
      else delete (navigator as unknown as { canShare?: unknown }).canShare;
      if (originalShare) Object.defineProperty(navigator, 'share', originalShare);
      else delete (navigator as unknown as { share?: unknown }).share;
    });

    it("opens the native share sheet and records the backup time (no download)", async () => {
      await exportFullBackup();

      expect(shareMock).toHaveBeenCalledTimes(1);
      const shareArg = shareMock.mock.calls[0][0];
      expect(Array.isArray(shareArg.files)).toBe(true);
      expect(shareArg.files[0]).toBeInstanceOf(File);
      // Shared, not downloaded.
      expect(window.URL.createObjectURL).not.toHaveBeenCalled();
      // Reminder timestamp recorded.
      expect(setStorageItem).toHaveBeenCalledWith(LAST_OFF_DEVICE_BACKUP_KEY, expect.any(String));
    });

    it("trySharePrewarmedBackup returns false when nothing is prewarmed (caller falls back)", () => {
      // Consume any leftover prewarm from a prior test so state is clean.
      trySharePrewarmedBackup();
      expect(trySharePrewarmedBackup()).toBe(false);
    });

    it("trySharePrewarmedBackup shares a ready backup synchronously (no await before share)", async () => {
      prewarmBackup();
      // Let the prewarm generation (all promise-based mocks) settle so the JSON
      // string is cached for the synchronous share.
      for (let i = 0; i < 20; i++) await Promise.resolve();

      const launched = trySharePrewarmedBackup();

      expect(launched).toBe(true);
      expect(shareMock).toHaveBeenCalledTimes(1);
      const sharedFile = shareMock.mock.calls[0][0].files[0] as File;
      expect(sharedFile.type).toBe('text/plain');
      expect(sharedFile.name).toMatch(/\.txt$/);
      // Shared, not downloaded.
      expect(window.URL.createObjectURL).not.toHaveBeenCalled();
    });

    it("uses a prewarmed backup and still shares a valid file (activation-preserving path)", async () => {
      // Simulate the UI prewarming the backup before the user taps.
      prewarmBackup();
      // Give the prewarm promise a tick to resolve, mirroring real usage where
      // generation finishes before the tap.
      await Promise.resolve();

      const result = await exportFullBackup();

      expect(shareMock).toHaveBeenCalledTimes(1);
      const sharedFile = shareMock.mock.calls[0][0].files[0] as File;
      expect(sharedFile).toBeInstanceOf(File);
      expect(sharedFile.size).toBeGreaterThan(0);
      // exportFullBackup returns the JSON it shared — confirm it's a real backup.
      expect(JSON.parse(result).meta).toBeDefined();
      // Shared, not downloaded.
      expect(window.URL.createObjectURL).not.toHaveBeenCalled();
    });

    it("shares the file as text/plain so the Web Share allowlist accepts it (application/json is rejected)", async () => {
      await exportFullBackup();

      // canShare must be probed with a file the allowlist permits.
      const canShareArg = canShareMock.mock.calls[0][0];
      expect(canShareArg.files[0].type).toBe('text/plain');
      // ...and the file actually shared carries the same allowed type.
      const sharedFile = shareMock.mock.calls[0][0].files[0] as File;
      expect(sharedFile.type).toBe('text/plain');
      // Filename keeps the .json extension so it re-imports cleanly.
      expect(sharedFile.name).toMatch(/\.txt$/);
    });

    it("falls back to a download when the runtime cannot share files (canShare false)", async () => {
      canShareMock.mockReturnValue(false);

      await exportFullBackup();

      // Never attempted the share sheet; went straight to download.
      expect(shareMock).not.toHaveBeenCalled();
      expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
      expect(setStorageItem).toHaveBeenCalledWith(LAST_OFF_DEVICE_BACKUP_KEY, expect.any(String));
    });

    it("does NOT record a backup (or download) when the user cancels the share sheet", async () => {
      const abort = new Error('cancelled');
      abort.name = 'AbortError';
      shareMock.mockRejectedValueOnce(abort);

      await exportFullBackup();

      expect(shareMock).toHaveBeenCalledTimes(1);
      expect(window.URL.createObjectURL).not.toHaveBeenCalled();
      expect(setStorageItem).not.toHaveBeenCalledWith(LAST_OFF_DEVICE_BACKUP_KEY, expect.any(String));
    });

    it("falls back to a download when sharing fails for a non-cancel reason", async () => {
      shareMock.mockRejectedValueOnce(new Error('share broke'));

      await exportFullBackup();

      expect(shareMock).toHaveBeenCalledTimes(1);
      // Fell back to the download path, and still recorded the backup.
      expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
      expect(setStorageItem).toHaveBeenCalledWith(LAST_OFF_DEVICE_BACKUP_KEY, expect.any(String));
    });
  });

  it("should correctly structure backup data including meta and all localStorage keys", async () => {
    // Arrange
    const gamesData = { game1: { id: "game1", opponentName: "Opponent", teamName: "Test" } };
    const settingsData = { theme: "dark" };
    const rosterDataDb: RosterPlayer[] = [{ id: "p1", name: "Player One" }];
    const seasonsDataDb: SeasonObject[] = [{ id: "s1", name: "Season One" }];
    const tournamentsDataDb: TournamentObject[] = [
      // A level's opponent list must reach the backup file too.
      { id: "t1", name: "Tournament One", series: [{ id: "series_kilpa", level: "Kilpa", opponents: ["IPS", "KuPS"] }] },
    ];
    const teamsData = { team_1: { id: "team_1", name: "FC United", color: "#FF0000", createdAt: "2024-01-01", updatedAt: "2024-01-01" } };
    const teamRostersData = { team_1: [{ id: "p1", name: "Player One", jerseyNumber: "10", isGoalkeeper: false }] };
    const warmupPlanData = { id: "user_warmup_plan", sections: [], lastModified: "2024-01-01T00:00:00.000Z", isDefault: false };

    // Store data in mockStore (exportFullBackup reads from storage module which uses mockStore)
    mockStore[SAVED_GAMES_KEY] = gamesData;
    mockStore[APP_SETTINGS_KEY] = settingsData;
    mockStore[MASTER_ROSTER_KEY] = rosterDataDb;
    mockStore[SEASONS_LIST_KEY] = seasonsDataDb;
    mockStore[TOURNAMENTS_LIST_KEY] = tournamentsDataDb;
    mockStore[TEAMS_INDEX_KEY] = teamsData;
    mockStore[TEAM_ROSTERS_KEY] = teamRostersData;
    mockStore[WARMUP_PLAN_KEY] = warmupPlanData;
    // mockStore['someOtherCustomKey'] = { custom: 'value' }; // This key is not in APP_DATA_KEYS, so it won't be backed up.

    await exportFullBackup();

    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    const blobArgument = (window.URL.createObjectURL as jest.Mock).mock
      .calls[0][0] as BlobWithText;
    expect(blobArgument).toBeInstanceOf(Blob);
    expect(blobArgument.type).toBe("application/json");

    const blobText = await blobArgument.text();
    const backupData = JSON.parse(blobText);

    expect(backupData.meta).toBeDefined();
    expect(backupData.meta.schema).toBe(2);
    expect(backupData.meta.exportedAt).toBeDefined();

    expect(backupData.localStorage[SAVED_GAMES_KEY]).toEqual(gamesData);
    expect(backupData.localStorage[APP_SETTINGS_KEY]).toEqual(settingsData);
    expect(backupData.localStorage[MASTER_ROSTER_KEY]).toEqual(rosterDataDb);
    expect(backupData.localStorage[SEASONS_LIST_KEY]).toEqual(seasonsDataDb);
    expect(backupData.localStorage[TOURNAMENTS_LIST_KEY]).toEqual(
      tournamentsDataDb,
    );
    expect(backupData.localStorage[TEAMS_INDEX_KEY]).toEqual(teamsData);
    expect(backupData.localStorage[TEAM_ROSTERS_KEY]).toEqual(teamRostersData);
    expect(backupData.localStorage[WARMUP_PLAN_KEY]).toEqual(warmupPlanData);
    // expect(backupData.localStorage['someOtherCustomKey']).toEqual({ custom: 'value' }); // This key is not expected now.
    expect(backupData.localStorage["someOtherCustomKey"]).toBeUndefined(); // Explicitly check it's not there
  });

  it("should handle missing localStorage keys by setting them to null or empty in backup", async () => {
    // Store data in mockStore - only games has data
    mockStore[SAVED_GAMES_KEY] = { game1: { id: "game1", opponentName: "Opponent", teamName: "Test" } };

    await exportFullBackup();

    expect(window.URL.createObjectURL).toHaveBeenCalledTimes(1);
    const blobArgument = (window.URL.createObjectURL as jest.Mock).mock
      .calls[0][0] as Blob;
    const blobText = await blobArgument.text();
    const backupData = JSON.parse(blobText);

    // Games has data, so it should be present
    expect(backupData.localStorage[SAVED_GAMES_KEY]).toEqual({ game1: { id: "game1", opponentName: "Opponent", teamName: "Test" } });
    // Settings returns {} when empty (DataStore.getSettings() default)
    expect(backupData.localStorage[APP_SETTINGS_KEY]).toEqual({});
    // Arrays return null when empty
    expect(backupData.localStorage[MASTER_ROSTER_KEY]).toBeNull();
    expect(backupData.localStorage[SEASONS_LIST_KEY]).toBeNull();
    expect(backupData.localStorage[TOURNAMENTS_LIST_KEY]).toBeNull();
    expect(backupData.localStorage[WARMUP_PLAN_KEY]).toBeNull();
  });

  it("should throw error when DataStore method fails during export", async () => {
    const gamesData = { game1: "valid data" };
    const rosterDataDb: RosterPlayer[] = [{ id: "p1", name: "Valid Player" }];

    // Store data in mockStore
    mockStore[SAVED_GAMES_KEY] = gamesData;
    mockStore[MASTER_ROSTER_KEY] = rosterDataDb;

    // Mock getSettings to throw an error (once)
    (mockDataStore.getSettings as jest.Mock).mockRejectedValueOnce(
      new Error('DataStore read error')
    );

    // Export should fail when a DataStore method throws
    await expect(exportFullBackup()).rejects.toThrow('DataStore read error');

    // Restore original mock implementation
    // Note: mockRejectedValueOnce only affects the next call, so we need to restore
    // the default implementation for subsequent tests
    (mockDataStore.getSettings as jest.Mock).mockImplementation(async () => {
      return mockStore[APP_SETTINGS_KEY] || {};
    });
  });
});

// --- Tests for Roster-Aware Import (Fix for player ID remapping issue) ---
describe("importFullBackup - Roster-Aware Import", () => {
  let consoleErrorSpy: jest.SpyInstance;
  let consoleWarnSpy: jest.SpyInstance;
  let consoleLogSpy: jest.SpyInstance;

  beforeEach(() => {
    // Clear mock store
    Object.keys(mockStore).forEach(key => delete mockStore[key]);
    jest.clearAllMocks();

    // Reset the mock DataStore to a fresh instance for each test
    mockDataStore = createMockDataStore();
    (getDataStore as jest.Mock).mockImplementation(async () => mockDataStore);

    localStorageMock.mockClear();

    // Mock window.confirm to return true by default
    (window.confirm as jest.Mock).mockReturnValue(true);
    (window.alert as jest.Mock)?.mockReset();

    // Mock reload
    try {
      const mockReload = jest.fn();
      Object.defineProperty(window.location, 'reload', {
        value: mockReload,
        configurable: true,
        writable: true
      });
    } catch {
      // Degrade gracefully
    }

    // Mock console methods
    consoleErrorSpy = jest.spyOn(console, "error").mockImplementation(() => {});
    consoleWarnSpy = jest.spyOn(console, "warn").mockImplementation(() => {});
    consoleLogSpy = jest.spyOn(console, "log").mockImplementation(() => {});
  });

  afterEach(() => {
    if (consoleErrorSpy) consoleErrorSpy.mockRestore();
    if (consoleWarnSpy) consoleWarnSpy.mockRestore();
    if (consoleLogSpy) consoleLogSpy.mockRestore();
    try {
      jest.clearAllTimers();
      jest.useRealTimers();
    } catch {}
  });

  /**
   * @critical - This tests the main fix: when backup contains its own roster,
   * player ID remapping should be SKIPPED because games and roster are already consistent.
   */
  describe("Full Backup with Matching Roster (Skip Remapping)", () => {
    it("should NOT remap player IDs when backup contains its own roster", async () => {
      // Arrange: Backup contains games with specific player IDs AND the matching roster
      const backupRoster: Player[] = [
        { id: 'backup-player-1', name: 'Alice', isGoalie: false, jerseyNumber: '10', notes: '' },
        { id: 'backup-player-2', name: 'Bob', isGoalie: false, jerseyNumber: '7', notes: '' },
        { id: 'backup-player-3', name: 'Charlie', isGoalie: true, jerseyNumber: '1', notes: '' },
      ];

      const backupGames: SavedGamesCollection = {
        'game1': createTestAppState({
          teamName: 'Test Team',
          opponentName: 'Opponent',
          gameDate: '2024-01-15',
          selectedPlayerIds: ['backup-player-1', 'backup-player-2'],
          playersOnField: [backupRoster[0], backupRoster[1]],
          availablePlayers: [backupRoster[2]],
        }),
        'game2': createTestAppState({
          teamName: 'Test Team',
          opponentName: 'Another Opponent',
          gameDate: '2024-01-22',
          selectedPlayerIds: ['backup-player-1', 'backup-player-3'],
          playersOnField: [backupRoster[0], backupRoster[2]],
          availablePlayers: [backupRoster[1]],
        }),
      };

      const backupData = createBackupData({
        games: backupGames,
        roster: backupRoster,
        settings: { currentGameId: 'game1' },
      });

      // Existing different roster should NOT affect imported games
      const existingRoster: Player[] = [
        { id: 'existing-player-1', name: 'Alice', isGoalie: false, jerseyNumber: '10', notes: '' },
        { id: 'existing-player-2', name: 'Bob', isGoalie: false, jerseyNumber: '7', notes: '' },
      ];
      mockStore[MASTER_ROSTER_KEY] = existingRoster;

      // Act
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      // Assert
      expect(result).not.toBeNull();
      expect(result?.success).toBe(true);

      // Games should retain their ORIGINAL player IDs (from backup, not remapped)
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;

      // Game1 should have backup-player-1 and backup-player-2 (NOT existing-player-1, existing-player-2)
      expect(restoredGames['game1'].selectedPlayerIds).toEqual(['backup-player-1', 'backup-player-2']);

      // Game2 should have backup-player-1 and backup-player-3
      expect(restoredGames['game2'].selectedPlayerIds).toEqual(['backup-player-1', 'backup-player-3']);

      // Roster should be the backup roster
      expect(mockStore[MASTER_ROSTER_KEY]).toEqual(backupRoster);
    });

    it("should preserve exact selectedPlayerIds count per game when backup includes roster", async () => {
      // Arrange: Multiple games with different player selections
      const backupRoster: Player[] = Array.from({ length: 15 }, (_, i) => ({
        id: `player-${i + 1}`,
        name: `Player ${i + 1}`,
        isGoalie: i === 0,
        jerseyNumber: String(i + 1),
        notes: ''
      }));

      const backupGames: SavedGamesCollection = {
        'game-with-5-players': createTestAppState({
          teamName: 'Team A',
          opponentName: 'Opp A',
          gameDate: '2024-01-01',
          selectedPlayerIds: ['player-1', 'player-2', 'player-3', 'player-4', 'player-5'],
          playersOnField: backupRoster.slice(0, 5),
          availablePlayers: backupRoster.slice(5),
        }),
        'game-with-11-players': createTestAppState({
          teamName: 'Team A',
          opponentName: 'Opp B',
          gameDate: '2024-01-08',
          selectedPlayerIds: backupRoster.slice(0, 11).map(p => p.id),
          playersOnField: backupRoster.slice(0, 11),
          availablePlayers: backupRoster.slice(11),
        }),
        'game-with-all-players': createTestAppState({
          teamName: 'Team A',
          opponentName: 'Opp C',
          gameDate: '2024-01-15',
          selectedPlayerIds: backupRoster.map(p => p.id),
          playersOnField: backupRoster,
          availablePlayers: [],
        }),
      };

      const backupData = createBackupData({
        games: backupGames,
        roster: backupRoster,
      });

      // Act
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      // Assert
      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;

      expect(restoredGames['game-with-5-players'].selectedPlayerIds).toHaveLength(5);
      expect(restoredGames['game-with-11-players'].selectedPlayerIds).toHaveLength(11);
      expect(restoredGames['game-with-all-players'].selectedPlayerIds).toHaveLength(15);
    });

    it("should preserve game events with correct player IDs when backup includes roster", async () => {
      const backupRoster: Player[] = [
        { id: 'scorer-id', name: 'Scorer', isGoalie: false, jerseyNumber: '9', notes: '' },
        { id: 'assister-id', name: 'Assister', isGoalie: false, jerseyNumber: '10', notes: '' },
      ];

      const backupGames: SavedGamesCollection = {
        'game-with-events': createTestAppState({
          teamName: 'Team',
          opponentName: 'Opponent',
          gameDate: '2024-02-01',
          selectedPlayerIds: ['scorer-id', 'assister-id'],
          playersOnField: backupRoster,
          availablePlayers: [],
          gameEvents: [
            { id: 'e1', type: 'goal', time: 1500, scorerId: 'scorer-id', assisterId: 'assister-id', entityId: undefined },
            { id: 'e2', type: 'goal', time: 3000, scorerId: 'scorer-id', assisterId: undefined, entityId: undefined },
          ],
          homeScore: 2,
          awayScore: 0,
        }),
      };

      const backupData = createBackupData({
        games: backupGames,
        roster: backupRoster,
      });

      // Act
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      // Assert
      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;
      const events = restoredGames['game-with-events'].gameEvents;

      expect(events[0].scorerId).toBe('scorer-id');
      expect(events[0].assisterId).toBe('assister-id');
      expect(events[1].scorerId).toBe('scorer-id');
    });
  });

  /**
   * Tests for legacy imports - when backup does NOT contain a roster,
   * player IDs SHOULD be remapped against the current roster.
   */
  describe("Legacy Backup without Roster (Apply Remapping)", () => {
    it("should remap player IDs when backup does NOT contain roster", async () => {
      // Arrange: Current roster exists in storage
      const currentRoster: Player[] = [
        { id: 'current-alice', name: 'Alice', isGoalie: false, jerseyNumber: '10', notes: '' },
        { id: 'current-bob', name: 'Bob', isGoalie: false, jerseyNumber: '7', notes: '' },
      ];
      mockStore[MASTER_ROSTER_KEY] = currentRoster;

      // Backup games have different player IDs but same names
      const backupGames: SavedGamesCollection = {
        'legacy-game': createTestAppState({
          teamName: 'Old Team',
          opponentName: 'Old Opponent',
          gameDate: '2023-06-01',
          selectedPlayerIds: ['old-alice-id', 'old-bob-id'],
          playersOnField: [
            { id: 'old-alice-id', name: 'Alice', isGoalie: false, jerseyNumber: '10', notes: '' },
            { id: 'old-bob-id', name: 'Bob', isGoalie: false, jerseyNumber: '7', notes: '' },
          ],
          availablePlayers: [],
          gameEvents: [
            { id: 'e1', type: 'goal', time: 1000, scorerId: 'old-alice-id', assisterId: 'old-bob-id', entityId: undefined },
          ],
        }),
      };

      // Backup WITHOUT roster (legacy format)
      const backupData = createBackupData({
        games: backupGames,
        // NO roster key - this is the legacy scenario
      });

      // Act
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      // Assert
      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;

      // Player IDs should be REMAPPED to current roster IDs
      expect(restoredGames['legacy-game'].selectedPlayerIds).toContain('current-alice');
      expect(restoredGames['legacy-game'].selectedPlayerIds).toContain('current-bob');
      expect(restoredGames['legacy-game'].selectedPlayerIds).not.toContain('old-alice-id');

      // Game events should also be remapped
      expect(restoredGames['legacy-game'].gameEvents[0].scorerId).toBe('current-alice');
      expect(restoredGames['legacy-game'].gameEvents[0].assisterId).toBe('current-bob');
    });

    it("should remap player IDs when backup roster is empty array", async () => {
      // Arrange
      const currentRoster: Player[] = [
        { id: 'current-1', name: 'Player One', isGoalie: false, jerseyNumber: '1', notes: '' },
      ];
      mockStore[MASTER_ROSTER_KEY] = currentRoster;

      const backupGames: SavedGamesCollection = {
        'game': createTestAppState({
          teamName: 'Team',
          opponentName: 'Opponent',
          gameDate: '2023-07-01',
          selectedPlayerIds: ['old-1'],
          playersOnField: [
            { id: 'old-1', name: 'Player One', isGoalie: false, jerseyNumber: '1', notes: '' },
          ],
          availablePlayers: [],
        }),
      };

      const backupData = createBackupData({
        games: backupGames,
        roster: [], // Empty roster - should trigger remapping
      });

      // Act
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      // Assert
      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;
      expect(restoredGames['game'].selectedPlayerIds).toContain('current-1');
    });

    it("should handle partial roster matches during remapping", async () => {
      // Current roster has only some of the players
      const currentRoster: Player[] = [
        { id: 'known-player', name: 'Known Player', isGoalie: false, jerseyNumber: '1', notes: '' },
      ];
      mockStore[MASTER_ROSTER_KEY] = currentRoster;

      const backupGames: SavedGamesCollection = {
        'game': createTestAppState({
          teamName: 'Team',
          opponentName: 'Opponent',
          gameDate: '2023-08-01',
          selectedPlayerIds: ['old-known', 'old-unknown'],
          playersOnField: [
            { id: 'old-known', name: 'Known Player', isGoalie: false, jerseyNumber: '1', notes: '' },
            { id: 'old-unknown', name: 'Unknown Player', isGoalie: false, jerseyNumber: '99', notes: '' },
          ],
          availablePlayers: [],
        }),
      };

      const backupData = createBackupData({
        games: backupGames,
        // No roster - triggers remapping
      });

      // Act
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      // Assert
      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;

      // Known player should be mapped
      expect(restoredGames['game'].selectedPlayerIds).toContain('known-player');
      // Unknown player should be filtered out (no match in current roster)
      expect(restoredGames['game'].selectedPlayerIds).toHaveLength(1);
    });
  });

  /**
   * Tests for edge cases in backup/restore with different roster states
   */
  describe("Edge Cases - Roster Consistency", () => {
    it("should handle backup with null roster key as legacy (apply remapping)", async () => {
      const currentRoster: Player[] = [
        { id: 'current-1', name: 'Test Player', isGoalie: false, jerseyNumber: '1', notes: '' },
      ];
      mockStore[MASTER_ROSTER_KEY] = currentRoster;

      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {
            'game': {
              teamName: 'Team',
              opponentName: 'Opponent',
              selectedPlayerIds: ['old-1'],
              playersOnField: [{ id: 'old-1', name: 'Test Player', isGoalie: false, jerseyNumber: '1', notes: '' }],
              availablePlayers: [],
              gameEvents: [],
              drawings: [],
              opponents: [],
            },
          },
          [MASTER_ROSTER_KEY]: null, // Explicitly null
        },
      };

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;
      expect(restoredGames['game'].selectedPlayerIds).toContain('current-1');
    });

    it("should NOT remap when backup roster has players even if IDs differ from storage", async () => {
      // Storage has roster with certain IDs
      const storageRoster: Player[] = [
        { id: 'storage-id', name: 'Player Name', isGoalie: false, jerseyNumber: '1', notes: '' },
      ];
      mockStore[MASTER_ROSTER_KEY] = storageRoster;

      // Backup has DIFFERENT roster IDs
      const backupRoster: Player[] = [
        { id: 'backup-id', name: 'Player Name', isGoalie: false, jerseyNumber: '1', notes: '' },
      ];

      const backupGames: SavedGamesCollection = {
        'game': createTestAppState({
          teamName: 'Team',
          opponentName: 'Opponent',
          selectedPlayerIds: ['backup-id'],
          playersOnField: [backupRoster[0]],
          availablePlayers: [],
        }),
      };

      const backupData = createBackupData({
        games: backupGames,
        roster: backupRoster, // Has roster - skip remapping
      });

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;

      // Should use backup IDs, not storage IDs
      expect(restoredGames['game'].selectedPlayerIds).toEqual(['backup-id']);
      expect(restoredGames['game'].selectedPlayerIds).not.toContain('storage-id');

      // Roster should be replaced with backup roster
      expect(mockStore[MASTER_ROSTER_KEY]).toEqual(backupRoster);
    });

    it("should handle games with no selectedPlayerIds gracefully", async () => {
      const backupRoster: Player[] = [
        { id: 'p1', name: 'Player 1', isGoalie: false, jerseyNumber: '1', notes: '' },
      ];

      const backupGames: SavedGamesCollection = {
        'empty-game': createTestAppState({
          teamName: 'Team',
          opponentName: 'Opponent',
          selectedPlayerIds: [], // Empty selection
          playersOnField: [],
          availablePlayers: backupRoster,
        }),
      };

      const backupData = createBackupData({
        games: backupGames,
        roster: backupRoster,
      });

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;
      expect(restoredGames['empty-game'].selectedPlayerIds).toEqual([]);
    });

    it("should handle games with undefined selectedPlayerIds", async () => {
      const backupRoster: Player[] = [
        { id: 'p1', name: 'Player 1', isGoalie: false, jerseyNumber: '1', notes: '' },
      ];

      const backupData = {
        meta: { schema: 1, exportedAt: new Date().toISOString() },
        localStorage: {
          [SAVED_GAMES_KEY]: {
            'undefined-game': {
              teamName: 'Team',
              opponentName: 'Opponent',
              // selectedPlayerIds intentionally missing
              playersOnField: [],
              availablePlayers: backupRoster,
              gameEvents: [],
              drawings: [],
              opponents: [],
            },
          },
          [MASTER_ROSTER_KEY]: backupRoster,
        },
      };

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.success).toBe(true);
    });
  });

  /**
   * Tests for statistics tracking during import
   */
  describe("Import Statistics", () => {
    it("should correctly count imported games in statistics", async () => {
      const backupData = createBackupData({
        games: {
          'game1': createTestAppState({ teamName: 'A', opponentName: 'B' }),
          'game2': createTestAppState({ teamName: 'C', opponentName: 'D' }),
          'game3': createTestAppState({ teamName: 'E', opponentName: 'F' }),
        },
        roster: [{ id: 'p1', name: 'P1', isGoalie: false, jerseyNumber: '1', notes: '' }],
      });

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.statistics.gamesImported).toBe(3);
    });

    it("should correctly count imported players in statistics", async () => {
      const backupData = createBackupData({
        games: {},
        roster: [
          { id: 'p1', name: 'P1', isGoalie: false, jerseyNumber: '1', notes: '' },
          { id: 'p2', name: 'P2', isGoalie: false, jerseyNumber: '2', notes: '' },
          { id: 'p3', name: 'P3', isGoalie: true, jerseyNumber: '3', notes: '' },
        ],
      });

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.statistics.playersImported).toBe(3);
    });

    it("should include mapping report when remapping occurs", async () => {
      const currentRoster: Player[] = [
        { id: 'current-1', name: 'Player One', isGoalie: false, jerseyNumber: '1', notes: '' },
        { id: 'current-2', name: 'Player Two', isGoalie: false, jerseyNumber: '2', notes: '' },
      ];
      mockStore[MASTER_ROSTER_KEY] = currentRoster;

      const backupGames: SavedGamesCollection = {
        'game': createTestAppState({
          teamName: 'Team',
          opponentName: 'Opponent',
          selectedPlayerIds: ['old-1', 'old-2', 'unknown-id'],
          playersOnField: [
            { id: 'old-1', name: 'Player One', isGoalie: false, jerseyNumber: '1', notes: '' },
            { id: 'old-2', name: 'Player Two', isGoalie: false, jerseyNumber: '2', notes: '' },
            { id: 'unknown-id', name: 'Unknown', isGoalie: false, jerseyNumber: '99', notes: '' },
          ],
          availablePlayers: [],
        }),
      };

      const backupData = createBackupData({
        games: backupGames,
        // No roster - triggers remapping
      });

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.success).toBe(true);
      expect(result?.mappingReport).toBeDefined();
      expect(result?.mappingReport?.totalGames).toBe(1);
      expect(result?.mappingReport?.nameMatches).toBeGreaterThan(0);
    });

    it("should NOT include mapping report when backup has roster (no remapping)", async () => {
      const backupData = createBackupData({
        games: {
          'game': createTestAppState({
            teamName: 'Team',
            opponentName: 'Opponent',
            selectedPlayerIds: ['p1'],
            playersOnField: [{ id: 'p1', name: 'Player', isGoalie: false, jerseyNumber: '1', notes: '' }],
            availablePlayers: [],
          }),
        },
        roster: [{ id: 'p1', name: 'Player', isGoalie: false, jerseyNumber: '1', notes: '' }],
      });

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.success).toBe(true);
      expect(result?.mappingReport).toBeUndefined();
    });
  });

  /**
   * Tests for delayReload functionality
   */
  describe("Delayed Reload", () => {
    it("should not trigger reload when delayReload is true", async () => {
      jest.useFakeTimers();

      const backupData = createBackupData({
        games: { 'game': createTestAppState({ teamName: 'A', opponentName: 'B' }) },
        roster: [{ id: 'p1', name: 'P', isGoalie: false, jerseyNumber: '1', notes: '' }],
      });

      const result = await importFullBackup(
        JSON.stringify(backupData),
        undefined,
        undefined,
        true, // confirmed
        true  // delayReload
      );

      expect(result?.success).toBe(true);

      // Advance all timers
      jest.advanceTimersByTime(1000);

      // Reload should NOT have been called
      if (jest.isMockFunction(window.location.reload)) {
        expect(window.location.reload).not.toHaveBeenCalled();
      }

      jest.useRealTimers();
    });

    it("should return result immediately when delayReload is true", async () => {
      const backupData = createBackupData({
        games: { 'game': createTestAppState({ teamName: 'A', opponentName: 'B' }) },
        roster: [{ id: 'p1', name: 'P', isGoalie: false, jerseyNumber: '1', notes: '' }],
      });

      const startTime = Date.now();
      const result = await importFullBackup(
        JSON.stringify(backupData),
        undefined,
        undefined,
        true,
        true
      );
      const endTime = Date.now();

      expect(result).not.toBeNull();
      expect(result?.success).toBe(true);
      // Should complete quickly (no setTimeout delay)
      expect(endTime - startTime).toBeLessThan(1000);
    });
  });

  /**
   * Tests for cross-device backup/restore scenarios
   */
  describe("Cross-Device Backup Scenarios", () => {
    it("should preserve all game selections across device transfer", async () => {
      // Simulate Device A backup with various game configurations
      const backupRoster: Player[] = [
        { id: 'alice-uuid', name: 'Alice', isGoalie: false, jerseyNumber: '10', notes: '' },
        { id: 'bob-uuid', name: 'Bob', isGoalie: false, jerseyNumber: '7', notes: '' },
        { id: 'charlie-uuid', name: 'Charlie', isGoalie: true, jerseyNumber: '1', notes: '' },
        { id: 'diana-uuid', name: 'Diana', isGoalie: false, jerseyNumber: '5', notes: '' },
      ];

      const games: SavedGamesCollection = {
        'game-march-1': createTestAppState({
          teamName: 'Team A',
          opponentName: 'Team X',
          gameDate: '2024-03-01',
          selectedPlayerIds: ['alice-uuid', 'bob-uuid'], // 2 players
          playersOnField: [backupRoster[0], backupRoster[1]],
          availablePlayers: [backupRoster[2], backupRoster[3]],
        }),
        'game-march-8': createTestAppState({
          teamName: 'Team A',
          opponentName: 'Team Y',
          gameDate: '2024-03-08',
          selectedPlayerIds: ['alice-uuid', 'charlie-uuid', 'diana-uuid'], // 3 players
          playersOnField: [backupRoster[0], backupRoster[2], backupRoster[3]],
          availablePlayers: [backupRoster[1]],
        }),
        'game-march-15': createTestAppState({
          teamName: 'Team A',
          opponentName: 'Team Z',
          gameDate: '2024-03-15',
          selectedPlayerIds: backupRoster.map(p => p.id), // All 4 players
          playersOnField: backupRoster,
          availablePlayers: [],
        }),
      };

      const backupData = createBackupData({
        games,
        roster: backupRoster,
        settings: { currentGameId: 'game-march-15' },
      });

      // Act: Import on "Device B" (empty storage)
      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      // Assert
      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;

      // Each game should have EXACTLY the number of players it originally had
      expect(restoredGames['game-march-1'].selectedPlayerIds).toHaveLength(2);
      expect(restoredGames['game-march-8'].selectedPlayerIds).toHaveLength(3);
      expect(restoredGames['game-march-15'].selectedPlayerIds).toHaveLength(4);

      // Verify specific players per game
      expect(restoredGames['game-march-1'].selectedPlayerIds).toEqual(['alice-uuid', 'bob-uuid']);
      expect(restoredGames['game-march-8'].selectedPlayerIds).toEqual(['alice-uuid', 'charlie-uuid', 'diana-uuid']);
    });

    it("should handle assessment data correctly across device transfer", async () => {
      const backupRoster: Player[] = [
        { id: 'player-1', name: 'Star Player', isGoalie: false, jerseyNumber: '10', notes: '' },
      ];

      const games: SavedGamesCollection = {
        'game-with-assessment': createTestAppState({
          teamName: 'Team',
          opponentName: 'Opponent',
          gameDate: '2024-04-01',
          selectedPlayerIds: ['player-1'],
          playersOnField: [backupRoster[0]],
          availablePlayers: [],
          assessments: {
            'player-1': {
              overall: 9,
              sliders: { intensity: 9, courage: 8, duels: 9, technique: 8, creativity: 7, decisions: 8, awareness: 9, teamwork: 10, fair_play: 9, impact: 9 },
              notes: 'Outstanding performance!',
              minutesPlayed: 90,
              createdAt: Date.now(),
              createdBy: 'coach'
            }
          }
        }),
      };

      const backupData = createBackupData({
        games,
        roster: backupRoster,
      });

      const result = await importFullBackup(JSON.stringify(backupData), undefined, undefined, true);

      expect(result?.success).toBe(true);
      const restoredGames = mockStore[SAVED_GAMES_KEY] as SavedGamesCollection;
      const assessment = restoredGames['game-with-assessment'].assessments?.['player-1'];

      expect(assessment).toBeDefined();
      expect(assessment?.overall).toBe(9);
      expect(assessment?.notes).toBe('Outstanding performance!');
    });
  });
});
