/**
 * Finding a harjoite (plan section 13 #14) and a practice from a theme (#15),
 * as pure helpers:
 * - the browse categories ("hyllyt") the picker and the library show,
 *   mapped from the stored DrillCategory values;
 * - a session theme read as focus tags (the theme chips are the focus tags,
 *   #5, and a typed theme is matched by word stems in Finnish and English);
 * - what the library has learned from the coach's sessions: how often each
 *   drill was used, when last, and which drills the last practice with the
 *   same theme had (derived from the stored sessions: nothing new is stored);
 * - the picker's sections: theme matches, recently used, then by category;
 * - "Uusi harjoitus teemasta": a warm-up, 2-3 theme-matching harjoitteet and
 *   a final game whose minutes sum to the planned length, each swappable.
 */

import { fitsPlayers, hasTag, matchesDrillQuery } from './drillLibrary';
import { activityFromDrill } from './sessionBuilder';
import {
  DRILL_FOCUS_TAGS,
  isFixedFocusTag,
  type Drill,
  type DrillCategory,
  type DrillFocusTag,
  type ActivityBlock,
  type TrainingBlock,
  type TrainingSession,
} from './types';

// ---------------------------------------------------------------------------
// Browse categories
// ---------------------------------------------------------------------------

/**
 * The owner's browse categories (2026-12-06): Lämmittely & pallorutiinit,
 * Tekniikka, Pienpelit & rondot, Maalinteko, Pelit, Maalivahti. "Omat" (the
 * coach's own drills) is a source filter, not a category: every own drill
 * also sits on one of these.
 */
export const DRILL_SHELVES = ['warmup', 'technique', 'smallGames', 'finishing', 'games', 'goalkeeper'] as const;
export type DrillShelf = (typeof DRILL_SHELVES)[number];

/** Every stored category on one shelf; `other` on none (shown last, under "Muut"). */
export const SHELF_OF_CATEGORY: Record<DrillCategory, DrillShelf | null> = {
  warmup: 'warmup',
  physical: 'warmup',
  cooldown: 'warmup',
  technical: 'technique',
  small_sided_game: 'smallGames',
  rondo: 'smallGames',
  finishing: 'finishing',
  set_piece: 'finishing',
  game: 'games',
  tactical: 'games',
  goalkeeping: 'goalkeeper',
  other: null,
};

export const shelfOf = (drill: Pick<Drill, 'category'>): DrillShelf | null => SHELF_OF_CATEGORY[drill.category] ?? null;

/** The categories of a shelf, in DrillCategory order (the drill editor groups its choices by these). */
export const categoriesOfShelf = (shelf: DrillShelf): DrillCategory[] =>
  (Object.keys(SHELF_OF_CATEGORY) as DrillCategory[]).filter((c) => SHELF_OF_CATEGORY[c] === shelf);

// ---------------------------------------------------------------------------
// Theme <-> focus tags
// ---------------------------------------------------------------------------

const fold = (s: string) => s.toLocaleLowerCase('fi').normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

/**
 * Word stems that name each focus tag in a theme, Finnish and English. The
 * theme chips are the tags' own labels (Syöttäminen, Passing ...), and every
 * label holds its stem; a typed theme ("Syöttö ja liike", "Viimeistely")
 * matches the same way.
 */
const TAG_STEMS: Record<DrillFocusTag, string[]> = {
  warmup: ['lammit', 'pallorutiin', 'warm'],
  passing: ['syot', 'pass'],
  dribbling: ['kuljet', 'harhau', 'dribb', 'harhautu'],
  shooting: ['lauko', 'laukau', 'viimeist', 'maalinteko', 'maalin teko', 'shoot', 'finish'],
  defending: ['puolust', 'defend'],
  attacking: ['hyokka', 'attack'],
  transitions: ['siirtym', 'vastahyok', 'transit'],
  goalkeeping: ['maalivah', 'goalkeep', 'keeper'],
  small_sided: ['pienpel', 'rondo', 'small-sided', 'small sided'],
  physical: ['fyysi', 'kettery', 'nopeu', 'physical', 'agility', 'speed'],
};

/** A theme read for matching: the focus tags it names and its own words (for the coach's own tags). */
export interface ThemeMatch {
  /** Folded theme text. */
  text: string;
  tags: DrillFocusTag[];
}

