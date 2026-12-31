/**
 * The Tapahtumat page and the Home practice card (r5 design 4, owner
 * 2026-12-11): what the hero card shows, the "Tulossa" agenda and the drill
 * tiles. Pure functions; the components are in PracticeHero.tsx and
 * TrainingHomePanel.tsx.
 *
 * - The hero: the next practice (until its planned end or until it is held, as
 *   nextTrainingSession) or the next practice slot with nothing planned,
 *   whichever comes first.
 * - The agenda ("Tulossa"): the practices from today on, the games and the
 *   unplanned slot dates of the next four weeks, in time order; the hero's
 *   item is not repeated.
 * - Never an advance sign-up count: the expected player count or nothing.
 */

import { addDays, clockMinute, slotMinutes, unplannedOccurrences, type CalendarGame, type SlotOccurrence } from './calendar';
import { blocksTotalMinutes, localDate, nextTrainingSession, sessionForSlot } from './sessionBuilder';
import type { DrillDiagram, TrainingBlock, TrainingBlockPhase, TrainingSchedule, TrainingSession } from './types';

/** How far ahead the agenda shows the games and the unplanned slots (the practices: all). */
export const AGENDA_HORIZON_DAYS = 28;
/** How far ahead the hero looks for an unplanned slot. */
const HERO_SLOT_HORIZON_DAYS = 56;

export type HeroItem =
  | { kind: 'session'; session: TrainingSession }
  /** An unplanned slot date; `draft` is the practice it would become (time, place, expected count). */
  | { kind: 'slot'; occurrence: SlotOccurrence; draft: TrainingSession };

const minuteOfDay = (now: Date) => now.getHours() * 60 + now.getMinutes();

/**
 * Whether today's practice is over (its start + length passed). A practice with no time lasts the day.
 * A held practice (r38 A1) is over at once: it leaves the hero and Tulossa and shows under Menneet.
 */
export function sessionOver(session: TrainingSession, now: Date = new Date()): boolean {
  if (session.status === 'done') return true;
  const today = localDate(now);
  if (session.date !== today) return session.date < today;
  const start = clockMinute(session.startTime);
  if (start === null) return false;
  const length = session.durationMinutes ?? blocksTotalMinutes(session.blocks);
  return minuteOfDay(now) >= start + Math.max(length, 1);
}

/** The unplanned slot dates from now on (today's only until the slot ends), within `days`. */
function openSlots(schedule: TrainingSchedule, sessions: readonly TrainingSession[], now: Date, days: number): SlotOccurrence[] {
  const today = localDate(now);
  const nowMinute = minuteOfDay(now);
  return unplannedOccurrences(schedule, sessions, today, addDays(today, days - 1)).filter(
    (o) => o.date !== today || nowMinute < (clockMinute(o.slot.end) ?? 24 * 60),
  );
}

const sameOccurrence = (a: SlotOccurrence, b: SlotOccurrence) => a.date === b.date && a.slot.id === b.slot.id;

/** The hero card's item: the next practice or the next unplanned slot, whichever is first; null when neither. */
export function heroItem(
  sessions: readonly TrainingSession[],
  schedule: TrainingSchedule,
  now: Date = new Date(),
  /** A practice running now: it has its own row, so the hero shows the one after it (r36). */
  runningId?: string | null,
): HeroItem | null {
  const next = nextTrainingSession(sessions, now, runningId);
  const slot = openSlots(schedule, sessions, now, HERO_SLOT_HORIZON_DAYS)[0];
  const slotFirst =
    !!slot && (!next || slot.date < next.date || (slot.date === next.date && slot.slot.start < (next.startTime || '99:99')));
  if (slot && slotFirst) return { kind: 'slot', occurrence: slot, draft: sessionForSlot(sessions, slot) };
  return next ? { kind: 'session', session: next } : null;
}

/** The hero's date and start time. */
export function heroWhen(item: HeroItem): { date: string; time: string } {
  return item.kind === 'session'
    ? { date: item.session.date, time: item.session.startTime }
    : { date: item.occurrence.date, time: item.occurrence.slot.start };
}

/** The hero's length in minutes (the planned length, else the harjoitteet; a slot's own length); 0 when unknown. */
export function heroMinutes(item: HeroItem): number {
  if (item.kind === 'slot') return slotMinutes(item.occurrence.slot);
  return item.session.durationMinutes ?? blocksTotalMinutes(item.session.blocks);
}

