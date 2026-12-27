import type { Player } from './index';
import type { PlayerAssessment } from './playerAssessment';

/**
 * Game type - distinguishes between outdoor soccer and indoor futsal.
 * Finnish youth seasons often include both types of games.
 *
 * @remarks
 * - Defaults to 'soccer' for backward compatibility (applied at filter time, not persisted)
 * - Legacy games without gameType are treated as 'soccer' during filtering
 * - Used for filtering games, seasons, tournaments in stats views
 * - Future: may enable different field visualization (soccer field vs futsal court)
 */
export type GameType = 'soccer' | 'futsal';

/**
 * Gender - distinguishes between boys' and girls' games/competitions.
 * Finnish youth soccer is gender-separated.
 *
 * @remarks
 * - Optional field for backward compatibility - legacy games work without gender set
 * - Used for filtering games, seasons, tournaments in stats views
 * - Gender is at entity level (game/season/tournament), NOT player level
 *   (players can participate in both boys' and girls' games in younger age groups)
 * - Games without gender are excluded when filtering by specific gender (boys/girls)
 * - Filter 'all' includes both games with gender set and legacy games without gender
 */
export type Gender = 'boys' | 'girls';

/**
 * A single penalty-shootout kick. The shootout result is *constructed* from a
 * free-form list of these (no fixed format enforced — handles best-of-3,
 * single-pair sudden death, "only 3 rounds", etc.).
 *
 * @remarks
 * - `scorerId` is set for your own players (from the roster); opponent kicks are
 *   anonymous (no id), recorded only as scored/missed.
 * - Shootout kicks are NEVER counted as goals anywhere — they only break a level
 *   score to resolve the game result. See {@link resolveGameResult}.
 * - Stored as JSONB in cloud, so future per-kick fields (e.g. goalkeeperId,
 *   missType) are additive with no migration.
 */
export interface ShootoutKick {
  /** Stable id for the kick (UI keys / edits). */
  id: string;
  /** Which side took the kick. */
  team: 'home' | 'away';
  /** Your player who took it; undefined for opponent (anonymous) kicks. */
  scorerId?: string;
  /** Whether the kick was scored. */
  scored: boolean;
  /** Order the kick was taken in (preserves sequence for display). */
  order: number;
}

export interface Point {
  relX: number;
  relY: number;
}

export interface Opponent {
  id: string;
  relX: number;
  relY: number;
}

export type GameEventType = 'goal' | 'opponentGoal' | 'substitution' | 'periodEnd' | 'gameEnd' | 'fairPlayCard' | 'note';

/** Provenance of a `note` event (Kirjuri): who wrote the words. */
export type GameNoteSource = 'dictation' | 'ai' | 'manual';
/**
 * Optional category on a note (Kirjuri Phase 3+). 'halftime' and 'debrief' are
 * stamped by the capture surface; the technique/attitude/gameSense labels may
 * be assigned later from the text. Additive: notes without a tag stay valid.
 */
export type GameNoteTag = 'halftime' | 'debrief' | 'technique' | 'attitude' | 'gameSense';

/**
 * Provenance for anything an AI drafted and the coach approved (migration 043).
 * `packet` is the GamePacket fingerprint, so a later model's work can be told
 * from today's, and a re-draft from the same data is recognisable.
 */
export interface AiMeta {
  model: string;
  packet: string;
}

/** What the dictation inbox hands over when the coach accepts a clip. */
export interface GameNoteInput {
  time: number;
  period: number;
  text: string;
  entityId?: string;
  /** Optional category, e.g. 'debrief' for the coach's spoken match summary. */
  tag?: GameNoteTag;
  /** How it was made. Defaults to dictation, which is where notes began. */
  source?: GameNoteSource;
}

export interface GameEvent {
  id: string;
  type: GameEventType;
  time: number;
  scorerId?: string;
  assisterId?: string;
  /** Generic subject: the carded player, or the player a `note` is about (absent = game note). */
  entityId?: string;
  /** `note` only: the period the clock was in when the note was captured. */
  period?: number;
  /** `note` only: the coach's observation. */
  text?: string;
  /** `note` only. */
  source?: GameNoteSource;
  /** `note` only: optional category (migration 042). */
  tag?: GameNoteTag;
  /** `note` only: set when the note came from an AI draft the coach approved. */
  aiMeta?: AiMeta;
  /**
   * Goal / opponent goal recorded with no clock time (after-record mode).
   * Stored with `time: 0`. The cloud has no column for it, so a round trip
   * drops the flag and keeps the 0 - read it through `isUntimedEvent`, never
   * directly.
   */
  timeUnknown?: boolean;
}

