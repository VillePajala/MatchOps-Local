/**
 * Pasted squad lists (onboarding wizard, D8). A coach pastes the list from
 * WhatsApp; every row must become one clean first-name row.
 * @critical
 */
import { defaultNickname, joinTypedNames, looksLikeNameList, splitPastedNames, splitTypedNames, stripListMarker } from './splitPastedNames';

describe('splitPastedNames', () => {
  it('splits a numbered WhatsApp list and strips the numbers (not shirt numbers)', () => {
    expect(splitPastedNames('1. Onni\n2. Toivo\n3. Aatos')).toEqual(['Onni', 'Toivo', 'Aatos']);
  });

  it.each([
    ['7 Onni', 'Onni'],
    ['12) Toivo', 'Toivo'],
    ['3: Aatos', 'Aatos'],
    ['- Otso', 'Otso'],
    ['• Aapo', 'Aapo'],
    ['* Elias', 'Elias'],
    ['10 - Leevi', 'Leevi'],
  ])('strips the leading marker from "%s"', (line, expected) => {
    expect(splitPastedNames(line)).toEqual([expected]);
  });

  it('keeps "Surname, First" on one line when the list has line breaks', () => {
    expect(splitPastedNames('Meikäläinen, Matti\nVirtanen, Ville')).toEqual([
      'Meikäläinen, Matti',
      'Virtanen, Ville',
    ]);
  });

  it('splits on commas or semicolons when there are no line breaks', () => {
    expect(splitPastedNames('Eeli, Onni')).toEqual(['Eeli', 'Onni']);
    expect(splitPastedNames('Eeli; Onni')).toEqual(['Eeli', 'Onni']);
    // Semicolons win over commas.
    expect(splitPastedNames('Meikäläinen, Matti; Virtanen, Ville')).toEqual([
      'Meikäläinen, Matti',
      'Virtanen, Ville',
    ]);
  });

  /** Robot coach "parent-low": three first names became one player. */
  it.each([
    ['Aino, Eeli, Hilla', ['Aino', 'Eeli', 'Hilla']],
    ['Aino,Eeli', ['Aino', 'Eeli']],
    ['Aino, Eeli\n', ['Aino', 'Eeli']],
    ['Aino, Eeli,', ['Aino', 'Eeli']],
    ['Aino Salo, Eeli', ['Aino Salo', 'Eeli']],
    ['Aino Virtanen, Eeli', ['Aino Virtanen', 'Eeli']],
    ['Ella, Paula', ['Ella', 'Paula']],
    ['Nikola, Pihla', ['Nikola', 'Pihla']],
    // More than two parts: no guessing at pairs.
    ['Virtanen, Aino, Oja, Sami', ['Virtanen', 'Aino', 'Oja', 'Sami']],
    ['Aino Virtanen, Eeli Mäkelä', ['Aino Virtanen', 'Eeli Mäkelä']],
    ['Virtanen, Korhonen', ['Virtanen', 'Korhonen']],
  ])('splits the typed list %j', (text, expected) => {
    expect(splitPastedNames(text)).toEqual(expected);
  });

  it.each([
    ['Virtanen, Aino', ['Virtanen, Aino']],
    ['mäkelä, ella', ['mäkelä, ella']],
    ['Kivimäki, Ella Sofia', ['Kivimäki, Ella Sofia']],
    ['Lindström, Nils\n', ['Lindström, Nils']],
    ['1. Virtanen, Aino', ['Virtanen, Aino']],
    ['Oja, Sami', ['Oja, Sami']],
    ['Laine, Aino', ['Laine, Aino']],
    ['Ojala, Eeli', ['Ojala, Eeli']],
    ['Hakala, Ella', ['Hakala, Ella']],
  ])('keeps the surname-first name %j as one player', (text, expected) => {
    expect(splitPastedNames(text)).toEqual(expected);
  });

  /** Line breaks and semicolons separate the players, so a comma never does. */
  it.each([
    ['Quist, Sami\nVirtanen, Aino', ['Quist, Sami', 'Virtanen, Aino']],
    ['Aino, Eeli\nOnni', ['Aino, Eeli', 'Onni']],
    ['Quist, Sami, 9\nVirtanen, Aino, 3.4.2015', ['Quist, Sami, 9', 'Virtanen, Aino, 3.4.2015']],
    ['Virtanen, Aino, Oja, Sami\nOnni', ['Virtanen, Aino, Oja, Sami', 'Onni']],
    ['Quist, Sami; Virtanen, Aino', ['Quist, Sami', 'Virtanen, Aino']],
    ['Quist, Sami;', ['Quist, Sami']],
  ])('keeps the commas inside the names of %j', (text, expected) => {
    expect(splitPastedNames(text)).toEqual(expected);
  });

  /** A whole list on one of the lines. */
  it.each([
    ['Aino, Eeli, Hilla\nOnni, Toivo', ['Aino', 'Eeli', 'Hilla', 'Onni, Toivo']],
    ['Aino, Eeli, Hilla\nOnni, Toivo, Otso, Leevi', ['Aino', 'Eeli', 'Hilla', 'Onni', 'Toivo', 'Otso', 'Leevi']],
    ['1. Aino, 2. Eeli, 3. Hilla\n4. Onni', ['Aino', 'Eeli', 'Hilla', 'Onni']],
  ])('splits the line of three or more names in %j', (text, expected) => {
    expect(splitPastedNames(text)).toEqual(expected);
  });

  it.each([[['Aino', 'Eeli']], [['Virtanen, Aino', 'Eeli']], [['Quist, Sami']], [['Virtanen, Aino']], [['Eeli']]])(
    'joins %j so that it splits back to the same names',
    (names) => {
      expect(splitTypedNames(joinTypedNames(names))).toEqual(names);
    },
  );
  it('joins plain names with commas', () => {
    expect(joinTypedNames(['Aino', 'Eeli'])).toBe('Aino, Eeli');
    expect(joinTypedNames(['Virtanen, Aino'])).toBe('Virtanen, Aino');
    expect(joinTypedNames([])).toBe('');
  });

  it('leaves a single typed name as it is', () => {
    expect(splitTypedNames('  7 Onni ')).toEqual(['7 Onni']);
    expect(splitTypedNames('Aino, Eeli')).toEqual(['Aino', 'Eeli']);
    expect(splitTypedNames(' , ')).toEqual([]);
  });

  it('handles Windows line breaks, blank lines and extra spaces', () => {
    expect(splitPastedNames('1. Onni\r\n\r\n  2.   Toivo   Virtanen  \r\n')).toEqual(['Onni', 'Toivo Virtanen']);
  });

  it('strips a "#12" shirt-style prefix too (R13)', () => {
    expect(splitPastedNames('#12 Onni\n# 7 Toivo\n#3. Aatos')).toEqual(['Onni', 'Toivo', 'Aatos']);
    // A "#" later in the name is part of the name.
    expect(splitPastedNames('Onni #2\nToivo')).toEqual(['Onni #2', 'Toivo']);
  });

  it('drops a line that is only a number', () => {
    expect(splitPastedNames('1.\nOnni\n2')).toEqual(['Onni']);
  });

  it('caps the list and each name', () => {
    const many = Array.from({ length: 61 }, (_, i) => `${i + 1}. Pelaaja${i + 1}`).join('\n');
    expect(splitPastedNames(many)).toHaveLength(60);
    expect(splitPastedNames('x'.repeat(150))[0]).toHaveLength(100);
    expect(splitPastedNames('Onni\nToivo\nAatos', { maxNames: 2 })).toEqual(['Onni', 'Toivo']);
    expect(splitPastedNames('Aleksanteri', { maxNameLength: 4 })).toEqual(['Alek']);
  });

  it('returns an empty list for empty input', () => {
    expect(splitPastedNames('')).toEqual([]);
    expect(splitPastedNames('\n\n')).toEqual([]);
  });
});

