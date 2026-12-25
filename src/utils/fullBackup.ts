import { SavedGamesCollection } from "@/types"; // AppState was removed, SavedGamesCollection is still used.
import { Player, Season, Tournament } from "@/types"; // Corrected import path for these types
// Import the constants from the central file - kept for backup format compatibility
import {
  SAVED_GAMES_KEY,
  APP_SETTINGS_KEY,
  SEASONS_LIST_KEY,
  TOURNAMENTS_LIST_KEY,
  MASTER_ROSTER_KEY,
  PLAYER_ADJUSTMENTS_KEY,
  TEAMS_INDEX_KEY,
  TEAM_ROSTERS_KEY,
  PERSONNEL_KEY,
  WARMUP_PLAN_KEY,
  PLAYTIME_PLANS_KEY,
  PLAYTIME_GAME_SUBS_KEY,
  PLAYTIME_PLAN_LINKS_KEY,
  GAME_THEMES_KEY,
  TRAINING_DRILLS_KEY,
  TRAINING_SESSIONS_KEY,
  ACTIVE_TIME_RECORDS_KEY,
  OWN_CONCEPTS_KEY,
} from "@/config/storageKeys";
import { normalizeActiveTimeRecord, type ActiveTimeRecord } from '@/training/activeTime';
import { normalizeOwnConcept, validateOwnConceptForSave, type OwnConcept } from '@/playbook/ownConcepts';
import {
  normalizeDrill,
  normalizeTrainingSession,
  type Drill,
  type TrainingSession,
} from '@/training/types';
import type { PlaytimePlanCollection } from '@/utils/playtimePlanner/types';
import { downloadBlob } from '@/utils/downloadBlob';
import type { GameSubsCollection } from '@/utils/playtimePlanner/gameSubs';
import type { PlanLinksCollection } from '@/utils/playtimePlanner/planLinks';
import { normalizeGameThemes, type GameThemesCollection } from '@/playbook/gameThemeTypes';
import logger from "@/utils/logger";
import i18n from "i18next";
import { getDataStore, getAuthService } from '@/datastore/factory';
import type { ConsentRecord } from '@/interfaces/AuthService';
import { getLatestGameId } from './savedGames';
import { markOffDeviceBackupNow } from './appSettings';
import { DEFAULT_GAME_ID } from '@/config/constants';
import type { DataStore } from '@/interfaces/DataStore';
import type { PlayerAdjustmentsIndex } from './playerAdjustments';
import type { TeamsIndex, TeamRostersIndex } from './teams';
import type { AppSettings } from '@/types/settings';
import type { PersonnelCollection } from '@/types/personnel';
import type { WarmupPlan } from '@/types/warmupPlan';
import { processImportedGames } from './gameImportHelper';
import type { BackupRestoreResult } from '@/components/BackupRestoreResultsModal';
import { retryWithBackoff, countPushFailures } from '@/utils/retry';
import type { PushAllToCloudResult } from '@/datastore/SyncedDataStore';

/**
 * The signed-in account's own record (GDPR Art. 15/20): its email and its
 * consent history (terms/privacy acceptances, marketing grants/withdrawals).
 * Export only - a restore never reads it (import reads `localStorage` alone),
 * so it can never overwrite an account's email or consent trail.
 */
interface BackupAccountRecord {
  email: string | null;
  /** Absent when the history could not be read (offline, read failed). */
  consentRecords?: ConsentRecord[];
}

/**
 * Backup file schema.
 * - 1: everything up to the training planner.
 * - 2: adds the training planner's drills and sessions (TRAINING_DRILLS_KEY,
 *   TRAINING_SESSIONS_KEY). Nothing else changed: a schema 1 file still restores
 *   (it simply has no training data), and an older app refuses a schema 2 file
 *   instead of restoring it without the coach's sessions.
 * - 3: adds the Aktiivinen aika measurements (ACTIVE_TIME_RECORDS_KEY, 086). A
 *   file is written as schema 3 ONLY when it holds measurements: a file without
 *   them stays schema 2, so an older app still restores it; an older app refuses
 *   a file with measurements instead of silently dropping them.
 * - 4: adds the Pelikirja own concepts (OWN_CONCEPTS_KEY, 089). The same rule: a
 *   file is written as schema 4 ONLY when it holds own concepts (else 3 or 2 as
 *   above), so an app that reads up to schema 3 refuses it with the "made by a
 *   newer app" message instead of silently dropping the coach's concepts.
 */
export const BACKUP_SCHEMA_VERSION = 4;
/** The schema of a file without own concepts but with measurements (see above). */
const BACKUP_SCHEMA_WITHOUT_OWN_CONCEPTS = 3;
/** The schema of a file without Aktiivinen aika measurements and own concepts (see above). */
const BACKUP_SCHEMA_WITHOUT_ACTIVE_TIME = 2;
const SUPPORTED_BACKUP_SCHEMAS: readonly number[] = [1, 2, 3, 4];

// Define the structure of the backup file
interface FullBackupData {
  meta: {
    schema: number;
    exportedAt: string;
  };
  account?: BackupAccountRecord;
  localStorage: { // Note: field name kept for backward compatibility with existing backups
    [SAVED_GAMES_KEY]?: SavedGamesCollection | null;
    [APP_SETTINGS_KEY]?: AppSettings | null;
    [SEASONS_LIST_KEY]?: Season[] | null;
    [TOURNAMENTS_LIST_KEY]?: Tournament[] | null;
    [MASTER_ROSTER_KEY]?: Player[] | null;
    [PLAYER_ADJUSTMENTS_KEY]?: PlayerAdjustmentsIndex | null;
    [TEAMS_INDEX_KEY]?: TeamsIndex | null;
    [TEAM_ROSTERS_KEY]?: TeamRostersIndex | null;
    [PERSONNEL_KEY]?: PersonnelCollection | null;
    [WARMUP_PLAN_KEY]?: WarmupPlan | null;
    // Playing-Time Planner local-only stores (plans, per-game planned subs, plan
    // links). Not in the DataStore; without these a restore on a new device would
    // silently lose every plan and the ability to re-apply to linked games.
    [PLAYTIME_PLANS_KEY]?: PlaytimePlanCollection | null;
    [PLAYTIME_GAME_SUBS_KEY]?: GameSubsCollection | null;
    [PLAYTIME_PLAN_LINKS_KEY]?: PlanLinksCollection | null;
    // Playbook game themes (per game, outside the game model like the planner's stores).
    [GAME_THEMES_KEY]?: GameThemesCollection | null;
    // Training planner (schema 2): the coach's own drills - own copies of starter
    // drills included; the starter drills themselves ship with the app - and the
    // sessions with their blocks and attendance.
    [TRAINING_DRILLS_KEY]?: Drill[] | null;
    [TRAINING_SESSIONS_KEY]?: TrainingSession[] | null;
    // Aktiivinen aika measurements (schema 3).
    [ACTIVE_TIME_RECORDS_KEY]?: ActiveTimeRecord[] | null;
    // Pelikirja own concepts (schema 4).
    [OWN_CONCEPTS_KEY]?: OwnConcept[] | null;
  };
}

/**
 * Validation result for backup data structure.
 */
interface BackupValidationResult {
  valid: boolean;
  errors: string[];
  warnings: string[];
}

/**
 * Validate backup data structure before import.
 *
 * Performs pre-flight checks to catch issues before clearing existing data.
 * This prevents data loss from partially invalid backups.
 *
 * Checks:
 * - Arrays are actually arrays (not objects or primitives)
 * - Objects are actually objects (not arrays or primitives)
 * - IDs are unique within each collection
 * - Basic field type validation
 *
 * @param backupData - Parsed backup data to validate
 * @returns Validation result with errors and warnings
 */
