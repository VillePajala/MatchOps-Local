/**
 * The street address search. Photon treats the town as a hint only, so another
 * town's street came back as if it were the answer (owner, r4: "Muurarinkatu 4,
 * Mikkeli"). The rows below are what Photon really returned on 2026-12-28.
 * @critical a parent is sent to the address picked here.
 */
import { parseTypedAddress, pickedAddress, searchAddress } from './addressSearch';
import type { VenueSuggestion } from './venueSearch';

let n = 0;
const place = (name: string, address: string | null, town: string, areas: string[] = [town]): VenueSuggestion => ({
  key: `k${(n += 1)}`, name, address, town, areas, context: town, latitude: 61, longitude: 27,
});
const savonlinna = place('Muurarinkatu 4', 'Muurarinkatu 4', 'Savonlinna');
const tampere = place('Muurarinkatu 4', 'Muurarinkatu 4', 'Tampere');
const lukio = place('Mikkelin lukio', 'Päämajankuja 4', 'Mikkeli');
const muurarintie = place('Muurarintie', null, 'Mikkeli', ['Mikkeli', 'Rantakylä']);

/** Answers by query; anything else finds nothing. */
const photon = (answers: Record<string, VenueSuggestion[]>) =>
  jest.fn(async (q: string) => answers[q] ?? []);
const search = (q: string, lookup: ReturnType<typeof photon>) => searchAddress(q, undefined, lookup);

describe('parseTypedAddress', () => {
  it.each([
    ['Muurarinkatu 4, Mikkeli', 'Muurarinkatu', '4', 'Mikkeli'],
    ['Muurarinkatu 4, 50100 Mikkeli', 'Muurarinkatu', '4', 'Mikkeli'],
    ['Muurarinkatu 4, Mikkeli, Suomi', 'Muurarinkatu', '4', 'Mikkeli'],
    ['Muurarinkatu 4 Mikkeli', 'Muurarinkatu', '4', 'Mikkeli'],
    ['Raviradantie 22 b, Mikkeli', 'Raviradantie', '22b', 'Mikkeli'],
    ['Muurarinkatu 4', 'Muurarinkatu', '4', null],
    ['Muurarinkatu', 'Muurarinkatu', null, null],
    ['Kimpisen kenttä', 'Kimpisen kenttä', null, null],
    ['Vanha Viipurintie 5, Lappeenranta', 'Vanha Viipurintie', '5', 'Lappeenranta'],
  ])('%s', (text, street, number, town) => {
    expect(parseTypedAddress(text)).toEqual({ street, number, town });
  });
});

describe('searchAddress', () => {
  it('without a town, shows what the map found, in one request', async () => {
    const lookup = photon({ 'Muurarinkatu 4': [savonlinna, tampere] });
    expect(await search('Muurarinkatu 4', lookup)).toEqual({
      town: null, matches: [savonlinna, tampere], similar: [], elsewhere: [],
    });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('puts the typed town first and the others apart, in one request', async () => {
    const lookup = photon({ 'Muurarinkatu 4, Tampere': [savonlinna, tampere] });
    const found = await search('Muurarinkatu 4, Tampere', lookup);
    expect(found).toMatchObject({ town: 'Tampere', matches: [tampere], elsewhere: [savonlinna] });
    expect(lookup).toHaveBeenCalledTimes(1);
  });

  it('a town without the street: no match, its similar street, and the other towns apart', async () => {
    const lookup = photon({
      'Muurarinkatu 4, Mikkeli': [savonlinna, tampere, lukio],
      'Muurarin Mikkeli': [muurarintie],
    });
    expect(await search('Muurarinkatu 4, Mikkeli', lookup)).toEqual({
      town: 'Mikkeli', matches: [], similar: [muurarintie], elsewhere: [savonlinna, tampere],
    });
    expect(lookup).toHaveBeenCalledTimes(2);
  });

  it('asks without the town when nothing at all was found, never more than three requests', async () => {
    const lookup = photon({ Muurarinkatu: [savonlinna] });
    expect(await search('Muurarinkatu, Mikkeli', lookup)).toMatchObject({ matches: [], similar: [], elsewhere: [savonlinna] });
    expect(lookup).toHaveBeenCalledTimes(3);
  });

  it('asks nothing more while the town is only begun, or once the search was superseded', async () => {
    const begun = photon({});
    await search('Muurarinkatu 4, Mi', begun);
    expect(begun).toHaveBeenCalledTimes(1);
    const controller = new AbortController();
    controller.abort();
    const superseded = photon({});
    await searchAddress('Muurarinkatu 4, Mikkeli', controller.signal, superseded);
    expect(superseded).toHaveBeenCalledTimes(1);
  });

  it('finds a place by name in the typed town', async () => {
    const kentta = place('Rantakylän kenttä', 'Rantakyläntie 1', 'Mikkeli');
    expect((await search('Rantakylän kenttä, Mikkeli', photon({ 'Rantakylän kenttä, Mikkeli': [kentta] }))).matches).toEqual([kentta]);
  });

  it('shows rows that read the same once', async () => {
    const again = { ...savonlinna, key: 'other' };
    expect((await search('Muurarinkatu 4', photon({ 'Muurarinkatu 4': [savonlinna, again] }))).matches).toEqual([savonlinna]);
  });
});

describe('pickedAddress', () => {
  it('keeps the typed number on a street-only hit, in the town that was picked', () => {
    expect(pickedAddress('Muurarinkatu 4, Mikkeli', 'Muurarintie, Mikkeli', muurarintie)).toBe('Muurarintie 4, Mikkeli');
  });
  it('takes the hit as it is when it has a number, or none was typed', () => {
    expect(pickedAddress('Muurarinkatu 4, Mikkeli', 'Muurarinkatu 4, Tampere', tampere)).toBe('Muurarinkatu 4, Tampere');
    expect(pickedAddress('Muurarintie, Mikkeli', 'Muurarintie, Mikkeli', muurarintie)).toBe('Muurarintie, Mikkeli');
  });
});
