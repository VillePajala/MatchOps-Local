import { LABEL_NO_BREAK, SOFT_HYPHEN, softHyphenate } from '../softHyphen';

describe('softHyphenate (owner r13: labels never break mid-word)', () => {
  it('puts a soft hyphen at the seam of the long Finnish compounds, case kept', () => {
    expect(softHyphenate('Lautaskartio')).toBe(`Lautas${SOFT_HYPHEN}kartio`);
    expect(softHyphenate('Pujottelukeppi')).toBe(`Pujottelu${SOFT_HYPHEN}keppi`);
    expect(softHyphenate('Pikkumaali')).toBe(`Pikku${SOFT_HYPHEN}maali`);
    expect(softHyphenate('Pallokasa')).toBe(`Pallo${SOFT_HYPHEN}kasa`);
    expect(softHyphenate('Valmentaja')).toBe(`Valmen${SOFT_HYPHEN}taja`);
    // Owner r14: the new equipment ("Palautus-seinä" on the magnet).
    expect(softHyphenate('Palautusseinä')).toBe(`Palautus${SOFT_HYPHEN}seinä`);
    expect(softHyphenate('Kulmalippu')).toBe(`Kulma${SOFT_HYPHEN}lippu`);
    // Owner r17: the fifth area under its pictogram and the full-size goal in the size row.
    expect(softHyphenate('Kahdeksannes')).toBe(`Kahdek${SOFT_HYPHEN}sannes`);
    expect(softHyphenate('Täysikokoinen')).toBe(`Täysi${SOFT_HYPHEN}kokoinen`);
    // Inflected forms follow; a phrase keeps its other words.
    expect(softHyphenate('4 lautaskartiota')).toBe(`4 lautas${SOFT_HYPHEN}kartiota`);
  });

  it('leaves short and English labels as they are (Korkea kartio wraps at its space)', () => {
    for (const label of ['Korkea kartio', 'Kartio', 'Iso maali', 'Marker', 'Small goal', '']) expect(softHyphenate(label)).toBe(label);
  });

  it('reads the same with the soft hyphens taken out', () => {
    expect(softHyphenate('Harjoitusnukke').replace(/­/g, '')).toBe('Harjoitusnukke');
  });

  it('the label CSS never breaks inside a word', () => {
    expect(LABEL_NO_BREAK).toContain('[overflow-wrap:normal]');
    expect(LABEL_NO_BREAK).toContain('[word-break:normal]');
    expect(LABEL_NO_BREAK).toContain('[hyphens:manual]');
  });
});
