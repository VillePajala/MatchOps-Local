/**
 * "Uusi harjoitustapahtuma teemasta" left without making the practice: back or
 * closing must not cost the theme, the age and the length, and neither may the
 * phone ending the app. Kept on this device per account, like the half-made
 * practices (practiceDraft.ts), until the drills are added to a practice, the
 * coach starts over or the day changes. Never synced.
 */

/** What the coach has ticked, for one theme (a new theme starts again from the pre-tick). */
export interface ThemePicks {
  themeKey: string;
  ticked: string[];
  /** Minutes set by a count chip or "Jaa aika tasan" (per practice: the library keeps its own). */
  minutes: Record<string, number>;
}

export interface ThemePracticeValues {
  /** The new practice's day (YYYY-MM-DD). */
  date: string;
  theme: string;
  /** The coach's own theme, as typed. */
  typed: string;
  minutes: number;
  ageValue: string;
  touched: ThemePicks | null;
}

export interface KeptThemePractice {
  /** How the sheet was opened (the "+", or one training time): only the same way in restores it. */
  source: string;
  /** The calendar day it was kept on. */
  day: string;
  values: ThemePracticeValues;
}

const keyOf = (userId: string | null | undefined) => `matchops.training.theme.${userId ?? 'local'}`;

const isText = (v: unknown): v is string => typeof v === 'string';

function readPicks(raw: unknown): ThemePicks | null {
  const value = raw as Partial<ThemePicks> | null | undefined;
  if (!value || !isText(value.themeKey) || !Array.isArray(value.ticked)) return null;
  const minutes = Object.entries(value.minutes ?? {}).filter((e): e is [string, number] => typeof e[1] === 'number');
  return { themeKey: value.themeKey, ticked: value.ticked.filter(isText), minutes: Object.fromEntries(minutes) };
}

/** What was left on this device today; anything older or unreadable is nothing. */
export function readKeptTheme(userId: string | null | undefined, day: string): KeptThemePractice | null {
  if (typeof window === 'undefined') return null;
  try {
    const raw = JSON.parse(window.localStorage.getItem(keyOf(userId)) ?? 'null') as Partial<KeptThemePractice> | null;
    const v = raw?.values as Partial<ThemePracticeValues> | undefined;
    if (!raw || !v || raw.day !== day || !isText(raw.source)) return null;
    if (!isText(v.date) || !isText(v.theme) || !isText(v.typed) || !isText(v.ageValue) || typeof v.minutes !== 'number') return null;
    return {
      source: raw.source,
      day,
      values: { date: v.date, theme: v.theme, typed: v.typed, minutes: v.minutes, ageValue: v.ageValue, touched: readPicks(v.touched) },
    };
  } catch {
    return null;
  }
}

/** null = nothing is left to continue. */
export function writeKeptTheme(userId: string | null | undefined, kept: KeptThemePractice | null): void {
  try {
    if (kept) window.localStorage.setItem(keyOf(userId), JSON.stringify(kept));
    else window.localStorage.removeItem(keyOf(userId));
  } catch {
    // Storage full or refused: the open sheet still holds the work.
  }
}
