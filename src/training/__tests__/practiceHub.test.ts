import { session } from '../../../tests/fixtures/training';
import { agendaItems, drillCount, heroItem, isPracticeToday, pastSessions, sessionOver, sessionTiles } from '../practiceHub';
import type { CalendarGame } from '../calendar';
import type { TrainingBlock, TrainingSchedule, TrainingSlot } from '../types';

/** r5 design 4 (owner 2026-12-11): the Tapahtumat hero card and the "Tulossa" agenda. */

const tuesday = new Date(2026, 11, 8, 12, 0); // Tue 8.12.2026 12:00
const tue: TrainingSlot = { id: 'slot_tue', weekday: 2, start: '17:00', end: '18:15', location: 'Kimpinen' };
const thu: TrainingSlot = { id: 'slot_thu', weekday: 4, start: '17:30', end: '19:00' };
const none: TrainingSchedule = { slots: [], daysOff: [] };
const both: TrainingSchedule = { slots: [tue, thu], daysOff: [] };

describe('heroItem', () => {
  it('is the next practice; null with nothing planned and no slots', () => {
    expect(heroItem([], none, tuesday)).toBeNull();
    const s = session({ id: 'a', date: '2026-12-10', startTime: '18:00' });
    expect(heroItem([s], none, tuesday)).toEqual({ kind: 'session', session: s });
  });

  /** @critical an unplanned slot before the next practice comes first, as a draft from the slot. */
  it('is the next unplanned slot when that comes first, with the slot time, place and the previous expected count', () => {
    const earlier = session({ id: 'old', date: '2026-12-01', expectedCount: 16 });
    const later = session({ id: 'later', date: '2026-12-16', startTime: '17:00' });
    const hero = heroItem([earlier, later], both, tuesday);
    expect(hero?.kind).toBe('slot');
    if (hero?.kind !== 'slot') return;
    expect(hero.occurrence).toEqual({ date: '2026-12-08', slot: tue });
    expect(hero.draft).toMatchObject({ date: '2026-12-08', startTime: '17:00', location: 'Kimpinen', expectedCount: 16 });
    expect(isPracticeToday(hero, tuesday)).toBe(true);
  });

  /** @edge-case today's slot after it ended is no longer the hero; a practice planned on the slot covers it. */
  it("skips today's slot once it has ended, and a slot a practice already covers", () => {
    const evening = new Date(2026, 11, 8, 18, 30);
    expect(heroItem([], both, evening)).toMatchObject({ kind: 'slot', occurrence: { date: '2026-12-10', slot: thu } });
    const planned = session({ id: 'p', date: '2026-12-08', startTime: '17:00' });
    expect(heroItem([planned], both, tuesday)).toEqual({ kind: 'session', session: planned });
  });
});

/**
 * r36 owner review: while a practice runs, Home showed it twice - its "Treeni käynnissä" row and
 * the "Seuraava harjoitus, tänään 18:00" card. The running practice is now never the next one.
 * @edge-case
 */
describe('a practice running now is not the next one', () => {
  const running = session({ id: 'run', date: '2026-12-08', startTime: '11:30', durationMinutes: 60 });
  const later = session({ id: 'later', date: '2026-12-10', startTime: '18:00' });

  it('the hero is the practice after it (or none)', () => {
    expect(heroItem([running, later], none, tuesday)).toEqual({ kind: 'session', session: running });
    expect(heroItem([running, later], none, tuesday, 'run')).toEqual({ kind: 'session', session: later });
    expect(heroItem([running], none, tuesday, 'run')).toBeNull();
  });

  it('nor is it listed as coming in the agenda', () => {
    const hero = heroItem([running, later], none, tuesday, 'run');
    const items = agendaItems([running, later], [], none, hero, tuesday, 'run');
    expect(items.map((i) => (i.kind === 'session' ? i.session.id : i.kind))).toEqual([]);
  });
});

/**
 * r38 A1 (owner): right after Lopeta -> Tallenna the hero still said "Seuraava · TÄNÄÄN 18:00 ·
 * Avaa treenikortti" for the practice just held, until its planned end. A held practice leaves the
 * hero and Tulossa at once and shows under Menneet.
 * @critical
 */
