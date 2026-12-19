import { splitCompetitionOptions, competitionSelectOptions } from './competitionOptions';

/** Club season starts 15 Nov (the app default): 2026-12-19 is in 26/27. */
const START = '2000-11-15';
const TODAY = '2026-12-19';

type C = { id: string; name: string; archived?: boolean; startDate?: string; endDate?: string; gameDates?: string[] };
const c = (id: string, extra: Partial<C> = {}): C => ({ id, name: id, ...extra });

describe('splitCompetitionOptions (T33)', () => {
  /** @critical */
  it('hides archived competitions', () => {
    const { current, older } = splitCompetitionOptions(
      [c('live', { startDate: '2026-11-20' }), c('gone', { startDate: '2026-11-20', archived: true })],
      TODAY,
      START,
    );
    expect(current.map(x => x.id)).toEqual(['live']);
    expect(older).toEqual([]);
  });

  /** @critical */
  it('puts the current club season first and older ones apart', () => {
    const { current, older } = splitCompetitionOptions(
      [
        c('old2425', { startDate: '2024-11-20', endDate: '2025-05-01' }),
        c('now', { startDate: '2026-11-20' }),
        c('old2526', { startDate: '2025-11-20', endDate: '2026-06-30' }),
        c('next', { startDate: '2027-02-01' }),
      ],
      TODAY,
      START,
    );
    expect(current.map(x => x.id)).toEqual(['next', 'now']);
    // Older: newest first.
    expect(older.map(x => x.id)).toEqual(['old2526', 'old2425']);
  });

  it('keeps an undated competition with the current ones (its age is unknown)', () => {
    const { current, older } = splitCompetitionOptions([c('undated')], TODAY, START);
    expect(current.map(x => x.id)).toEqual(['undated']);
    expect(older).toEqual([]);
  });

  it('a tournament whose last game day is in the current season is current', () => {
    const { current } = splitCompetitionOptions(
      [c('cup', { startDate: '2026-10-01', gameDates: ['2026-10-01', '2026-11-30'] })],
      TODAY,
      START,
    );
    expect(current.map(x => x.id)).toEqual(['cup']);
  });

  it('a competition that started last season but still runs is current', () => {
    const { current } = splitCompetitionOptions([c('long', { startDate: '2026-03-01', endDate: '2027-03-01' })], TODAY, START);
    expect(current.map(x => x.id)).toEqual(['long']);
  });
});

describe('competitionSelectOptions (T33)', () => {
  const active = [c('now', { startDate: '2026-11-20' }), c('old', { startDate: '2025-01-10', endDate: '2025-05-01' })];
  const all = [...active, c('arch', { startDate: '2026-11-21', archived: true })];

  it('hides the older ones until asked', () => {
    const o = competitionSelectOptions({ active, all, selectedId: 'now', showOld: false, today: TODAY, clubSeasonStartDate: START });
    expect(o.current.map(x => x.id)).toEqual(['now']);
    expect(o.older).toEqual([]);
    expect(o.hasHiddenOld).toBe(true);
    expect(o.archived).toBeUndefined();
  });

  it('shows the older ones after "Näytä vanhat"', () => {
    const o = competitionSelectOptions({ active, all, selectedId: 'now', showOld: true, today: TODAY, clubSeasonStartDate: START });
    expect(o.older.map(x => x.id)).toEqual(['old']);
    expect(o.hasHiddenOld).toBe(false);
  });

  /** @critical @edge-case */
  it('a game linked to an old competition still shows its value', () => {
    const o = competitionSelectOptions({ active, all, selectedId: 'old', showOld: false, today: TODAY, clubSeasonStartDate: START });
    expect(o.older.map(x => x.id)).toEqual(['old']);
    // The rest of the old ones stay hidden; here there are none left.
    expect(o.hasHiddenOld).toBe(false);
  });

  /** @critical @edge-case */
  it('a game linked to an archived competition still shows its value', () => {
    const o = competitionSelectOptions({ active, all, selectedId: 'arch', showOld: false, today: TODAY, clubSeasonStartDate: START });
    expect(o.archived?.id).toBe('arch');
    expect(o.current.map(x => x.id)).toEqual(['now']);
  });

  it('the default pick is the first current one, else the newest old one', () => {
    expect(competitionSelectOptions({ active, all, selectedId: '', showOld: false, today: TODAY, clubSeasonStartDate: START }).defaultId).toBe('now');
    expect(competitionSelectOptions({ active: [active[1]], all, selectedId: '', showOld: false, today: TODAY, clubSeasonStartDate: START }).defaultId).toBe('old');
    expect(competitionSelectOptions({ active: [], all: [], selectedId: '', showOld: false, today: TODAY, clubSeasonStartDate: START }).defaultId).toBe('');
  });
});
