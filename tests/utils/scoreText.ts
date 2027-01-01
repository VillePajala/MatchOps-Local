/**
 * Shared texts keep a score on one line with an invisible word joiner after the dash.
 * Tests write scores plainly ("3–2") and pass the text through this.
 */
export const scoreText = (text: string): string => text.replace(/(\d)–(\d)/g, '$1–\u2060$2');
