/**
 * A competition's SUMMARY page (#34): everything about one tournament or
 * league on one screen - the record, the games still to play, the games
 * played with their scores, and a short stats digest.
 *
 * ONE RULE FOR "PLAYED". A game is played by the competition report's own rule
 * (isCompetitionGamePlayed: not a fixture marked not-played, and started / has
 * play events / has a score), so the Pelatut list, the record above it and
 * the Raportti opened below can never disagree. Everything linked to the
 * competition that is NOT played is listed under Tulevat - including a past
 * fixture nobody recorded, which is still a game waiting for its result.
 *
 * NO MINUTES. The stats are goals, assists and games played (appearances: in
 * the squad of a played game). The app does not measure playing time and this
 * page never claims it does.
 *
 * Pure: the caller supplies the games (the saved-games query), the roster and
 * `t`; derive with useMemo.
 */

import type { AppState, SavedGamesCollection } from '@/types/game';
import type { Player, Tournament } from '@/types';
import type { GameResult } from '@/utils/gameResult';
import type { DayReportTranslate } from '@/utils/playtimePlanner/dayReport';
import {
  buildSeriesReport,
  isCompetitionGamePlayed,
  orderCompetitionGames,
  type CompetitionKind,
} from '@/utils/competitionReport';
import { computeTeamRecord, type TeamRecord } from '@/utils/teamRecord';

/** A game still to play (or still waiting for its result). */
export interface SummaryUpcomingRow {
  gameId: string;
  game: AppState;
}

/** A played game with its result, from the report's own row. */
export interface SummaryPlayedRow {
  gameId: string;
  game: AppState;
  result: GameResult;
  ourScore: number;
  theirScore: number;
  shootout?: { us: number; them: number };
}

/**
 * One taso of a tournament (or the whole competition when it is not grouped).
 * `seriesId` null = games not tied to any of the tournament's taso.
 */
export interface SummaryGameGroup {
  seriesId: string | null;
  /** The taso as stored ("Kilpa", "Harraste"...); undefined for the ungrouped bucket. */
  level?: string;
  /** Oldest first (date, then kick-off; undated last). */
  upcoming: SummaryUpcomingRow[];
  /** Newest first. */
  played: SummaryPlayedRow[];
}

export interface SummaryPlayerRow {
  playerId: string;
  name: string;
  /** Played games this player was in the squad of. */
  games: number;
  goals: number;
  assists: number;
}

export interface CompetitionSummary {
  /** Over the PLAYED games only (same rule as the lists). */
  record: TeamRecord;
  upcomingCount: number;
  playedCount: number;
  /** True when the games are split by taso (a tournament with 2+ taso). */
  grouped: boolean;
  /** Non-empty groups only; a single group with seriesId null when not grouped. */
  groups: SummaryGameGroup[];
  /** Goals > 0, most first (then assists, then name); at most `topCount`. */
  topScorers: SummaryPlayerRow[];
  /** Assists > 0, most first (then goals, then name); at most `topCount`. */
  topAssisters: SummaryPlayerRow[];
  /** Everyone with a played game, most games first, then name. */
  appearances: SummaryPlayerRow[];
}

/** The competition's own fields this needs. */
export interface SummaryCompetition {
  id: string;
  name: string;
  series?: Tournament['series'];
}

const linkedTo = (game: AppState, kind: CompetitionKind, id: string): boolean =>
  kind === 'tournament' ? game.tournamentId === id : game.seasonId === id;

/** Upcoming order: dated games by date then kick-off, undated last, then id. */
function compareUpcoming([idA, a]: [string, AppState], [idB, b]: [string, AppState]): number {
  const dateA = a.gameDate ?? '';
  const dateB = b.gameDate ?? '';
  if (!dateA !== !dateB) return dateA ? -1 : 1;
  return (
    dateA.localeCompare(dateB) ||
    (a.gameTime ?? '').localeCompare(b.gameTime ?? '') ||
    idA.localeCompare(idB)
  );
}

/**
 * Which of the tournament's taso a game belongs to: its `tournamentSeriesId`
 * when that is one of the tournament's, else (legacy games, saved before taso
 * had ids) the taso whose level matches the game's `tournamentLevel`.
 * null = none of them.
 */