/** The theme as focus tags, or null for no theme. */
export function readTheme(theme: string | undefined | null): ThemeMatch | null {
  const text = fold(theme ?? '');
  if (!text) return null;
  const tags = DRILL_FOCUS_TAGS.filter((tag) => TAG_STEMS[tag].some((stem) => text.includes(stem)));
  return { text, tags };
}

/** Whether a drill suits the theme: a focus tag the theme names, or an own tag the theme spells out. */
export function matchesTheme(drill: Pick<Drill, 'focusTags'>, theme: ThemeMatch | null): boolean {
  if (!theme) return false;
  if (theme.tags.some((tag) => hasTag(drill, tag))) return true;
  return (drill.focusTags ?? []).some((tag) => {
    if (isFixedFocusTag(tag)) return false;
    const own = fold(tag);
    return own.length >= 3 && (theme.text.includes(own) || own.includes(theme.text));
  });
}

/** Two themes are the same practice theme when they read the same (case and accents ignored). */
export const sameTheme = (a: string | undefined, b: string | undefined): boolean =>
  !!a?.trim() && !!b?.trim() && fold(a) === fold(b);

// ---------------------------------------------------------------------------
// What the library learns from the sessions (#15)
// ---------------------------------------------------------------------------

export interface DrillUse {
  /** In how many sessions the drill was put (a session counts once). */
  count: number;
  /** The latest such session's date (YYYY-MM-DD). */
  lastDate: string;
}

/** The library drill ids a session uses (single harjoitteet and those inside groups parts), each once. */
export function sessionDrillIds(blocks: readonly TrainingBlock[]): string[] {
  const ids = new Set<string>();
  for (const b of blocks) {
    if (b.type === 'activity') {
      if (b.drillId) ids.add(b.drillId);
    } else {
      for (const d of b.drills) if (d.drillId) ids.add(d.drillId);
    }
  }
  return [...ids];
}

/** How often and how lately each drill was used, from the coach's sessions (cancelled ones left out). */
export function drillUsage(sessions: readonly TrainingSession[]): Map<string, DrillUse> {
  const usage = new Map<string, DrillUse>();
  for (const s of sessions) {
    if (s.status === 'cancelled') continue;
    for (const id of sessionDrillIds(s.blocks)) {
      const use = usage.get(id);
      if (!use) usage.set(id, { count: 1, lastDate: s.date });
      else {
        use.count += 1;
        if (s.date > use.lastDate) use.lastDate = s.date;
      }
    }
  }
  return usage;
}

/**
 * The drills of the latest earlier practice with the same theme ("used last
 * time with this theme"). `excludeId` leaves out the session being planned.
 */
export function lastThemeDrillIds(
  sessions: readonly TrainingSession[],
  theme: string | undefined,
  excludeId?: string,
): Set<string> {
  if (!theme?.trim()) return new Set();
  const latest = sessions
    .filter((s) => s.id !== excludeId && s.status !== 'cancelled' && sameTheme(s.theme, theme))
    .sort((a, b) => (a.date !== b.date ? (a.date < b.date ? 1 : -1) : (b.startTime || '').localeCompare(a.startTime || '')))[0];
  return new Set(latest ? sessionDrillIds(latest.blocks) : []);
}

/** What a picker row says about the drill's use: last time with this theme, used n times, or never used. */
export type UsageNote = { kind: 'lastWithTheme' } | { kind: 'used'; count: number } | { kind: 'new' } | null;

export function usageNote(drill: Pick<Drill, 'id' | 'source'>, usage: ReadonlyMap<string, DrillUse>, lastTheme: ReadonlySet<string>): UsageNote {
  if (lastTheme.has(drill.id)) return { kind: 'lastWithTheme' };
  const use = usage.get(drill.id);
  if (use) return { kind: 'used', count: use.count };
  // "Never used" means something only for the coach's own library.
  return drill.source === 'own' ? { kind: 'new' } : null;
}

// ---------------------------------------------------------------------------
// The picker's sections (#14)
// ---------------------------------------------------------------------------

export interface PickerFilter {
  query?: string;
  /** A browse category, or "own" (the coach's own drills). */
  shelf?: DrillShelf | 'own' | null;
  tag?: string | null;
  players?: number | null;
}

