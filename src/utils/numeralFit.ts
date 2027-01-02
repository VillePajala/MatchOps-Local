/**
 * How wide a figure is in the big italic display numerals, in ems. Used to cap
 * a figure's size by the room it has, so a long career's 165 or a club's
 * 96-48-48 never runs into its neighbour or out of its card.
 *
 * Measured from `font-display` (Barlow Condensed, extrabold italic, tabular
 * digits: 0.5 em), rounded up, with the slant of the last character included.
 * Measure again if that font changes; the picture test "a club with years of
 * games" shows a figure that no longer fits.
 */
export function numeralEms(text: string): number {
  const SLANT = 0.1;
  return [...text].reduce((sum, ch) => {
    if (/\d/.test(ch)) return sum + 0.5;
    if (ch === '%') return sum + 0.8;
    if (ch === '+') return sum + 0.5;
    if (/\s/.test(ch) || ch === ',' || ch === '.') return sum + 0.25;
    return sum + 0.4;
  }, SLANT);
}

/** The widest of several figures that should share one size. */
export const widestNumeralEms = (texts: (string | number)[]): number =>
  Math.max(...texts.map((text) => numeralEms(String(text))));