function validateBackupData(backupData: FullBackupData): BackupValidationResult {
  const errors: string[] = [];
  const warnings: string[] = [];

  const localStorage = backupData.localStorage;

  // Validate players array
  const players = localStorage[MASTER_ROSTER_KEY];
  if (players !== null && players !== undefined) {
    if (!Array.isArray(players)) {
      errors.push('Players (masterRoster) must be an array');
    } else {
      const playerIds = new Set<string>();
      for (const player of players) {
        if (!player.id) {
          errors.push('Player is missing required "id" field');
        } else if (playerIds.has(player.id)) {
          errors.push(`Duplicate player ID: ${player.id}`);
        } else {
          playerIds.add(player.id);
        }
        if (!player.name || typeof player.name !== 'string') {
          warnings.push(`Player ${player.id || '(no id)'} has invalid or missing name`);
        }
      }
    }
  }

  // Validate seasons array
  const seasons = localStorage[SEASONS_LIST_KEY];
  if (seasons !== null && seasons !== undefined) {
    if (!Array.isArray(seasons)) {
      errors.push('Seasons must be an array');
    } else {
      const seasonIds = new Set<string>();
      for (const season of seasons) {
        if (!season.id) {
          errors.push('Season is missing required "id" field');
        } else if (seasonIds.has(season.id)) {
          errors.push(`Duplicate season ID: ${season.id}`);
        } else {
          seasonIds.add(season.id);
        }
      }
    }
  }

  // Validate tournaments array
  const tournaments = localStorage[TOURNAMENTS_LIST_KEY];
  if (tournaments !== null && tournaments !== undefined) {
    if (!Array.isArray(tournaments)) {
      errors.push('Tournaments must be an array');
    } else {
      const tournamentIds = new Set<string>();
      for (const tournament of tournaments) {
        if (!tournament.id) {
          errors.push('Tournament is missing required "id" field');
        } else if (tournamentIds.has(tournament.id)) {
          errors.push(`Duplicate tournament ID: ${tournament.id}`);
        } else {
          tournamentIds.add(tournament.id);
        }
      }
    }
  }

  // Validate teams object
  const teams = localStorage[TEAMS_INDEX_KEY];
  if (teams !== null && teams !== undefined) {
    if (typeof teams !== 'object' || Array.isArray(teams)) {
      errors.push('Teams must be an object (not array)');
    } else {
      for (const [teamId, team] of Object.entries(teams)) {
        if (!team || typeof team !== 'object') {
          errors.push(`Team ${teamId} is not a valid object`);
        } else if ((team as { id?: string }).id !== teamId) {
          warnings.push(`Team key ${teamId} doesn't match team.id ${(team as { id?: string }).id}`);
        }
      }
    }
  }

  // Validate games object
  const games = localStorage[SAVED_GAMES_KEY];
  if (games !== null && games !== undefined) {
    if (typeof games !== 'object' || Array.isArray(games)) {
      errors.push('Games (savedSoccerGames) must be an object (not array)');
    } else {
      const gameCount = Object.keys(games).length;
      if (gameCount > 1000) {
        warnings.push(`Large backup: ${gameCount} games may take a while to import`);
      }
    }
  }

  // Validate personnel object
  const personnel = localStorage[PERSONNEL_KEY];
  if (personnel !== null && personnel !== undefined) {
    if (typeof personnel !== 'object' || Array.isArray(personnel)) {
      errors.push('Personnel must be an object (not array)');
    }
  }

  // Validate player adjustments object
  const adjustments = localStorage[PLAYER_ADJUSTMENTS_KEY];
  if (adjustments !== null && adjustments !== undefined) {
    if (typeof adjustments !== 'object' || Array.isArray(adjustments)) {
      errors.push('Player adjustments must be an object (not array)');
    }
  }

  // Training planner (schema 2): arrays when present. A single invalid entry is
  // dropped on restore (with a warning), not a reason to refuse the file.
  const drills = localStorage[TRAINING_DRILLS_KEY];
  if (drills !== null && drills !== undefined && !Array.isArray(drills)) {
    errors.push('Drills (trainingDrills) must be an array');
  }
  const sessions = localStorage[TRAINING_SESSIONS_KEY];
  if (sessions !== null && sessions !== undefined && !Array.isArray(sessions)) {
    errors.push('Training sessions (trainingSessions) must be an array');
  }
  const measurements = localStorage[ACTIVE_TIME_RECORDS_KEY];
  if (measurements !== null && measurements !== undefined && !Array.isArray(measurements)) {
    errors.push('Active time records (activeTimeRecords) must be an array');
  }
  const ownConcepts = localStorage[OWN_CONCEPTS_KEY];
  if (ownConcepts !== null && ownConcepts !== undefined && !Array.isArray(ownConcepts)) {
    errors.push('Own concepts (pelikirjaOwnConcepts) must be an array');
  }

  return {
    valid: errors.length === 0,
    errors,
    warnings,
  };
}

/**
 * The account section of an export: the signed-in user's email and consent
 * records. Best-effort - a backup must never fail because of it - and only
 * for the account whose data is being exported.
 */
async function readAccountRecord(userId?: string): Promise<BackupAccountRecord | undefined> {
  try {
    const authService = await getAuthService();
    if (!authService || authService.getMode() !== 'cloud') return undefined;
    const user = await authService.getCurrentUser();
    if (!user || (userId !== undefined && user.id !== userId)) return undefined;

    const record: BackupAccountRecord = { email: user.email ?? null };
    if (typeof navigator === 'undefined' || navigator.onLine !== false) {
      try {
        record.consentRecords = await authService.getConsentRecords();
      } catch (error) {
        logger.warn('[fullBackup] Consent records not included in export', error);
      }
    }
    return record;
  } catch (error) {
    logger.warn('[fullBackup] Account record not included in export', error);
    return undefined;
  }
}

/**
 * Generate backup JSON from DataStore.
 *
 * @param userId - User ID for user-scoped storage. Pass undefined for legacy storage.
 * @param dataStoreOverride - Optional DataStore instance to use instead of the default factory.
 *                            Used by exportCloudDataDownload to fetch directly from Supabase.
 * @returns JSON string of backup data
 */