export type PickerSection =
  | { kind: 'theme'; drills: Drill[] }
  | { kind: 'recent'; drills: Drill[] }
  | { kind: 'shelf'; shelf: DrillShelf; drills: Drill[] }
  | { kind: 'other'; drills: Drill[] }
  | { kind: 'filtered'; drills: Drill[] };

export interface PickerContext {
  theme: ThemeMatch | null;
  usage: ReadonlyMap<string, DrillUse>;
  /** The drills of the last practice with this theme. */
  lastTheme: ReadonlySet<string>;
  /** A fixed focus tag's label in the coach's language (search matches it too). */
  tagLabel?: (tag: string) => string;
}

/** "Recently used" shows at most this many. */
export const RECENT_MAX = 6;

const byName = (a: Drill, b: Drill) => a.name.localeCompare(b.name, 'fi', { sensitivity: 'base' }) || a.id.localeCompare(b.id);

/** Own drills first, favourites first, then A-Z. */
function libraryOrder(a: Drill, b: Drill): number {
  const own = (d: Drill) => (d.source === 'own' ? 0 : 1);
  if (own(a) !== own(b)) return own(a) - own(b);
  if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
  return byName(a, b);
}

/** Theme matches: last time with this theme first, then the most used, then the library order. */
function themeOrder(ctx: PickerContext) {
  return (a: Drill, b: Drill) => {
    const last = (d: Drill) => (ctx.lastTheme.has(d.id) ? 0 : 1);
    if (last(a) !== last(b)) return last(a) - last(b);
    const used = (d: Drill) => ctx.usage.get(d.id)?.count ?? 0;
    if (used(a) !== used(b)) return used(b) - used(a);
    return libraryOrder(a, b);
  };
}

/** Search over the name, the instructions, the points, the equipment and every tag (fixed ones by their label). */
export function matchesPickerQuery(drill: Drill, query: string, tagLabel?: (tag: string) => string): boolean {
  if (matchesDrillQuery(drill, query)) return true;
  if (!tagLabel) return false;
  const labels = (drill.focusTags ?? []).filter(isFixedFocusTag).map(tagLabel);
  if (labels.length === 0) return false;
  return matchesDrillQuery({ ...drill, focusTags: [...(drill.focusTags ?? []), ...labels] }, query);
}

function passes(drill: Drill, filter: PickerFilter, ctx: PickerContext): boolean {
  if (filter.shelf === 'own' && drill.source !== 'own') return false;
  if (filter.shelf && filter.shelf !== 'own' && shelfOf(drill) !== filter.shelf) return false;
  if (filter.tag && !hasTag(drill, filter.tag)) return false;
  if (filter.players && !fitsPlayers(drill, filter.players)) return false;
  return matchesPickerQuery(drill, filter.query ?? '', ctx.tagLabel);
}

/**
 * The picker's list (#14). Browsing (no category chosen): "Teemaan sopivat"
 * (when the practice has a theme), "Viimeksi käytetyt", then every category
 * in order and "Muut" - each drill once, in the first section it belongs
 * to; the search, tag and player filters narrow every section. A category
 * (or "Omat") chosen: one list, theme matches and recently used first.
 * Empty sections are left out.
 */
export function pickerSections(drills: readonly Drill[], filter: PickerFilter, ctx: PickerContext): PickerSection[] {
  const shown = drills.filter((d) => passes(d, filter, ctx));
  const recency = (d: Drill) => ctx.usage.get(d.id)?.lastDate ?? '';
  if (filter.shelf) {
    const theme = (d: Drill) => (matchesTheme(d, ctx.theme) ? 0 : 1);
    const sorted = [...shown].sort(
      (a, b) =>
        theme(a) - theme(b) ||
        (recency(a) === recency(b) ? 0 : recency(a) < recency(b) ? 1 : -1) ||
        themeOrder(ctx)(a, b),
    );
    return sorted.length > 0 ? [{ kind: 'filtered', drills: sorted }] : [];
  }
  const taken = new Set<string>();
  const take = (list: Drill[]) => {
    for (const d of list) taken.add(d.id);
    return list;
  };
  const sections: PickerSection[] = [];
  const themed = take(shown.filter((d) => matchesTheme(d, ctx.theme)).sort(themeOrder(ctx)));
  if (themed.length > 0) sections.push({ kind: 'theme', drills: themed });
  const recent = take(
    shown
      .filter((d) => !taken.has(d.id) && ctx.usage.has(d.id))
      .sort((a, b) => (recency(a) === recency(b) ? libraryOrder(a, b) : recency(a) < recency(b) ? 1 : -1))
      .slice(0, RECENT_MAX),
  );
  if (recent.length > 0) sections.push({ kind: 'recent', drills: recent });
  for (const shelf of DRILL_SHELVES) {
    const list = shown.filter((d) => !taken.has(d.id) && shelfOf(d) === shelf).sort(libraryOrder);
    if (list.length > 0) sections.push({ kind: 'shelf', shelf, drills: take(list) });
  }
  const rest = shown.filter((d) => !taken.has(d.id)).sort(libraryOrder);
  if (rest.length > 0) sections.push({ kind: 'other', drills: rest });
  return sections;
}

