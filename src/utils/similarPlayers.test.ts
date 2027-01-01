import { findSimilarPlayers } from './similarPlayers';

const p = (name: string, nickname?: string) => ({ id: name, name, nickname });
const found = (typed: string, ...players: ReturnType<typeof p>[]) => findSimilarPlayers(typed, players).map((x) => x.name);

describe('findSimilarPlayers', () => {
  it.each([
    ['Emmi', 'Emmi K.'],
    ['Emmi K.', 'Emmi'],
    ['emmi k', 'Emmi K.'],
    ['Emmi K.', 'Emmi Korhonen'],
    ['Emmi Korhonen', 'Emmi K.'],
    ['E. Korhonen', 'Emmi Korhonen'],
    ['Korhonen, Emmi', 'Emmi Korhonen'],
    ['Korhonen Emmi', 'Emmi K.'],
    ['Emmi Maria Korhonen', 'Emmi Korhonen'],
    ['Emmi Korhoen', 'Emmi Korhonen'],
    ['Väinö Mäki', 'Vaino Maki'],
  ])('%s may be %s', (typed, existing) => {
    expect(found(typed, p(existing))).toEqual([existing]);
  });

  it.each([
    ['Emma', 'Emmi'],
    ['Emmi K.', 'Emmi L.'],
    ['Emmi Korhonen', 'Emmi Kallio'],
    ['Emma Virtanen', 'Emmi Virtanen'], // sisters
    ['Aino', 'Ainomaija'],
    ['Salo, Aino', 'Salo, Eeli'],
  ])('%s is not %s', (typed, existing) => {
    expect(found(typed, p(existing))).toEqual([]);
  });

  it('knows a player by the nickname', () => {
    expect(found('Emppu', p('Emmi Korhonen', 'Emppu'), p('Aino Salo'))).toEqual(['Emmi Korhonen']);
  });

  it('gives every candidate, the likeliest first', () => {
    expect(found('Emmi Korhonen', p('Emmi K.'), p('Aino'), p('Korhonen, Emmi'), p('Emmi'))).toEqual([
      'Korhonen, Emmi',
      'Emmi',
      'Emmi K.',
    ]);
  });

  it('has nothing to ask about an empty or symbol-only name', () => {
    expect(found('', p('Emmi'))).toEqual([]);
    expect(found('.', p('Emmi'), p('-'))).toEqual([]);
  });
});
