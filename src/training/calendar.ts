/**
 * The Treenit calendar and the regular practice slots as pure helpers (owner
 * 2026-12-07, plan section 13.10, #25 / #26):
 * - the month and week grids (Finnish weeks start on Monday; dates are
 *   YYYY-MM-DD in the coach's own time zone, stepped at local noon so a
 *   daylight-saving change never skips or repeats a day);
 * - the slots expanded into dates inside their period, days off left out;
 * - which slot dates have no practice planned yet ("Suunnittelematta");
 * - the marks of a day (practices, games, unplanned slots), in time order;
 * - the Home reminder (tomorrow / today) for an unplanned slot;
 * - "Treeniaika toistuu viikoittain": a practice's weekday, time, length and place as a slot.
 *
 * Nothing here reads storage: the callers pass the sessions, the saved games
 * and the schedule (from the training settings).
 */

import type { SavedGamesCollection } from '@/types';
import type { AppState } from '@/types/game';
import type { TrainingDayOff, TrainingSchedule, TrainingSession, TrainingSlot, TrainingSlotPeriod } from './types';

// ---------------------------------------------------------------------------
// Dates
// ---------------------------------------------------------------------------

const pad2 = (n: number) => String(n).padStart(2, '0');

/** A Date as YYYY-MM-DD in the device's own time zone. */
export const dateKey = (d: Date): string => `${d.getFullYear()}-${pad2(d.getMonth() + 1)}-${pad2(d.getDate())}`;

/** YYYY-MM-DD -> that day at local noon (never near a daylight-saving jump). */
export const noonOf = (date: string): Date => new Date(`${date}T12:00:00`);

export function addDays(date: string, days: number): string {
  const d = noonOf(date);
  d.setDate(d.getDate() + days);
  return dateKey(d);
}

/** ISO weekday: 1 = Monday ... 7 = Sunday. */
export const isoWeekday = (date: string): number => noonOf(date).getDay() || 7;

/** The Monday of the week the date falls in. */
export const weekStartOf = (date: string): string => addDays(date, 1 - isoWeekday(date));

/** The seven dates of the week (Monday ... Sunday). */
export const weekDates = (date: string): string[] => {
  const monday = weekStartOf(date);
  return Array.from({ length: 7 }, (_, i) => addDays(monday, i));
};

/** The ISO week number ("vk 50"). */
export function isoWeekNumber(date: string): number {
  const thursday = addDays(date, 4 - isoWeekday(date));
  const jan1 = `${thursday.slice(0, 4)}-01-01`;
  const days = Math.round((Date.parse(`${thursday}T12:00:00Z`) - Date.parse(`${jan1}T12:00:00Z`)) / 86_400_000);
  return Math.floor(days / 7) + 1;
}

/** The first day of a month (month 0-11) as YYYY-MM-DD. */
export const monthStart = (year: number, month: number): string => `${year}-${pad2(month + 1)}-01`;

/** A month moved by `delta` months: { year, month (0-11) }. */
export function shiftMonth(year: number, month: number, delta: number): { year: number; month: number } {
  const total = year * 12 + month + delta;
  return { year: Math.floor(total / 12), month: ((total % 12) + 12) % 12 };
}

/**
 * The month as whole weeks, Monday first: 4-6 rows of 7 dates, the days of the
 * previous / next month filling the first and last rows.
 */
export function monthGrid(year: number, month: number): string[][] {
  const first = monthStart(year, month);
  const next = shiftMonth(year, month, 1);
  const last = addDays(monthStart(next.year, next.month), -1);
  const weeks: string[][] = [];
  for (let monday = weekStartOf(first); monday <= last; monday = addDays(monday, 7)) {
    weeks.push(Array.from({ length: 7 }, (_, i) => addDays(monday, i)));
  }
  return weeks;
}

// ---------------------------------------------------------------------------
// Slots
// ---------------------------------------------------------------------------

/** HH:MM -> minutes from midnight; null when not a time. */
export function clockMinute(time: string | undefined): number | null {
  const m = /^(\d{2}):(\d{2})$/.exec(time ?? '');
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}

const clockText = (minute: number) => `${pad2(Math.floor(minute / 60))}:${pad2(minute % 60)}`;

/** A slot's length in minutes. */
export const slotMinutes = (slot: Pick<TrainingSlot, 'start' | 'end'>): number =>
  Math.max(0, (clockMinute(slot.end) ?? 0) - (clockMinute(slot.start) ?? 0));

export const isDayOff = (date: string, daysOff: readonly TrainingDayOff[]): boolean =>
  daysOff.some((d) => date >= d.from && date <= (d.to ?? d.from));

export const inSlotPeriod = (date: string, period: TrainingSlotPeriod | undefined): boolean =>
  !period || ((!period.from || date >= period.from) && (!period.to || date <= period.to));

/** One date a slot falls on. */
export interface SlotOccurrence {
  date: string;
  slot: TrainingSlot;
}

