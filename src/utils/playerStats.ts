import { Player, Season, Tournament, PlayerStatAdjustment } from '@/types';
import { AppState } from '@/types';
import { adjustmentInScope } from '@/utils/adjustmentScope';
import { getSeasonDisplayName, getTournamentDisplayName } from '@/utils/entityDisplayNames';
import { gameSide, resolveGameResult, withGameSide } from '@/utils/gameResult';
import { countsAsPlayed, type PlayedFacts } from '@/utils/matchPlayedDefault';

/**
 * The fair-play card is PER-GAME state, like isGoalie: it lives on the game's own
 * player lists and nowhere else. Master/team roster rows can still carry a stale
 * `receivedFairPlayCard: true` from older app versions (which also wrote the award to
 * the master roster), so any player list copied from a roster into a game must be
 * passed through this first, or the previous winner starts the game holding the card.
 * Lives here because this module defines how fair-play cards are counted.
 * Returns the same array when nothing needs clearing.
 */
export function withoutFairPlayCard<T extends { receivedFairPlayCard?: boolean }>(players: T[]): T[] {
  if (!players.some((p) => p.receivedFairPlayCard)) return players;
  return players.map((p) => (p.receivedFairPlayCard ? { ...p, receivedFairPlayCard: false } : p));
}

/**
 * The players of ONE game, as that game recorded them (review 5.4): its own squad and
 * field lists, which hold the per-game state (the fair-play card, goalie) and the
 * names as they were then. The current roster is only a fallback for an id the game
 * did not record - exporting from it dropped players who have since left the club
 * (their goals showed a raw id) and showed nobody holding the card.
 */
export function gameSquadForExport(
  game: Pick<AppState, 'selectedPlayerIds' | 'availablePlayers' | 'playersOnField'>,
  roster: Player[],
): Player[] {
  const fromGame = new Map<string, Player>();
  for (const p of [...(game.availablePlayers || []), ...(game.playersOnField || [])]) {
    const prev = fromGame.get(p.id);
    fromGame.set(p.id, prev
      ? { ...prev, ...p, receivedFairPlayCard: !!(prev.receivedFairPlayCard || p.receivedFairPlayCard) }
      : p);
  }
  const fromRoster = new Map(roster.map((p) => [p.id, p]));
  return (game.selectedPlayerIds || []).flatMap((id) => {
    const inGame = fromGame.get(id);
    const onRoster = fromRoster.get(id);
    // The card is the game's own, never the roster's (which may carry a stale one).
    if (inGame) return [{ ...onRoster, ...inGame, name: inGame.name || onRoster?.name || id, receivedFairPlayCard: !!inGame.receivedFairPlayCard }];
    // Not recorded in the game: the roster entry, without its (possibly stale) card.
    return onRoster ? [{ ...onRoster, receivedFairPlayCard: false }] : [];
  });
}

// Define a type for the processed stats
/**
 * Whether a game counts for a player's stats in the given scope: played,
 * friendlies only when opted in, and the team filter ('legacy' = games that
 * name no team). ONE rule, exported, because the player summary text must
 * count the same games the stats table shows - a drifting copy of this is
 * what once put another team's games in a team's totals.
 */
export function isGameInPlayerScope(
  game: PlayedFacts & { isFriendly?: boolean; teamId?: string },
  teamId?: string | 'legacy',
  includeFriendlies: boolean = false,
): boolean {
  if (!countsAsPlayed(game)) return false;
  // Friendly/practice games are excluded from a player's competitive career
  // stats unless the caller opts in (mirrors the stats modal's toggle).
  if (game.isFriendly === true && !includeFriendlies) return false;
  if (teamId === 'legacy') return (game.teamId ?? '') === '';
  if (teamId) return game.teamId === teamId;
  return true;
}

export interface PlayerStats {
  totalGames: number;
  totalGoals: number;
  totalAssists: number;
  avgGoalsPerGame: number;
  avgAssistsPerGame: number;
  totalFairPlayCards: number;  // Aggregated from Player.receivedFairPlayCard
  /**
   * Games this player wore the armband, in the same scope as the rest.
   * External games (stat adjustments) never add to it: the coach was not
   * there to name a captain, and there is no field on an adjustment to say so.
   */
  totalCaptaincies: number;
  gameByGameStats: GameStats[];
  performanceBySeason: { [seasonId: string]: { name: string; gamesPlayed: number; goals: number; assists: number; points: number; fairPlayCards: number } };
  performanceByTournament: { [tournamentId: string]: { name: string; gamesPlayed: number; goals: number; assists: number; points: number; fairPlayCards: number; isTournamentWinner?: boolean } };
}

