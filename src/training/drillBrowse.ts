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
 * - "Teemaan sopivat harjoitteet" (#28): a tick list of the drills that suit
 *   the theme - no roles, no fixed structure - pre-ticked to fill the length.
 */

import { ageRank, filterByAge, fitsPlayers, hasTag, matchesDrillQuery, type AgeRange } from './drillLibraryLogic';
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
  /** The age filter (#31): drills for other ages are left out; those that suit the age come first. */
  age?: AgeRange | null;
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

/** Own drills first, then those that suit the age (#31), favourites first, then A-Z. */
function libraryOrder(age: AgeRange | null | undefined) {
  return (a: Drill, b: Drill): number => {
    const own = (d: Drill) => (d.source === 'own' ? 0 : 1);
    if (own(a) !== own(b)) return own(a) - own(b);
    if (ageRank(a, age) !== ageRank(b, age)) return ageRank(a, age) - ageRank(b, age);
    if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
    return byName(a, b);
  };
}

/** Theme matches: last time with this theme first, then the most used, then the library order. */
function themeOrder(ctx: PickerContext, age: AgeRange | null | undefined) {
  return (a: Drill, b: Drill) => {
    const last = (d: Drill) => (ctx.lastTheme.has(d.id) ? 0 : 1);
    if (last(a) !== last(b)) return last(a) - last(b);
    const used = (d: Drill) => ctx.usage.get(d.id)?.count ?? 0;
    if (used(a) !== used(b)) return used(b) - used(a);
    return libraryOrder(age)(a, b);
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
  if (filter.age && ageRank(drill, filter.age) === 2) return false;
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
        themeOrder(ctx, filter.age)(a, b),
    );
    return sorted.length > 0 ? [{ kind: 'filtered', drills: sorted }] : [];
  }
  const taken = new Set<string>();
  const take = (list: Drill[]) => {
    for (const d of list) taken.add(d.id);
    return list;
  };
  const sections: PickerSection[] = [];
  const themed = take(shown.filter((d) => matchesTheme(d, ctx.theme)).sort(themeOrder(ctx, filter.age)));
  if (themed.length > 0) sections.push({ kind: 'theme', drills: themed });
  const recent = take(
    shown
      .filter((d) => !taken.has(d.id) && ctx.usage.has(d.id))
      .sort((a, b) => (recency(a) === recency(b) ? libraryOrder(filter.age)(a, b) : recency(a) < recency(b) ? 1 : -1))
      .slice(0, RECENT_MAX),
  );
  if (recent.length > 0) sections.push({ kind: 'recent', drills: recent });
  for (const shelf of DRILL_SHELVES) {
    const list = shown.filter((d) => !taken.has(d.id) && shelfOf(d) === shelf).sort(libraryOrder(filter.age));
    if (list.length > 0) sections.push({ kind: 'shelf', shelf, drills: take(list) });
  }
  const rest = shown.filter((d) => !taken.has(d.id)).sort(libraryOrder(filter.age));
  if (rest.length > 0) sections.push({ kind: 'other', drills: rest });
  return sections;
}

// ---------------------------------------------------------------------------
// "Teemaan sopivat harjoitteet" (#15, reworked by #28 / #29)
// ---------------------------------------------------------------------------

/**
 * The theme's tick list (#28, owner 2026-12-07): no forced structure, no roles
 * (warm-up / theme drill / final game) - a coach may start with a game and end
 * with a warm-up kind of drill. Only the drills and what the library learned.
 */
export interface ThemeListContext {
  /** The coach's own drills and the starter drills. */
  drills: readonly Drill[];
  theme: ThemeMatch | null;
  usage: ReadonlyMap<string, DrillUse>;
  lastTheme: ReadonlySet<string>;
  /** The practice's ages (#31): drills for other ages are left out, those that suit them come first after own. */
  age?: AgeRange | null;
}

export interface ThemeList {
  /** Every drill that suits the theme: own first, then last time with this theme, the most used, favourites, A-Z. */
  matching: Drill[];
  /** The rest of the library (own first, the most used first): shown only when the theme has fewer than FEW_MATCHES. */
  others: Drill[];
  /** Nothing suited the practice's ages, so every drill is listed (#31: the screen says so). */
  ageFellBack?: boolean;
}

/** Fewer theme matches than this and "Muut harjoitteet" follows them. */
export const FEW_MATCHES = 3;
/** The "Harjoitteita" count chips (#29a). */
export const COUNT_CHIPS = [3, 4, 5, 6] as const;
/** The pre-tick never ticks more than this many (the largest count chip). */
export const PRETICK_MAX = 6;

/** A drill's own length (15 min when it has none). */
export const drillMinutes = (drill: Pick<Drill, 'durationMinutes'>): number => (drill.durationMinutes > 0 ? drill.durationMinutes : 15);

