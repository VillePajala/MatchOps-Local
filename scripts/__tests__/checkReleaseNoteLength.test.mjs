/**
 * @critical - the update banner cuts a note longer than MAX_NOTE_CHARS with
 * "…" (owner 2026-12-07: the venue note read "…ja ne…"). The Release Notes
 * Guard runs this check so a cut note cannot ship again.
 */
import { readFileSync } from 'fs';
import { overlongNoteLines, readMaxNoteChars } from '../check-release-note-length.mjs';

describe('check-release-note-length', () => {
  it('reads the limit from src/utils/updateNotes.ts', () => {
    expect(readMaxNoteChars()).toBe(160);
    expect(readMaxNoteChars('export const MAX_NOTE_CHARS = 42;')).toBe(42);
    expect(() => readMaxNoteChars('nothing here')).toThrow();
  });

  it('flags a visible line over the limit, in either language', () => {
    const problems = overlongNoteLines(
      [{ date: '2026-12-07', fi: ['x'.repeat(11)], en: ['ok'] }, { date: '2026-12-06', fi: ['ok'], en: ['y'.repeat(12)] }],
      10,
    );
    expect(problems).toHaveLength(2);
    expect(problems[0]).toContain('fi (11 > 10)');
    expect(problems[1]).toContain('en (12 > 10)');
  });

  it('passes a line at the limit and skips internal entries', () => {
    expect(overlongNoteLines([{ fi: ['x'.repeat(10)], en: [] }], 10)).toEqual([]);
    expect(overlongNoteLines([{ internal: true, fi: ['x'.repeat(50)], en: [] }], 10)).toEqual([]);
  });

  it('the newest release note in the repo fits the banner', () => {
    const { releases } = JSON.parse(readFileSync(new URL('../../release-notes.json', import.meta.url), 'utf8'));
    expect(overlongNoteLines(releases.slice(0, 2), readMaxNoteChars())).toEqual([]);
  });
});
