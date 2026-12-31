/**
 * "Create all games" sheet on its own: several games visibly (count, one block
 * per game, folded summaries), the opponent/side read from a planned game's
 * label, the native kick-off picker, and the venue field with fill-down.
 * The planner wiring (validation -> create -> status) is covered in
 * PlaytimePlannerModal.createGames.test.tsx.
 */
import React from 'react';
import '@testing-library/jest-dom';
import { render, screen, fireEvent, act, cleanup, within } from '@testing-library/react';
import PlanCreateGamesSheet from './PlanCreateGamesSheet';
import { searchVenues } from '@/utils/venueSearch';
import type { KnownVenue } from '@/utils/venueBook';
import type { PlanGame, PlaytimePlan } from '@/utils/playtimePlanner/types';
import type { Season, Team, Tournament } from '@/types';
import { todayIso } from '@/utils/todayIso';

/** A date as the folded summary shows it (the sheet formats with the 'en' locale here). */
const shownDate = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('en', { weekday: 'short', day: 'numeric', month: 'numeric' });
};

const interpolate = (template: string, options?: Record<string, unknown>): string =>
  options
    ? template.replace(/\{\{(\w+)\}\}/g, (_m, k) => (options[k] !== undefined ? String(options[k]) : `{{${k}}}`))
    : template;

jest.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, defaultValueOrOptions?: string | Record<string, unknown>, maybeOptions?: Record<string, unknown>) =>
      typeof defaultValueOrOptions === 'string' ? interpolate(defaultValueOrOptions, maybeOptions) : _key,
    i18n: { language: 'en' },
  }),
}));
jest.mock('@/utils/venueSearch', () => {
  const actual = jest.requireActual('@/utils/venueSearch');
  return { ...actual, searchVenues: jest.fn() };
});

beforeEach(() => {
  jest.clearAllMocks();
  (searchVenues as jest.Mock).mockResolvedValue([]);
});
afterEach(() => cleanup());

const planGame = (id: string, label: string): PlanGame =>
  ({
    id,
    label,
    formationId: '8v8-2-1-2-1-1',
    numberOfPeriods: 2,
    periodMinutes: 12,
    included: true,
    startingSlots: [],
    subs: [],
  }) as unknown as PlanGame;

const makePlan = (games: PlanGame[]): PlaytimePlan =>
  ({
    id: 'cup',
    name: 'Cup',
    version: 1,
    createdAt: '',
    updatedAt: '',
    teamId: 'team1',
    players: [],
    games,
  }) as unknown as PlaytimePlan;

const team: Team = { id: 'team1', name: 'FC Koti', createdAt: '', updatedAt: '' } as Team;
const areena: KnownVenue = {
  name: 'Mitta-Keittiöt Areena',
  latitude: 61.87,
  longitude: 28.88,
  address: 'Muurarinkatu 4, Savonlinna',
  timesUsed: 3,
  lastUsed: '2026-09-15',
};

const renderSheet = (
  games: PlanGame[],
  extra: {
    teams?: Team[];
    seasons?: Season[];
    tournaments?: Tournament[];
    onSubmit?: jest.Mock;
    plan?: Partial<PlaytimePlan>;
    knownOpponents?: string[];
    playedOpponentsByCompetition?: Record<string, string[]>;
  } = {},
) => {
  const plan = { ...makePlan(games), ...extra.plan } as PlaytimePlan;
  const onSubmit = extra.onSubmit ?? jest.fn(async () => ({ created: [], failed: [], skipped: [] }));
  render(
    <PlanCreateGamesSheet
      plan={plan}
      games={games}
      teams={extra.teams ?? [team]}
      seasons={extra.seasons ?? []}
      tournaments={extra.tournaments ?? []}
      knownVenues={[areena]}
      knownOpponents={extra.knownOpponents}
      playedOpponentsByCompetition={extra.playedOpponentsByCompetition}
      onSubmit={onSubmit}
      onDone={jest.fn()}
      onClose={jest.fn()}
    />,
  );
  return { onSubmit, dialog: screen.getByRole('dialog', { name: 'Create matches' }) };
};