/** Whether today is a practice day for Home: the hero's item is today. */
export const isPracticeToday = (item: HeroItem | null, now: Date = new Date()): boolean =>
  !!item && heroWhen(item).date === localDate(now);

export type AgendaItem =
  | { kind: 'session'; date: string; time: string; session: TrainingSession }
  | { kind: 'game'; date: string; time: string; game: CalendarGame }
  | { kind: 'slot'; date: string; time: string; occurrence: SlotOccurrence };

const KIND_ORDER: Record<AgendaItem['kind'], number> = { session: 0, slot: 1, game: 2 };

/**
 * "Tulossa": the practices still ahead (never cancelled ones), the games of
 * the next four weeks and the unplanned slot dates of the next four weeks, in
 * time order; the hero's item left out.
 */
export function agendaItems(
  sessions: readonly TrainingSession[],
  games: readonly CalendarGame[],
  schedule: TrainingSchedule,
  hero: HeroItem | null,
  now: Date = new Date(),
  /** A practice running now has its own row: not listed as coming (r36). */
  runningId?: string | null,
): AgendaItem[] {
  const today = localDate(now);
  const until = addDays(today, AGENDA_HORIZON_DAYS - 1);
  const out: AgendaItem[] = [];
  for (const s of sessions) {
    if (s.status === 'cancelled' || s.date < today || sessionOver(s, now)) continue;
    if (hero?.kind === 'session' && hero.session.id === s.id) continue;
    if (runningId && s.id === runningId) continue;
    out.push({ kind: 'session', date: s.date, time: s.startTime, session: s });
  }
  for (const g of games) {
    if (g.date >= today && g.date <= until) out.push({ kind: 'game', date: g.date, time: g.time, game: g });
  }
  for (const o of openSlots(schedule, sessions, now, AGENDA_HORIZON_DAYS)) {
    if (hero?.kind === 'slot' && sameOccurrence(hero.occurrence, o)) continue;
    out.push({ kind: 'slot', date: o.date, time: o.slot.start, occurrence: o });
  }
  return out.sort(
    (a, b) =>
      (a.date !== b.date ? (a.date < b.date ? -1 : 1) : 0) ||
      (a.time || '99:99').localeCompare(b.time || '99:99') ||
      KIND_ORDER[a.kind] - KIND_ORDER[b.kind],
  );
}

/** The practices already behind (before today, or today and over), newest first. */
export function pastSessions(sessions: readonly TrainingSession[], now: Date = new Date()): TrainingSession[] {
  return sessions
    .filter((s) => sessionOver(s, now))
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (b.startTime || '').localeCompare(a.startTime || '')));
}

/** One tile of a practice's drill strip: a drill (its first picture, if any) or a break (a blue drop). */
export type SessionTile =
  | {
      kind: 'drill';
      id: string;
      minutes: number;
      title: string;
      diagram: DrillDiagram | null;
      phase: TrainingBlockPhase;
      /** A rasti: its set's id (r35 rule 19: the set's tiles sit in one bracket). */
      rasti?: string;
    }
  | { kind: 'break'; id: string; minutes: number };

/** The practice's harjoitteet as tiles, in order. A part in groups shows its first harjoite with a picture. */
export function sessionTiles(blocks: readonly TrainingBlock[]): SessionTile[] {
  return blocks.map((b): SessionTile => {
    if (b.phase === 'break') return { kind: 'break', id: b.id, minutes: b.minutes };
    if (b.type === 'activity')
      return { kind: 'drill', id: b.id, minutes: b.minutes, title: b.title ?? '', diagram: b.diagram ?? null, phase: b.phase, ...(b.rasti ? { rasti: b.rasti.section } : {}) };
    const pictured = b.drills.find((d) => d.diagram);
    return { kind: 'drill', id: b.id, minutes: b.minutes, title: pictured?.title ?? b.drills[0]?.title ?? '', diagram: pictured?.diagram ?? null, phase: b.phase };
  });
}

/** How many harjoitteet a practice has (a break is not one). */
export const drillCount = (blocks: readonly TrainingBlock[]): number => blocks.filter((b) => b.phase !== 'break').length;

/** Days from today to `date` (0 = today). */
export function daysAway(date: string, today: string): number {
  return Math.round((Date.parse(`${date}T12:00:00Z`) - Date.parse(`${today}T12:00:00Z`)) / 86_400_000);
}
