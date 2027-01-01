/**
 * "Uusi harjoitustapahtuma teemasta" left without making the practice: back or
 * closing must not cost the theme, the age and the length. Kept in memory
 * (ModalProvider), like the new-match form (utils/keptNewGameForm), until the
 * drills are added to a practice, the coach starts over, the day changes or the
 * account does.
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