export interface GameStats {
  gameId: string;
  date: string;
  opponentName: string;
  goals: number;
  assists: number;
  points: number;
  result: 'W' | 'L' | 'D' | 'N/A';
  /** The score from the player's TEAM side (ours first), when one is known. */
  ourScore?: number;
  theirScore?: number;
  /** The team's side, so the score can be written home team first ('neutral' also when an added game names none). */
  homeOrAway?: 'home' | 'away' | 'neutral';
  receivedFairPlayCard: boolean;
  fairPlayCards?: number;  // Number of fair play cards (for external games that may have multiple)
  isExternal?: boolean;  // True for external games (adjustments)
  externalTeamName?: string;  // Team name for external games
  gameType?: 'soccer' | 'futsal';  // Sport type for filtering/display
  /** Positions held, for external games (053); the app's own matches keep theirs on the game. */
  positions?: string[];
}

/**
 * Processes all saved games to calculate stats for a single player.
 * @param player - The player to calculate stats for.
 * @param savedGames - The collection of all saved games.
 * @param seasons - The collection of all seasons.
 * @param tournaments - The collection of all tournaments.
 * @returns The calculated stats for the player.
 */
export const calculatePlayerStats = (
  player: Player,
  savedGames: { [key: string]: AppState },
  seasons: Season[],
  tournaments: Tournament[],
  adjustments?: PlayerStatAdjustment[],
  /**
   * Team scope: a team id, or 'legacy' for the games and external games that
   * name no team at all. The table can already express 'legacy'; without it
   * here the drill-down showed every team's games under that filter, which
   * contradicted the table the coach had just tapped.
   */
  teamId?: string | 'legacy',
  includeFriendlies: boolean = false  // Fold friendly/practice games into totals
): PlayerStats => {
  const gameByGameStats: GameStats[] = [];
  const performanceBySeason: { [seasonId: string]: { name: string; gamesPlayed: number; goals: number; assists: number; points: number; fairPlayCards: number } } = {};
  const performanceByTournament: { [tournamentId: string]: { name: string; gamesPlayed: number; goals: number; assists: number; points: number; fairPlayCards: number; isTournamentWinner?: boolean } } = {};
  let totalFairPlayCards = 0;
  let totalCaptaincies = 0;

  Object.entries(savedGames).forEach(([gameId, game]) => {
    if (!isGameInPlayerScope(game, teamId, includeFriendlies)) return;
    
    // Check if the player was part of this game's roster
    if (game.selectedPlayerIds?.includes(player.id)) {
      const goals = game.gameEvents?.filter(e => e.type === 'goal' && e.scorerId === player.id).length || 0;
      const assists = game.gameEvents?.filter(e => e.type === 'goal' && e.assisterId === player.id).length || 0;
      const points = goals + assists;

      // Fair play cards are stored in Player.receivedFairPlayCard, not in gameEvents
      // Check both playersOnField and availablePlayers arrays
      const playerInGame = [...(game.playersOnField || []), ...(game.availablePlayers || [])].find(p => p.id === player.id);
      const fairPlayCards = playerInGame?.receivedFairPlayCard ? 1 : 0;

      // Add to total fair play cards
      totalFairPlayCards += fairPlayCards;

      // Wearing the armband is counted only for a player who was in the squad,
      // which is why it is inside this branch: a captain id left behind after
      // the player was dropped from the lineup is a stale record, not a game.
      if (game.captainId === player.id) totalCaptaincies += 1;

      // Aggregate stats by season. A friendly ALWAYS stays out of a season's
      // competitive breakdown, even with includeFriendlies on (which only folds
      // friendlies into the OVERALL/career total) - the friendly flag wins over
      // any season/tournament tag (see the friendly-matches plan).
      if (game.seasonId && game.isFriendly !== true) {
        if (!performanceBySeason[game.seasonId]) {
          const seasonInfo = seasons.find(s => s.id === game.seasonId);
          performanceBySeason[game.seasonId] = { name: seasonInfo ? getSeasonDisplayName(seasonInfo) : 'Unknown Season', gamesPlayed: 0, goals: 0, assists: 0, points: 0, fairPlayCards: 0 };
        }
        performanceBySeason[game.seasonId].gamesPlayed += 1;
        performanceBySeason[game.seasonId].goals += goals;
        performanceBySeason[game.seasonId].assists += assists;
        performanceBySeason[game.seasonId].points += points;
        performanceBySeason[game.seasonId].fairPlayCards += fairPlayCards;
      }

      // Aggregate stats by tournament (friendly flag wins - see season note).
      if (game.tournamentId && game.isFriendly !== true) {
        const tournament = tournaments.find(t => t.id === game.tournamentId);
        const isTournamentWinner = tournament?.awardedPlayerId === player.id;

        if (!performanceByTournament[game.tournamentId]) {
          performanceByTournament[game.tournamentId] = {
            name: tournament ? getTournamentDisplayName(tournament) : 'Unknown Tournament',
            gamesPlayed: 0,
            goals: 0,
            assists: 0,
            points: 0,
            fairPlayCards: 0,
            isTournamentWinner
          };
        }
        performanceByTournament[game.tournamentId].gamesPlayed += 1;
        performanceByTournament[game.tournamentId].goals += goals;
        performanceByTournament[game.tournamentId].assists += assists;
        performanceByTournament[game.tournamentId].points += points;
        performanceByTournament[game.tournamentId].fairPlayCards += fairPlayCards;
        // Ensure tournament winner flag is current (in case award was given after first game processed)
        performanceByTournament[game.tournamentId].isTournamentWinner = isTournamentWinner;
      }

      // Single source of truth for W/L/D — also breaks a level score via a
      // penalty shootout (shootoutKicks). Identical to the old inline logic for
      // games without a shootout.
      const result: 'W' | 'L' | 'D' = resolveGameResult(withGameSide(game));

      gameByGameStats.push({
        gameId,
        date: game.gameDate,
        opponentName: game.opponentName,
        goals,
        assists,
        points,
        result,
        ourScore: game.homeOrAway === 'away' ? game.awayScore : game.homeScore,
        theirScore: game.homeOrAway === 'away' ? game.homeScore : game.awayScore,
        homeOrAway: gameSide(game.homeOrAway),
        receivedFairPlayCard: fairPlayCards > 0,
        gameType: game.gameType,
      });
    }
  });

  // Apply adjustments (external games) scoped by season and tournament
  //
  // An adjustment counts toward a team only when it is recorded against that
  // team. This used to also let through adjustments with NO team on them, for
  // backward compatibility with ones created before the field existed - but an
  // external game we cannot attribute is, by definition, not known to be this
  // team's, and counting it is what made a team's totals include games played
  // elsewhere. Untagged adjustments still show under "all teams", where they
  // are true: they belong to the player rather than to any one team.
  const adjustmentsForPlayer = (adjustments || []).filter(a => {
    if (a.playerId !== player.id) return false;
    // The one rule, not a second copy of it. Callers may already have narrowed
    // by year and sport; team is applied here because it arrives as this
    // function's own parameter.
    return adjustmentInScope(a, { teamFilter: teamId ?? 'all' });
  });

  // Merge adjustments into season and tournament performance
  adjustmentsForPlayer.forEach(adj => {
    // Only add to season/tournament stats if includeInSeasonTournament is true
    // This prevents external games from different teams polluting team-specific statistics
    if (adj.includeInSeasonTournament) {
      // Add to season performance if seasonId exists
      if (adj.seasonId) {
        if (!performanceBySeason[adj.seasonId]) {
          const seasonInfo = seasons.find(s => s.id === adj.seasonId);
          performanceBySeason[adj.seasonId] = { name: seasonInfo ? getSeasonDisplayName(seasonInfo) : 'Unknown Season', gamesPlayed: 0, goals: 0, assists: 0, points: 0, fairPlayCards: 0 };
        }
        performanceBySeason[adj.seasonId].gamesPlayed += (adj.gamesPlayedDelta || 0);
        performanceBySeason[adj.seasonId].goals += (adj.goalsDelta || 0);
        performanceBySeason[adj.seasonId].assists += (adj.assistsDelta || 0);
        performanceBySeason[adj.seasonId].points += (adj.goalsDelta || 0) + (adj.assistsDelta || 0);
        performanceBySeason[adj.seasonId].fairPlayCards += (adj.fairPlayCardsDelta || 0);
      }

      // Add to tournament performance if tournamentId exists
      if (adj.tournamentId) {
        const tournament = tournaments.find(t => t.id === adj.tournamentId);
        const isTournamentWinner = tournament?.awardedPlayerId === player.id;

        if (!performanceByTournament[adj.tournamentId]) {
          performanceByTournament[adj.tournamentId] = {
            name: tournament ? getTournamentDisplayName(tournament) : 'Unknown Tournament',
            gamesPlayed: 0,
            goals: 0,
            assists: 0,
            points: 0,
            fairPlayCards: 0,
            isTournamentWinner
          };
        }
        performanceByTournament[adj.tournamentId].gamesPlayed += (adj.gamesPlayedDelta || 0);
        performanceByTournament[adj.tournamentId].goals += (adj.goalsDelta || 0);
        performanceByTournament[adj.tournamentId].assists += (adj.assistsDelta || 0);
        performanceByTournament[adj.tournamentId].points += (adj.goalsDelta || 0) + (adj.assistsDelta || 0);
        performanceByTournament[adj.tournamentId].fairPlayCards += (adj.fairPlayCardsDelta || 0);
        // Ensure tournament winner flag is current (in case award was given after adjustment processed)
        performanceByTournament[adj.tournamentId].isTournamentWinner = isTournamentWinner;
      }
    }
    // Note: Stats always count toward overall totals regardless of includeInSeasonTournament flag

    // Add external game to gameByGameStats for display in game log
    // Calculate result based on scores if available
    let result: 'W' | 'L' | 'D' | 'N/A' = 'N/A';
    if (typeof adj.scoreFor === 'number' && typeof adj.scoreAgainst === 'number') {
      if (adj.scoreFor > adj.scoreAgainst) {
        result = 'W';
      } else if (adj.scoreFor < adj.scoreAgainst) {
        result = 'L';
      } else {
        result = 'D';
      }
    }

    const fpCards = adj.fairPlayCardsDelta || 0;
    gameByGameStats.push({
      gameId: `external-${adj.id}`,
      date: adj.gameDate || adj.appliedAt,
      opponentName: adj.opponentName || 'Unknown',
      goals: adj.goalsDelta || 0,
      assists: adj.assistsDelta || 0,
      points: (adj.goalsDelta || 0) + (adj.assistsDelta || 0),
      result,
      ...(result !== 'N/A' ? { ourScore: adj.scoreFor, theirScore: adj.scoreAgainst } : {}),
      homeOrAway: adj.homeOrAway ?? 'neutral',
      receivedFairPlayCard: fpCards > 0,
      fairPlayCards: fpCards,
      isExternal: true,
      externalTeamName: adj.externalTeamName,
      gameType: adj.gameType,
      positions: adj.positions,
    });
  });

  // Calculate totals - external games are now included in gameByGameStats
  const totalGoals = gameByGameStats.reduce((sum, game) => sum + game.goals, 0);
  const totalAssists = gameByGameStats.reduce((sum, game) => sum + game.assists, 0);
  // For games count, external adjustments may have gamesPlayedDelta > 1 (multiple games in one entry)
  // Regular games count as 1 each, external games count as their gamesPlayedDelta
  const totalGames = gameByGameStats.reduce((sum, game) => {
    if (game.isExternal) {
      // Find the adjustment to get the actual games count
      const adj = adjustmentsForPlayer.find(a => `external-${a.id}` === game.gameId);
      // ?? not ||: an explicit gamesPlayedDelta of 0 (a goals/assists-only correction)
      // is valid and must count as 0 games; only a missing adjustment falls back to 1.
      return sum + (adj?.gamesPlayedDelta ?? 1);
    }
    return sum + 1;
  }, 0);

  // Calculate total fair play cards from all games
  // For regular games, receivedFairPlayCard is boolean (1 or 0)
  // For external games, use fairPlayCards which can be > 1
  const calculatedFairPlayCards = gameByGameStats.reduce((sum, game) => {
    if (game.isExternal) {
      return sum + (game.fairPlayCards || 0);
    }
    return sum + (game.receivedFairPlayCard ? 1 : 0);
  }, 0);
  totalFairPlayCards = calculatedFairPlayCards;

  const avgGoalsPerGame = totalGames > 0 ? totalGoals / totalGames : 0;
  const avgAssistsPerGame = totalGames > 0 ? totalAssists / totalGames : 0;

  // Sort games by date, most recent first
  gameByGameStats.sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  return {
    totalGames,
    totalGoals,
    totalAssists,
    avgGoalsPerGame,
    avgAssistsPerGame,
    totalFairPlayCards,
    totalCaptaincies,
    gameByGameStats,
    performanceBySeason,
    performanceByTournament,
  };
}; 