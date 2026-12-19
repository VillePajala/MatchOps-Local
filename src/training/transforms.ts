/**
 * Training planner: app <-> Supabase row transforms (drills, training_sessions,
 * active_time_records; migrations 071, 073, 079, 083, 085, 086, 087).
 *
 * The CLAUDE.md transform rules that apply here:
 * - Optional text: '' / undefined -> NULL on the way in, NULL -> undefined (or
 *   '' where the app field is a required string) on the way out (Rule 1).
 * - Defaults with `??`, never `||`, so false / 0 survive (Rules 2, 8).
 * - JSONB lists default to [] (Rule 8); the diagram keeps null as a value.
 * Reading always ends in normalizeDrill / normalizeTrainingSession, so a row
 * edited by hand or written by a newer app version cannot break the client.
 */

import type { Database, Json } from '@/types/supabase';
import {
  normalizeDrill,
  normalizeTrainingSession,
  type Drill,
  type TrainingSession,
} from './types';
import { normalizeActiveTimeRecord, type ActiveTimeRecord } from './activeTime';

export type DrillRow = Database['public']['Tables']['drills']['Row'];
export type DrillInsert = Database['public']['Tables']['drills']['Insert'];
export type TrainingSessionRow = Database['public']['Tables']['training_sessions']['Row'];
export type TrainingSessionInsert = Database['public']['Tables']['training_sessions']['Insert'];
export type ActiveTimeRecordRow = Database['public']['Tables']['active_time_records']['Row'];
export type ActiveTimeRecordInsert = Database['public']['Tables']['active_time_records']['Insert'];

/** '' and undefined -> null (Rule 1). */
const toNull = (value: string | undefined | null): string | null =>
  value === undefined || value === null || value.trim() === '' ? null : value;

const asJson = (value: unknown): Json => value as Json;

export function drillToDb(drill: Drill, userId: string): DrillInsert {
  return {
    id: drill.id,
    user_id: userId,
    name: drill.name,
    category: drill.category,
    duration_minutes: drill.durationMinutes ?? 0,
    description: toNull(drill.description),
    coaching_points: asJson(drill.coachingPoints ?? []),
    equipment: asJson(drill.equipment ?? []),
    diagram: drill.diagram === undefined ? null : asJson(drill.diagram),
    game_type: drill.gameType ?? 'soccer',
    is_favorite: drill.isFavorite ?? false,
    source: drill.source ?? 'own',
    // 083: the age range replaces the starter age groups; age_groups is no longer written.
    age_groups: null,
    age_min: drill.ageMin ?? null,
    age_max: drill.ageMax ?? null,
    easier: toNull(drill.easier),
    harder: toNull(drill.harder),
    player_count_min: drill.playersMin ?? null,
    player_count_max: drill.playersMax ?? null,
    focus_tags: drill.focusTags ?? [],
    // 085: the optional "Tekninen sisältö" / "Taktinen sisältö" lists; none = NULL.
    // (080's points_heading is no longer written: coaching_points is always Painopisteet.)
    technical_points: drill.technicalPoints?.length ? asJson(drill.technicalPoints) : null,
    tactical_points: drill.tacticalPoints?.length ? asJson(drill.tacticalPoints) : null,
    created_at: drill.createdAt,
    updated_at: drill.updatedAt,
  };
}