// ---------------------------------------------------------------------------
// "Uusi harjoitus teemasta" (#15)
// ---------------------------------------------------------------------------

/** A suggested practice's three kinds of place: the warm-up, the theme's harjoitteet, the final game. */
export type SuggestSlot = 'warmup' | 'main' | 'final';

export interface SuggestedItem {
  slot: SuggestSlot;
  drill: Drill;
  minutes: number;
  /** The drill's focus tags match the theme (a main harjoite may not when the library has too few). */
  themeMatch: boolean;
}

export interface SuggestContext {
  /** The coach's own drills and the starter drills. */
  drills: readonly Drill[];
  theme: ThemeMatch | null;
  usage: ReadonlyMap<string, DrillUse>;
  lastTheme: ReadonlySet<string>;
  /** The expected player count, when known: drills for that many come first. */
  players?: number;
}

const WARMUP_CATEGORIES: readonly DrillCategory[] = ['warmup', 'physical'];
const FINAL_CATEGORIES: readonly DrillCategory[] = ['game', 'small_sided_game'];
const NOT_MAIN: readonly DrillCategory[] = ['warmup', 'physical', 'cooldown', 'game'];

function eligible(drill: Drill, slot: SuggestSlot, theme: ThemeMatch | null): boolean {
  if (slot === 'warmup') return WARMUP_CATEGORIES.includes(drill.category);
  if (slot === 'final') return FINAL_CATEGORIES.includes(drill.category);
  if (NOT_MAIN.includes(drill.category)) return false;
  // A goalkeeper drill is a main harjoite only in a goalkeeping practice.
  return drill.category !== 'goalkeeping' || !!theme?.tags.includes('goalkeeping');
}

/**
 * How well a drill fits a place: the theme first, then what the library
 * learned (last time with this theme, how often used), the player count,
 * the coach's own and favourites; a real game before a small-sided one at
 * the end. Higher is better.
 */
function score(drill: Drill, slot: SuggestSlot, ctx: SuggestContext): number {
  let s = 0;
  if (matchesTheme(drill, ctx.theme)) s += 1000;
  if (ctx.lastTheme.has(drill.id)) s += 300;
  s += Math.min(ctx.usage.get(drill.id)?.count ?? 0, 5) * 20;
  if (ctx.players && (drill.playersMin !== undefined || drill.playersMax !== undefined)) s += fitsPlayers(drill, ctx.players) ? 100 : -200;
  if (drill.source === 'own') s += 50;
  if (drill.isFavorite) s += 30;
  if (drill.diagram) s += 10;
  if (slot === 'final' && drill.category === 'game') s += 400;
  return s;
}

/** The drills that can fill a place, best first (ties: A-Z). */
export function slotCandidates(slot: SuggestSlot, ctx: SuggestContext): Drill[] {
  return ctx.drills
    .filter((d) => eligible(d, slot, ctx.theme))
    .map((d) => ({ d, s: score(d, slot, ctx) }))
    .sort((a, b) => b.s - a.s || byName(a.d, b.d))
    .map((x) => x.d);
}

const STEP = 5;
const baseMinutes = (drill: Drill) => (drill.durationMinutes > 0 ? drill.durationMinutes : 15);

/**
 * Minutes that sum exactly to `total`: each drill's own length scaled to fit,
 * in steps of 5 (at least 5 each while the total allows), the difference
 * taken from / given to the main harjoitteet first. `total` <= 0 keeps them.
 */
