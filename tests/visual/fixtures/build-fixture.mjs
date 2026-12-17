/**
 * Builds tests/visual/fixtures/visual-backup.json: the FICTIONAL data set the
 * visual suite restores through the app's own "Onko sinulla varmuuskopio?" path.
 *
 * Every name, team, opponent and venue here is invented. Do not paste real
 * players, children's names or real addresses into this file.
 *
 *   node tests/visual/fixtures/build-fixture.mjs
 *
 * Deterministic (no random data, fixed timestamps), so re-running it gives a
 * byte-identical file.
 */
import { writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const T = '2026-12-01T12:00:00.000Z';

// Names are deliberately made up; one long name stresses the layouts.
const NAMES = [
  ['Aaro Esimerkki', 'Aaro', '1', true],
  ['Bertta Mallinen', 'Bertta', '2'],
  ['Cecilia Testilä', 'Cissi', '3'],
  ['Daniel Kuvitelma', 'Dani', '4'],
  ['Eemeli Keksitty', 'Eemeli', '5'],
  ['Fanni Pelinen', 'Fanni', '6'],
  ['Gabriel Pallonen', 'Gabe', '7'],
  ['Helmi Maalinen', 'Helmi', '8'],
  ['Iivari Syöttönen', 'Iivari', '9'],
  ['Jooa Demola', 'Jooa', '10'],
  ['Kerttu Harjoitus', 'Kerttu', '11'],
  ['Maximilian Hämäläinen-Kuvitelma', 'Maximilian', '12'],
];

const players = NAMES.map(([name, nickname, jerseyNumber, isGoalie], i) => ({
  id: `player_vis_${String(i + 1).padStart(2, '0')}`,
  name,
  nickname,
  jerseyNumber,
  isGoalie: !!isGoalie,
  createdAt: T,
  updatedAt: T,
}));

const SOCCER_SPOTS = [
  [0.5, 0.92], [0.2, 0.8], [0.4, 0.82], [0.6, 0.82], [0.8, 0.8],
  [0.3, 0.6], [0.5, 0.55], [0.7, 0.6], [0.5, 0.35],
];
const FUTSAL_SPOTS = [[0.5, 0.9], [0.3, 0.7], [0.7, 0.7], [0.5, 0.5], [0.5, 0.3]];

const OPPONENTS = ['Keksityn Kiri', 'Mallilan Pallo', 'Testikylän Tarmo', 'Demolan Veikot', 'Kuvitelman Haukat'];
const VENUE = 'Esimerkkikenttä';

const team = {
  id: 'team_vis_soccer', name: 'Esimerkki FC', boundSeasonId: 'season_vis_2026', gameType: 'soccer',
  ageGroup: 'U12', color: '#f59e0b', createdAt: T, updatedAt: T,
};
const futsalTeam = {
  id: 'team_vis_futsal', name: 'Esimerkki Futsal', gameType: 'futsal',
  ageGroup: 'U12', color: '#38bdf8', createdAt: T, updatedAt: T,
};

const season = {
  id: 'season_vis_2026', name: 'P12 Esimerkkisarja 2026', startDate: '2026-08-01', endDate: '2027-01-31',
  periodCount: 2, periodDuration: 25, ageGroup: 'U12', gameType: 'soccer', gender: 'boys',
  opponents: OPPONENTS, location: VENUE, archived: false,
};

const rosterEntry = ({ id, name, nickname, jerseyNumber, isGoalie }) => ({ id, name, nickname, jerseyNumber, isGoalie });

function onField(spots) {
  return spots.map(([relX, relY], i) => ({ ...players[i], relX, relY }));
}

function game({ opponent, date, gameType = 'soccer', status, home, away, elapsed, period, events, field, teamRef }) {
  const spots = gameType === 'futsal' ? FUTSAL_SPOTS : SOCCER_SPOTS;
  return {
    teamName: teamRef.name, teamId: teamRef.id, opponentName: opponent,
    gameDate: date, gameTime: '13:00', homeOrAway: 'home', gameLocation: gameType === 'futsal' ? 'Esimerkkihalli' : VENUE,
    seasonId: gameType === 'futsal' ? '' : season.id, tournamentId: '', ageGroup: 'U12', gameType, gender: 'boys',
    isFriendly: gameType === 'futsal', numberOfPeriods: 2, periodDurationMinutes: gameType === 'futsal' ? 20 : 25,
    subIntervalMinutes: 5, currentPeriod: period, gameStatus: status, isPlayed: status !== 'notStarted',
    homeScore: home, awayScore: away, timeElapsedInSeconds: elapsed, completedIntervalDurations: [],
    lastSubConfirmationTimeSeconds: 0,
    playersOnField: field ? onField(spots) : [],
    availablePlayers: players.map(({ createdAt: _c, updatedAt: _u, ...p }) => p),
    selectedPlayerIds: players.map((p) => p.id),
    gamePersonnel: [], opponents: [], drawings: [], tacticalDiscs: [], tacticalDrawings: [],
    tacticalBallPosition: { relX: 0.5, relY: 0.5 }, showPlayerNames: true, demandFactor: 1, gameNotes: '',
    gameEvents: events, playerPositions: {},
    formationSnapPoints: spots.map(([relX, relY]) => ({ relX, relY })),
  };
}

const games = {
  game_vis_01: game({ opponent: OPPONENTS[0], date: '2026-11-07', status: 'gameEnd', home: 3, away: 1, elapsed: 3000, period: 2, field: true, teamRef: team,
    events: [
      { id: 'ev_vis_01', type: 'goal', time: 420, scorerId: 'player_vis_09', assisterId: 'player_vis_07' },
      { id: 'ev_vis_02', type: 'opponentGoal', time: 900 },
      { id: 'ev_vis_03', type: 'goal', time: 1320, scorerId: 'player_vis_12' },
      { id: 'ev_vis_04', type: 'periodEnd', time: 1500 },
      { id: 'ev_vis_05', type: 'goal', time: 2400, scorerId: 'player_vis_09', assisterId: 'player_vis_06' },
      { id: 'ev_vis_06', type: 'gameEnd', time: 3000 },
    ] }),
  game_vis_02: game({ opponent: OPPONENTS[1], date: '2026-11-21', status: 'gameEnd', home: 2, away: 2, elapsed: 3000, period: 2, field: true, teamRef: team,
    events: [
      { id: 'ev_vis_11', type: 'goal', time: 300, scorerId: 'player_vis_10' },
      { id: 'ev_vis_12', type: 'opponentGoal', time: 1200 },
      { id: 'ev_vis_13', type: 'periodEnd', time: 1500 },
      { id: 'ev_vis_14', type: 'opponentGoal', time: 1900 },
      { id: 'ev_vis_15', type: 'goal', time: 2700, scorerId: 'player_vis_08', assisterId: 'player_vis_12' },
      { id: 'ev_vis_16', type: 'gameEnd', time: 3000 },
    ] }),
  // The running match (current game): paused mid first half, a goal each way.
  game_vis_03: game({ opponent: OPPONENTS[2], date: '2026-12-13', status: 'inProgress', home: 1, away: 1, elapsed: 754, period: 1, field: true, teamRef: team,
    events: [
      { id: 'ev_vis_21', type: 'goal', time: 312, scorerId: 'player_vis_09', assisterId: 'player_vis_12' },
      { id: 'ev_vis_22', type: 'opponentGoal', time: 640 },
    ] }),
  game_vis_04: game({ opponent: OPPONENTS[3], date: '2026-12-20', status: 'notStarted', home: 0, away: 0, elapsed: 0, period: 1, field: false, teamRef: team, events: [] }),
  // A futsal match in progress: the futsal field must never show grass green.
  game_vis_05: game({ opponent: OPPONENTS[4], date: '2026-12-12', gameType: 'futsal', status: 'inProgress', home: 2, away: 0, elapsed: 400, period: 1, field: true, teamRef: futsalTeam,
    events: [
      { id: 'ev_vis_31', type: 'goal', time: 120, scorerId: 'player_vis_04' },
      { id: 'ev_vis_32', type: 'goal', time: 330, scorerId: 'player_vis_05', assisterId: 'player_vis_04' },
    ] }),
};

const settings = {
  language: 'fi',
  currentGameId: 'game_vis_03',
  lastHomeTeamName: team.name,
  hasSeenAppGuide: true,
  useDemandCorrection: false,
  clubSeasonStartDate: '2000-08-01',
  clubSeasonEndDate: '2000-07-31',
  hasConfiguredSeasonDates: true,
  homeView: 'dashboard',
  appLayout: 'full',
  onboardingMilestones: { wizardDone: T, firstPlanSeen: T, firstGameFinished: T, secondGameFinished: T },
  arrivalBufferMinutes: 30,
  assessmentsEnabled: false,
};

const backup = {
  meta: { schema: 1, exportedAt: T },
  localStorage: {
    savedSoccerGames: games,
    soccerAppSettings: settings,
    soccerSeasons: [season],
    soccerTournaments: [],
    soccerMasterRoster: players,
    soccerTeamsIndex: { [team.id]: team, [futsalTeam.id]: futsalTeam },
    soccerTeamRosters: { [team.id]: players.map(rosterEntry), [futsalTeam.id]: players.slice(0, 9).map(rosterEntry) },
    soccerPlaytimePlans: {},
    soccerPlaytimeGameSubs: {},
    soccerPlaytimePlanLinks: {},
  },
};

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'visual-backup.json');
writeFileSync(out, JSON.stringify(backup, null, 2) + '\n');
process.stdout.write(`wrote ${out}\n`);
