import { session } from '../../../tests/fixtures/training';
import { DEFAULT_WARMUP_MINUTES, blocksTotalMinutes, nextTrainingSession, warmupBlockFromPlan } from '../sessionBuilder';
import { normalizeTrainingSession, TRAINING_LIMITS } from '../types';

describe('warmupBlockFromPlan (the warm-up plan as a session block, plan Q4)', () => {
  const sections = [
    { id: 's1', title: '30 min / Kokoontuminen', content: '• Positiivinen ilmapiiri' },
    { id: 's2', title: '  ', content: '' },
    { id: 's3', title: '', content: 'Pallotyöskentely\n• Parit' },
  ];

  it('copies the non-empty sections in order, trimmed, as a warm-up block', () => {
    const block = warmupBlockFromPlan(sections);
    expect(block).toMatchObject({
      type: 'warmup',
      phase: 'warmup',
      minutes: DEFAULT_WARMUP_MINUTES,
      sections: [
        { title: '30 min / Kokoontuminen', content: '• Positiivinen ilmapiiri' },
        { title: '', content: 'Pallotyöskentely\n• Parit' },
      ],
    });
    expect(block.id).toMatch(/^blk_/);
    // A snapshot, not a reference: no section ids, and it survives storage as is.
    expect(block.sections[0]).not.toHaveProperty('id');
    const stored = normalizeTrainingSession(session({ blocks: [block] }));
    expect(stored?.blocks[0]).toEqual(block);
  });

  it('caps the texts and the minutes like stored data', () => {
    const block = warmupBlockFromPlan([{ title: 'x'.repeat(500), content: 'y'.repeat(5000) }], 9999);
    expect(block.sections[0].title).toHaveLength(TRAINING_LIMITS.NAME_MAX);
    expect(block.sections[0].content).toHaveLength(TRAINING_LIMITS.TEXT_MAX);
    expect(block.minutes).toBe(TRAINING_LIMITS.MINUTES_MAX);
    expect(blocksTotalMinutes([warmupBlockFromPlan([], 20)])).toBe(20);
  });
});

describe('nextTrainingSession ("Tällä viikolla" and the basic Home)', () => {
  // Tue 8 Dec 2026, 16:00 local time.
  const now = new Date(2026, 11, 8, 16, 0);
  const s = (id: string, date: string, startTime = '', extra = {}) =>
    session({ id, date, startTime, durationMinutes: 60, ...extra });

  it('the soonest session today or later, past ones and cancelled ones skipped', () => {
    const list = [
      s('past', '2026-12-07', '17:00'),
      s('cancelled', '2026-12-08', '17:00', { status: 'cancelled' }),
      s('later', '2026-12-10', '17:00'),
      s('soon', '2026-12-09', '18:00'),
    ];
    expect(nextTrainingSession(list, now)?.id).toBe('soon');
    expect(nextTrainingSession([s('past', '2026-12-07')], now)).toBeNull();
    expect(nextTrainingSession([], now)).toBeNull();
  });

  it("today's session stays next until its planned end", () => {
    const today = s('today', '2026-12-08', '15:30');
    const tomorrow = s('tomorrow', '2026-12-09', '17:00');
    // 15:30 + 60 min: still on at 16:00.
    expect(nextTrainingSession([today, tomorrow], now)?.id).toBe('today');
    // Over by 16:31.
    expect(nextTrainingSession([today, tomorrow], new Date(2026, 11, 8, 16, 31))?.id).toBe('tomorrow');
    // Without a time it counts for the whole day.
    expect(nextTrainingSession([s('allday', '2026-12-08'), tomorrow], new Date(2026, 11, 8, 23, 0))?.id).toBe('allday');
  });

  it('of one team when a team is given', () => {
    const list = [s('a', '2026-12-09', '17:00', { teamId: 'team_a' }), s('b', '2026-12-10', '17:00', { teamId: 'team_b' })];
    expect(nextTrainingSession(list, now, 'team_b')?.id).toBe('b');
    expect(nextTrainingSession(list, now, null)?.id).toBe('a');
  });
});
