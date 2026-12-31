/**
 * Where a long Finnish label may break (owner r13: "Lautaskarti/o" broke mid-word on the magnet
 * sheet). A label is never broken inside a word by the browser (LABEL_NO_BREAK); a long compound
 * gets a soft hyphen (U+00AD) at its seam instead, so it wraps as "Lautas-/kartio" only when it
 * has to and reads whole otherwise.
 *
 * Added where the label is SHOWN (the magnets, the tiles, the equipment names), never to the
 * translations themselves: the same words go into the share text, the PDF, the search and the
 * equipment matcher, where an invisible character would only get in the way.
 */

export const SOFT_HYPHEN = '\u00AD';

/** The compounds' seams (lower case, the seam marked with "|"); inflected forms follow (lautaskartiota). */
const SEAMS: readonly string[] = [
  'lautas|kartio',
  'pujottelu|keppi',
  'pikku|maali',
  'pallo|kasa',
  'valmen|taja',
  'harjoitus|nukke',
  'jako|viiva',
  'neut|raali',
  'maali|vahti',
  'lämmit|tely',
  'palautus|seinä',
  'kulma|lippu',
  // Owner r17: the fifth area's name under its pictogram ("Kahdek-/sannes" in a 61 px button).
  'kahdek|sannes',
  // ... and the goal size "Täysi-/kokoinen" in a 104 px button.
  'täysi|kokoinen',
];

const RULES = SEAMS.map((seam) => {
  const at = seam.indexOf('|');
  const word = seam.replace('|', '');
  return { re: new RegExp(word, 'giu'), at };
});

/** The label with soft hyphens at its compounds' seams (a label without one comes back as it was). */
export function softHyphenate(label: string): string {
  if (!label) return label;
  let out = label;
  for (const { re, at } of RULES) out = out.replace(re, (m) => m.slice(0, at) + SOFT_HYPHEN + m.slice(at));
  return out;
}

/**
 * A short label's wrapping (owner r13): at spaces and soft hyphens only, never inside a word
 * (Tailwind classes for `overflow-wrap: normal; word-break: normal; hyphens: manual`).
 */
export const LABEL_NO_BREAK = '[overflow-wrap:normal] [word-break:normal] [hyphens:manual]';
