import { hyphenateFor, softHyphenateFi } from './hyphenate';

/** Soft hyphens shown as "-" so the break points read at a glance. */
const show = (s: string) => s.replace(/­/g, '-');

describe('softHyphenateFi', () => {
  /** @edge-case r23: the long Finnish compounds that broke mid-syllable with no hyphen. */
  it('puts break points at the Finnish syllable boundaries of a long word', () => {
    expect(show(softHyphenateFi('Harjoitustapahtuma'))).toBe('Har-joi-tus-ta-pah-tu-ma');
    expect(show(softHyphenateFi('Lämmittelyliikkeet radoilla'))).toBe('Läm-mit-te-ly-liik-keet radoilla');
    expect(show(softHyphenateFi('Ketteryysrata: tikkaat'))).toBe('Ket-te-ryys-ra-ta: tikkaat');
  });

  it('leaves short words, the first consonant cluster and digits alone', () => {
    expect(softHyphenateFi('Rondo 4v1 pienpeli')).toBe('Rondo 4v1 pienpeli');
    expect(show(softHyphenateFi('Strategiapalaveri'))).toBe('Stra-te-gia-pa-la-ve-ri');
  });

  it('keeps at least two letters on each side of a break', () => {
    const out = show(softHyphenateFi('Ottelusuunnittelu'));
    expect(out).toBe('Ot-te-lu-suun-nit-te-lu');
    for (const part of out.split('-')) expect(part.length).toBeGreaterThanOrEqual(2);
  });
});

describe('hyphenateFor', () => {
  it('adds soft hyphens in Finnish only; English is left to hyphens: auto', () => {
    expect(show(hyphenateFor('Harjoitustapahtuma', 'fi'))).toBe('Har-joi-tus-ta-pah-tu-ma');
    expect(hyphenateFor('Competitions', 'en')).toBe('Competitions');
    expect(hyphenateFor('Harjoitustapahtuma', undefined)).toBe('Harjoitustapahtuma');
  });
});