export const generateFullBackupJson = async (
  userId?: string,
  dataStoreOverride?: DataStore,
  options: { trainingBestEffort?: boolean } = {},
): Promise<string> => {
  const backupData: FullBackupData = {
    meta: {
      // Lowered to 3 or 2 below when there are no own concepts / measurements (schema note above).
      schema: BACKUP_SCHEMA_VERSION,
      exportedAt: new Date().toISOString(),
    },
    localStorage: {},
  };

  try {
    const dataStore = dataStoreOverride ?? await getDataStore(userId);

    // Get all data using DataStore methods
    const [
      games,
      settings,
      seasons,
      tournaments,
      players,
      adjustmentsMap,
      teams,
      teamRosters,
      personnel,
      warmupPlan,
    ] = await Promise.all([
      dataStore.getGames(),
      dataStore.getSettings(),
      dataStore.getSeasons(true), // Include archived
      dataStore.getTournaments(true), // Include archived
      dataStore.getPlayers(),
      dataStore.getAllPlayerAdjustments(),
      dataStore.getTeams(true), // Include archived
      dataStore.getAllTeamRosters(),
      dataStore.getAllPersonnel(),
      dataStore.getWarmupPlan(),
    ]);

    // Convert DataStore formats to backup format (for backward compatibility)
    // Games: already in SavedGamesCollection format
    if (Object.keys(games).length > 0) {
      backupData.localStorage[SAVED_GAMES_KEY] = games;
      logger.log(`Backed up ${Object.keys(games).length} games`);
    } else {
      backupData.localStorage[SAVED_GAMES_KEY] = null;
    }

    // Settings: already in AppSettings format
    backupData.localStorage[APP_SETTINGS_KEY] = settings;
    logger.log('Backed up settings');

    // Seasons: already in array format
    if (seasons.length > 0) {
      backupData.localStorage[SEASONS_LIST_KEY] = seasons;
      logger.log(`Backed up ${seasons.length} seasons`);
    } else {
      backupData.localStorage[SEASONS_LIST_KEY] = null;
    }

    // Tournaments: already in array format
    if (tournaments.length > 0) {
      backupData.localStorage[TOURNAMENTS_LIST_KEY] = tournaments;
      logger.log(`Backed up ${tournaments.length} tournaments`);
    } else {
      backupData.localStorage[TOURNAMENTS_LIST_KEY] = null;
    }

    // Players: already in array format
    if (players.length > 0) {
      backupData.localStorage[MASTER_ROSTER_KEY] = players;
      logger.log(`Backed up ${players.length} players`);
    } else {
      backupData.localStorage[MASTER_ROSTER_KEY] = null;
    }

    // Player adjustments: Convert Map to PlayerAdjustmentsIndex
    if (adjustmentsMap.size > 0) {
      const adjustmentsIndex: PlayerAdjustmentsIndex = {};
      for (const [playerId, adjustments] of adjustmentsMap) {
        adjustmentsIndex[playerId] = adjustments;
      }
      backupData.localStorage[PLAYER_ADJUSTMENTS_KEY] = adjustmentsIndex;
      logger.log(`Backed up adjustments for ${adjustmentsMap.size} players`);
    } else {
      backupData.localStorage[PLAYER_ADJUSTMENTS_KEY] = null;
    }

    // Teams: Convert array to TeamsIndex
    if (teams.length > 0) {
      const teamsIndex: TeamsIndex = {};
      for (const team of teams) {
        teamsIndex[team.id] = team;
      }
      backupData.localStorage[TEAMS_INDEX_KEY] = teamsIndex;
      logger.log(`Backed up ${teams.length} teams`);
    } else {
      backupData.localStorage[TEAMS_INDEX_KEY] = null;
    }

    // Team rosters: already in TeamRostersIndex format
    if (Object.keys(teamRosters).length > 0) {
      backupData.localStorage[TEAM_ROSTERS_KEY] = teamRosters;
      logger.log(`Backed up rosters for ${Object.keys(teamRosters).length} teams`);
    } else {
      backupData.localStorage[TEAM_ROSTERS_KEY] = null;
    }

    // Personnel: Convert array to PersonnelCollection
    if (personnel.length > 0) {
      const personnelCollection: PersonnelCollection = {};
      for (const member of personnel) {
        personnelCollection[member.id] = member;
      }
      backupData.localStorage[PERSONNEL_KEY] = personnelCollection;
      logger.log(`Backed up ${personnel.length} personnel`);
    } else {
      backupData.localStorage[PERSONNEL_KEY] = null;
    }

    // Warmup plan: already in WarmupPlan format
    backupData.localStorage[WARMUP_PLAN_KEY] = warmupPlan;
    if (warmupPlan) {
      logger.log('Backed up warmup plan');
    }

    // Playing-Time Planner stores ride the DataStore since cloud-sync PR 2 -
    // reading through it hits the RIGHT database (per-user when signed in;
    // the old raw read always hit the legacy shared DB) and makes the
    // cloud-download export include them too (they sync now).
    {
      const plans = await dataStore.getPlaytimePlans();
      const planLinks = await dataStore.getPlaytimePlanLinks();
      const gameSubs = await dataStore.getAllPlaytimeGameSubs();
      backupData.localStorage[PLAYTIME_PLANS_KEY] = plans && Object.keys(plans).length > 0 ? plans : null;
      backupData.localStorage[PLAYTIME_GAME_SUBS_KEY] =
        gameSubs && Object.keys(gameSubs).length > 0 ? gameSubs : null;
      backupData.localStorage[PLAYTIME_PLAN_LINKS_KEY] =
        planLinks && Object.keys(planLinks).length > 0 ? planLinks : null;
      if (plans && Object.keys(plans).length > 0) {
        logger.log(`Backed up ${Object.keys(plans).length} playtime plans`);
      }
      const gameThemes = await dataStore.getAllGameThemes();
      backupData.localStorage[GAME_THEMES_KEY] =
        gameThemes && Object.keys(gameThemes).length > 0 ? gameThemes : null;
    }

    // Training planner (schema 2). From the device (local / synced store) a failed
    // read fails the backup like any other entity. The cloud-data download reads the
    // cloud directly, where an account without the training tables cannot list them:
    // there it is best effort (logged) - nothing else in the download depends on it.
    try {
      const [drills, sessions] = await Promise.all([dataStore.getDrills(), dataStore.getTrainingSessions()]);
      backupData.localStorage[TRAINING_DRILLS_KEY] = drills.length > 0 ? drills : null;
      backupData.localStorage[TRAINING_SESSIONS_KEY] = sessions.length > 0 ? sessions : null;
      if (drills.length > 0 || sessions.length > 0) {
        logger.log(`Backed up ${drills.length} drills and ${sessions.length} training sessions`);
      }
      const measurements = await dataStore.getActiveTimeRecords();
      backupData.localStorage[ACTIVE_TIME_RECORDS_KEY] = measurements.length > 0 ? measurements : null;
      // Pelikirja own concepts (schema 4): the same rule as the training data.
      const ownConcepts = await dataStore.getOwnConcepts();
      backupData.localStorage[OWN_CONCEPTS_KEY] = ownConcepts.length > 0 ? ownConcepts : null;
    } catch (error) {
      if (!options.trainingBestEffort) throw error;
      logger.warn('[generateFullBackupJson] Training data not included (cloud read failed)', {
        error: error instanceof Error ? error.message : String(error),
      });
    }

    const account = await readAccountRecord(userId);
    if (account) {
      backupData.account = account;
    }

  } catch (error) {
    logger.error('Error generating backup:', error);
    throw error;
  }

  // Schema 4 only with own concepts, 3 only with measurements: an older app keeps
  // restoring every other file.
  if (!backupData.localStorage[OWN_CONCEPTS_KEY]) {
    backupData.meta.schema = backupData.localStorage[ACTIVE_TIME_RECORDS_KEY]
      ? BACKUP_SCHEMA_WITHOUT_OWN_CONCEPTS
      : BACKUP_SCHEMA_WITHOUT_ACTIVE_TIME;
  }

  return JSON.stringify(backupData, null, 2);
};

/**
 * Export all relevant application data to a downloadable JSON file.
 *
 * @param showToast - Optional toast notification function for user feedback
 * @param userId - User ID for user-scoped storage. Pass undefined for legacy storage.
 * @returns JSON string of backup data
 */
/**
 * How a backup file was delivered to the user.
 * - 'shared': the OS share sheet handled it (Drive/Files/email/etc.)
 * - 'downloaded': fell back to a plain file download (lands in Downloads)
 * - 'cancelled': the user dismissed the share sheet (nothing saved)
 */
type BackupDeliveryResult = 'shared' | 'downloaded' | 'cancelled';

/** Timestamped backup filename, e.g. MatchOpsLocal_Backup_20260626_081530.json */
function makeBackupFilename(): string {
  const now = new Date();
  const ts = `${now.getFullYear()}${(now.getMonth() + 1).toString().padStart(2, "0")}${now.getDate().toString().padStart(2, "0")}_${now.getHours().toString().padStart(2, "0")}${now.getMinutes().toString().padStart(2, "0")}${now.getSeconds().toString().padStart(2, "0")}`;
  return `MatchOpsLocal_Backup_${ts}.json`;
}

/** Trigger a plain browser download of the backup JSON (lands in Downloads). */
function downloadJson(jsonString: string, filename: string): void {
  downloadBlob(new Blob([jsonString], { type: 'application/json' }), filename);
}

/**
 * Deliver a backup file to the user. On devices that support it (mobile / PWA),
 * open the native share sheet so the file can be saved to Drive/Files/email and
 * actually be found later; otherwise fall back to a normal download.
 */
async function shareOrDownloadJson(jsonString: string, filename: string): Promise<BackupDeliveryResult> {
  try {
    if (typeof navigator !== 'undefined' && typeof navigator.canShare === 'function' && typeof File !== 'undefined') {
      // Two compatibility constraints for Web Share:
      //  - MIME type: the allowlist does NOT include application/json, but JSON
      //    is valid plain text, so we declare the file as text/plain.
      //  - Filename: share() validates the extension separately from the MIME
      //    type, and .json is not allowlisted (throws NotAllowedError), so the
      //    shared file uses a .txt name.
      // Contents are unchanged JSON; re-import reads contents, not the extension.
      const shareName = filename.replace(/\.json$/, '.txt');
      const file = new File([jsonString], shareName, { type: 'text/plain' });
      if (navigator.canShare({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: 'MatchOps Backup' });
          return 'shared';
        } catch (err) {
          // User dismissed the share sheet → not delivered; don't also download.
          if (err instanceof Error && err.name === 'AbortError') return 'cancelled';
          // Any other share failure → fall through to the download path.
          logger.warn('[fullBackup] Web Share failed, falling back to download:', err);
        }
      }
    }
  } catch (err) {
    logger.warn('[fullBackup] Web Share unavailable, using download:', err);
  }

  // Download fallback (desktop / unsupported browsers).
  downloadJson(jsonString, filename);
  return 'downloaded';
}

/**
 * Pre-generated backup, kept ready so the share() call can fire SYNCHRONOUSLY
 * from the tap handler. On-device testing proved navigator.share() throws
 * NotAllowedError if ANY async work — even a zero-time microtask (`await` on an
 * already-resolved promise) — runs between the tap and share(). So we cache the
 * finished JSON string (not a promise) ahead of the tap and, in the click
 * handler, build the File and call share() with zero awaits in front of it.
 */
let prewarmedBackup: { userId?: string; startedAt: number; promise: Promise<string>; json?: string } | null = null;
const PREWARM_TTL_MS = 2 * 60 * 1000;

/**
 * Start building a backup ahead of the user's tap. Call this when the backup
 * affordance becomes visible (Settings opens, reminder banner shows). Safe to
 * call repeatedly and on any render — generation is read-only. Once it resolves,
 * the finished string is stored so the tap handler can share it synchronously.
 */
export const prewarmBackup = (userId?: string): void => {
  const entry: { userId?: string; startedAt: number; promise: Promise<string>; json?: string } = {
    userId,
    startedAt: performance.now(),
    promise: generateFullBackupJson(userId),
  };
  entry.promise
    .then((json) => { if (prewarmedBackup === entry) entry.json = json; })
    .catch(() => { /* ignored; export path re-generates and surfaces errors */ });
  prewarmedBackup = entry;
};