/** Every slot date from `from` to `to` (inclusive) inside the period, days off left out; in time order. */
export function slotOccurrences(schedule: TrainingSchedule, from: string, to: string): SlotOccurrence[] {
  const out: SlotOccurrence[] = [];
  if (schedule.slots.length === 0 || to < from) return out;
  for (let date = from; date <= to; date = addDays(date, 1)) {
    if (!inSlotPeriod(date, schedule.period) || isDayOff(date, schedule.daysOff)) continue;
    const weekday = isoWeekday(date);
    for (const slot of schedule.slots) if (slot.weekday === weekday) out.push({ date, slot });
  }
  return out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.slot.start.localeCompare(b.slot.start)));
}

/**
 * The slot dates with no practice planned. On each day a practice first takes
 * the slot that starts at its own time, then the remaining practices take the
 * remaining slots in time order (a practice moved to 17:30 still covers the
 * 17:00 slot). Cancelled practices plan nothing.
 */
export function unplannedOccurrences(
  schedule: TrainingSchedule,
  sessions: readonly TrainingSession[],
  from: string,
  to: string,
): SlotOccurrence[] {
  const byDate = new Map<string, TrainingSession[]>();
  for (const s of sessions) {
    if (s.status === 'cancelled' || s.date < from || s.date > to) continue;
    byDate.set(s.date, [...(byDate.get(s.date) ?? []), s]);
  }
  const occurrences = slotOccurrences(schedule, from, to);
  const out: SlotOccurrence[] = [];
  const days = new Map<string, SlotOccurrence[]>();
  for (const o of occurrences) days.set(o.date, [...(days.get(o.date) ?? []), o]);
  for (const [date, dayOccurrences] of days) {
    const left = [...(byDate.get(date) ?? [])].sort((a, b) => (a.startTime || '99:99').localeCompare(b.startTime || '99:99'));
    const open: SlotOccurrence[] = [];
    for (const o of dayOccurrences) {
      const exact = left.findIndex((s) => s.startTime === o.slot.start);
      if (exact >= 0) left.splice(exact, 1);
      else open.push(o);
    }
    out.push(...open.slice(left.length));
  }
  return out.sort((a, b) => (a.date !== b.date ? (a.date < b.date ? -1 : 1) : a.slot.start.localeCompare(b.slot.start)));
}

/** The first unplanned slot date from `today` on (within eight weeks), or null. */
export function nextUnplannedOccurrence(
  schedule: TrainingSchedule,
  sessions: readonly TrainingSession[],
  today: string,
  horizonDays = 56,
): SlotOccurrence | null {
  return unplannedOccurrences(schedule, sessions, today, addDays(today, horizonDays - 1))[0] ?? null;
}

// ---------------------------------------------------------------------------
// The calendar's marks
// ---------------------------------------------------------------------------

/** A game as the calendar shows it (from the saved games). */
export interface CalendarGame {
  id: string;
  date: string;
  /** HH:MM or ''. */
  time: string;
  opponent: string;
}

export type CalendarMark =
  | { kind: 'practice'; date: string; time: string; session: TrainingSession }
  | { kind: 'game'; date: string; time: string; game: CalendarGame }
  | { kind: 'unplanned'; date: string; time: string; slot: TrainingSlot };

const KIND_ORDER: Record<CalendarMark['kind'], number> = { practice: 0, unplanned: 1, game: 2 };

/** The saved games that have a date, as calendar games. */
export function calendarGames(saved: SavedGamesCollection | null | undefined): CalendarGame[] {
  const out: CalendarGame[] = [];
  for (const [id, game] of Object.entries(saved ?? {})) {
    const g = game as Partial<AppState> | null | undefined;
    const date = typeof g?.gameDate === 'string' ? g.gameDate.slice(0, 10) : '';
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) continue;
    const time = typeof g?.gameTime === 'string' && /^\d{2}:\d{2}/.test(g.gameTime) ? g.gameTime.slice(0, 5) : '';
    out.push({ id, date, time, opponent: (g?.opponentName ?? '').trim() });
  }
  return out;
}

/**
 * Every mark from `from` to `to`, by date: the practices, the games and - from
 * `today` on, never in the past - the slot dates not yet planned. A day's
 * marks are in time order (no time last); at the same time a practice comes
 * before a game.
 */
