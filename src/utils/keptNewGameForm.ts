/**
 * The new-game form a coach left without creating the match ("Keskeneräinen
 * ottelu"). An accidental back, Escape or X must not cost what was typed, so
 * the form's values stay in memory (ModalProvider) until the match is created,
 * the coach starts over, the day changes or the account does.
 */
import { LEVELS } from '@/config/gameOptions';
import type { Gender, GameType, Personnel, Player, Season, Team, Tournament } from '@/types';
import type { GameTheme } from '@/playbook/gameThemeTypes';
import type { PlaytimePlan, PlanGame } from '@/utils/playtimePlanner/types';

/** What the coach can set. Compared with the settled defaults to tell whether anything was changed. */
export interface NewGameFormValues<Prefill = unknown> {
  selectedTeamId: string | null;
  homeTeamName: string;
  opponentName: string;
  selectedPlayerIds: string[];
  selectedPersonnelIds: string[];
  prefillPlanId: string;
  prefillGameId: string;
  prefillPayload: Prefill | undefined;
  activeTab: 'none' | 'season' | 'tournament';
  selectedSeasonId: string | null;
  selectedTournamentId: string | null;
  selectedTournamentSeriesId: string | null;
  tournamentLevel: string;
  leagueId: string;
  customLeagueName: string;
  ageGroup: string;
  gameType: GameType;
  gender: Gender | undefined;
  formationPresetId: string | null;
  gameDate: string;
  gameTime: string;
  gameLocation: string;
  locationLat: number | undefined;
  locationLng: number | undefined;
  locationAddress: string | undefined;
  fieldNumber: string;
  homeOrAway: 'home' | 'away';
  numPeriods: 1 | 2;
  periodDuration: string;
  isPlayedOverride: boolean | null;
  isFriendly: boolean;
  demandFactor: number;
  gameThemes: GameTheme[];
}

/** How the values came about: decides what may still fill or replace them after a restore. */
export interface NewGameFormFlags {
  isTeamNameAutoFilled: boolean;
  homeNameLocked: boolean;
  playersTouched: boolean;
  /** The team's players were not in yet: still loading, or the team had none. */
  teamPlayersMissing: boolean;
  venueFromDefaults: boolean;
  venueByHand: boolean;
  sideByHand: boolean;
  insistedSpelling: string | null;
  adoptedOver: { typed: string; adopted: string } | null;
  /** Period format of the planned game when the form was kept (undefined = no planned game). */
  planPeriods: Pick<PlanGame, 'numberOfPeriods' | 'periodMinutes'> | undefined;
}

export interface KeptNewGameForm<Prefill = unknown> {
  /** How the form was opened (newGameFormSource): only the same way in restores it. */
  source: string;
  /** The calendar day it was kept on. */
  day: string;
  values: NewGameFormValues<Prefill>;
  /** The starting values of the form, to tell what the coach has changed. */
  defaults: NewGameFormValues;
  /** What the form filled by itself after that: not the coach's own either. */
  filled: Partial<NewGameFormValues>;
  flags: NewGameFormFlags;
}

/** The way the form was opened: a planned game, a given squad, or plainly. */
export function newGameFormSource(
  planSource: { plan: PlaytimePlan; planGameId: string } | null | undefined,
  initialPlayerSelection: string[] | null,
): string {
  if (planSource) return JSON.stringify(['plan', planSource.plan.id, planSource.planGameId]);
  if (initialPlayerSelection?.length) return JSON.stringify(['players', ...initialPlayerSelection]);
  return 'plain';
}

/** Same values, whatever order the players and staff were ticked in. */
export function sameNewGameForm(a: NewGameFormValues, b: NewGameFormValues): boolean {
  const comparable = (v: NewGameFormValues) =>
    JSON.stringify({
      ...v,
      selectedPlayerIds: [...v.selectedPlayerIds].sort(),
      selectedPersonnelIds: [...v.selectedPersonnelIds].sort(),
    });
  return comparable(a) === comparable(b);
}

/**
 * The kept form without anything deleted (or archived, so no longer offered)
 * since. A lost team or competition takes its own hidden settings with it, so
 * no half choice is left behind; everything the coach can see stays.
 */
export function withoutMissingReferences<Prefill>(
  kept: KeptNewGameForm<Prefill>,
  lists: { roster: Player[]; personnel: Personnel[]; teams: Team[]; seasons: Season[]; tournaments: Tournament[] },
): KeptNewGameForm<Prefill> {
  const values = { ...kept.values };
  const flags = { ...kept.flags };
  const has = (list: { id: string; archived?: boolean }[], id: string) =>
    list.some((item) => item.id === id && !item.archived);

  values.selectedPlayerIds = values.selectedPlayerIds.filter((id) => has(lists.roster, id));
  values.selectedPersonnelIds = values.selectedPersonnelIds.filter((id) => has(lists.personnel, id));

  if (values.selectedTeamId && !has(lists.teams, values.selectedTeamId)) {
    values.selectedTeamId = null;
    flags.teamPlayersMissing = false;
    // The same rule as choosing "no team": a name the coach typed stays.
    if (flags.isTeamNameAutoFilled) {
      values.homeTeamName = '';
      flags.isTeamNameAutoFilled = false;
      flags.homeNameLocked = false;
    }
  }

  if (values.selectedSeasonId && !has(lists.seasons, values.selectedSeasonId)) {
    values.selectedSeasonId = null;
    values.leagueId = '';
    values.customLeagueName = '';
    values.activeTab = 'none';
  }

  if (values.selectedTournamentId) {
    const tournament = lists.tournaments.find((tt) => tt.id === values.selectedTournamentId && !tt.archived);
    const series = tournament?.series?.filter((s) => LEVELS.includes(s.level)) ?? [];
    if (!tournament) {
      values.selectedTournamentId = null;
      values.selectedTournamentSeriesId = null;
      values.tournamentLevel = '';
      values.activeTab = 'none';
    } else if (series.length > 0) {
      const chosen = series.find((s) => s.id === values.selectedTournamentSeriesId);
      values.selectedTournamentSeriesId = chosen?.id ?? null;
      values.tournamentLevel = chosen?.level ?? '';
    } else {
      values.selectedTournamentSeriesId = null;
    }
  }
  return { ...kept, values, flags };
}
