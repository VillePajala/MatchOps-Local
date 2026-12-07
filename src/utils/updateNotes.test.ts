import {
  buildUpdateNotes,
  truncateNote,
  notesLanguage,
  currentReleaseSeq,
  MAX_NOTE_CHARS,
  MAX_UPDATE_NOTES,
  type ChangelogRelease,
} from './updateNotes';

const rel = (seq: number, fi: string[], en: string[] = fi, internal = false): ChangelogRelease => ({
  seq,
  internal,
  notes: { fi, en },
});

describe('buildUpdateNotes', () => {
  it('lists every visible release newer than the one the coach had, newest first', () => {
    const releases = [rel(12, ['Uusin']), rel(11, ['Keskimmäinen']), rel(10, ['Vanha jo nähty'])];
    expect(buildUpdateNotes(releases, 10, 12, 'fi')).toEqual(['Uusin', 'Keskimmäinen']);
  });

  it('ignores releases newer than the running one (changelog from a later deploy)', () => {
    const releases = [rel(13, ['Ei vielä käytössä']), rel(12, ['Käytössä'])];
    expect(buildUpdateNotes(releases, 11, 12, 'fi')).toEqual(['Käytössä']);
  });

  it('shows one line for identical lines from several releases', () => {
    const releases = [
      rel(3, ['Pieniä korjauksia ja parannuksia.']),
      rel(2, ['Pieniä korjauksia ja parannuksia.']),
      rel(1, ['Pieniä korjauksia ja parannuksia']),
    ];
    expect(buildUpdateNotes(releases, 0, 3, 'fi')).toEqual(['Pieniä korjauksia ja parannuksia.']);
  });

  it('puts the plain "small fixes" line after the specific changes', () => {
    const releases = [rel(2, ['Small fixes and improvements.'], ['Small fixes and improvements.']), rel(1, ['Kello: varoittaa vaihdosta.'], ['Clock: warns before a sub.'])];
    expect(buildUpdateNotes(releases, 0, 2, 'en')).toEqual(['Clock: warns before a sub.', 'Small fixes and improvements.']);
  });

  /** @edge-case - the banner must stay short on a phone */
  it(`caps at ${MAX_UPDATE_NOTES} lines: newest two plus "and other improvements"`, () => {
    const releases = [rel(4, ['A uusin']), rel(3, ['B']), rel(2, ['C']), rel(1, ['D vanhin', 'Pieniä korjauksia ja parannuksia.'])];
    expect(buildUpdateNotes(releases, 0, 4, 'fi')).toEqual(['A uusin', 'B', '…ja muita parannuksia']);
    expect(buildUpdateNotes(releases, 0, 4, 'en')).toEqual(['A uusin', 'B', '…and other improvements']);
  });

  it('shows exactly three distinct lines without the "more" line', () => {
    const releases = [rel(2, ['A', 'B']), rel(1, ['C'])];
    expect(buildUpdateNotes(releases, 0, 2, 'fi')).toEqual(['A', 'B', 'C']);
  });

  /** Owner 2026-12-07: the venue note was cut to "...ja ne…" at the old 70-character limit. */
  it('shows a whole note of ordinary length - the card wraps it', () => {
    const note = 'Ottelusuunnittelu: suunnitellut vaihdot pysyvät, kun täytät automaattisesti, muutat peliaikaa tai valitset samalle minuutille uuden vaihdon.';
    expect(note.length).toBeGreaterThan(70);
    expect(buildUpdateNotes([rel(1, [note])], 0, 1, 'fi')).toEqual([note]);
    const venue = 'Turnaukset ja kaudet: paikka ja osoite valitaan kerran, ja ne tulevat valmiiksi jokaiseen peliin.';
    expect(buildUpdateNotes([rel(1, [venue])], 0, 1, 'fi')).toEqual([venue]);
  });

  it(`still cuts a runaway line over ${MAX_NOTE_CHARS} characters`, () => {
    const long = 'Ottelusuunnittelu: suunnitellut vaihdot pysyvät, kun täytät automaattisesti, muutat peliaikaa tai valitset samalle minuutille uuden vaihdon, ja lisäksi paljon muuta tekstiä.';
    expect(long.length).toBeGreaterThan(MAX_NOTE_CHARS);
    const [line] = buildUpdateNotes([rel(1, [long])], 0, 1, 'fi')!;
    expect(line.length).toBeLessThanOrEqual(MAX_NOTE_CHARS);
    expect(line.endsWith('…')).toBe(true);
  });

  it('skips internal releases', () => {
    const releases = [rel(3, ['Näkyvä']), rel(2, ['Sisäinen'], ['Internal'], true)];
    expect(buildUpdateNotes(releases, 1, 3, 'fi')).toEqual(['Näkyvä']);
  });

  /** @critical - internal-only updates are silent */
  it('returns null when every newer release is internal', () => {
    const releases = [rel(3, ['x'], ['x'], true), rel(2, ['y'], ['y'], true), rel(1, ['Vanha'])];
    expect(buildUpdateNotes(releases, 1, 3, 'fi')).toBeNull();
  });
});

describe('truncateNote', () => {
  it('keeps a short line as is', () => {
    expect(truncateNote('Lyhyt rivi.')).toBe('Lyhyt rivi.');
  });

  it('cuts at a word boundary, drops trailing punctuation and ends in an ellipsis', () => {
    const out = truncateNote('Pilvitili: käytätkö ilman tiliä? Etusivu tarjoaa tietojen siirtoa pilveen, tallessa.', 60);
    expect(out).toBe('Pilvitili: käytätkö ilman tiliä? Etusivu tarjoaa tietojen…');
    expect(out.length).toBeLessThanOrEqual(60);
  });

  it('cuts a single huge word mid-word rather than to nothing', () => {
    const out = truncateNote('a'.repeat(100), 20);
    expect(out).toBe('a'.repeat(19) + '…');
  });
});

describe('notesLanguage / currentReleaseSeq', () => {
  const original = process.env.NEXT_PUBLIC_RELEASE_SEQ;
  afterEach(() => {
    process.env.NEXT_PUBLIC_RELEASE_SEQ = original;
  });

  it('maps i18n languages onto the two note languages', () => {
    expect(notesLanguage('en')).toBe('en');
    expect(notesLanguage('en-US')).toBe('en');
    expect(notesLanguage('fi')).toBe('fi');
    expect(notesLanguage(undefined)).toBe('fi');
  });

  it('reads the stamped release number, 0 when missing or invalid', () => {
    process.env.NEXT_PUBLIC_RELEASE_SEQ = '532';
    expect(currentReleaseSeq()).toBe(532);
    process.env.NEXT_PUBLIC_RELEASE_SEQ = 'x';
    expect(currentReleaseSeq()).toBe(0);
    delete process.env.NEXT_PUBLIC_RELEASE_SEQ;
    expect(currentReleaseSeq()).toBe(0);
  });
});