/**
 * Attempt to share a freshly prewarmed backup SYNCHRONOUSLY from a click handler.
 * Returns true if a share was launched (so the caller skips the async export
 * path), false if no ready backup / platform can't share files (caller should
 * fall back to exportFullBackup). The navigator.share() call below runs with NO
 * await before it, preserving the tap's transient activation — the whole reason
 * the async path failed with NotAllowedError.
 */
export const trySharePrewarmedBackup = (
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void,
  userId?: string,
  // Called after the off-device backup timestamp is recorded (share delivered or
  // downloaded), so callers like the reminder banner can re-evaluate and hide.
  // NOT called when the user cancels the share sheet (nothing was saved).
  onComplete?: () => void
): boolean => {
  const entry = prewarmedBackup;
  if (!entry || entry.userId !== userId || entry.json === undefined) return false;
  if (performance.now() - entry.startedAt > PREWARM_TTL_MS) return false;
  if (typeof navigator === 'undefined' || typeof navigator.canShare !== 'function' || typeof File === 'undefined') {
    return false;
  }
  const json = entry.json;
  const downloadName = makeBackupFilename();
  // Share with a .txt name: navigator.share() validates the filename EXTENSION
  // against Chrome's allowlist (separately from the MIME type canShare checks),
  // and .json is not on it — sharing it throws NotAllowedError. The content is
  // unchanged JSON; re-import reads contents, not the extension.
  const shareName = downloadName.replace(/\.json$/, '.txt');
  const file = new File([json], shareName, { type: 'text/plain' });
  if (!navigator.canShare({ files: [file] })) return false;

  prewarmedBackup = null; // consume one-shot
  // CRITICAL: no await before this line — keep share() in the gesture's task.
  navigator.share({ files: [file], title: 'MatchOps Backup' })
    .then(async () => {
      // Await the timestamp write before re-evaluating so the banner sees it.
      await markOffDeviceBackupNow(userId).catch(() => { /* timestamp best-effort */ });
      onComplete?.();
    })
    .catch(async (err: unknown) => {
      const name = err instanceof Error ? err.name : 'unknown';
      if (name === 'AbortError') return; // user dismissed the sheet; nothing saved
      // Even a synchronous share failed → save via download so data isn't lost.
      logger.warn('[fullBackup] synchronous Web Share failed, downloading:', err);
      downloadJson(json, downloadName);
      await markOffDeviceBackupNow(userId).catch(() => { /* timestamp best-effort */ });
      if (showToast) showToast(i18n.t("fullBackup.exportDownloaded"), 'success');
      onComplete?.();
    });
  return true;
};

/**
 * Save the backup as a plain file DOWNLOAD (lands in the Downloads folder),
 * skipping the share sheet entirely. For the explicit "Download" affordance —
 * some devices' share sheets have no "save to device" target. Reuses a ready
 * prewarmed backup when present (without consuming it, so Share still works).
 */
export const downloadFullBackup = async (
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void,
  userId?: string
): Promise<string> => {
  logger.log("Starting full backup download...");
  try {
    const prewarm = prewarmedBackup;
    const fresh = prewarm && prewarm.userId === userId && performance.now() - prewarm.startedAt < PREWARM_TTL_MS;
    const jsonString = fresh
      ? (prewarm.json ?? await prewarm.promise)
      : await generateFullBackupJson(userId);
    downloadJson(jsonString, makeBackupFilename());
    await markOffDeviceBackupNow(userId);
    if (showToast) showToast(i18n.t("fullBackup.exportDownloaded"), 'success');
    return jsonString;
  } catch (error) {
    logger.error("Failed to download full backup:", error);
    if (showToast) {
      showToast(i18n.t("fullBackup.exportError"), 'error');
    } else {
      alert(i18n.t("fullBackup.exportError"));
    }
    throw error;
  }
};

export const exportFullBackup = async (
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void,
  userId?: string,
  // 'download' skips the share sheet entirely and saves straight to Downloads
  // (owner decision for the backup REMINDER: a predictable file beats a share
  // sheet you have to route somewhere). Default 'auto' keeps the share-first
  // behavior for the Settings export.
  deliveryMode: 'auto' | 'download' = 'auto'
): Promise<string> => {
  logger.log("Starting full backup export...");
  try {
    // Use a fresh prewarmed backup when available (the async fallback path; the
    // synchronous share happens in trySharePrewarmedBackup). Otherwise generate.
    const prewarm = prewarmedBackup;
    prewarmedBackup = null; // consume (one-shot)
    let jsonString: string;
    if (prewarm && prewarm.userId === userId && performance.now() - prewarm.startedAt < PREWARM_TTL_MS) {
      try {
        jsonString = await prewarm.promise;
      } catch {
        jsonString = await generateFullBackupJson(userId);
      }
    } else {
      jsonString = await generateFullBackupJson(userId);
    }

    const filename = makeBackupFilename();

    let delivery: BackupDeliveryResult;
    if (deliveryMode === 'download') {
      downloadJson(jsonString, filename);
      delivery = 'downloaded';
    } else {
      delivery = await shareOrDownloadJson(jsonString, filename);
    }
    if (delivery === 'cancelled') {
      logger.log('Full backup export cancelled by user (share dismissed)');
    } else {
      // Record this off-device backup so the periodic reminder resets (Layer 2).
      await markOffDeviceBackupNow(userId);
      // When we fall back to a plain download, the share sheet never appeared,
      // so tell the user exactly where the file landed (avoids "where did it go?").
      if (delivery === 'downloaded' && showToast) {
        showToast(i18n.t("fullBackup.exportDownloaded"), 'success');
      }
      logger.log(`Full backup exported successfully as ${filename} (${delivery})`);
    }
    return jsonString;
  } catch (error) {
    logger.error("Failed to export full backup:", error);
    if (showToast) {
      showToast(i18n.t("fullBackup.exportError"), 'error');
    } else {
      alert(i18n.t("fullBackup.exportError"));
    }
    throw error;
  }
};

/**
 * Export cloud data (from Supabase) as a GDPR data portability download.
 *
 * Creates a temporary SupabaseDataStore instance, fetches all user data,
 * and triggers a browser download. Uses the same backup format as local exports
 * so the file can be imported via "Restore from Backup".
 *
 * @param showToast - Toast notification function for user feedback
 */
export const exportCloudDataDownload = async (
  showToast: (message: string, type?: 'success' | 'error' | 'info') => void,
): Promise<void> => {
  logger.log('[exportCloudDataDownload] Starting cloud data download...');

  if (!navigator.onLine) {
    showToast(i18n.t('fullBackup.cloudDownloadOfflineError'), 'error');
    return;
  }

  let cloudStore: DataStore | null = null;
  try {
    const { SupabaseDataStore } = await import('@/datastore/SupabaseDataStore');
    cloudStore = new SupabaseDataStore();
    await cloudStore.initialize();

    const jsonString = await generateFullBackupJson(undefined, cloudStore, { trainingBestEffort: true });

    // Trigger browser download
    const now = new Date();
    const timestamp = `${now.getFullYear()}${(now.getMonth() + 1).toString().padStart(2, '0')}${now.getDate().toString().padStart(2, '0')}_${now.getHours().toString().padStart(2, '0')}${now.getMinutes().toString().padStart(2, '0')}${now.getSeconds().toString().padStart(2, '0')}`;
    const filename = `MatchOps_CloudData_${timestamp}.json`;
    downloadBlob(new Blob([jsonString], { type: 'application/json' }), filename);

    logger.log(`[exportCloudDataDownload] Cloud data exported as ${filename}`);
  } catch (error) {
    logger.error('[exportCloudDataDownload] Failed:', error);
    showToast(i18n.t('fullBackup.cloudDownloadError'), 'error');
  } finally {
    if (cloudStore) {
      try {
        await cloudStore.close();
      } catch (closeError) {
        logger.warn('[exportCloudDataDownload] Close error (non-fatal):', closeError);
      }
    }
  }
};

