/**
 * Opponent names: normalisation, variant grouping and canonical spelling.
 *
 * WHY THIS IS NOT FUZZY MATCHING. The obvious tool for "IPS" vs "Ips" is an
 * edit distance, and it is the wrong tool. Finnish clubs name teams club +
 * colour - "IPS/Punainen", "IPS/Sininen" - so two genuinely different teams
 * differ by one word out of two. Every similarity score rates those as near
 * identical and would offer to merge two real squads, which is a worse bug
 * than the typo it fixes.
 *
 * So: normalise, then require an EXACT match. Not similar - identical after
 * normalising. Zero false positives by construction, no threshold to tune,
 * and every grouping is explainable to a coach in one line.
 *
 *   IPS / Ips / ips                        -> "ips"           one team
 *   IPS/Sininen / IPS Sininen / IPS - Sininen -> "ips sininen" one team
 *   IPS/Punainen                           -> "ips punainen"  NEVER merged
 *
 * What it deliberately does not catch: real typos ("IPS Punaienn"), and
 * "IPS" vs "IPS Punainen", which is genuinely ambiguous - shorthand, or the
 * club versus one of its teams. Not this module's call.
 *
 * Diacritics are NOT stripped. Folding a->ä would merge genuinely different
 * Finnish words, and coaches type on Finnish keyboards.
 *
 * These are STRING LABELS, never entities (owner, 2026-09-11: "that is what
 * they are, just string labels"). Give an opponent an id and someone will
 * join stats on it, silently merging the harraste IPS Punainen with the
 * kilpa one - two different squads behind one stable club name.
 *
 * @module opponentNames
 * @category Utils
 */

/** Separators coaches use interchangeably between a club and its team suffix. */
const SEPARATORS = /[/\-‐-―]+/g;

/**
 * The comparison key for an opponent name. Never shown to a coach and never
 * stored - it exists only to decide whether two spellings are the same name.
 */