/** Own first, then those that suit the age (#31), last time with this theme, the most used, favourites, A-Z. */
function themeListOrder(ctx: ThemeListContext) {
  return (a: Drill, b: Drill): number => {
    const own = (d: Drill) => (d.source === 'own' ? 0 : 1);
    if (own(a) !== own(b)) return own(a) - own(b);
    if (ageRank(a, ctx.age) !== ageRank(b, ctx.age)) return ageRank(a, ctx.age) - ageRank(b, ctx.age);
    const last = (d: Drill) => (ctx.lastTheme.has(d.id) ? 0 : 1);
    if (last(a) !== last(b)) return last(a) - last(b);
    const used = (d: Drill) => ctx.usage.get(d.id)?.count ?? 0;
    if (used(a) !== used(b)) return used(b) - used(a);
    if (a.isFavorite !== b.isFavorite) return a.isFavorite ? -1 : 1;
    return byName(a, b);
  };
}

/** The theme's drills and, when there are few, the rest of the library (each drill once). */
export function themeDrillList(ctx: ThemeListContext): ThemeList {
  if (!ctx.theme) return { matching: [], others: [] };
  const order = themeListOrder(ctx);
  // The age filter never empties the list: with nothing for the age, every drill stays (#31).
  const { drills: pool, fellBack } = filterByAge(ctx.drills, ctx.age);
  const matching = pool.filter((d) => matchesTheme(d, ctx.theme)).sort(order);
  const others = matching.length < FEW_MATCHES ? pool.filter((d) => !matchesTheme(d, ctx.theme)).sort(order) : [];
  return { matching, others, ...(fellBack ? { ageFellBack: true } : {}) };
}

/** The list as shown: the matches, then "Muut harjoitteet" when there are few. */
export const shownDrills = (list: ThemeList): Drill[] => [...list.matching, ...list.others];

/**
 * The tick order: the list order, a goalkeeper drill only after the rest
 * unless the theme is goalkeeping (it rarely suits the whole team).
 */
const isKeeperOnly = (d: Drill, theme: ThemeMatch | null) => d.category === 'goalkeeping' && !theme?.tags.includes('goalkeeping');

function tickCandidates(list: readonly Drill[], theme: ThemeMatch | null, exclude: ReadonlySet<string>): Drill[] {
  const free = list.filter((d) => !exclude.has(d.id));
  return [...free.filter((d) => !isKeeperOnly(d, theme)), ...free.filter((d) => isKeeperOnly(d, theme))];
}

export interface TickOptions {
  /** Drills already in the practice: never ticked (not added twice). */
  exclude?: ReadonlySet<string>;
  /** When nothing fits, tick the first one anyway (an empty practice); off when the practice already has harjoitteet. */
  fallback?: boolean;
}

/**
 * What is ticked when the list opens (#28): in list order, each drill whose
 * own length still fits in `totalMinutes` (the practice's length, or what is
 * left of it when the practice already has harjoitteet), until it is filled
 * (at most PRETICK_MAX). Drills already in the practice are skipped. Nothing
 * fits -> the first one (only with `fallback`). A goalkeeper drill only for a
 * goalkeeping theme. Returns ids in list order.
 */
export function preTick(list: readonly Drill[], totalMinutes: number, theme: ThemeMatch | null, options: TickOptions = {}): string[] {
  const { exclude = new Set<string>(), fallback = true } = options;
  const candidates = tickCandidates(list, theme, exclude);
  const picked = new Set<string>();
  let sum = 0;
  for (const d of candidates.filter((x) => !isKeeperOnly(x, theme))) {
    if (picked.size >= PRETICK_MAX || sum >= totalMinutes) break;
    const m = drillMinutes(d);
    if (sum + m <= totalMinutes) {
      picked.add(d.id);
      sum += m;
    }
  }
  if (fallback && picked.size === 0 && candidates.length > 0) picked.add(candidates[0].id);
  return list.filter((d) => picked.has(d.id)).map((d) => d.id);
}

/**
 * "Harjoitteita: n" (#29a): the first n in list order (goalkeeper drills last
 * unless the theme is goalkeeping), skipping the drills already in the practice.
 */
export function tickFirst(list: readonly Drill[], n: number, theme: ThemeMatch | null, exclude: ReadonlySet<string> = new Set()): string[] {
  const picked = new Set(tickCandidates(list, theme, exclude).slice(0, Math.max(0, n)).map((d) => d.id));
  return list.filter((d) => picked.has(d.id)).map((d) => d.id);
}

/** Where a drill goes among the ticked ones: a warm-up first, a cool-down last, the rest in list order (U12). */
const PRACTICE_SLOT: Partial<Record<Drill['category'], number>> = { warmup: -1, cooldown: 1 };

/**
 * The ticked drills as the practice's harjoitteet (library copies with their
 * minutes): in list order, except that a ticked warm-up comes first and a
 * cool-down last (U12) - a default the coach can still reorder.
 */
export function tickedBlocks(list: readonly Drill[], ticked: ReadonlySet<string>, minutes: (drill: Drill) => number): ActivityBlock[] {
  return list
    .filter((d) => ticked.has(d.id))
    .map((d, i) => ({ d, i, slot: PRACTICE_SLOT[d.category] ?? 0 }))
    .sort((a, b) => a.slot - b.slot || a.i - b.i)
    .map(({ d }) => ({ ...activityFromDrill(d), minutes: minutes(d) }));
}