export function calendarMarks(
  sessions: readonly TrainingSession[],
  games: readonly CalendarGame[],
  schedule: TrainingSchedule,
  from: string,
  to: string,
  today: string,
): Map<string, CalendarMark[]> {
  const marks: CalendarMark[] = [];
  for (const session of sessions) {
    if (session.date >= from && session.date <= to) marks.push({ kind: 'practice', date: session.date, time: session.startTime, session });
  }
  for (const game of games) {
    if (game.date >= from && game.date <= to) marks.push({ kind: 'game', date: game.date, time: game.time, game });
  }
  const openFrom = from > today ? from : today;
  for (const o of unplannedOccurrences(schedule, sessions, openFrom, to)) {
    marks.push({ kind: 'unplanned', date: o.date, time: o.slot.start, slot: o.slot });
  }
  marks.sort((a, b) => (a.time || '99:99').localeCompare(b.time || '99:99') || KIND_ORDER[a.kind] - KIND_ORDER[b.kind]);
  const byDate = new Map<string, CalendarMark[]>();
  for (const m of marks) byDate.set(m.date, [...(byDate.get(m.date) ?? []), m]);
  return byDate;
}

/**
 * What tapping a day does (#25): its one practice opens; several practices,
 * or anything besides one unplanned slot, open the day's list; one unplanned
 * slot plans that slot; an empty day plans a practice on that date.
 */
export type DayAction =
  | { kind: 'open'; session: TrainingSession }
  | { kind: 'planSlot'; slot: TrainingSlot }
  | { kind: 'plan' }
  | { kind: 'list' };

export function dayAction(marks: readonly CalendarMark[]): DayAction {
  const practices = marks.filter((m): m is Extract<CalendarMark, { kind: 'practice' }> => m.kind === 'practice');
  if (marks.length === 0) return { kind: 'plan' };
  if (practices.length === 1 && marks.length === 1) return { kind: 'open', session: practices[0].session };
  if (marks.length === 1 && marks[0].kind === 'unplanned') return { kind: 'planSlot', slot: marks[0].slot };
  return { kind: 'list' };
}

// ---------------------------------------------------------------------------
// The Home reminder (#26: in the app only, no push notifications)
// ---------------------------------------------------------------------------

export interface SlotReminder {
  kind: 'today' | 'tomorrow';
  date: string;
  slot: TrainingSlot;
}

/**
 * An unplanned slot today that has not ended yet (the earliest), else one
 * tomorrow (the earliest); null when every slot of both days is planned.
 */
export function slotReminder(schedule: TrainingSchedule, sessions: readonly TrainingSession[], now: Date = new Date()): SlotReminder | null {
  const today = dateKey(now);
  const tomorrow = addDays(today, 1);
  const nowMinute = now.getHours() * 60 + now.getMinutes();
  const open = unplannedOccurrences(schedule, sessions, today, tomorrow);
  const todays = open.find((o) => o.date === today && nowMinute < (clockMinute(o.slot.end) ?? 24 * 60));
  if (todays) return { kind: 'today', date: today, slot: todays.slot };
  const tomorrows = open.find((o) => o.date === tomorrow);
  return tomorrows ? { kind: 'tomorrow', date: tomorrow, slot: tomorrows.slot } : null;
}

/**
 * Whether the reminder comes before the next planned practice (the Home row
 * shows whichever is sooner; with no next practice, the reminder).
 */
export function reminderComesFirst(reminder: SlotReminder, next: Pick<TrainingSession, 'date' | 'startTime'> | null): boolean {
  if (!next) return true;
  if (reminder.date !== next.date) return reminder.date < next.date;
  return reminder.slot.start < (next.startTime || '99:99');
}

// ---------------------------------------------------------------------------
// "Treeniaika toistuu viikoittain": a practice as a slot
// ---------------------------------------------------------------------------

/** The slot this practice is on: the same weekday and start time. */
export function matchingSlot(
  slots: readonly TrainingSlot[],
  session: Pick<TrainingSession, 'date' | 'startTime'>,
): TrainingSlot | undefined {
  if (!session.startTime) return undefined;
  const weekday = isoWeekday(session.date);
  return slots.find((s) => s.weekday === weekday && s.start === session.startTime);
}

/**
 * The practice's weekday, start, length and place as a slot (`id` kept when it
 * replaces one). Null without a start time. The end is capped at 23:59 (a slot
 * never runs past midnight); no length counts as one hour.
 */
export function slotFromSession(
  session: Pick<TrainingSession, 'date' | 'startTime' | 'durationMinutes' | 'location'>,
  id: string,
): TrainingSlot | null {
  const start = clockMinute(session.startTime);
  if (start === null || start >= 23 * 60 + 59) return null;
  const length = session.durationMinutes && session.durationMinutes > 0 ? session.durationMinutes : 60;
  const end = Math.min(start + length, 23 * 60 + 59);
  const location = session.location?.trim();
  return { id, weekday: isoWeekday(session.date), start: session.startTime, end: clockText(end), ...(location ? { location } : {}) };
}

/** The slots with this one in place of the slot on the same weekday and start (or added). Sorted. */
export function upsertSlot(slots: readonly TrainingSlot[], slot: TrainingSlot): TrainingSlot[] {
  const rest = slots.filter((s) => s.id !== slot.id && !(s.weekday === slot.weekday && s.start === slot.start));
  return [...rest, slot].sort((a, b) => a.weekday - b.weekday || a.start.localeCompare(b.start));
}
