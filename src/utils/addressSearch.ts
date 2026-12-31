/**
 * What the street address field offers for what the coach has typed.
 *
 * WHY THIS SITS ON TOP OF THE LOOKUP (venueSearch). Photon ranks by the street
 * and treats a typed town as a mere hint: "Muurarinkatu 4, Mikkeli" comes back
 * as Muurarinkatu 4 in Savonlinna, Tampere and Kankaanpää, with nothing to say
 * that Mikkeli has no such street, and "Muurarinkatu, Mikkeli" as nothing at
 * all. So the results are sorted here by the town that was typed: its own
 * first, a similar street there when it has no such street, and other towns
 * apart, never mixed in as if they matched.
 *
 * Few requests, as the service is free and shared: one for what was typed, and
 * at most two more, one after the other, only when the typed town has nothing.
 *
 * @module addressSearch
 */

import { searchVenues, type VenueSuggestion } from '@/utils/venueSearch';

/** How many suggestions are worth showing on a phone. */
const MAX_SHOWN = 5;
const MAX_SIMILAR = 3;

/** What Finnish street names end in: the part that is easily misremembered (Muurarinkatu / Muurarintie). */
const STREET_END =
  '(?:katu|tie|kuja|polku|raitti|väylä|kaari|rinne|tori|aukio|bulevardi|puisto|ranta|mäki|gatan|vägen|gränden|stigen)';
const STREET = new RegExp(`${STREET_END}$`, 'iu');
const HOUSE_NUMBER = /\s+(\d+\s?[a-zåäö]?(?:\s?[-–]\s?\d+)?)$/iu;
/** "Muurarinkatu 4 Mikkeli": a town after the street with no comma. */
const TOWN_WITHOUT_COMMA = new RegExp(`^(.*?${STREET_END}(?:\\s+\\d+\\s?[a-zåäö]?)?)\\s+(\\p{L}[\\p{L} -]+)$`, 'iu');
const COUNTRY = /^(?:suomi|finland)$/iu;

export interface TypedAddress {
  /** The street or place, without the house number. */
  street: string;
  number: string | null;
  town: string | null;
}

/** Splits "Muurarinkatu 4, 50100 Mikkeli" into its parts. */
export function parseTypedAddress(text: string): TypedAddress {
  const parts = text.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length > 1 && COUNTRY.test(parts[parts.length - 1])) parts.pop();
  let head = parts[0] ?? '';
  let town: string | null = null;
  if (parts.length > 1) {
    town = parts[parts.length - 1].replace(/^\d{5}\s*/, '').trim();
  } else {
    const match = TOWN_WITHOUT_COMMA.exec(head);
    if (match) [, head, town] = match;
  }
  const number = HOUSE_NUMBER.exec(head);
  return {
    street: number ? head.slice(0, number.index).trim() : head,
    number: number ? number[1].replace(/\s/g, '') : null,
    // One letter of a town says nothing yet.
    town: town && town.length > 1 ? town : null,
  };
}

export interface AddressResults {
  /** The town the coach typed; null when they typed none. */
  town: string | null;
  /** What was asked for - in the typed town, when there is one. */
  matches: VenueSuggestion[];
  /** Streets of the typed town with a similar name; only when it has no match. */
  similar: VenueSuggestion[];
  /** The same street in other towns. */
  elsewhere: VenueSuggestion[];
}

export const NO_ADDRESS_RESULTS: AddressResults = { town: null, matches: [], similar: [], elsewhere: [] };

const fold = (text: string): string => text.trim().toLocaleLowerCase('fi');

/** The street a suggestion is on: its address without the number, or its own name when it IS the street. */
const streetOf = (s: VenueSuggestion): string => fold(s.address ?? s.name).replace(HOUSE_NUMBER, '');

/** Rows that would read the same are one row (several buildings share an address). */
function distinct(list: readonly VenueSuggestion[]): VenueSuggestion[] {
  const seen = new Set<string>();
  return list.filter((s) => {
    const row = `${s.name}|${s.address}|${s.town}`;
    if (seen.has(row)) return false;
    seen.add(row);
    return true;
  });
}

export type AddressLookup = (query: string, signal?: AbortSignal) => Promise<VenueSuggestion[]>;

/** Never throws (the lookup does not): a failure is "no suggestions". */
export async function searchAddress(
  query: string,
  signal?: AbortSignal,
  lookup: AddressLookup = searchVenues,
): Promise<AddressResults> {
  const { street, number, town } = parseTypedAddress(query);
  const found = distinct(await lookup(query, signal));
  if (!town || !street) return { ...NO_ADDRESS_RESULTS, matches: found.slice(0, MAX_SHOWN) };

  const inTown = (s: VenueSuggestion) =>
    (s.areas ?? [s.town ?? '']).some((area) => fold(area).startsWith(fold(town)));
  // Two letters of a town are still being typed: no extra requests for them.
  const mayAskAgain = () => town.length > 2 && !signal?.aborted;
  const isStreet = STREET.test(street) || number !== null;
  const isAsked = (s: VenueSuggestion) =>
    !isStreet || streetOf(s).startsWith(fold(street)) || fold(s.name).startsWith(fold(street));

  const matches = found.filter((s) => inTown(s) && isAsked(s)).slice(0, MAX_SHOWN);
  let elsewhere = found.filter((s) => !inTown(s) && isAsked(s));
  if (matches.length > 0) {
    return { town, matches, similar: [], elsewhere: elsewhere.slice(0, MAX_SHOWN - matches.length) };
  }

  let similar: VenueSuggestion[] = [];
  const stem = street.replace(STREET, '').trim();
  if (stem !== street && stem.length > 2 && mayAskAgain()) {
    similar = distinct(await lookup(`${stem} ${town}`, signal))
      .filter((s) => inTown(s) && streetOf(s).startsWith(fold(stem)))
      // One row per street: the house number is the coach's own.
      .filter((s, i, all) => all.findIndex((o) => streetOf(o) === streetOf(s)) === i)
      .slice(0, MAX_SIMILAR);
  }
  if (found.length === 0 && similar.length === 0 && isStreet && mayAskAgain()) {
    elsewhere = distinct(await lookup(number ? `${street} ${number}` : street, signal)).filter(
      (s) => !inTown(s) && isAsked(s),
    );
  }
  return { town, matches, similar, elsewhere: elsewhere.slice(0, MAX_SHOWN - similar.length) };
}

/**
 * The address to keep when a suggestion is picked.
 *
 * THE HOUSE NUMBER THE COACH TYPED SURVIVES A STREET-ONLY HIT (owner,
 * 2026-09-21). OpenStreetMap has no numbers for many Finnish streets, so
 * "Puusepänkatu 1" comes back as the street alone, and storing that label lost
 * the number - the map then routed to whichever door was nearest the street's
 * midpoint. The number is kept on the street that was PICKED, in its own town,
 * and the pin marks the street.
 */
export function pickedAddress(typed: string, pin: string, suggestion: VenueSuggestion): string {
  const hit = suggestion.address ?? suggestion.name;
  const { number } = parseTypedAddress(typed);
  if (!number || HOUSE_NUMBER.test(hit) || !STREET.test(hit)) return pin;
  return suggestion.town ? `${hit} ${number}, ${suggestion.town}` : `${hit} ${number}`;
}
