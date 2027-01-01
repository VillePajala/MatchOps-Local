/**
 * Turn a pasted or typed player list into separate names (onboarding wizard, D8).
 *
 * Coaches paste the squad from WhatsApp, a club system or a note, or type it:
 *   "1. Onni\n2. Toivo", "7 Onni", "- Onni", "Onni, Toivo", "Onni; Toivo".
 *
 * Rules:
 * - With line breaks, each line is one player, comma or not ("Meikäläinen,
 *   Matti"). Only a line of three or more names is a list of its own ("Aino,
 *   Eeli, Hilla") - not when it has a number in it, or surname-first pairs.
 * - Without them, semicolons separate the players and a comma stays in the name.
 * - A plain comma list is split at every comma ("Aino, Eeli, Hilla"), except
 *   when it is ONE child written surname first: exactly two parts, where the
 *   first is one word that looks like a surname and the second does not
 *   ("Virtanen, Aino"). The coach is not asked: a surname the app does not know
 *   becomes two names, which shows at once and is quick to fix.
 * - A leading number ("1.", "7)", "12", "#12") or bullet ("-", "*", "•") is
 *   stripped. It is a list position, not a shirt number (D8): numbers can be
 *   added later.
 * - Trim, drop empty entries, cap each name at `maxNameLength` characters and
 *   the list at `maxNames` entries.
 *
 * Pure; the wizard decides what to do with the result.
 */

export interface SplitPastedNamesOptions {
  /** Longest name kept (characters); longer names are cut. */
  maxNameLength?: number;
  /** Most names returned. */
  maxNames?: number;
}

/** Defaults sized to what the store accepts and a real youth squad. */
export const PASTE_MAX_NAMES = 60;

const LEADING_MARKER = /^\s*(?:#?\s*\d+\s*[.):-]?|[-*•–])\s*/u;

/** Remove a leading list number or bullet; "1. Onni" / "#12 Onni" -> "Onni". */
export function stripListMarker(line: string): string {
  // A line that is ONLY a number ("7") is not a name - strip it to empty.
  return line.replace(LEADING_MARKER, '').trim();
}

/** True when the text looks like more than one name (worth splitting on input). */
export function looksLikeNameList(text: string): boolean {
  return /[\r\n;,]/.test(text);
}

/**
 * Endings of Finnish (and common Swedish) surnames. Kept to ones no usual first
 * name has: a bare "-la" would take Ella, Paula and Nikola.
 */
const SURNAME_ENDING = new RegExp(
  '(?:nen|lä|..ttila|kkila|ppila|ssila|ntila|kkola|[aei]rtola|[sokr]kela|[aokrs]kala|ltola|ntola|[rs]antala|ojala|ivula|uusela|' +
    'mäki|niemi|lahti|joki|järvi|koski|ranta|saari|salo|harju|vaara|vuori|virta|lehto|korpi|kangas|...oja|...aho|..talo|' +
    'sson|ström|berg|qvist|lund|holm|roos)$',
  'iu',
);
/** Common surnames that are words of their own. */
const SURNAME_WORDS = new Set(
  ('aalto ahola aho alanko anttila hakala halme harjula hautala hietala kallio karjala kivi koivisto kokko kujala ' +
    'laakso laine lampi laurila nevala niska nurmi oja pelto rautio rinne saarela salmi simola toivola tuomi uotila ' +
    'vainio vesala').split(' '),
);
const looksLikeSurname = (part: string): boolean => {
  if (/\s/.test(part)) return false;
  // "Korhonen-Laine": the last one tells.
  const last = part.slice(part.lastIndexOf('-') + 1);
  return SURNAME_ENDING.test(last) || SURNAME_WORDS.has(last.toLowerCase());
};
const isSurnameFirst = (first: string, second: string): boolean =>
  looksLikeSurname(stripListMarker(first)) && !looksLikeSurname(second);

const commaParts = (text: string): string[] => text.split(',').map((part) => part.trim()).filter(Boolean);

/** The players of a plain comma list: one when it is "Surname, First". */
function splitCommaList(text: string): string[] {
  const parts = commaParts(text);
  return parts.length === 2 && isSurnameFirst(parts[0], parts[1]) ? [parts.join(', ')] : parts;
}

/** The players of one line among others: itself, or several when it is plainly a list. */
function splitLine(line: string): string[] {
  const parts = commaParts(line);
  if (parts.length < 3) return [line];
  // A shirt number, a birth date or a phone number: details of one player.
  const hasNumber = parts.some((part) => /^$|\d/.test(stripListMarker(part)));
  const inPairs = parts.length % 2 === 0 && parts.every((part, i) => i % 2 === 1 || isSurnameFirst(part, parts[i + 1]));
  return hasNumber || inPairs ? [line] : parts;
}

/**
 * Names back into ONE field so that splitting them again gives the same names:
 * a name with a comma in it needs semicolons around it.
 */
export function joinTypedNames(names: string[]): string {
  const text = names.join(names.some((name) => name.includes(',')) ? '; ' : ', ');
  return names.length === 1 && splitTypedNames(text).length > 1 ? `${text};` : text;
}

/**
 * What was typed where ONE player is added at a time: several names become
 * several players. A single name is returned as it was typed (trimmed), so a
 * number or a dash in it is kept.
 */
export function splitTypedNames(text: string, options: SplitPastedNamesOptions = {}): string[] {
  if (looksLikeNameList(text)) return splitPastedNames(text, options);
  const name = text.trim();
  return name ? [name] : [];
}

export function splitPastedNames(text: string, options: SplitPastedNamesOptions = {}): string[] {
  const maxNameLength = options.maxNameLength ?? 100;
  const maxNames = options.maxNames ?? PASTE_MAX_NAMES;
  if (!text) return [];

  const normalized = text.replace(/\r\n?/g, '\n').trim();
  let parts: string[];
  if (normalized.includes('\n')) parts = normalized.split('\n').flatMap(splitLine);
  else if (normalized.includes(';')) parts = normalized.split(';');
  else parts = splitCommaList(normalized);

  const names: string[] = [];
  for (const part of parts) {
    const name = stripListMarker(part).replace(/\s+/g, ' ').slice(0, maxNameLength).trim();
    if (!name) continue;
    names.push(name);
    if (names.length >= maxNames) break;
  }
  return names;
}

/**
 * The disc name for a pasted/typed player: "Matti Meikäläinen" -> "Matti", and
 * "Meikäläinen, Matti" -> "Matti" too. A multi-word name gets its first word as
 * the nickname (the disc renders nickname || name); a single word stays
 * nickname-free so the roster list does not echo "Aino (Aino)". Shared by the
 * setup wizard and basic Home's "Lisää pelaajat" so both create the same players.
 */
export function defaultNickname(name: string): string {
  const afterComma = name.split(',')[1]?.trim();
  if (afterComma) return afterComma.split(/\s+/)[0];
  const trimmed = name.trim();
  const firstWord = trimmed.split(/\s+/)[0] ?? '';
  return firstWord === trimmed ? '' : firstWord;
}
