/**
 * The kinds of record a coach's data is made of, in ONE list (r31).
 *
 * Every path that moves or weighs "all of the coach's data" derives from here
 * instead of keeping its own list of entity names: local -> cloud migration
 * (what is exported, whether there is anything to move, which upload failures
 * are critical), the cloud "has data" check, the restore-point "is empty" check.
 * Before r31 each kept its own list, and the training planner's drills and
 * practices were added to some and missed by others: a coach who used only
 * Treenit was told "Transfer complete!" while nothing reached the cloud.
 *
 * Adding a new kind of record: add it to SYNCED_ENTITY_TYPES, and to
 * CONTENT_ENTITY_TABLES when a coach creates it on their own. TypeScript then
 * points at the migration snapshot and the "has data" checks that must handle
 * it, and syncedEntities.test.ts fails when a new LocalDataStore writer has no
 * entity here.
 */

/** Every kind of record that belongs to the coach and moves with their data. */
export const SYNCED_ENTITY_TYPES = [
  'players',
  'teams',
  'teamRosters',
  'seasons',
  'tournaments',
  'personnel',
  'games',
  'playerAdjustments',
  'warmupPlan',
  'settings',
  'playtimePlans',
  'playtimePlanLinks',
  'playtimeGameSubs',
  'gameThemes',
  'drills',
  'trainingSessions',
  'activeTimeRecords',
  'ownConcepts',
] as const;

export type SyncedEntityType = (typeof SYNCED_ENTITY_TYPES)[number];

/**
 * The kinds a coach creates on their own, with their cloud table. A single record
 * of any of them means "this account / this device has data". The rest hang off
 * these (rosters, adjustments, plan links, planned subs, game themes) or always
 * exist (settings), so they never decide it alone.
 */
export const CONTENT_ENTITY_TABLES = {
  games: 'games',
  players: 'players',
  teams: 'teams',
  seasons: 'seasons',
  tournaments: 'tournaments',
  personnel: 'personnel',
  drills: 'drills',
  trainingSessions: 'training_sessions',
  activeTimeRecords: 'active_time_records',
  ownConcepts: 'own_concepts',
  playtimePlans: 'playtime_plans',
  warmupPlan: 'warmup_plans',
} as const satisfies Partial<Record<SyncedEntityType, string>>;

export type ContentEntityType = keyof typeof CONTENT_ENTITY_TABLES;
export type ContentEntityTable = (typeof CONTENT_ENTITY_TABLES)[ContentEntityType];

export const CONTENT_ENTITY_TYPES = Object.keys(CONTENT_ENTITY_TABLES) as ContentEntityType[];

/**
 * Failure kinds (as migration reports them, one record each) whose loss is data loss:
 * a failed upload or download of one of these fails the move. Includes the training
 * planner's drills and practices - for a coach who uses only Treenit they are all
 * the data there is - the Aktiivinen aika measurements (086) and the Pelikirja
 * own concepts (089, the coach's own work).
 */
export const CRITICAL_RECORD_KINDS: readonly string[] = [
  'player',
  'team',
  'game',
  'season',
  'tournament',
  'personnel',
  'drill',
  'trainingSession',
  'activeTimeRecord',
  'ownConcept',
];
