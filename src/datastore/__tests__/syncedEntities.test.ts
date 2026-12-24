/**
 * The shared entity list (syncedEntities.ts) is the one place the "move / weigh all of
 * the coach's data" paths derive from (r31: drills and practices were missing from the
 * migration's "anything to move?" check, so a Treenit-only coach's data never reached
 * the cloud). These tests fail when a new kind of record is added to the data store but
 * not to that list.
 * @critical
 */

import { LocalDataStore } from '@/datastore/LocalDataStore';
import {
  CONTENT_ENTITY_TABLES,
  CONTENT_ENTITY_TYPES,
  CRITICAL_RECORD_KINDS,
  SYNCED_ENTITY_TYPES,
  type SyncedEntityType,
} from '@/datastore/syncedEntities';
import { CLOUD_DATA_OTHER_TABLES, CLOUD_DATA_PRIMARY_TABLES } from '@/services/reverseMigrationService';

/**
 * Every LocalDataStore method that writes, and the entity it writes. `null` = not
 * the coach's synced data (device-only state). A NEW writer fails the first test
 * below: add it here, and add its entity to SYNCED_ENTITY_TYPES (and to
 * CONTENT_ENTITY_TABLES when a coach creates it on their own) - TypeScript then
 * points at the migration and "has data" checks that must handle it.
 */
const WRITER_ENTITY: Record<string, SyncedEntityType | null> = {
  createPlayer: 'players',
  updatePlayer: 'players',
  upsertPlayer: 'players',
  createTeam: 'teams',
  updateTeam: 'teams',
  upsertTeam: 'teams',
  setTeamRoster: 'teamRosters',
  createSeason: 'seasons',
  updateSeason: 'seasons',
  upsertSeason: 'seasons',
  createTournament: 'tournaments',
  updateTournament: 'tournaments',
  upsertTournament: 'tournaments',
  addPersonnelMember: 'personnel',
  updatePersonnelMember: 'personnel',
  upsertPersonnelMember: 'personnel',
  createGame: 'games',
  saveGame: 'games',
  saveAllGames: 'games',
  addGameEvent: 'games',
  updateGameEvent: 'games',
  addPlayerAdjustment: 'playerAdjustments',
  updatePlayerAdjustment: 'playerAdjustments',
  upsertPlayerAdjustment: 'playerAdjustments',
  saveWarmupPlan: 'warmupPlan',
  saveSettings: 'settings',
  updateSettings: 'settings',
  savePlaytimePlan: 'playtimePlans',
  restorePlaytimePlans: 'playtimePlans',
  setPlaytimePlanLink: 'playtimePlanLinks',
  restorePlaytimePlanLinks: 'playtimePlanLinks',
  setPlaytimeGameSubs: 'playtimeGameSubs',
  restorePlaytimeGameSubs: 'playtimeGameSubs',
  setGameThemes: 'gameThemes',
  restoreGameThemes: 'gameThemes',
  saveDrill: 'drills',
  restoreDrills: 'drills',
  saveTrainingSession: 'trainingSessions',
  restoreTrainingSessions: 'trainingSessions',
  saveActiveTimeRecord: 'activeTimeRecords',
  restoreActiveTimeRecords: 'activeTimeRecords',
  saveOwnConcept: 'ownConcepts',
  restoreOwnConcepts: 'ownConcepts',
  // Device-only: the running match clock of this device.
  saveTimerState: null,
};

const WRITER_NAME = /^(save|set|upsert|add|create|restore|update)[A-Z]/;

function localStoreWriters(): string[] {
  return Object.getOwnPropertyNames(LocalDataStore.prototype)
    .filter((name) => WRITER_NAME.test(name))
    .filter((name) => typeof (LocalDataStore.prototype as unknown as Record<string, unknown>)[name] === 'function')
    .sort();
}

describe('syncedEntities - the one list of synced entity types', () => {
  it('knows the entity of every LocalDataStore writer (a new one must be added to the list)', () => {
    const unknown = localStoreWriters().filter((name) => !(name in WRITER_ENTITY));
    // On failure: classify the new writer in WRITER_ENTITY and add its entity to
    // SYNCED_ENTITY_TYPES (src/datastore/syncedEntities.ts).
    expect(unknown).toEqual([]);
  });

  it('lists only writers that still exist', () => {
    const writers = new Set(localStoreWriters());
    expect(Object.keys(WRITER_ENTITY).filter((name) => !writers.has(name))).toEqual([]);
  });

  it('has a writer for every synced entity type, and every written entity is in the list', () => {
    const written = new Set(Object.values(WRITER_ENTITY).filter((e): e is SyncedEntityType => e !== null));
    expect([...written].sort()).toEqual([...SYNCED_ENTITY_TYPES].sort());
  });

  it('counts the training planner as content and its failures as critical', () => {
    expect(CONTENT_ENTITY_TYPES).toEqual(expect.arrayContaining(['drills', 'trainingSessions', 'activeTimeRecords']));
    expect(CRITICAL_RECORD_KINDS).toEqual(expect.arrayContaining(['drill', 'trainingSession', 'activeTimeRecord']));
  });

  it('the cloud "has data" check asks every content table exactly once', () => {
    const asked = [...CLOUD_DATA_PRIMARY_TABLES, ...CLOUD_DATA_OTHER_TABLES];
    expect(new Set(asked).size).toBe(asked.length);
    expect([...asked].sort()).toEqual([...Object.values(CONTENT_ENTITY_TABLES)].sort());
  });
});
