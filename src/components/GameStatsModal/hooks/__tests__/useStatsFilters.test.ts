import { renderHook, act } from '@testing-library/react';
import { useStatsFilters } from '../useStatsFilters';

type HookResult = ReturnType<typeof useStatsFilters>;

describe('useStatsFilters', () => {
  const assertDefaults = (result: { current: HookResult }) => {
    expect(result.current.filters.selectedSeasonIdFilter).toBe('all');
    expect(result.current.filters.selectedTournamentIdFilter).toBe('all');
    expect(result.current.filters.selectedTeamIdFilter).toBe('all');
    expect(result.current.filters.selectedSeriesIdFilter).toBe('all');
    expect(result.current.filters.selectedGameTypeFilter).toBe('all');
    expect(result.current.filters.selectedClubSeason).toBe('all');
    expect(result.current.filters.includeFriendlies).toBe(false);
  };

  it('resets all filters when resetAllFilters is called', () => {
    const { result } = renderHook(() => useStatsFilters());

    // mutate filters away from defaults
    act(() => {
      result.current.handlers.onSeasonFilterChange('season-1');
      result.current.handlers.onTournamentFilterChange('tour-1');
      result.current.handlers.onTeamFilterChange('team-1');
      result.current.handlers.onSeriesFilterChange('series-1');
      result.current.handlers.onGameTypeFilterChange('soccer');
      result.current.handlers.onClubSeasonChange('club-2024');
      result.current.handlers.onIncludeFriendliesChange(true);
    });

    expect(result.current.filters.includeFriendlies).toBe(true);
    expect(result.current.filters.selectedSeasonIdFilter).toBe('season-1');
    expect(result.current.filters.selectedTournamentIdFilter).toBe('tour-1');
    expect(result.current.filters.selectedTeamIdFilter).toBe('team-1');
    expect(result.current.filters.selectedSeriesIdFilter).toBe('series-1');
    expect(result.current.filters.selectedGameTypeFilter).toBe('soccer');
    expect(result.current.filters.selectedClubSeason).toBe('club-2024');

    // Calling resetAllFilters should reset to defaults
    act(() => {
      result.current.handlers.resetAllFilters();
    });
    assertDefaults(result);
  });


  it('resets series when tournament changes', () => {
    const { result } = renderHook(() => useStatsFilters());

    act(() => {
      result.current.handlers.onSeriesFilterChange('series-1');
    });
    expect(result.current.filters.selectedSeriesIdFilter).toBe('series-1');

    act(() => {
      result.current.handlers.onTournamentFilterChange('tour-2');
    });
    expect(result.current.filters.selectedSeriesIdFilter).toBe('all');
    expect(result.current.filters.selectedTournamentIdFilter).toBe('tour-2');
  });

  /** Home's "Joukkueet" rows open stats already filtered to that team. */
  it('opens with the given team filter, which a tab switch still resets', () => {
    const { result } = renderHook(() => useStatsFilters('team-7'));
    expect(result.current.filters.selectedTeamIdFilter).toBe('team-7');
    act(() => {
      result.current.handlers.resetAllFilters();
    });
    expect(result.current.filters.selectedTeamIdFilter).toBe('all');
  });

  it('opens with a league or tournament filter when given (a competition summary)', () => {
    const season = renderHook(() => useStatsFilters(undefined, { seasonId: 's1' }));
    expect(season.result.current.filters.selectedSeasonIdFilter).toBe('s1');
    expect(season.result.current.filters.selectedTournamentIdFilter).toBe('all');
    const tournament = renderHook(() => useStatsFilters(undefined, { tournamentId: 't1' }));
    expect(tournament.result.current.filters.selectedTournamentIdFilter).toBe('t1');
    expect(tournament.result.current.filters.selectedSeasonIdFilter).toBe('all');
  });
});
