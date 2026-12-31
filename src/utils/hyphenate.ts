/**
 * Hyphenation for long names and titles in a narrow column.
 *
 * Browsers only hyphenate (`hyphens: auto`) in languages they have a dictionary
 * for. Chrome has English but not Finnish, so a long Finnish compound such as
 * "Harjoitustapahtuma" or "Lämmittelyliikkeet" fell back to `overflow-wrap` and
 * broke mid-syllable with no hyphen ("Lämmittelyliik / keet"). For Finnish we put
 * soft hyphens (U+00AD) at the syllable boundaries ourselves: the browser breaks
 * there only when the word does not fit, and draws the hyphen when it does.
 *
 * The Finnish syllable rule used: a syllable boundary comes before a consonant
 * that is followed by a vowel ("Läm-mit-te-ly-liik-keet", "Har-joi-tus-ta-pah-tu-ma").
 * The boundary between two vowels (ra-di-o) is left out (fewer break points).
 * Loanwords and names follow the same rule, which can differ from their own
 * hyphenation ("ekst-ra"); a break only shows when the word does not fit.
 * Short words are left alone.
 *
 * Display only: used where the text is SHOWN (modal titles, session block names via
 * HyphenatedText), never on a value that is stored, searched, shared or compared.
 * The drill editor's short labels (magnets, equipment tiles) use the hand-kept
 * compound seams of src/training/softHyphen.ts instead: they never break inside a
 * word at all, only at a known seam ("Lautas-/kartio").
 */

const SOFT_HYPHEN = '\u00AD';
const FI_VOWEL = /[aeiouyäöå]/iu;
/** Words shorter than this never need a break point in our columns. */
const MIN_WORD = 10;
/** At least this many letters stay on each side of a break. */
const MIN_EDGE = 2;

/** `text` with soft hyphens at the Finnish syllable boundaries of its long words. */
export function softHyphenateFi(text: string): string {
  return text.replace(/\p{L}+/gu, (word) => {
    if (word.length < MIN_WORD) return word;
    let out = '';
    let seenVowel = false;
    for (let i = 0; i < word.length; i += 1) {
      const ch = word[i];
      const breakHere =
        seenVowel &&
        i >= MIN_EDGE &&
        word.length - i >= MIN_EDGE &&
        !FI_VOWEL.test(ch) &&
        FI_VOWEL.test(word[i + 1] ?? '');
      if (breakHere) out += SOFT_HYPHEN;
      out += ch;
      if (FI_VOWEL.test(ch)) seenVowel = true;
    }
    return out;
  });
}

/**
 * `text` ready for a hyphenating column in the app language: Finnish gets soft
 * hyphens; other languages are returned as they are (the element's
 * `hyphens: auto` and `<html lang>` cover English).
 */
export function hyphenateFor(text: string, language: string | undefined): string {
  return language?.startsWith('fi') ? softHyphenateFi(text) : text;
}