/**
 * Imports application data from a backup file, restoring all saved games, roster, and settings.
 *
 * @param jsonContent - The JSON string containing the backup data
 * @param onImportSuccess - Optional callback to execute after successful import (e.g., refresh app state)
 * @param showToast - Optional toast notification function for user feedback
 * @param confirmed - When true, bypasses the confirmation prompt for React component usage.
 *                    React components should show ConfirmationModal first, then pass confirmed=true.
 *                    The window.confirm fallback (lines 156-161) is intentional for CLI/utility-only usage
 *                    and maintains backward compatibility with direct function calls outside React context.
 * @param delayReload - When true, skips automatic reload/refresh. Caller is responsible for triggering reload.
 *                      Used when showing results modal before reload.
 * @param userId - User ID for user-scoped storage. Pass undefined for legacy storage.
 * @param options.beforeWrite - Runs once the file has passed every check and the
 *                    restore is about to change data, and only then (r32): a file
 *                    rejected up front must not leave a "before restore" point behind.
 *                    Its failure is logged and does not stop the restore.
 *
 * @returns Promise<BackupRestoreResult | null> - Result object with statistics, or null if cancelled/failed
 *
 * @example
 * // From React component (preferred)
 * const handleConfirm = async () => {
 *   await importFullBackup(jsonContent, onSuccess, showToast, true, false, userId); // with userId
 * };
 *
 * @example
 * // Direct usage (CLI/utility scripts) - uses window.confirm fallback
 * await importFullBackup(jsonContent); // confirmed=undefined, triggers window.confirm
 *
 * @example
 * // With delayed reload (for results modal)
 * const result = await importFullBackup(jsonContent, undefined, showToast, true, true, userId);
 * // Show results modal, then manually trigger reload when user closes modal
 */
// CR-H6: a restore clears ALL data then rewrites it. Two concurrent restores
// (e.g. a double-tapped confirm, or two triggers) could interleave clear+write and
// corrupt/lose data. This module-level guard rejects a concurrent restore.
let restoreInProgress = false;

/**
 * CR-H6b-2: write a previously-captured snapshot's entities back to the DataStore.
 *
 * Used ONLY to recover the user's original data after a restore's write phase fails
 * (the restore already cleared existing data, so a partial/failed write would
 * otherwise be total loss). This deliberately does NOT clear first — it only ADDS
 * data back via idempotent upserts (and a full games replace), so recovery can never
 * remove more than the failed restore already did. A failed restore may leave a few
 * orphan entities behind; that is not data loss and is far preferable to risking a
 * second destructive clear. Kept separate from the forward write path so it stays
 * dead-simple and cannot regress normal restores.
 */
async function restoreSnapshotEntities(
  dataStore: DataStore,
  ls: FullBackupData['localStorage'],
): Promise<void> {
  const players = ls[MASTER_ROSTER_KEY];
  if (Array.isArray(players)) {
    for (const player of players) await dataStore.upsertPlayer(player);
  }

  const seasons = ls[SEASONS_LIST_KEY];
  if (Array.isArray(seasons)) {
    for (const season of seasons) await dataStore.upsertSeason(season);
  }

  const tournaments = ls[TOURNAMENTS_LIST_KEY];
  if (Array.isArray(tournaments)) {
    for (const tournament of tournaments) await dataStore.upsertTournament(tournament);
  }

  const teams = ls[TEAMS_INDEX_KEY];
  if (teams && typeof teams === 'object') {
    for (const teamId of Object.keys(teams)) await dataStore.upsertTeam(teams[teamId]);
  }

  const teamRosters = ls[TEAM_ROSTERS_KEY];
  if (teamRosters && typeof teamRosters === 'object') {
    for (const teamId of Object.keys(teamRosters)) await dataStore.setTeamRoster(teamId, teamRosters[teamId]);
  }

  const personnel = ls[PERSONNEL_KEY];
  if (personnel && typeof personnel === 'object') {
    for (const personnelId of Object.keys(personnel)) await dataStore.upsertPersonnelMember(personnel[personnelId]);
  }

  // Full replace — cleanly removes any games the failed restore wrote.
  const games = ls[SAVED_GAMES_KEY];
  if (games && typeof games === 'object') {
    await dataStore.saveAllGames(games);
  }

  const adjustments = ls[PLAYER_ADJUSTMENTS_KEY];
  if (adjustments && typeof adjustments === 'object') {
    for (const playerId of Object.keys(adjustments)) {
      const playerAdjustments = adjustments[playerId];
      if (Array.isArray(playerAdjustments)) {
        for (const adjustment of playerAdjustments) await dataStore.upsertPlayerAdjustment(adjustment);
      }
    }
  }

  const settings = ls[APP_SETTINGS_KEY];
  if (settings) await dataStore.saveSettings(settings);

  const warmupPlan = ls[WARMUP_PLAN_KEY];
  if (warmupPlan) await dataStore.saveWarmupPlan(warmupPlan);

  await restorePlannerStores(ls, dataStore);
}

/**
 * Restore the Playing-Time Planner stores (and the Playbook game themes, kept
 * outside the game model the same way, and the training planner) through the DataStore, so the write
 * lands in the SAME database as everything else being restored (per-user when
 * signed in - the old raw storage write always hit the legacy shared DB).
 * The backends validate entries on read, so a malformed entry in an old
 * backup degrades to that entry being dropped.
 * Returns how many training drills and sessions were written (the restore summary).
 */
async function restorePlannerStores(
  ls: FullBackupData['localStorage'],
  dataStore: DataStore
): Promise<TrainingRestoreCounts> {
  const plans = ls[PLAYTIME_PLANS_KEY];
  if (plans && typeof plans === 'object') {
    // savePlaytimePlan in the LOCAL backend re-stamps updatedAt - correct here:
    // a restore IS this device's newest statement of the plan's content.
    let restored = 0;
    for (const plan of Object.values(plans)) {
      if (await dataStore.savePlaytimePlan(plan)) restored++;
    }
    logger.log(`Restored ${restored}/${Object.keys(plans).length} playtime plans`);
  }
  const gameSubs = ls[PLAYTIME_GAME_SUBS_KEY];
  if (gameSubs && typeof gameSubs === 'object') {
    for (const [gameId, subs] of Object.entries(gameSubs)) {
      if (Array.isArray(subs) && subs.length > 0) await dataStore.setPlaytimeGameSubs(gameId, subs);
    }
  }
  const planLinks = ls[PLAYTIME_PLAN_LINKS_KEY];
  if (planLinks && typeof planLinks === 'object') {
    for (const [gameId, link] of Object.entries(planLinks)) {
      await dataStore.setPlaytimePlanLink(gameId, link);
    }
  }
  const gameThemes = ls[GAME_THEMES_KEY];
  if (gameThemes && typeof gameThemes === 'object') {
    for (const [gameId, themes] of Object.entries(gameThemes)) {
      const clean = Array.isArray(themes) ? normalizeGameThemes(themes) : [];
      if (clean.length > 0) await dataStore.setGameThemes(gameId, clean);
    }
  }
  return restoreTraining(ls, dataStore);
}

/** What restoreTraining wrote: own drills and training sessions (dropped entries not counted). */
interface TrainingRestoreCounts {
  drills: number;
  sessions: number;
  /** Aktiivinen aika measurements (schema 3). */
  activeTimeRecords: number;
  /** Pelikirja own concepts (schema 4). */
  ownConcepts: number;
  /** Own concepts in the file that were not valid concepts (skipped). */
  ownConceptsSkipped: number;
}

/**
 * Restore the training planner (schema 2; a schema 1 file has none). Each entry is
 * cleaned the way the stores clean what they read; one that cannot be (no id, name,
 * team or date) is dropped and counted, never failing the whole restore. Starter
 * drills ship with the app and are never stored, so a stray one is skipped too.
 * The save re-stamps updatedAt - a restore is this device's newest statement.
 */
async function restoreTraining(
  ls: FullBackupData['localStorage'],
  dataStore: DataStore,
): Promise<TrainingRestoreCounts> {
  let dropped = 0;
  const counts: TrainingRestoreCounts = { drills: 0, sessions: 0, activeTimeRecords: 0, ownConcepts: 0, ownConceptsSkipped: 0 };
  const drills = ls[TRAINING_DRILLS_KEY];
  if (Array.isArray(drills)) {
    for (const raw of drills) {
      const drill = normalizeDrill(raw);
      if (!drill || drill.source === 'starter') {
        dropped++;
        continue;
      }
      await dataStore.saveDrill(drill);
      counts.drills++;
    }
  }
  const sessions = ls[TRAINING_SESSIONS_KEY];
  if (Array.isArray(sessions)) {
    for (const raw of sessions) {
      const session = normalizeTrainingSession(raw);
      if (!session) {
        dropped++;
        continue;
      }
      await dataStore.saveTrainingSession(session);
      counts.sessions++;
    }
  }
  const measurements = ls[ACTIVE_TIME_RECORDS_KEY];
  if (Array.isArray(measurements)) {
    for (const raw of measurements) {
      const record = normalizeActiveTimeRecord(raw);
      if (!record) {
        dropped++;
        continue;
      }
      await dataStore.saveActiveTimeRecord(record);
      counts.activeTimeRecords++;
    }
  }
  // Pelikirja own concepts (schema 4): each one validated (validateConcept); an
  // invalid one is skipped and counted, never failing the restore.
  const ownConcepts = ls[OWN_CONCEPTS_KEY];
  if (Array.isArray(ownConcepts)) {
    for (const raw of ownConcepts) {
      const record = normalizeOwnConcept(raw);
      // The store's save check is stricter than the shape check (step titles, size):
      // run it here so a record it would refuse is skipped, not a failed restore
      // after the games and drills are already written (final review 2026-12-25).
      if (!record || !passesOwnConceptSaveCheck(record)) {
        counts.ownConceptsSkipped++;
        continue;
      }
      await dataStore.saveOwnConcept(record);
      counts.ownConcepts++;
    }
  }
  if (dropped > 0) logger.warn(`[Restore] Skipped ${dropped} invalid training entries`);
  if (counts.ownConceptsSkipped > 0) logger.warn(`[Restore] Skipped ${counts.ownConceptsSkipped} invalid own concepts`);
  return counts;
}