// TimerState is defined in @/utils/timerStateManager.ts (canonical location)
// with readonly modifiers and optional wasRunning field.

export interface IntervalLog {
  period: number;
  duration: number;
  timestamp: number;
}

/**
 * Substitution alert level for timer-based substitution reminders
 */
export type SubAlertLevel = 'none' | 'warning' | 'due';

export interface TacticalDisc {
  id: string;
  relX: number;
  relY: number;
  type: 'home' | 'opponent' | 'goalie';
}

export interface AppState {
  playersOnField: Player[];
  opponents: Opponent[];
  drawings: Point[][];
  availablePlayers: Player[];
  showPlayerNames: boolean;
  teamName: string;
  gameEvents: GameEvent[];
  opponentName: string;
  gameDate: string;
  homeScore: number;
  awayScore: number;
  gameNotes: string;
  /** Set when the report text came from an approved AI draft (migration 043). */
  gameNotesAiMeta?: AiMeta;
  // Position id(s) each player was assigned post-game, keyed by player id (see positions.ts).
  playerPositions?: Record<string, string[]>;
  homeOrAway: 'home' | 'away';
  numberOfPeriods: 1 | 2;
  periodDurationMinutes: number;
  currentPeriod: number;
  gameStatus: 'notStarted' | 'inProgress' | 'periodEnd' | 'gameEnd';
  /** Indicates if the game has been fully played */
  isPlayed?: boolean;
  /** Explicit "this is a friendly / practice match" flag. Friendlies are
   *  recorded like any game but excluded from competitive (Overall/player)
   *  stat totals by default. Absent/false = a competitive game. Never inferred
   *  from a missing season/tournament - the coach sets it on purpose. */
  isFriendly?: boolean;
  selectedPlayerIds: string[];
  /**
   * Who wore the armband, if anyone.
   *
   * Per game and not per team: captaincy rotates in youth football, and being
   * asked to lead once is worth having on the record. Nothing enforces that
   * the id is in the squad - a captain who was dropped from the lineup after
   * the fact is a wrong record to correct, not a crash.
   */
  captainId?: string;
  /**
   * The Taso match this game was created from (club layer, migration 075:
   * opening a club fixture creates the game). Set once at creation; opening the
   * same fixture again finds the game by it instead of adding a duplicate.
   * Absent for every other game.
   */
  tasoMatchId?: string;
  assessments?: { [playerId: string]: PlayerAssessment };
  seasonId: string;
  tournamentId: string;
  tournamentLevel?: string;
  /**
   * Tournament series ID - references TournamentSeries.id
   * Used when tournament has multiple series defined
   */
  tournamentSeriesId?: string;
  /** Age group for the game, independent of tournament/season */
  ageGroup?: string;
  /** Difficulty weighting factor for demand-correction averages */
  demandFactor?: number;
  /**
   * WHERE the match is played, as a place a map can find: "Kimpisen kentta".
   *
   * Deliberately NOT the pitch within it - that is `fieldNumber`. The two were
   * one string until 2026-09-17, which broke both jobs at once: a map cannot
   * search "Kimpisen kentta TN 2", and a season or tournament fills this field
   * from its own location, so a competition written that way handed the same
   * pitch number to every match in it.
   */
  gameLocation?: string;
  /**
   * WHICH pitch at that venue: "TN 2", "Kentta 3". Per-game and volatile, so
   * unlike the venue it is never prefilled from the last match.
   */
  fieldNumber?: string;
  /**
   * Where the venue actually is, when it was PICKED from the lookup rather than
   * typed. Undefined for typed locations and for every game created before
   * migration 048, so nothing may depend on it being present.
   *
   * These are the durable half of the location: a name can be spelled six ways
   * and still mean one pitch, but a position is the same fact however it was
   * written - which is what makes the map link exact and what any later travel
   * feature would key off.
   */
  locationLat?: number;
  locationLng?: number;
  /**
   * The venue's address AS THE LOOKUP GAVE IT, when one was picked.
   *
   * WHY IT IS STORED SEPARATELY FROM THE NAME. A venue has two names: the one
   * the map knows ("Pihlajavedentie 1, Savonlinna") and the one the coach and
   * the parents say ("Mitta-Keittiöt Areena"). OpenStreetMap carries the first
   * and almost never the second, so the searchable string and the recognisable
   * string are different facts and one field cannot hold both.
   *
   * Keeping it is what lets the coach rename a picked venue without losing the
   * pin. The old rule cleared the coordinates the moment the text was edited,
   * because a pin that silently contradicts the words beside it is worse than
   * no pin at all. That objection is answered by SHOWING this line under the
   * field rather than by forbidding the edit: the name and the pinned place are
   * then both on screen, and cannot drift apart unnoticed.
   *
   * Undefined for typed locations and for every game created before migration
   * 049, so nothing may depend on it being present.
   */
  locationAddress?: string;
  /**
   * Minutes to be at the ground before THIS match, overriding the club
   * default. A cup tie or a tournament may ask for an hour where the league
   * asks for thirty; without a per-match figure the coach would change the
   * default for one fixture and forget to change it back.
   */
  arrivalBufferMinutes?: number;
  /**
   * How long the drive to this venue actually took, once the coach has said.
   * Replaces the straight-line estimate and, carried forward by the venue
   * book, every later match at the same place. Undefined until measured.
   */
  travelMinutes?: number;
  gameTime?: string;
  subIntervalMinutes?: number;
  completedIntervalDurations?: IntervalLog[];
  lastSubConfirmationTimeSeconds?: number;
  tacticalDiscs: TacticalDisc[];
  tacticalDrawings: Point[][];
  tacticalBallPosition: Point | null;
  /** Formation snap points for player positioning assistance */
  formationSnapPoints?: Point[];
  // NOTE: the Playing-Time Planner's plan link (which plan/planned game a game
  // was created from) deliberately does NOT live on this model - autosave
  // snapshots and cloud pulls rebuild this blob and would drop it. It lives in
  // the local-only store at src/utils/playtimePlanner/planLinks.ts instead.
  teamId?: string;              // NEW: the team this game belongs to
  /**
   * League ID for this game - can override the season's league setting.
   * @see src/config/leagues.ts for available leagues
   * @example 'sm-sarja' | 'harrastesarja' | 'muu'
   */
  leagueId?: string;
  /**
   * Custom league name when leagueId === 'muu'
   * @remarks Only used when leagueId is 'muu', otherwise ignored
   */
  customLeagueName?: string;
  /**
   * Personnel assigned to this game (coaches, trainers, etc.)
   *
   * @remarks
   * Optional for backwards compatibility with old games.
   * Stores IDs only - names resolved from global personnel collection.
   */
  gamePersonnel?: string[];
  /**
   * Timer elapsed time in seconds
   *
   * @remarks
   * Optional for backwards compatibility with old games.
   * Tracks the exact elapsed time for the timer state preservation.
   */
  timeElapsedInSeconds?: number;
  /**
   * Game type - soccer (outdoor) or futsal (indoor).
   *
   * @remarks
   * Optional for backwards compatibility - defaults to 'soccer' if undefined.
   * Used for filtering and organizing games.
   */
  gameType?: GameType;
  /**
   * Gender - boys or girls.
   *
   * @remarks
   * Optional for backwards compatibility - legacy games work without gender set.
   * Used for filtering and organizing games.
   */
  gender?: Gender;
  /** Whether the game went to overtime/extra time (manual label; OT goals are logged as normal goals) */
  wentToOvertime?: boolean;
  /**
   * Extra time played as periods after regulation (review 11.1): 0/absent = none, 1 or 2.
   * `numberOfPeriods` stays the regulation count. See utils/matchStructure.
   */
  extraTimePeriods?: number;
  /** Length of each extra-time period, in minutes (with extraTimePeriods). */
  extraTimeMinutes?: number;
  /** Whether the game was decided by penalty shootout (derived from shootoutKicks when present) */
  wentToPenalties?: boolean;
  /**
   * Penalty-shootout kicks, in order. Present only for games decided by a
   * shootout. The tally + winner are derived (see utils/shootout), and the
   * winner breaks a level score in {@link resolveGameResult}. Never counted as goals.
   */
  shootoutKicks?: ShootoutKick[];
  /** Whether to show position labels (GK, CB, ST, etc.) on the field */
  showPositionLabels?: boolean;
  /**
   * ISO timestamp when the game was created.
   * Optional for backwards compatibility with legacy data.
   */
  createdAt?: string;
  /**
   * ISO timestamp when the game was last updated.
   * Optional for backwards compatibility with legacy data.
   * Used for conflict resolution in multi-device sync.
   */
  updatedAt?: string;
}

export interface SavedGamesCollection {
  [gameId: string]: AppState;
}
