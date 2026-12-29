import { useEffect, useState } from 'react';
import { NO_ADDRESS_RESULTS, searchAddress, type AddressResults } from '@/utils/addressSearch';

/**
 * Debounced lookup for the street address field: one search when the typing
 * pauses, and a superseded one is cancelled. What the results mean for the town
 * that was typed is decided in addressSearch.
 *
 * IT ONLY FETCHES. Whether a list is on screen is the caller's business, which
 * is what lets a pick close the list for good instead of having results
 * re-open it a moment later.
 *
 * @module useVenueSuggestions
 */

/** Below this a query matches half of Finland and costs a request to say so. */
export const VENUE_MIN_QUERY = 3;

/** Long enough that the coach has stopped typing, short enough to feel live. */
const DEBOUNCE_MS = 300;

export interface VenueSuggestionsState {
  results: AddressResults;
  isSearching: boolean;
  /** The query the last completed search was FOR, so "nothing found" is shown
   *  for that exact text and does not linger over the next keystroke. */
  searchedFor: string | null;
}

/**
 * @param query what the coach has typed so far.
 * @param ignore a query to NOT search for - the label a pick just inserted.
 *   Expressing it as a value rather than a one-shot flag matters: a flag set on
 *   a path where the query does not change stays armed and swallows the NEXT
 *   real search, which is a bug this shape cannot have.
 */
export function useVenueSuggestions(
  query: string,
  ignore?: string | null,
): VenueSuggestionsState {
  const [results, setResults] = useState<AddressResults>(NO_ADDRESS_RESULTS);
  const [isSearching, setIsSearching] = useState(false);
  const [searchedFor, setSearchedFor] = useState<string | null>(null);

  const q = query.trim();

  useEffect(() => {
    // Nothing is cleared here on purpose: callers derive visibility from the
    // current query, so a too-short one hides the list without a synchronous
    // setState in an effect body (which cascades renders, and which
    // react-hooks/set-state-in-effect rightly refuses).
    if (q.length < VENUE_MIN_QUERY) return;
    if (ignore && q === ignore) return;

    const controller = new AbortController();
    const timer = setTimeout(async () => {
      setIsSearching(true);
      try {
        const found = await searchAddress(q, controller.signal);
        if (controller.signal.aborted) return;
        setResults(found);
        setSearchedFor(q);
      } finally {
        // Not in the aborted branch alone: a superseded request must also stop
        // the spinner, or it spins forever on the last keystroke of a word.
        if (!controller.signal.aborted) setIsSearching(false);
      }
    }, DEBOUNCE_MS);

    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, ignore]);

  return { results, isSearching, searchedFor };
}

export default useVenueSuggestions;