const threeGames = () => [planGame('g1', 'HJK'), planGame('g2', 'Game 2'), planGame('g3', 'PK-35')];

describe('PlanCreateGamesSheet', () => {
  /** @critical the coach must see that the sheet makes several games */
  it('says how many matches, heads each block "Match N · label" and opens only the first', () => {
    const { dialog } = renderSheet(threeGames());
    expect(within(dialog).getByTestId('plan-create-games-count')).toHaveTextContent('3 matches from the plan');
    expect(within(dialog).getByText('Games (3)')).toBeInTheDocument();
    expect(within(dialog).getByTestId('plan-create-toggle-g1')).toHaveTextContent('Match 1 · HJK');
    // A default label names no opponent: the block reads "Match 2", not "Match 2 · Game 2".
    expect(within(within(dialog).getByTestId('plan-create-toggle-g2')).getByText('Match 2')).toBeInTheDocument();
    expect(within(dialog).getByTestId('plan-create-toggle-g2')).not.toHaveTextContent('Game 2');
    expect(within(dialog).getByTestId('plan-create-toggle-g1')).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByTestId('plan-create-toggle-g3')).toHaveAttribute('aria-expanded', 'false');
    // Only the open game's fields are on screen; the folded ones show a summary.
    expect(within(dialog).getAllByLabelText('Opponent')).toHaveLength(1);
    // Every game starts on today's date (no competition), like the new-game form.
    expect(within(dialog).getByTestId('plan-create-summary-g2')).toHaveTextContent(`Opponent missing · ${shownDate(todayIso())} · Home`);
    expect(within(dialog).getByTestId('plan-create-summary-g3')).toHaveTextContent(`PK-35 · ${shownDate(todayIso())} · Home`);
    expect(within(dialog).getByRole('button', { name: 'Create 3 matches' })).toBeInTheDocument();
  });

  it('opens and folds a game from its heading', async () => {
    const { dialog } = renderSheet(threeGames());
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g3'));
    });
    expect(within(dialog).getAllByLabelText('Opponent')).toHaveLength(2);
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g1'));
    });
    expect((within(dialog).getByLabelText('Opponent') as HTMLInputElement).value).toBe('PK-35');
    expect(within(dialog).getByTestId('plan-create-summary-g1')).toHaveTextContent('HJK');
  });

  it('strips "(koti)" / "(vieras)" from the opponent and sets the side; never prefills the own team', () => {
    const { dialog } = renderSheet([
      planGame('g1', 'PePo / Valkoinen (koti)'),
      planGame('g2', 'Ilves (vieras)'),
      planGame('g3', 'FC Koti'),
    ]);
    expect((within(dialog).getByLabelText('Opponent') as HTMLInputElement).value).toBe('PePo / Valkoinen');
    expect(within(dialog).getByRole('button', { name: 'Home' })).toHaveAttribute('aria-pressed', 'true');
    expect(within(dialog).getByTestId('plan-create-summary-g2')).toHaveTextContent(`Ilves · ${shownDate(todayIso())} · Away`);
    expect(within(dialog).getByTestId('plan-create-summary-g3')).toHaveTextContent('Opponent missing');
  });

  /** @critical the empty kick-off is visibly empty, never a blank box */
  it('uses the native time picker with a "--:--" hint while empty, and submits HH:MM', async () => {
    const { dialog, onSubmit } = renderSheet([planGame('g1', 'HJK')]);
    const time = within(dialog).getByLabelText('Kick-off') as HTMLInputElement;
    expect(time).toHaveAttribute('type', 'time');
    expect(within(dialog).getByTestId('plan-create-time-g1-empty-hint')).toHaveTextContent('--:--');
    expect(within(dialog).getByText('Optional')).toBeInTheDocument();
    await act(async () => {
      fireEvent.change(time, { target: { value: '09:30' } });
      fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '2026-12-06' } });
    });
    expect(within(dialog).queryByTestId('plan-create-time-g1-empty-hint')).not.toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 1 matches' }));
    });
    expect(onSubmit).toHaveBeenCalledTimes(1);
    expect(onSubmit.mock.calls[0][1][0]).toMatchObject({ opponentName: 'HJK', gameDate: '2026-12-06', gameTime: '09:30' });
  });

  it('opens every folded game that has an error when creating fails validation', async () => {
    const { dialog, onSubmit } = renderSheet(threeGames());
    // A cleared date is an error again.
    await act(async () => {
      fireEvent.change(within(dialog).getByLabelText('Date'), { target: { value: '' } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 3 matches' }));
    });
    expect(onSubmit).not.toHaveBeenCalled();
    // g1 (no date) and g2 (no opponent) open; g3 is complete and stays folded.
    expect(within(dialog).getByTestId('plan-create-toggle-g1')).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByTestId('plan-create-toggle-g2')).toHaveAttribute('aria-expanded', 'true');
    expect(within(dialog).getByTestId('plan-create-toggle-g3')).toHaveAttribute('aria-expanded', 'false');
    expect(within(dialog).getAllByText('Choose the date.')).toHaveLength(1);
    expect(within(dialog).getByText('Enter the opponent.')).toBeInTheDocument();
  });

  /** @critical setup audit: the new-game form's default date, and its competition rule */
  it("starts every game on the competition's future start date and follows a competition change, but never over a typed date", async () => {
    const cup = { id: 'tn1', name: 'Winter Cup', startDate: '2099-02-28' } as Tournament;
    const league = { id: 's1', name: 'Liiga', startDate: '2001-08-01' } as Season;
    const { dialog, onSubmit } = renderSheet(threeGames(), {
      teams: [{ ...team, boundTournamentId: 'tn1' } as Team],
      tournaments: [cup],
      seasons: [league],
    });
    expect((within(dialog).getByLabelText('Date') as HTMLInputElement).value).toBe('2099-02-28');
    expect(within(dialog).getByTestId('plan-create-summary-g3')).toHaveTextContent(shownDate('2099-02-28'));

    // Typed in game 2: that one is the coach's own from now on.
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g2'));
    });
    await act(async () => {
      fireEvent.change(within(dialog).getAllByLabelText('Date')[1], { target: { value: '2099-03-01' } });
    });
    // A league that started long ago: today, never its past start date.
    await act(async () => {
      fireEvent.change(within(dialog).getByLabelText('League or tournament'), { target: { value: 'season:s1' } });
    });
    expect((within(dialog).getAllByLabelText('Date') as HTMLInputElement[]).map((d) => d.value)).toEqual([
      todayIso(),
      '2099-03-01',
    ]);
    // Game 3 was filled down from game 2's typed date.
    expect(within(dialog).getByTestId('plan-create-summary-g3')).toHaveTextContent(shownDate('2099-03-01'));

    await act(async () => {
      fireEvent.change(within(dialog).getAllByLabelText('Opponent')[1], { target: { value: 'KuPS' } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 3 matches' }));
    });
    expect(onSubmit.mock.calls[0][1].map((r: { gameDate: string }) => r.gameDate)).toEqual([
      todayIso(),
      '2099-03-01',
      '2099-03-01',
    ]);
  });

  /** @critical the plan's own competition wins over the team's linked one */
  it("uses the plan's competition (and its level), not the team's", async () => {
    const cup = {
      id: 'tn1',
      name: 'Winter Cup',
      series: [
        { id: 'se1', level: 'Kilpa' },
        { id: 'se2', level: 'Haaste' },
      ],
    } as unknown as Tournament;
    const league = { id: 's1', name: 'Liiga' } as Season;
    const { dialog, onSubmit } = renderSheet([planGame('g1', 'HJK')], {
      teams: [{ ...team, boundSeasonId: 's1' } as Team],
      seasons: [league],
      tournaments: [cup],
      plan: { competition: { kind: 'tournament', id: 'tn1', seriesId: 'se2' } },
    });
    expect(within(dialog).getByLabelText('League or tournament')).toHaveValue('tournament:tn1');
    expect(within(dialog).getByLabelText('Level')).toHaveValue('se2');
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 1 matches' }));
    });
    expect(onSubmit.mock.calls[0][0]).toMatchObject({
      teamId: 'team1',
      seasonId: null,
      tournamentId: 'tn1',
      tournamentSeriesId: 'se2',
      tournamentLevel: 'Haaste',
    });
  });

  /** @critical setup audit: the single-game form's opponent chips, in the same order */
  it("offers the competition's teams first, then every other known opponent, and a tap fills the field", async () => {
    const league = { id: 's1', name: 'Liiga', opponents: ['Ilves'] } as Season;
    const { dialog } = renderSheet([planGame('g1', 'Game 1')], {
      teams: [{ ...team, boundSeasonId: 's1' } as Team],
      seasons: [league],
      playedOpponentsByCompetition: { s1: ['KuPS'], other: ['HIFK'] },
      knownOpponents: ['PK-35', 'KuPS'],
    });
    const chips = within(dialog).getByTestId('plan-create-opponent-options-g1');
    expect(within(chips).getAllByRole('button').map((b) => b.textContent)).toEqual(['Ilves', 'KuPS', 'PK-35']);
    await act(async () => {
      fireEvent.click(within(chips).getByRole('button', { name: 'KuPS' }));
    });
    expect((within(dialog).getByLabelText('Opponent') as HTMLInputElement).value).toBe('KuPS');
  });

  /**
   * Owner request 2026-12-07: in a tournament the chips start with the chosen
   * level's (taso) own list, and switching the level switches it.
   * @critical
   */
  it("offers the chosen level's teams first, and switching the level switches them", async () => {
    const cup = {
      id: 'tn1',
      name: 'Winter Cup',
      series: [
        { id: 'se1', level: 'Kilpa', opponents: ['HJK'] },
        { id: 'se2', level: 'Haaste', opponents: ['Ilves', 'KuPS'] },
      ],
    } as unknown as Tournament;
    const { dialog } = renderSheet([planGame('g1', 'Game 1')], {
      tournaments: [cup],
      knownOpponents: ['PK-35'],
      plan: { competition: { kind: 'tournament', id: 'tn1', seriesId: 'se2' } },
    });
    const chipsText = () =>
      within(within(dialog).getByTestId('plan-create-opponent-options-g1'))
        .getAllByRole('button')
        .map((b) => b.textContent);
    expect(chipsText()).toEqual(['Ilves', 'KuPS', 'PK-35']);

    await act(async () => {
      fireEvent.change(within(dialog).getByLabelText('Level'), { target: { value: 'se1' } });
    });
    expect(chipsText()).toEqual(['HJK', 'PK-35']);
  });

  /** @critical venue: same field as the new-game form, filled down like the date */
  it('fills a picked venue (name, pin, address) into the empty venues after it, but not over a typed one', async () => {
    const { dialog, onSubmit } = renderSheet(threeGames());
    // Open all three; type a venue of its own into the last game first.
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g2'));
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g3'));
    });
    const names = () => within(dialog).getAllByLabelText('Venue name (optional)') as HTMLInputElement[];
    await act(async () => {
      fireEvent.change(names()[2], { target: { value: 'Kimpisen kenttä' } });
    });
    // Pick one of the coach's own venues in the first game.
    await act(async () => {
      fireEvent.change(names()[0], { target: { value: 'Mitta' } });
    });
    expect(names().map((n) => n.value)).toEqual(['Mitta', 'Mitta', 'Kimpisen kenttä']);
    await act(async () => {
      fireEvent.mouseDown(within(within(dialog).getByRole('option', { name: /Mitta-Keittiöt Areena/ })).getByRole('button'));
    });
    expect(names().map((n) => n.value)).toEqual(['Mitta-Keittiöt Areena', 'Mitta-Keittiöt Areena', 'Kimpisen kenttä']);
    // Each stays editable: the second game's venue is its own once typed.
    await act(async () => {
      fireEvent.change(names()[1], { target: { value: 'Tali' } });
    });
    expect(names().map((n) => n.value)).toEqual(['Mitta-Keittiöt Areena', 'Tali', 'Kimpisen kenttä']);

    const dates = within(dialog).getAllByLabelText('Date');
    const opponents = within(dialog).getAllByLabelText('Opponent');
    await act(async () => {
      fireEvent.change(dates[0], { target: { value: '2026-12-06' } });
      fireEvent.change(opponents[1], { target: { value: 'KuPS' } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 3 matches' }));
    });
    const rows = onSubmit.mock.calls[0][1];
    expect(rows[0]).toMatchObject({
      gameLocation: 'Mitta-Keittiöt Areena',
      locationLat: 61.87,
      locationLng: 28.88,
      locationAddress: 'Muurarinkatu 4, Savonlinna',
    });
    // Renaming keeps the pin, exactly as the venue field does in the new-game form.
    expect(rows[1]).toMatchObject({ gameLocation: 'Tali' });
    expect(rows[2]).toMatchObject({ gameLocation: 'Kimpisen kenttä', locationLat: undefined });
  });

  it("lets a venue typed in one game replace the competition's default venue in the games after it", async () => {
    const season = { id: 's1', name: 'Liiga', location: 'Kunnan kenttä' } as Season;
    const { dialog } = renderSheet([planGame('g1', 'HJK'), planGame('g2', 'KuPS')], {
      teams: [{ ...team, boundSeasonId: 's1' } as Team],
      seasons: [season],
    });
    const name = within(dialog).getByLabelText('Venue name (optional)') as HTMLInputElement;
    expect(name.value).toBe('Kunnan kenttä');
    await act(async () => {
      fireEvent.change(name, { target: { value: 'Tali' } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g2'));
    });
    expect((within(dialog).getAllByLabelText('Venue name (optional)') as HTMLInputElement[]).map((n) => n.value)).toEqual([
      'Tali',
      'Tali',
    ]);
  });
  /**
   * #30: the competition's address and pin come with its name; a competition
   * change replaces only venues still at the previous competition's venue (a
   * typed one stays), and a name-only competition brings no pin.
   * @critical
   */
  it("copies the competition's address and pin, and follows a competition change but never over a typed venue", async () => {
    const cup = {
      id: 'tn1', name: 'Winter Cup', location: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88,
    } as Tournament;
    const league = { id: 's1', name: 'Liiga', location: 'Kunnan kenttä' } as Season;
    const { dialog, onSubmit } = renderSheet([planGame('g1', 'HJK'), planGame('g2', 'KuPS')], {
      teams: [{ ...team, boundTournamentId: 'tn1' } as Team],
      tournaments: [cup],
      seasons: [league],
    });
    expect(within(dialog).getByLabelText('Venue name (optional)')).toHaveValue('Areena');
    expect(within(dialog).getByLabelText('Street address (optional)')).toHaveValue('Muurarinkatu 4');

    // Game 2's venue typed by hand: the competition change must leave it.
    await act(async () => {
      fireEvent.click(within(dialog).getByTestId('plan-create-toggle-g2'));
    });
    await act(async () => {
      fireEvent.change(within(dialog).getAllByLabelText('Venue name (optional)')[1], { target: { value: 'Tali' } });
    });
    await act(async () => {
      fireEvent.change(within(dialog).getByLabelText('League or tournament'), { target: { value: 'season:s1' } });
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 2 matches' }));
    });
    const rows = onSubmit.mock.calls[0][1];
    // The name-only league: its name, and no pin left over from the cup.
    expect(rows[0]).toMatchObject({ gameLocation: 'Kunnan kenttä', locationLat: undefined, locationLng: undefined, locationAddress: undefined });
    // Typed by hand (the rename keeps the cup's pin, as the venue field does).
    expect(rows[1]).toMatchObject({ gameLocation: 'Tali' });
  });

  it('creates the games with the competition address and pin', async () => {
    const cup = {
      id: 'tn1', name: 'Winter Cup', location: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88,
    } as Tournament;
    const { dialog, onSubmit } = renderSheet([planGame('g1', 'HJK'), planGame('g2', 'KuPS')], {
      teams: [{ ...team, boundTournamentId: 'tn1' } as Team],
      tournaments: [cup],
    });
    await act(async () => {
      fireEvent.click(within(dialog).getByRole('button', { name: 'Create 2 matches' }));
    });
    for (const row of onSubmit.mock.calls[0][1]) {
      expect(row).toMatchObject({ gameLocation: 'Areena', locationAddress: 'Muurarinkatu 4', locationLat: 61.87, locationLng: 28.88 });
    }
  });
});