export function seriesIdForGame(game: AppState, series: Tournament['series']): string | null {
  const list = series ?? [];
  if (game.tournamentSeriesId && list.some((s) => s.id === game.tournamentSeriesId)) {
    return game.tournamentSeriesId;
  }
  const level = game.tournamentLevel?.trim().toLowerCase();
  if (level) {
    const match = list.find((s) => s.level.trim().toLowerCase() === level);
    if (match) return match.id;
  }
  return null;
}

const byName = (a: SummaryPlayerRow, b: SummaryPlayerRow) => a.name.localeCompare(b.name, 'fi', { sensitivity: 'base' });

/**
 * Build the summary of one competition from the saved games.
 *
 * @param topCount how many top scorers / assisters to keep (default 3)
 */
export function buildCompetitionSummary(
  games: SavedGamesCollection | null | undefined,
  kind: CompetitionKind,
  competition: SummaryCompetition,
  roster: Player[],
  t: DayReportTranslate,
  topCount = 3,
): CompetitionSummary {
  const all = games ?? {};
  // Played: exactly the report's games (oldest first).
  const playedInputs = orderCompetitionGames(all, kind, competition.id);
  const upcomingEntries = Object.entries(all)
    .filter((entry): entry is [string, AppState] => {
      const game = entry[1];
      return !!game && linkedTo(game, kind, competition.id) && !isCompetitionGamePlayed(game);
    })
    .sort(compareUpcoming);

  // The report's rows (result, score, shootout) and per-player totals.
  const report = buildSeriesReport(competition.name, playedInputs, roster, t);
  const rowById = new Map(report.games.map((r) => [r.gameId, r]));
  const playedRows: SummaryPlayedRow[] = playedInputs
    .map(({ gameId, game }) => {
      const row = rowById.get(gameId);
      return {
        gameId,
        game,
        result: row?.result ?? 'D',
        ourScore: row?.ourScore ?? 0,
        theirScore: row?.theirScore ?? 0,
        ...(row?.shootout ? { shootout: row.shootout } : {}),
      };
    })
    .reverse(); // newest first

  const upcomingRows: SummaryUpcomingRow[] = upcomingEntries.map(([gameId, game]) => ({ gameId, game }));

  // Taso groups: only a tournament with two or more taso is split.
  const series = kind === 'tournament' ? competition.series ?? [] : [];
  const grouped = series.length > 1;
  let groups: SummaryGameGroup[];
  if (grouped) {
    const buckets = new Map<string | null, SummaryGameGroup>();
    for (const s of series) buckets.set(s.id, { seriesId: s.id, level: s.level, upcoming: [], played: [] });
    buckets.set(null, { seriesId: null, upcoming: [], played: [] });
    for (const row of upcomingRows) buckets.get(seriesIdForGame(row.game, series))!.upcoming.push(row);
    for (const row of playedRows) buckets.get(seriesIdForGame(row.game, series))!.played.push(row);
    groups = [...buckets.values()].filter((g) => g.upcoming.length > 0 || g.played.length > 0);
  } else {
    groups = upcomingRows.length > 0 || playedRows.length > 0
      ? [{ seriesId: null, upcoming: upcomingRows, played: playedRows }]
      : [];
  }

  const players: SummaryPlayerRow[] = report.players.map((p) => ({
    playerId: p.playerId,
    name: p.name,
    games: p.games,
    goals: p.goals,
    assists: p.assists,
  }));

  return {
    record: computeTeamRecord(playedInputs.map((i) => i.game)),
    upcomingCount: upcomingRows.length,
    playedCount: playedRows.length,
    grouped,
    groups,
    topScorers: players
      .filter((p) => p.goals > 0)
      .sort((a, b) => b.goals - a.goals || b.assists - a.assists || byName(a, b))
      .slice(0, topCount),
    topAssisters: players
      .filter((p) => p.assists > 0)
      .sort((a, b) => b.assists - a.assists || b.goals - a.goals || byName(a, b))
      .slice(0, topCount),
    appearances: players
      .filter((p) => p.games > 0)
      .sort((a, b) => b.games - a.games || byName(a, b)),
  };
}
