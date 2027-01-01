/**
 * Players who may be the one the coach is about to add again (owner 2027-01-01:
 * guard the shared player list). Every player lives in ONE list; a second entry
 * for the same child splits their games and statistics in two, and the app
 * cannot join them afterwards. So before a near-same name becomes a new player,
 * the coach is asked. Nothing is ever merged or refused here.
 *
 * Near-same means:
 * - the same words in another order or spelling ("Korhonen, Emmi", "emmi korhonen");
 * - one name inside the other ("Emmi" and "Emmi K.", "Emmi Maria Korhonen");
 * - an initial or the start of a word ("Emmi K." and "Emmi Korhonen");
 * - one letter off in a two-word name ("Emmi Korhoen");
 * - the nickname of a player ("Emppu").
 *
 * Two different short first names are NOT near ("Emma", "Emmi"): asking about
 * those would teach the coach to answer without reading.
 */
import { foldForSearch } from '@/utils/listSearch';
import { levenshtein } from '@/utils/playerNameMatch';

interface NamedPlayer {
  id: string;
  name: string;
  nickname?: string;
}

const words = (name: string): string[] => foldForSearch(name).split(/[^\p{L}\p{N}]+/u).filter(Boolean);

const includesAll = (longer: string[], shorter: string[]): boolean => {
  const left = [...longer];
  return shorter.every((word) => {
    const at = left.indexOf(word);
    if (at === -1) return false;
    left.splice(at, 1);
    return true;
  });
};

const oneLetterOff = (a: string, b: string): boolean =>
  Math.min(a.length, b.length) >= 5 && levenshtein(a, b) === 1;

/** One pair of words of which the other pair is equal: an initial, a start, or a typo. */
const nearWord = (a: string, b: string): boolean => a.startsWith(b) || b.startsWith(a) || oneLetterOff(a, b);

const nearPair = ([a1, a2]: string[], [b1, b2]: string[]): boolean =>
  (a1 === b1 && nearWord(a2, b2)) || (a2 === b2 && nearWord(a1, b1));

/** 0 = not the same name; the higher, the surer. */
function similarity(typed: string[], player: NamedPlayer): number {
  const existing = words(player.name);
  if (typed.length === 0 || existing.length === 0) return 0;
  const [longer, shorter] = typed.length >= existing.length ? [typed, existing] : [existing, typed];
  if (includesAll(longer, shorter)) return longer.length === shorter.length ? 3 : 2;
  const nickname = words(player.nickname ?? '');
  if (nickname.length > 0 && nickname.join(' ') === typed.join(' ')) return 2;
  if (typed.length === 2 && existing.length === 2) {
    if (nearPair(typed, existing) || nearPair(typed, [existing[1], existing[0]])) return 1;
  }
  return 0;
}

/** The players `name` may already be, the likeliest first. */
export function findSimilarPlayers<T extends NamedPlayer>(name: string, players: readonly T[]): T[] {
  const typed = words(name);
  return players
    .map((player) => ({ player, score: similarity(typed, player) }))
    .filter(({ score }) => score > 0)
    .sort((a, b) => b.score - a.score)
    .map(({ player }) => player);
}