export function normalizeOpponentName(raw: string | null | undefined): string {
  if (!raw) return '';
  return raw
    .replace(SEPARATORS, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .toLocaleLowerCase('fi');
}

/** True when two spellings denote the same name (see the module note). */
export function isSameOpponent(a: string | null | undefined, b: string | null | undefined): boolean {
  const na = normalizeOpponentName(a);
  return na !== '' && na === normalizeOpponentName(b);
}

/**
 * The spelling already in use for this name, if any.
 *
 * Powers entry-time prevention, which is the cheaper half of the feature:
 * stopping "Ips" from being added when "IPS" is already in the pool beats
 * cleaning it up afterwards. Returns the POOL's spelling so the caller can
 * offer it, or null when the name is genuinely new.
 */
export function findExistingSpelling(candidate: string, pool: readonly string[]): string | null {
  const key = normalizeOpponentName(candidate);
  if (!key) return null;
  return pool.find((name) => normalizeOpponentName(name) === key) ?? null;
}

/**
 * Add a name to a list unless some spelling of it is already there.
 *
 * Returns the list unchanged when the name is a duplicate, so callers can
 * compare by reference to tell whether anything happened.
 */
export function addOpponentToList(list: readonly string[], name: string): string[] {
  const trimmed = name.trim();
  if (!trimmed) return list as string[];
  if (findExistingSpelling(trimmed, list)) return list as string[];
  return [...list, trimmed];
}

/**
 * Every opponent name a coach has used, as one pool for suggestions and
 * adoption: the competition lists they curated first, then whatever they
 * typed into past games, most-used spelling of each. Derived, never stored -
 * a global opponent list with an edit button is the first step back toward
 * treating opponents as entities, which the design rejects. Shared by the
 * game form (ClubModalsHost) and the added-game form (PlayerStatsView), so
 * the two boxes draw from one pool.
 */
export function knownOpponentPool(
  seasons: ReadonlyArray<{ opponents?: readonly string[] | null }>,
  games: ReadonlyArray<{ opponentName?: string | null } | null | undefined>,
  tournaments: ReadonlyArray<TournamentWithSeriesOpponents> = [],
): string[] {
  return [
    ...preferredSpellings(curatedOpponentNames(seasons, tournaments)),
    ...preferredSpellings(games.map((g) => g?.opponentName ?? '')),
  ].reduce<string[]>((kept, name) => addOpponentToList(kept, name), []);
}

/** The shape the helpers below read from a tournament: its levels' lists. */
export type TournamentWithSeriesOpponents = {
  series?: ReadonlyArray<{ id: string; opponents?: readonly string[] | null }> | null;
};

/**
 * Every curated name, as occurrences: the leagues' lists, then each
 * tournament level's list. Every reader of "the names a coach listed on
 * purpose" goes through here, so a level's list counts wherever a league's
 * does - suggestions, spelling adoption, the variant sweep.
 */
export function curatedOpponentNames(
  seasons: ReadonlyArray<{ opponents?: readonly string[] | null }> | null | undefined,
  tournaments: ReadonlyArray<TournamentWithSeriesOpponents> | null | undefined,
): string[] {
  return [
    ...(seasons ?? []).flatMap((s) => s.opponents ?? []),
    ...(tournaments ?? []).flatMap((tt) => (tt.series ?? []).flatMap((se) => se.opponents ?? [])),
  ];
}

/**
 * The curated list for the competition a game is being created in: the
 * league's list, or the chosen level's list in a tournament. A tournament
 * without a level chosen (or without levels at all) has none - the owner kept
 * tournament lists per level (2026-12-07).
 */
export function competitionOpponents(
  pick: { seasonId?: string | null; tournamentId?: string | null; seriesId?: string | null },
  seasons: ReadonlyArray<{ id: string; opponents?: readonly string[] | null }>,
  tournaments: ReadonlyArray<{ id: string } & TournamentWithSeriesOpponents>,
): string[] {
  if (pick.seasonId) {
    return [...(seasons.find((s) => s.id === pick.seasonId)?.opponents ?? [])];
  }
  if (pick.tournamentId && pick.seriesId) {
    const tournament = tournaments.find((tt) => tt.id === pick.tournamentId);
    return [...(tournament?.series?.find((se) => se.id === pick.seriesId)?.opponents ?? [])];
  }
  return [];
}

/**
 * Opponent names each competition has ALREADY MET, keyed by season or
 * tournament id, most-used spelling of each. Derived from the games, never
 * stored: a season's curated list is usually empty, but games record who was
 * played, so the list grows one fixture at a time.
 */
export function playedOpponentsByCompetition(
  games: ReadonlyArray<{ opponentName?: string | null; seasonId?: string | null; tournamentId?: string | null } | null | undefined>,
): Record<string, string[]> {
  // Every occurrence first, ranked after, so the spelling a competition offers
  // is the one it has used most.
  const occurrences: Record<string, string[]> = {};
  for (const game of games) {
    const name = game?.opponentName ?? '';
    if (!name.trim()) continue;
    for (const id of [game?.seasonId, game?.tournamentId]) {
      if (!id) continue;
      (occurrences[id] ??= []).push(name);
    }
  }
  return Object.fromEntries(
    Object.entries(occurrences).map(([id, names]) => [id, preferredSpellings(names)]),
  );
}

/**
 * The opponent chips under a game's opponent field, most likely first: the
 * competition's own teams (the league's curated list, then the teams it has
 * played), then every other name the coach has used. The same order in the
 * new-game form and in "Luo kaikki pelit".
 */
export function opponentSuggestions(input: {
  /** The chosen competition's curated list (competitionOpponents). */
  curated?: readonly string[];
  /** The teams the chosen competition has already played. */
  played?: readonly string[];
  /** Every name the coach has used anywhere (knownOpponentPool). */
  known?: readonly string[];
}): string[] {
  return [...(input.curated ?? []), ...(input.played ?? []), ...(input.known ?? [])].reduce<string[]>(
    (kept, name) => addOpponentToList(kept, name),
    [],
  );
}

/** What the last blur did to a field, so the coach's second attempt can refuse it. */
export interface SpellingAdoption {
  /** A spelling the coach kept over the adopted one; never overridden again. */
  insisted: string | null;
  /** The last adoption: what they typed and what it became. */
  last: { typed: string; adopted: string } | null;
}
export const NO_ADOPTION: SpellingAdoption = { insisted: null, last: null };

/**
 * Settle a typed name on the spelling already in use, where one exists, and
 * let the coach refuse it by typing theirs again.
 *
 * First blur of "ips" with "IPS" in the pool becomes "IPS", visibly, while
 * the coach still looks at the field. If they then type "ips" once more and
 * leave the field again, that is their answer: it stays "ips" from then on.
 * A genuinely new name passes through untouched. Matching is exact after
 * normalising, never fuzzy, so "IPS/Punainen" is never adopted onto
 * "IPS/Sininen".
 *
 * Pure, so every name box applies one rule and the rule has one test.
 */
export function settleSpelling(state: SpellingAdoption, raw: string, pool: readonly string[]): { value: string; state: SpellingAdoption } {
  const typed = raw.trim();
  if (!typed) return { value: typed, state };
  if (state.insisted === typed) return { value: typed, state };
  const existing = findExistingSpelling(typed, pool);
  if (!existing || existing === typed) return { value: typed, state: { ...state, last: null } };
  if (state.last && state.last.typed === typed) return { value: typed, state: { insisted: typed, last: null } };
  return { value: existing, state: { ...state, last: { typed, adopted: existing } } };
}

/**
 * One spelling per name, chosen the way the sweep tool chooses its suggestion:
 * MOST USED, ties broken by first appearance.
 *
 * WHY THIS EXISTS. Both halves of the feature answer "which spelling is the
 * real one", and they must not answer it differently. The sweep tool ranks by
 * use. Entry-time adoption used to take whatever `find` hit first in a pool
 * assembled from saved games in database order - so a spelling typed once
 * could outrank one typed six times, and the field would pull a coach back
 * onto a variant the sweep tool was simultaneously offering to replace.
 *
 * Ranking the pool fixes that at the source rather than at each call site:
 * `findExistingSpelling` still returns the first match, but the first match is
 * now the most-used one. A one-off typo is outvoted as soon as the name is
 * typed correctly more often than not.
 *
 * Input is every occurrence, not a deduplicated list - the repetition is what
 * produces the ranking. Names with a single spelling pass through unchanged.
 */
export function preferredSpellings(occurrences: readonly string[]): string[] {
  const byName = new Map<string, { counts: Map<string, number>; firstSeen: string[] }>();

  for (const raw of occurrences) {
    const spelling = (raw ?? '').trim();
    const key = normalizeOpponentName(spelling);
    if (!key) continue;
    let entry = byName.get(key);
    if (!entry) {
      entry = { counts: new Map(), firstSeen: [] };
      byName.set(key, entry);
    }
    if (!entry.counts.has(spelling)) entry.firstSeen.push(spelling);
    entry.counts.set(spelling, (entry.counts.get(spelling) ?? 0) + 1);
  }

  // Map order is the order names were first seen, so the returned list keeps a
  // stable, explainable sequence rather than jumping about as counts change.
  return [...byName.values()].map(({ counts, firstSeen }) =>
    firstSeen.reduce((best, spelling) =>
      (counts.get(spelling) ?? 0) > (counts.get(best) ?? 0) ? spelling : best,
    ),
  );
}

/** One opponent, however it is spelled, with how much it is used. */
export interface OpponentUsage {
  /** The normalised key. Not for display; identifies the name for a rename. */
  key: string;
  /** The spelling to show: the most used, ties broken by first appearance. */
  spelling: string;
  /** Total occurrences across every spelling of this name. */
  count: number;
  /** How many distinct spellings exist. More than one means a conflict. */
  variants: number;
}

/**
 * Every opponent this coach has, one row each, most used first.
 *
 * WHY THIS IS SEPARATE FROM groupOpponentVariants. That function answers "what
 * is inconsistent" and deliberately drops any name written only one way. But a
 * name can be consistently WRONG - captured badly on its first use and then
 * repeated - and such a name is invisible to a conflict list by definition.
 * Without this, the app could tidy up disagreements and still offer no way to
 * correct a name every record agrees on.
 *
 * Input is every occurrence, so `count` is usage rather than distinct rows.
 */
export function listOpponents(
  occurrences: readonly string[],
  /** Names listed elsewhere (season opponent lists): included as spellings, but they
   *  add no games to the count (review 5.10 - a listed opponent with one game read
   *  "2 games"). */
  listedNames: readonly string[] = [],
): OpponentUsage[] {
  const byName = new Map<string, { counts: Map<string, number>; firstSeen: string[] }>();

  const add = (raw: string, weight: number) => {
    const spelling = (raw ?? '').trim();
    const key = normalizeOpponentName(spelling);
    if (!key) return;
    let entry = byName.get(key);
    if (!entry) {
      entry = { counts: new Map(), firstSeen: [] };
      byName.set(key, entry);
    }
    if (!entry.counts.has(spelling)) entry.firstSeen.push(spelling);
    entry.counts.set(spelling, (entry.counts.get(spelling) ?? 0) + weight);
  };
  for (const raw of occurrences) add(raw, 1);
  for (const raw of listedNames) add(raw, 0);

  return [...byName.entries()]
    .map(([key, { counts, firstSeen }]) => ({
      key,
      spelling: firstSeen.reduce((best, s) =>
        (counts.get(s) ?? 0) > (counts.get(best) ?? 0) ? s : best,
      ),
      count: [...counts.values()].reduce((sum, n) => sum + n, 0),
      variants: counts.size,
    }))
    .sort((a, b) => b.count - a.count || a.key.localeCompare(b.key));
}

/** One group of spellings that all denote the same name. */
export interface OpponentVariantGroup {
  /** The normalised key the variants share. Not for display. */
  key: string;
  /** The distinct spellings found, most-used first. */
  variants: string[];
  /** How many times each spelling occurs, keyed by the spelling itself. */
  counts: Record<string, number>;
  /** Total occurrences across every spelling in the group. */
  total: number;
  /**
   * The spelling to offer as the canonical one: the most used, ties broken by
   * first appearance so the result is stable rather than arbitrary.
   *
   * A SUGGESTION, never a verdict. The app cannot know which spelling is
   * official and must not pretend to - no casing rule survives contact with
   * Finnish club names, where PePo and KuPS are correctly mixed case while
   * IPS and HJK are not. Consistency is what the app actually needs;
   * correctness is the coach's call.
   */
  suggested: string;
}

/**
 * Group spellings that denote the same name, keeping only the groups that
 * actually have something to resolve.
 *
 * Input is every occurrence, not a deduplicated list: the repetition is what
 * produces the counts that rank the suggestion.
 */
export function groupOpponentVariants(occurrences: readonly string[]): OpponentVariantGroup[] {
  const groups = new Map<string, { counts: Map<string, number>; order: string[] }>();

  for (const raw of occurrences) {
    const spelling = (raw ?? '').trim();
    const key = normalizeOpponentName(spelling);
    if (!key) continue;

    let group = groups.get(key);
    if (!group) {
      group = { counts: new Map(), order: [] };
      groups.set(key, group);
    }
    if (!group.counts.has(spelling)) group.order.push(spelling);
    group.counts.set(spelling, (group.counts.get(spelling) ?? 0) + 1);
  }

  const result: OpponentVariantGroup[] = [];
  for (const [key, group] of groups) {
    // A single spelling is not a conflict, however often it appears.
    if (group.counts.size < 2) continue;

    const variants = [...group.order].sort((a, b) => {
      const diff = (group.counts.get(b) ?? 0) - (group.counts.get(a) ?? 0);
      // Stable tie-break on first appearance, so the suggestion does not move
      // between runs over the same data.
      return diff !== 0 ? diff : group.order.indexOf(a) - group.order.indexOf(b);
    });

    result.push({
      key,
      variants,
      counts: Object.fromEntries(group.counts),
      total: [...group.counts.values()].reduce((sum, n) => sum + n, 0),
      suggested: variants[0],
    });
  }

  // Biggest mess first: the group touching the most games is worth the
  // coach's attention before one that touches two.
  return result.sort((a, b) => b.total - a.total || a.key.localeCompare(b.key));
}