export function fitMinutes(base: readonly number[], total: number, mainIndexes: readonly number[] = []): number[] {
  if (base.length === 0) return [];
  if (!(total > 0)) return [...base];
  const sum = base.reduce((a, b) => a + b, 0) || base.length;
  const floor = total >= STEP * base.length ? STEP : 1;
  const out = base.map((m) => Math.max(floor, Math.round(((m || 1) * total) / sum / STEP) * STEP));
  const order = [...mainIndexes, ...base.map((_, i) => i).filter((i) => !mainIndexes.includes(i))];
  for (let guard = 0; guard < 1000; guard++) {
    const diff = total - out.reduce((a, b) => a + b, 0);
    if (diff === 0) break;
    const step = Math.min(STEP, Math.abs(diff));
    if (diff > 0) {
      // Give to the shortest main harjoite (then the others).
      const i = order.reduce((best, j) => (out[j] < out[best] ? j : best), order[0]);
      out[i] += step;
    } else {
      // Take from the longest main harjoite that can spare it (then the others).
      const can = order.filter((j) => out[j] > floor);
      if (can.length === 0) break;
      const i = can.reduce((best, j) => (out[j] > out[best] ? j : best), can[0]);
      out[i] -= Math.min(step, out[i] - floor);
    }
  }
  return out;
}

/** How many theme harjoitteet a practice of this length gets (2 or 3). */
export const mainCount = (totalMinutes: number): number => (totalMinutes >= 75 ? 3 : 2);

/**
 * A full practice for the theme (#15): a warm-up, 2-3 harjoitteet that suit
 * the theme (other main drills only when the library has too few) and a final
 * game, the minutes summing to `totalMinutes`. A place the library cannot
 * fill is left out.
 */
export function suggestPractice(ctx: SuggestContext, totalMinutes: number): SuggestedItem[] {
  const used = new Set<string>();
  const first = (slot: SuggestSlot) => {
    const d = slotCandidates(slot, ctx).find((x) => !used.has(x.id));
    if (d) used.add(d.id);
    return d;
  };
  const picks: { slot: SuggestSlot; drill: Drill }[] = [];
  const warmup = first('warmup');
  if (warmup) picks.push({ slot: 'warmup', drill: warmup });
  for (let i = 0; i < mainCount(totalMinutes); i++) {
    const d = first('main');
    if (d) picks.push({ slot: 'main', drill: d });
  }
  const final = first('final');
  if (final) picks.push({ slot: 'final', drill: final });
  const minutes = fitMinutes(
    picks.map((p) => baseMinutes(p.drill)),
    totalMinutes,
    picks.map((p, i) => (p.slot === 'main' ? i : -1)).filter((i) => i >= 0),
  );
  return picks.map((p, i) => ({ ...p, minutes: minutes[i], themeMatch: matchesTheme(p.drill, ctx.theme) }));
}

/**
 * "Vaihda" (one tap): the next drill for the same place that is not already
 * in the practice, wrapping round; the minutes stay. Unchanged when there is
 * no other.
 */
export function swapSuggestion(items: readonly SuggestedItem[], index: number, ctx: SuggestContext): SuggestedItem[] {
  const item = items[index];
  if (!item) return [...items];
  const others = new Set(items.filter((_, i) => i !== index).map((x) => x.drill.id));
  const list = slotCandidates(item.slot, ctx).filter((d) => !others.has(d.id));
  // Another theme-matching drill when there is one; any other only when there is none.
  const matching = list.filter((d) => matchesTheme(d, ctx.theme));
  const pool = matching.some((d) => d.id !== item.drill.id) ? matching : list;
  const at = pool.findIndex((d) => d.id === item.drill.id);
  const next = pool[(at + 1) % pool.length];
  if (!next || next.id === item.drill.id) return [...items];
  return items.map((x, i) => (i === index ? { ...x, drill: next, themeMatch: matchesTheme(next, ctx.theme) } : x));
}

/** The suggestion as the practice's harjoitteet (library copies with the fitted minutes). */
export function suggestionBlocks(items: readonly SuggestedItem[]): ActivityBlock[] {
  return items.map((x) => ({ ...activityFromDrill(x.drill), minutes: x.minutes }));
}