/** A row as a Drill, or null when the row is unusable (no name). */
export function drillFromDb(row: DrillRow): Drill | null {
  return normalizeDrill({
    id: row.id,
    name: row.name,
    category: row.category,
    durationMinutes: row.duration_minutes,
    description: row.description ?? '',
    coachingPoints: row.coaching_points ?? [],
    equipment: row.equipment ?? [],
    diagram: row.diagram ?? null,
    gameType: row.game_type ?? 'soccer',
    isFavorite: row.is_favorite ?? false,
    source: row.source ?? 'own',
    // A row written before 083 may still carry age groups: read as the range.
    ageGroups: row.age_groups ?? undefined,
    ageMin: row.age_min ?? undefined,
    ageMax: row.age_max ?? undefined,
    easier: row.easier ?? undefined,
    harder: row.harder ?? undefined,
    playersMin: row.player_count_min ?? undefined,
    playersMax: row.player_count_max ?? undefined,
    focusTags: row.focus_tags ?? [],
    technicalPoints: row.technical_points ?? undefined,
    tacticalPoints: row.tactical_points ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

export function trainingSessionToDb(session: TrainingSession, userId: string): TrainingSessionInsert {
  return {
    id: session.id,
    user_id: userId,
    team_id: toNull(session.teamId),
    season_id: toNull(session.seasonId),
    session_date: session.date,
    start_time: toNull(session.startTime),
    duration_minutes: session.durationMinutes ?? null,
    location: toNull(session.location),
    theme: toNull(session.theme),
    expected_count: session.expectedCount ?? null,
    coach_ids: session.coachIds ?? [],
    status: session.status ?? 'planned',
    blocks: asJson(session.blocks ?? []),
    attendance: asJson(session.attendance ?? []),
    next_note: toNull(session.nextNote),
    linked_game_id: toNull(session.linkedGameId),
    created_at: session.createdAt,
    updated_at: session.updatedAt,
  };
}

/** A row as a TrainingSession, or null when the row is unusable. */
export function trainingSessionFromDb(row: TrainingSessionRow): TrainingSession | null {
  return normalizeTrainingSession({
    id: row.id,
    teamId: row.team_id ?? undefined,
    seasonId: row.season_id ?? undefined,
    // A `date` column comes back as YYYY-MM-DD; cut anything longer to be safe.
    date: typeof row.session_date === 'string' ? row.session_date.slice(0, 10) : row.session_date,
    startTime: row.start_time ?? '',
    durationMinutes: row.duration_minutes ?? undefined,
    location: row.location ?? undefined,
    theme: row.theme ?? undefined,
    expectedCount: row.expected_count ?? undefined,
    coachIds: row.coach_ids ?? [],
    status: row.status ?? 'planned',
    blocks: row.blocks ?? [],
    attendance: row.attendance ?? [],
    nextNote: row.next_note ?? undefined,
    linkedGameId: row.linked_game_id ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}

/** An Aktiivinen aika measurement as its row (086): epoch ms -> timestamptz ISO. */
export function activeTimeRecordToDb(record: ActiveTimeRecord, userId: string): ActiveTimeRecordInsert {
  return {
    id: record.id,
    user_id: userId,
    source: record.source ?? 'clock',
    started_at: new Date(record.startedAt).toISOString(),
    ended_at: new Date(record.endedAt).toISOString(),
    pauses: asJson(record.pauses ?? []),
    blocks: asJson(record.blocks ?? []),
    planned_minutes: record.plannedMinutes ?? null,
    session_id: toNull(record.sessionId),
    team_id: toNull(record.teamId),
    age_group: toNull(record.ageGroup),
    // 087: ALWAYS sent (null = not edited / reset), so "Palauta alkuperäinen mittaus" clears it.
    // An app version from before 087 sends neither key, and PostgREST's upsert updates only the
    // columns in the payload: its re-save (a detach, a sync replay) keeps the stored original.
    original: record.original ? asJson(record.original) : null,
    measure_edited_at: record.original ? (record.measureEditedAt ?? null) : null,
    created_at: record.createdAt,
    updated_at: record.updatedAt,
  };
}

/** A row as a measurement, or null when the row is unusable (normalised like a local record). */
export function activeTimeRecordFromDb(row: ActiveTimeRecordRow): ActiveTimeRecord | null {
  return normalizeActiveTimeRecord({
    id: row.id,
    source: row.source,
    startedAt: Date.parse(row.started_at),
    endedAt: Date.parse(row.ended_at),
    pauses: row.pauses ?? [],
    blocks: row.blocks ?? [],
    plannedMinutes: row.planned_minutes ?? undefined,
    sessionId: row.session_id ?? undefined,
    teamId: row.team_id ?? undefined,
    ageGroup: row.age_group ?? undefined,
    original: row.original ?? undefined,
    measureEditedAt: row.measure_edited_at ?? undefined,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  });
}