/**
 * The surname look, against the most common names: "X, Aino" is one child when
 * X is a surname, and two children when X is a first name.
 */
describe('surnames and first names', () => {
  const SURNAMES = `Korhonen Virtanen Mäkinen Nieminen Mäkelä Hämäläinen Laine Heikkinen Koskinen Järvinen
    Lehtonen Lehtinen Saarinen Salminen Heinonen Niemi Heikkilä Kinnunen Salonen Turunen
    Salo Laitinen Tuominen Rantanen Karjalainen Jokinen Mattila Savolainen Lahtinen Ahonen
    Ojala Leppänen Kallio Hiltunen Väisänen Leinonen Miettinen Pitkänen Aaltonen Manninen
    Koivisto Hakala Anttila Laaksonen Hirvonen Räsänen Lehto Laakso Toivonen Rantala
    Aalto Nurmi Mustonen Partanen Moilanen Kettunen Seppälä Peltonen Hänninen Niemelä
    Kemppainen Pulkkinen Vainio Salmi Peltola Kokkonen Saari Lappalainen Kärkkäinen Nurminen
    Halonen Makkonen Ojanen Kukkonen Koivula Vuorinen Pesonen Mikkola Uusitalo Ikonen
    Jääskeläinen Jokela Suominen Kangas Johansson Eskelinen Aho Koskela Harju Mikkonen
    Hakkarainen Kivelä Koski Nevalainen Rautio Karppinen Tolonen Heino Pekkarinen Huttunen`.split(/\s+/);
  const FIRST_NAMES = `Leo Elias Oliver Eino Väinö Eeli Noel Leevi Onni Hugo Emil Toivo Niilo Oiva Vilho Aatos Daniel
    Otso Otto Viljami Nooa Lenni Joel Benjamin Eemil Max Aleksi Antton Matias Julius Kasper Luka Samuel Valtteri Veikko
    Peetu Mikael Anton Edvin Arvo Eetu Niklas Jooa Rasmus Urho Hermanni Nikolas Konsta Alvar Jaakko
    Aino Eevi Olivia Sofia Lilja Aada Helmi Isla Ellen Elli Linnea Venla Emma Pihla Hilla Ella Ellie Alma Enni Oona
    Vilma Eedla Lumi Mila Iida Kerttu Saga Amanda Viola Hilma Elsa Anni Saimi Milla Nella Hilda Hertta Aava Emilia Minea
    Selma Stella Vieno Seela Martta Livia Siiri Minttu Nelli Eeva`.split(/\s+/);
  /** Less common, but close to a surname ending. */
  const LOOKALIKES = `Paula Nikola Ulla Camilla Mikaela Mikela Angela Pamela Attila Italo Zoja Pooja Ronja Gisela Orvokki
    Meri Ilta Tuisku Lahja Jalo Taisto Aaro Kalle Ville Jason Nelson Ursula Fabiola Leila Sheila Tekla Ramona`.split(/\s+/);
  const MORE_SURNAMES = `Laurila Saarela Kujala Nevala Toivola Vesala Simola Harjula Karjala Kokko
    Korhonen-Laine Quist-Virtanen Saari-Oja`.split(/\s+/);
  const isOnePlayer = (first: string, second: string) => splitPastedNames(`${first}, ${second}`).length === 1;

  it('has a hundred of each', () => {
    expect(new Set(SURNAMES).size).toBe(100);
    expect(new Set(FIRST_NAMES).size).toBe(100);
  });
  it('no first name looks like a surname', () => {
    const double = ['Anna-Liisa', 'Eeva-Lotta', 'Ukko-Pekka', 'Aino-Sofia'];
    expect([...FIRST_NAMES, ...LOOKALIKES, ...double].filter((name) => isOnePlayer(name, 'Aino'))).toEqual([]);
  });
  it('knows the common surnames; the missed ones become two names', () => {
    // "Heino" is a first name too.
    expect([...SURNAMES, ...MORE_SURNAMES].filter((name) => !isOnePlayer(name, 'Aino'))).toEqual(['Heino']);
  });
  it('splits two surnames', () => {
    expect(SURNAMES.filter((name) => name !== 'Heino' && isOnePlayer(name, 'Mäkelä'))).toEqual([]);
  });
});

describe('helpers', () => {
  it('stripListMarker keeps names that merely contain digits later on', () => {
    expect(stripListMarker('Onni 2')).toBe('Onni 2');
  });

  it('looksLikeNameList spots separators', () => {
    expect(looksLikeNameList('Onni')).toBe(false);
    expect(looksLikeNameList('Onni\nToivo')).toBe(true);
    expect(looksLikeNameList('Onni, Toivo')).toBe(true);
  });
});

describe('defaultNickname', () => {
  it('gives a multi-word name its first word, a single word none', () => {
    expect(defaultNickname('Matti Meikäläinen')).toBe('Matti');
    expect(defaultNickname('Virtanen, Aino Maria')).toBe('Aino');
    expect(defaultNickname('  Aino ')).toBe('');
  });
});