function passesOwnConceptSaveCheck(record: OwnConcept): boolean {
  try {
    validateOwnConceptForSave(record);
    return true;
  } catch {
    return false;
  }
}

/**
 * A backup file this app cannot read (r30): the coach sees a plain message
 * (`userMessageKey`), the technical reason (`message`) goes to the log only.
 * Always thrown before anything is changed.
 */
class BackupFileError extends Error {
  constructor(
    message: string,
    readonly userMessageKey: 'fullBackup.invalidFile' | 'fullBackup.newerBackup' = 'fullBackup.invalidFile',
  ) {
    super(message);
    this.name = 'BackupFileError';
  }
}

export const importFullBackup = async (
  jsonContent: string,
  onImportSuccess?: () => void,
  showToast?: (message: string, type?: 'success' | 'error' | 'info') => void,
  confirmed?: boolean,
  delayReload?: boolean,
  userId?: string,
  options?: { beforeWrite?: () => Promise<void> },
): Promise<BackupRestoreResult | null> => {
  logger.log("Starting full backup import...");

  // CR-H6: reject a concurrent restore — never interleave two clear+write cycles.
  if (restoreInProgress) {
    logger.warn("[importFullBackup] A restore is already in progress — ignoring concurrent call.");
    if (showToast) {
      showToast(i18n.t("fullBackup.restoreInProgress", "A restore is already in progress."), 'info');
    }
    return null;
  }
  restoreInProgress = true;

  let mappingReportData: BackupRestoreResult['mappingReport'] | undefined;
  // Set when the rollback path has already shown a precise message, so the outer
  // catch doesn't double-toast with the generic restore error.
  let errorAlreadyReported = false;

  // Initialize statistics
  const statistics: BackupRestoreResult['statistics'] = {
    gamesImported: 0,
    playersImported: 0,
    teamsImported: 0,
    seasonsImported: 0,
    tournamentsImported: 0,
    personnelImported: 0,
    drillsImported: 0,
    trainingSessionsImported: 0,
    activeTimeRecordsImported: 0,
    ownConceptsImported: 0,
  };
  const warnings: string[] = [];

  try {
    let backupData: FullBackupData;
    try {
      backupData = JSON.parse(jsonContent);
    } catch (parseError) {
      throw new BackupFileError(`Invalid format: not JSON (${parseError instanceof Error ? parseError.message : String(parseError)})`);
    }

    // --- Basic Validation ---
    if (typeof backupData !== "object" || backupData === null) {
      throw new BackupFileError(
        "Invalid format: Backup file is not a valid JSON object.",
      );
    }
    if (!backupData.meta || typeof backupData.meta !== "object") {
      throw new BackupFileError("Invalid format: Missing 'meta' information.");
    }
    if (!SUPPORTED_BACKUP_SCHEMAS.includes(backupData.meta.schema)) {
      // A newer file (made by a newer app) may hold data this version would drop.
      const schema: unknown = backupData.meta.schema;
      const newer = typeof schema === 'number' && schema > Math.max(...SUPPORTED_BACKUP_SCHEMAS);
      throw new BackupFileError(
        `Unsupported schema version: ${String(schema)}. This tool supports schema versions ${SUPPORTED_BACKUP_SCHEMAS.join(', ')}.`,
        newer ? 'fullBackup.newerBackup' : 'fullBackup.invalidFile',
      );
    }
    if (
      !backupData.localStorage ||
      typeof backupData.localStorage !== "object"
    ) {
      throw new BackupFileError("Invalid format: Missing 'localStorage' data object.");
    }

    // --- Pre-flight Data Validation (BEFORE clearing existing data) ---
    // This prevents data loss from partially invalid backups.
    // We validate the structure and catch errors BEFORE clearing anything.
    const validationResult = validateBackupData(backupData);
    if (!validationResult.valid) {
      const errorSummary = validationResult.errors.slice(0, 5).join('; ');
      const moreErrors = validationResult.errors.length > 5
        ? ` (+${validationResult.errors.length - 5} more errors)`
        : '';
      logger.error('[Import] Backup validation failed:', validationResult.errors);
      throw new BackupFileError(
        `Backup validation failed: ${errorSummary}${moreErrors}. ` +
        `Your existing data has NOT been modified.`
      );
    }
    // Add validation warnings to the warnings array
    if (validationResult.warnings.length > 0) {
      warnings.push(...validationResult.warnings);
      logger.warn('[Import] Backup validation warnings:', validationResult.warnings);
    }

    // --- Confirmation ---
    if (!confirmed) {
      if (!window.confirm(i18n.t("fullBackup.confirmRestore"))) {
        logger.log("User cancelled the import process.");
        return null; // User cancelled
      }
    }

    logger.log("User confirmed import. Proceeding to overwrite data...");

    if (options?.beforeWrite) {
      try {
        await options.beforeWrite();
      } catch (error) {
        logger.warn('[importFullBackup] beforeWrite failed (non-fatal):', error);
      }
    }

    // Get the DataStore for the user
    const dataStore = await getDataStore(userId);

    // --- Get current roster BEFORE clearing (needed for legacy imports without roster) ---
    let currentRosterBeforeClear: Player[] = [];
    try {
      currentRosterBeforeClear = await dataStore.getPlayers();
    } catch (error) {
      logger.warn('Could not get current roster before clear:', error);
    }

    // --- CR-H6b-2: snapshot ALL current data BEFORE clearing, so a failed write
    // can be rolled back instead of leaving the user with wiped data. Best-effort:
    // if the snapshot can't be captured, we proceed without rollback (prior behavior)
    // rather than blocking a restore the user explicitly requested. ---
    let preRestoreSnapshot: FullBackupData | null = null;
    try {
      preRestoreSnapshot = JSON.parse(await generateFullBackupJson(userId, dataStore)) as FullBackupData;
    } catch (error) {
      logger.warn('[importFullBackup] Could not capture pre-restore snapshot — rollback unavailable:', error);
    }

    // --- Clear all existing app data for a clean restore ---
    // Use aggressive retry to handle persistent AbortError from Supabase auth locks.
    // Android Chrome is particularly prone to this issue on repeated imports.
    // 5 retries with 1000ms initial = up to ~31s total wait (1+2+4+8+16s)
    //
    // Local mode: clearAllUserData() clears the device; a failure is logged and the
    // import proceeds. Cloud mode (review 3.16): the cloud is cleared FIRST, and if that cannot be done
    // the restore stops with nothing changed on the device. Before, the device was
    // emptied anyway, the restore carried on, and the old cloud data stayed behind to
    // come back on other devices or after "Re-sync from Cloud".
    const isCloudSynced = 'pushAllToCloud' in dataStore && typeof dataStore.pushAllToCloud === 'function';
    if (isCloudSynced) {
      // Across ALL attempts: one attempt may have cleared the cloud (a lost reply) even
      // if the last one failed offline before sending anything.
      let cloudMayBeCleared = false;
      try {
        await retryWithBackoff(
          async () => {
            try {
              await (dataStore as unknown as { clearAllUserData(o: { requireCloud: boolean }): Promise<void> })
                .clearAllUserData({ requireCloud: true });
            } catch (attemptError) {
              const cleared = (attemptError as { cloudCleared?: string }).cloudCleared;
              if (cleared === 'maybe' || cleared === 'yes') cloudMayBeCleared = true;
              throw attemptError;
            }
          },
          { operationName: 'clearAllUserData(requireCloud)', maxRetries: 5, initialDelayMs: 1000 }
        );
        logger.log("Cleared existing app data (cloud first) for clean restore");
      } catch (error) {
        logger.warn('[importFullBackup] Restore stopped while clearing', { cloudMayBeCleared, error });
        // Never say "nothing was changed" unless that is certain.
        const message = cloudMayBeCleared
          ? i18n.t('fullBackup.restoreInterruptedRepeat',
            'The restore did not finish. Repeat it with a good connection - your backup file has everything.')
          : i18n.t('fullBackup.cloudUnreachableNothingChanged',
            'Could not reach the cloud, so nothing was changed. Try again with a better connection.');
        if (showToast) showToast(message, 'error');
        else alert(message);
        errorAlreadyReported = true;
        throw error;
      }
    } else {
      try {
        await retryWithBackoff(
          () => dataStore.clearAllUserData(),
          { operationName: 'clearAllUserData', maxRetries: 5, initialDelayMs: 1000 }
        );
        logger.log("Cleared existing app data for clean restore");
      } catch (error) {
        // Local data is always cleared by SyncedDataStore, even if cloud clear fails.
        // Continue with import — cloud data will be overwritten during subsequent sync.
        logger.warn('clearAllUserData had issues (local cleared, cloud may have failed):', error);
        logger.log("Proceeding with restore despite cloud clear failure — data will sync after import");
      }
    }

    // Normalize legacy keys (best-effort). Some old exports might use different names.
    // ORDER MATTERS (CR-M7): this MUST run before the player-mapping step below,
    // which reads backupData.localStorage[SAVED_GAMES_KEY]. A legacy backup stores
    // games under 'savedGames'; without normalizing first, SAVED_GAMES_KEY is empty
    // at mapping time, so the remap is skipped and a legacy import keeps stale
    // player IDs that don't match the restored roster.
    try {
      // Legacy: 'savedGames' -> SAVED_GAMES_KEY
      const anyLocal = backupData.localStorage as Record<string, unknown>;
      if (!anyLocal[SAVED_GAMES_KEY] && anyLocal['savedGames']) {
        anyLocal[SAVED_GAMES_KEY] = anyLocal['savedGames'] as unknown;
        logger.log('Normalized legacy key: savedGames -> savedSoccerGames');
      }
    } catch (e) {
      logger.warn('Legacy key normalization failed (non-fatal)', e);
    }

    // --- Process games to ensure proper player mapping ---
    let processedSavedGames = backupData.localStorage[SAVED_GAMES_KEY];

    if (processedSavedGames && typeof processedSavedGames === 'object') {
      try {
        // Check if backup contains its own roster
        // If yes, games and roster are already consistent - skip remapping
        const backupRoster = backupData.localStorage[MASTER_ROSTER_KEY];

        if (backupRoster && Array.isArray(backupRoster) && backupRoster.length > 0) {
          // Full backup with matching roster - no remapping needed
          // Games already have correct player IDs that match the backup's roster
          logger.log('Backup contains matching roster - skipping player remapping');
        } else {
          // Legacy/partial import without roster - remap using roster we saved before clearing
          // Process imported games to ensure proper player integration
          if (currentRosterBeforeClear.length > 0) {
            const { processedGames, mappingReport } = processImportedGames(
              processedSavedGames as SavedGamesCollection,
              currentRosterBeforeClear
            );

            processedSavedGames = processedGames;

            logger.log('Game import processing completed:', mappingReport);

            // Store mapping report for result modal
            mappingReportData = mappingReport;

            // Note: We'll show detailed results in the modal instead of toast
          }
        }
      } catch (error) {
        logger.error('Error processing imported games for player mapping:', error);
        // Continue with import even if processing fails
      }
    }

    // --- Restore data using DataStore methods ---
    try {
      // Restore players first (games may reference them)
      const playersToRestore = backupData.localStorage[MASTER_ROSTER_KEY];
      if (playersToRestore && Array.isArray(playersToRestore)) {
        for (const player of playersToRestore) {
          await dataStore.upsertPlayer(player);
        }
        statistics.playersImported = playersToRestore.length;
        logger.log(`Restored ${playersToRestore.length} players`);
      }

      // Restore seasons (games may reference them)
      const seasonsToRestore = backupData.localStorage[SEASONS_LIST_KEY];
      if (seasonsToRestore && Array.isArray(seasonsToRestore)) {
        for (const season of seasonsToRestore) {
          await dataStore.upsertSeason(season);
        }
        statistics.seasonsImported = seasonsToRestore.length;
        logger.log(`Restored ${seasonsToRestore.length} seasons`);
      }

      // Restore tournaments (games may reference them)
      const tournamentsToRestore = backupData.localStorage[TOURNAMENTS_LIST_KEY];
      if (tournamentsToRestore && Array.isArray(tournamentsToRestore)) {
        for (const tournament of tournamentsToRestore) {
          await dataStore.upsertTournament(tournament);
        }
        statistics.tournamentsImported = tournamentsToRestore.length;
        logger.log(`Restored ${tournamentsToRestore.length} tournaments`);
      }

      // Restore teams (games may reference them)
      const teamsToRestore = backupData.localStorage[TEAMS_INDEX_KEY];
      if (teamsToRestore && typeof teamsToRestore === 'object') {
        const teamIds = Object.keys(teamsToRestore);
        for (const teamId of teamIds) {
          await dataStore.upsertTeam(teamsToRestore[teamId]);
        }
        statistics.teamsImported = teamIds.length;
        logger.log(`Restored ${teamIds.length} teams`);
      }

      // Restore team rosters
      const teamRostersToRestore = backupData.localStorage[TEAM_ROSTERS_KEY];
      if (teamRostersToRestore && typeof teamRostersToRestore === 'object') {
        const rosterTeamIds = Object.keys(teamRostersToRestore);
        for (const teamId of rosterTeamIds) {
          await dataStore.setTeamRoster(teamId, teamRostersToRestore[teamId]);
        }
        logger.log(`Restored rosters for ${rosterTeamIds.length} teams`);
      }

      // Restore personnel (games may reference them)
      const personnelToRestore = backupData.localStorage[PERSONNEL_KEY];
      if (personnelToRestore && typeof personnelToRestore === 'object') {
        const personnelIds = Object.keys(personnelToRestore);
        for (const personnelId of personnelIds) {
          await dataStore.upsertPersonnelMember(personnelToRestore[personnelId]);
        }
        statistics.personnelImported = personnelIds.length;
        logger.log(`Restored ${personnelIds.length} personnel`);
      }

      // Restore games (use processed games if available)
      const gamesToRestore = processedSavedGames ?? backupData.localStorage[SAVED_GAMES_KEY];
      if (gamesToRestore && typeof gamesToRestore === 'object') {
        await dataStore.saveAllGames(gamesToRestore as SavedGamesCollection);
        statistics.gamesImported = Object.keys(gamesToRestore).length;
        logger.log(`Restored ${Object.keys(gamesToRestore).length} games`);
      }

      // Restore player adjustments
      const adjustmentsToRestore = backupData.localStorage[PLAYER_ADJUSTMENTS_KEY];
      if (adjustmentsToRestore && typeof adjustmentsToRestore === 'object') {
        const playerIds = Object.keys(adjustmentsToRestore);
        for (const playerId of playerIds) {
          const adjustments = adjustmentsToRestore[playerId];
          if (Array.isArray(adjustments)) {
            for (const adjustment of adjustments) {
              await dataStore.upsertPlayerAdjustment(adjustment);
            }
          }
        }
        logger.log(`Restored adjustments for ${playerIds.length} players`);
      }

      // Restore settings
      const settingsToRestore = backupData.localStorage[APP_SETTINGS_KEY];
      if (settingsToRestore) {
        await dataStore.saveSettings(settingsToRestore);
        logger.log('Restored settings');
      }

      // Restore warmup plan
      const warmupPlanToRestore = backupData.localStorage[WARMUP_PLAN_KEY];
      if (warmupPlanToRestore) {
        await dataStore.saveWarmupPlan(warmupPlanToRestore);
        logger.log('Restored warmup plan');
      }

      // Restore Playing-Time Planner stores (plans, subs, links), Playbook themes
      // and the training planner (drills, sessions).
      const training = await restorePlannerStores(backupData.localStorage, dataStore);
      statistics.drillsImported = training.drills;
      statistics.trainingSessionsImported = training.sessions;
      statistics.activeTimeRecordsImported = training.activeTimeRecords;
      statistics.ownConceptsImported = training.ownConcepts;
      if (training.ownConceptsSkipped > 0) {
        warnings.push(i18n.t('fullBackup.ownConceptsSkipped', {
          count: training.ownConceptsSkipped,
          defaultValue_one: '{{count}} own concept was not valid and was skipped',
          defaultValue_other: '{{count}} own concepts were not valid and were skipped',
        }));
      }

    } catch (innerError) {
      logger.error('Error restoring data:', innerError);

      // CR-H6b-2: the clear already wiped existing data, so a failed/partial write
      // leaves the user with corrupted data. Recover their original data from the
      // pre-restore snapshot. The recovery only ADDS data back (no second clear).
      if (preRestoreSnapshot) {
        logger.error('[importFullBackup] Restore write failed — recovering original data from pre-restore snapshot');
        let recovered = false;
        try {
          await retryWithBackoff(
            () => restoreSnapshotEntities(dataStore, preRestoreSnapshot!.localStorage),
            { operationName: 'rollbackRestore', maxRetries: 3, initialDelayMs: 500 }
          );
          recovered = true;
          logger.log('[importFullBackup] Original data recovered after failed restore');
        } catch (rollbackError) {
          logger.error('[importFullBackup] CRITICAL: recovery of original data did not complete', rollbackError);
        }
        const message = recovered
          ? i18n.t('fullBackup.restoreFailedDataRecovered', 'Restore failed, but your original data was recovered.')
          : i18n.t('fullBackup.restoreFailedRecoveryFailed', 'Restore failed and automatic recovery did not complete. Please re-import your backup file.');
        if (showToast) {
          showToast(message, 'error');
        } else {
          alert(message);
        }
        errorAlreadyReported = true;
        throw new Error(recovered
          ? 'Failed to restore backup; original data recovered.'
          : 'Failed to restore backup; recovery incomplete.');
      }

      if (showToast) {
        showToast(i18n.t("fullBackup.restoreKeyError", { key: 'data' }), 'error');
      } else {
        alert(i18n.t("fullBackup.restoreKeyError", { key: 'data' }));
      }
      errorAlreadyReported = true;
      throw new Error('Failed to restore data. Aborting import.');
    }

    // --- Ensure currentGameId points to a real game after restore ---
    try {
      const savedGames = await dataStore.getGames();
      if (savedGames && Object.keys(savedGames).length > 0) {
        const latestId = getLatestGameId(savedGames);
        if (latestId) {
          const currentSettings = await dataStore.getSettings();
          const currentId = currentSettings?.currentGameId ?? null;
          const isStale = !currentId || currentId === DEFAULT_GAME_ID || !(currentId in savedGames);
          if (isStale) {
            await dataStore.updateSettings({ currentGameId: latestId });
            logger.log('[Import] Set currentGameId to latest imported game', { latestId });
          }
        }
      }
    } catch (e) {
      // This can happen if IndexedDB rejects writes (quota exceeded, storage corruption, or browser policies).
      // Import is still considered successful, but we surface a warning so the user can manually pick a game.
      logger.warn('[Import] Unable to set currentGameId post-restore (non-fatal)', e);
      warnings.push(i18n.t("fullBackup.currentGameWarning", {
        defaultValue: "Could not update the current game selection automatically. Please select a game manually.",
      }));
    }

    // --- Final Step: Create result object and trigger app refresh ---
    logger.log("Data restored successfully. Creating result report...");

    const result: BackupRestoreResult = {
      success: true,
      statistics,
      mappingReport: mappingReportData,
      warnings,
    };

    // For cloud mode: Use direct bulk push instead of sync queue for reliability
    // The sync queue approach fails due to Supabase auth lock AbortErrors
    // This runs regardless of delayReload - user expects data in cloud
    let cloudPushSucceeded = false;
    if ('pushAllToCloud' in dataStore && typeof dataStore.pushAllToCloud === 'function') {
      logger.log('[importFullBackup] Using direct bulk push to cloud...');
      try {
        // Runtime-verified method call (checked above with typeof guard)
        const pushSummary = await dataStore.pushAllToCloud() as PushAllToCloudResult;
        logger.log('[importFullBackup] Bulk push complete:', pushSummary);

        // Report any failures to user (items that failed after all retries)
        if (pushSummary.failures) {
          const totalFailures = countPushFailures(pushSummary.failures);
          if (totalFailures > 0) {
            // Build detailed breakdown of failures by entity type
            const failureDetails: string[] = [];
            const f = pushSummary.failures;
            if (f.players.length > 0) failureDetails.push(`${f.players.length} players`);
            if (f.teams.length > 0) failureDetails.push(`${f.teams.length} teams`);
            if (f.seasons.length > 0) failureDetails.push(`${f.seasons.length} seasons`);
            if (f.tournaments.length > 0) failureDetails.push(`${f.tournaments.length} tournaments`);
            if (f.personnel.length > 0) failureDetails.push(`${f.personnel.length} personnel`);
            if (f.games.length > 0) failureDetails.push(`${f.games.length} games`);
            if (f.rosters.length > 0) failureDetails.push(`${f.rosters.length} rosters`);
            if (f.adjustments.length > 0) failureDetails.push(`${f.adjustments.length} adjustments`);
            if (f.settings) failureDetails.push('settings');
            if (f.warmupPlan) failureDetails.push('warmup plan');
            if ((f.playtimePlans?.length ?? 0) > 0) failureDetails.push(`${f.playtimePlans!.length} playtime plans`);
            if ((f.playtimePlanLinks?.length ?? 0) > 0) failureDetails.push(`${f.playtimePlanLinks!.length} plan links`);
            if ((f.playtimeGameSubs?.length ?? 0) > 0) failureDetails.push(`${f.playtimeGameSubs!.length} planned subs`);
            if ((f.drills?.length ?? 0) > 0) failureDetails.push(`${f.drills!.length} drills`);
            if ((f.trainingSessions?.length ?? 0) > 0) failureDetails.push(`${f.trainingSessions!.length} training sessions`);
            if ((f.activeTimeRecords?.length ?? 0) > 0) failureDetails.push(`${f.activeTimeRecords!.length} active time records`);

            const detailStr = failureDetails.length > 0
              ? ` (${failureDetails.join(', ')})`
              : '';
            // They are queued for normal sync (pushAllToCloud, review 3.16): say so.
            warnings.push(i18n.t('fullBackup.cloudPushQueued', {
              count: totalFailures,
              defaultValue: '{{count}} items could not be sent to the cloud yet. They will be sent automatically when the connection allows.',
            }));
            logger.warn(`[importFullBackup] ${totalFailures} items queued for retry${detailStr}`);

            // Log detailed failure IDs for debugging (visible in browser console)
            logger.warn('[importFullBackup] Failed item IDs:', {
              players: f.players,
              teams: f.teams,
              seasons: f.seasons,
              tournaments: f.tournaments,
              personnel: f.personnel,
              games: f.games,
              rosters: f.rosters,
              adjustments: f.adjustments,
              settings: f.settings,
              warmupPlan: f.warmupPlan,
            });
          } else {
            // No failures - mark cloud push as successful
            cloudPushSucceeded = true;
          }
        } else {
          // No failures object means full success
          cloudPushSucceeded = true;
        }
      } catch (error) {
        const errorMsg = error instanceof Error ? error.message : String(error);
        logger.error('[importFullBackup] Bulk push failed after retries:', errorMsg);
        warnings.push(i18n.t('fullBackup.cloudPushFailed',
          'Some data may not have reached the cloud. It is safe on this device; make a backup and try the restore again with a better connection.'));
        // Don't throw - local data is safe, user can retry sync manually
      }
    }

    // Always set migration flag after backup restore to prevent migration wizard from appearing.
    // Data is safely in local IndexedDB. If cloud push partially failed, SyncEngine will retry
    // those items in the background. The restore results modal already informed the user about
    // any failures — showing the migration wizard on top of that is confusing and risky
    // (user might "discard local data" and lose the just-restored backup).
    if (userId) {
      try {
        const { setMigrationCompleted } = await import('@/config/backendConfig');
        setMigrationCompleted(userId);
        logger.log(`[importFullBackup] Set migration flag - data in local${cloudPushSucceeded ? ' and cloud' : ', cloud push had failures (SyncEngine will retry)'}`);
      } catch (flagError) {
        logger.warn('[importFullBackup] Failed to set migration flag (non-fatal):', flagError);
      }
    }

    // Skip automatic reload/refresh if caller wants to handle it manually (e.g., after showing results modal)
    if (delayReload) {
      logger.log("Skipping automatic reload - caller will handle it manually");
      return result;
    }

    // Use callback to refresh app state without reload, or fallback to reload
    if (onImportSuccess) {
      // Use setTimeout to allow the caller to process the result
      setTimeout(() => {
        onImportSuccess();
      }, 100);
    } else {
      // Fallback to reload for backward compatibility
      setTimeout(() => {
        window.location.reload();
      }, 500);
    }

    return result;
  } catch (error) {
    logger.error("Failed to import full backup:", error);
    // Skip the generic toast if the rollback path already showed a precise message.
    if (!errorAlreadyReported) {
      // A plain message only (r30): the technical reason is in the log above, never
      // on the coach's screen ("Backup validation failed: Drills (trainingDrills)...").
      const message = error instanceof BackupFileError
        ? i18n.t(error.userMessageKey)
        : i18n.t("fullBackup.restoreError");
      if (showToast) {
        showToast(message, 'error');
      } else {
        alert(message);
      }
    }
    return null; // Indicate failure
  } finally {
    restoreInProgress = false;
  }
};
