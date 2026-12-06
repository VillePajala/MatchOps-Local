/**
 * Training planner fixtures: a drill and a training session with one block of
 * each type. Deterministic ids and timestamps; override any field.
 */
import type { Drill, TrainingSession } from '@/training/types';

export const TRAINING_FIXTURE_TIME = '2026-12-01T10:00:00.000Z';

export const drill = (overrides: Partial<Drill> = {}): Drill => ({
  id: 'drill_1',
  name: 'Rondo 4v1',
  category: 'rondo',
  durationMinutes: 12,
  description: 'Keep the ball in the square.',
  coachingPoints: ['Open body shape', 'Pass to the far foot'],
  equipment: [{ type: 'cones', quantity: 4, color: 'orange' }],
  diagram: {
    v: 2,
    area: 'grid',
    players: [
      { id: 'a1', x: 10, y: 10, side: 'A' },
      { id: 'b1', x: 20, y: 20, side: 'B', label: '1' },
    ],
    objects: [{ type: 'cone', x: 5, y: 5 }],
    arrows: [{ kind: 'pass', from: [10, 10], to: [30, 10] }],
    zones: [{ kind: 'rect', x: 0, y: 0, w: 40, h: 40 }],
    texts: [],
  },
  gameType: 'soccer',
  isFavorite: false,
  source: 'own',
  createdAt: TRAINING_FIXTURE_TIME,
  updatedAt: TRAINING_FIXTURE_TIME,
  ...overrides,
});

export const session = (overrides: Partial<TrainingSession> = {}): TrainingSession => ({
  id: 'ts_1',
  teamId: 'team_1',
  date: '2026-12-08',
  startTime: '17:30',
  coachIds: ['personnel_1'],
  status: 'planned',
  blocks: [
    {
      id: 'b_warm',
      type: 'activity',
      phase: 'warmup',
      minutes: 10,
      drillId: null,
      description: 'Jog\nTwo laps',
    },
    {
      id: 'b_act',
      type: 'activity',
      phase: 'main',
      minutes: 15,
      drillId: 'drill_1',
      title: 'Rondo 4v1',
      coachingPoints: ['Open body shape'],
    },
    {
      id: 'b_st',
      type: 'groups',
      model: 'rotate',
      phase: 'main',
      minutes: 24,
      rotationMinutes: 8,
      drills: [
        { id: 's1', drillId: null, title: 'Finishing', minutes: 8, coachIds: ['personnel_1'] },
        { id: 's2', drillId: 'drill_1', title: 'Rondo 4v1', minutes: 8, coachIds: [] },
        { id: 's3', drillId: null, title: '1v1', minutes: 8, coachIds: [] },
      ],
      groups: [
        { id: 'b_st-g1', playerIds: [], coachIds: [] },
        { id: 'b_st-g2', playerIds: [], coachIds: [] },
        { id: 'b_st-g3', playerIds: [], coachIds: [] },
      ],
    },
  ],
  attendance: [
    { playerId: 'p1', status: 'present' },
    { playerId: 'p2', status: 'late' },
  ],
  createdAt: TRAINING_FIXTURE_TIME,
  updatedAt: TRAINING_FIXTURE_TIME,
  ...overrides,
});

/**
 * A session as stored BEFORE iteration 1 (plan section 13): a warm-up block
 * (the warm-up plan's sections), an activity, a stations block with groups,
 * and attendance. Read through normalizeTrainingSession it becomes `session()`'s
 * shape (with the groups' players kept).
 */
export const legacySessionRaw = (overrides: Record<string, unknown> = {}): Record<string, unknown> => ({
  id: 'ts_legacy',
  teamId: 'team_1',
  date: '2026-12-08',
  startTime: '17:30',
  coachIds: ['personnel_1'],
  status: 'planned',
  blocks: [
    {
      id: 'b_warm',
      type: 'warmup',
      phase: 'warmup',
      minutes: 10,
      sections: [
        { title: 'Jog', content: 'Two laps' },
        { title: 'Ball work', content: '• Pairs\n• Keepers' },
      ],
    },
    {
      id: 'b_act',
      type: 'activity',
      phase: 'main',
      minutes: 15,
      drillId: 'drill_1',
      title: 'Rondo 4v1',
      coachingPoints: ['Open body shape'],
    },
    {
      id: 'b_st',
      type: 'stations',
      phase: 'main',
      minutes: 24,
      rotationMinutes: 8,
      groupCount: 3,
      stations: [
        { id: 's1', label: 'A', drillId: null, title: 'Finishing', coachIds: ['personnel_1'] },
        { id: 's2', label: 'B', drillId: 'drill_1', title: 'Rondo 4v1', coachIds: [] },
        { id: 's3', label: 'C', drillId: null, title: '1v1', coachId: 'personnel_2' },
      ],
      groups: [['p1', 'p2'], ['p3'], ['p4', 'p5']],
    },
  ],
  attendance: [
    { playerId: 'p1', status: 'present' },
    { playerId: 'p2', status: 'absent' },
  ],
  createdAt: TRAINING_FIXTURE_TIME,
  updatedAt: TRAINING_FIXTURE_TIME,
  ...overrides,
});