describe('a practice held today is not the next one', () => {
  const held = session({ id: 'held', date: '2026-12-08', startTime: '11:30', durationMinutes: 60, status: 'done' });
  const later = session({ id: 'later', date: '2026-12-10', startTime: '18:00' });

  it('the hero skips it before its planned end; it is past, not coming', () => {
    expect(heroItem([held, later], none, tuesday)).toEqual({ kind: 'session', session: later });
    expect(heroItem([held], none, tuesday)).toBeNull();
    expect(sessionOver(held, tuesday)).toBe(true);
    expect(pastSessions([held, later], tuesday).map((s) => s.id)).toEqual(['held']);
    const items = agendaItems([held, later], [], none, heroItem([held, later], none, tuesday), tuesday);
    expect(items).toEqual([]);
  });
});

describe('agendaItems', () => {
  const game: CalendarGame = { id: 'g1', date: '2026-12-12', time: '10:00', opponent: 'FC Vieras' };
  const farGame: CalendarGame = { id: 'g2', date: '2027-02-12', time: '10:00', opponent: 'Far' };

  it('the practices, games and unplanned slots in time order, without the hero; cancelled and far games left out', () => {
    const hero = session({ id: 'hero', date: '2026-12-08', startTime: '17:00' });
    const next = session({ id: 'next', date: '2026-12-15', startTime: '17:00' });
    const cancelled = session({ id: 'x', date: '2026-12-11', status: 'cancelled' });
    const items = agendaItems([hero, next, cancelled], [game, farGame], both, heroItem([hero, next, cancelled], both, tuesday), tuesday);
    expect(items.slice(0, 4).map((i) => `${i.kind} ${i.date} ${i.time}`)).toEqual([
      'slot 2026-12-10 17:30',
      'game 2026-12-12 10:00',
      'session 2026-12-15 17:00',
      'slot 2026-12-17 17:30',
    ]);
    expect(items.some((i) => i.kind === 'session' && i.session.id === 'hero')).toBe(false);
    expect(items.some((i) => i.kind === 'game' && i.game.id === 'g2')).toBe(false);
    // The slots run four weeks ahead.
    expect(items.filter((i) => i.kind === 'slot').every((i) => i.date <= '2027-01-04')).toBe(true);
  });

  it('a practice that is over today goes to the past, newest first', () => {
    const morning = session({ id: 'm', date: '2026-12-08', startTime: '09:00', durationMinutes: 60 });
    const old = session({ id: 'o', date: '2026-12-01' });
    expect(sessionOver(morning, tuesday)).toBe(true);
    expect(agendaItems([morning], [], none, null, tuesday)).toEqual([]);
    expect(pastSessions([old, morning], tuesday).map((s) => s.id)).toEqual(['m', 'o']);
  });
});

describe('sessionTiles', () => {
  it('one tile per block: a break is a blue drop, a part in groups shows its first picture; breaks are not drills', () => {
    const diagram = { area: 'full', items: [] } as unknown as NonNullable<Extract<TrainingBlock, { type: 'activity' }>['diagram']>;
    const blocks: TrainingBlock[] = [
      { id: 'a', type: 'activity', phase: 'main', minutes: 20, drillId: null, title: 'Rondo', diagram },
      { id: 'b', type: 'activity', phase: 'break', minutes: 5, drillId: null, title: 'Juomatauko' },
      {
        id: 'c',
        type: 'groups',
        phase: 'main',
        model: 'same',
        minutes: 16,
        rotationMinutes: 8,
        groups: [],
        drills: [
          { id: 'd1', drillId: null, title: 'No picture', minutes: 8, coachIds: [] },
          { id: 'd2', drillId: null, title: 'Pictured', minutes: 8, coachIds: [], diagram },
        ],
      },
    ];
    expect(sessionTiles(blocks)).toEqual([
      { kind: 'drill', id: 'a', minutes: 20, title: 'Rondo', diagram, phase: 'main' },
      { kind: 'break', id: 'b', minutes: 5 },
      { kind: 'drill', id: 'c', minutes: 16, title: 'Pictured', diagram, phase: 'main' },
    ]);
    expect(drillCount(blocks)).toBe(2);
  });
});
