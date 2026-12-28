import { z } from 'zod';
import { totalPeriods } from './matchStructure';

export const pointSchema = z.object({
  relX: z.number().min(0).max(1),
  relY: z.number().min(0).max(1),
});

export const opponentSchema = z.object({
  id: z.string().min(1),
  relX: z.number().min(0).max(1),
  relY: z.number().min(0).max(1),
});

export const playerSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1, 'Player name is required'),
  nickname: z.string().optional(),
  relX: z.number().min(0).max(1).optional(),
  relY: z.number().min(0).max(1).optional(),
  color: z.string()
    .regex(/^#[0-9A-Fa-f]{6}$/, 'Color must be a valid hex code')
    .optional(),
  isGoalie: z.boolean().optional(),
  jerseyNumber: z.string()
    .regex(/^\d{1,3}$/, 'Jersey number must be 1-3 digits')
    .optional(),
  notes: z.string().max(1000, 'Notes cannot exceed 1000 characters').optional(),
  receivedFairPlayCard: z.boolean().optional(),
  archived: z.boolean().optional(),
});

export const gameEventSchema = z.object({
  id: z.string(),
  type: z.enum(['goal', 'opponentGoal', 'substitution', 'periodEnd', 'gameEnd', 'fairPlayCard', 'note']),
  time: z.number(),
  scorerId: z.string().optional(),
  assisterId: z.string().optional(),
  entityId: z.string().optional(),
  period: z.number().optional(),
  text: z.string().optional(),
  source: z.enum(['dictation', 'ai', 'manual']).optional(),
  // Zod strips what it does not know and the parsed object is what gets saved,
  // so anything missing here is silently lost on every import. The debrief tag
  // is what tells a later draft "this is the coach's own account", and aiMeta
  // is the only record of which model wrote a line.
  tag: z.enum(['halftime', 'debrief', 'technique', 'attitude', 'gameSense']).optional(),
  aiMeta: z.object({ model: z.string(), packet: z.string() }).optional(),
  // An untimed goal (after-record mode); dropping it on import would show "00:00".
  timeUnknown: z.boolean().optional(),
});

export const intervalLogSchema = z.object({
  period: z.number(),
  duration: z.number(),
  timestamp: z.number(),
});

export const tacticalDiscSchema = z.object({
  id: z.string(),
  relX: z.number(),
  relY: z.number(),
  type: z.enum(['home', 'opponent', 'goalie']),
});

export const playerAssessmentSchema = z.object({
  overall: z.number(),
  // Id-keyed metric map (see src/config/assessmentMetrics.ts). A record rather
  // than fixed fields so the active metric set can change without breaking
  // restore of older backups.
  sliders: z.record(z.string(), z.number()),
  // Scale version of `sliders` (absent/1 = legacy 1-10, 2 = current 1-5). Kept
  // in the schema so it survives validation/restore round-trips.
  sliderScaleVersion: z.number().optional(),
  notes: z.string(),
  minutesPlayed: z.number(),
  createdAt: z.number(),
  createdBy: z.string(),
});

export const appStateSchema = z.object({
  playersOnField: z.array(playerSchema),
  opponents: z.array(opponentSchema),
  drawings: z.array(z.array(pointSchema)),
  availablePlayers: z.array(playerSchema),
  showPlayerNames: z.boolean(),
  teamName: z.string().min(1, 'Team name is required'),
  gameEvents: z.array(gameEventSchema),
  opponentName: z.string().min(1, 'Opponent name is required'),
  gameDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Date must be in YYYY-MM-DD format'),
  homeScore: z.number().min(0, 'Score cannot be negative').int('Score must be an integer'),
  awayScore: z.number().min(0, 'Score cannot be negative').int('Score must be an integer'),
  gameNotes: z.string(),
  gameNotesAiMeta: z.object({ model: z.string(), packet: z.string() }).optional(),
  homeOrAway: z.enum(['home', 'away']),
  numberOfPeriods: z.union([z.literal(1), z.literal(2)]),
  periodDurationMinutes: z.number()
    .min(1, 'Period duration must be at least 1 minute')
    .max(120, 'Period duration cannot exceed 120 minutes')
    .int('Period duration must be an integer'),
  // Up to 4: two regulation periods + up to two extra-time periods (review 11.1). The
  // exact bound against the game's own structure is the refinement below.
  currentPeriod: z.number()
    .min(1, 'Current period must be at least 1')
    .max(4, 'Current period cannot exceed 4')
    .int('Current period must be an integer'),
  extraTimePeriods: z.number().int().min(0).max(2).optional(),
  // Whole minutes, as the cloud stores them (smallint) - a fraction would give the
  // local and the synced copy different period boundaries.
  extraTimeMinutes: z.number().int().min(1).max(60).optional(),
  gameStatus: z.enum(['notStarted', 'inProgress', 'periodEnd', 'gameEnd']),
  selectedPlayerIds: z.array(z.string()),
  assessments: z.record(z.string(), playerAssessmentSchema).optional(),
  seasonId: z.string(),
  tournamentId: z.string(),
  tournamentLevel: z.string().optional(),
  ageGroup: z.string().optional(),
  demandFactor: z.number()
    .min(0.1, 'Demand factor must be at least 0.1')
    .max(10, 'Demand factor cannot exceed 10')
    .optional()
    .default(1),
  gameLocation: z.string().optional(),
  // gameTime is frequently persisted as an empty string for JSON consistency.
  // Accept '' as a valid "unset" value in addition to a valid HH:MM string.
  gameTime: z.union([
    z.literal(''),
    z.string().regex(/^([01]?\d|2[0-3]):[0-5]\d$/, 'Time must be in HH:MM format'),
  ]).optional(),
  subIntervalMinutes: z.number()
    .min(0.5, 'Sub interval must be at least 30 seconds')
    .max(60, 'Sub interval cannot exceed 60 minutes')
    .optional(),
  completedIntervalDurations: z.array(intervalLogSchema).optional(),
  lastSubConfirmationTimeSeconds: z.number().min(0).optional(),
  tacticalDiscs: z.array(tacticalDiscSchema),
  tacticalDrawings: z.array(z.array(pointSchema)),
  tacticalBallPosition: pointSchema.nullable(),
  formationSnapPoints: z.array(pointSchema).optional(),
  isPlayed: z.boolean().optional(),
  isFriendly: z.boolean().optional(),
  captainId: z.string().optional(),
  // Club fixture link (migration 075): kept so opening the fixture again finds the game.
  tasoMatchId: z.string().max(32).optional(),
  teamId: z.string().optional(),
  gamePersonnel: z.array(z.string()).optional(),
  leagueId: z.string().optional(),
  customLeagueName: z.string().max(100, 'Custom league name cannot exceed 100 characters').optional(),
}).superRefine((state, ctx) => {
  // Review 11.1: extra-time periods need a length, and the current period is bounded by
  // the game's own regulation + extra-time periods (the old .max(2) for plain games).
  if ((state.extraTimePeriods ?? 0) > 0 && state.extraTimeMinutes === undefined) {
    ctx.addIssue({ code: 'custom', path: ['extraTimeMinutes'], message: 'Extra time needs a period length' });
  }
  const last = totalPeriods(state);
  if (state.currentPeriod > last) {
    ctx.addIssue({ code: 'custom', path: ['currentPeriod'], message: `Current period cannot exceed ${last}` });
  }
});

export type AppStateSchema = typeof appStateSchema;
export type AppStateSchemaType = z.infer<typeof appStateSchema>;
