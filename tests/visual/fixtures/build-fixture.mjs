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

// Treenit: three own drills, a held practice, today's practice (FIXED_NOW is
// 14.12.2026) and the next one. The pictures are drawn here, not copied.
const diagram = ({ players: people = [], objects = [], arrows = [] }) => ({
  v: 2, area: 'grid', sizes: 2, zones: [], texts: [],
  players: people.map(([x, y, side], i) => ({ id: `p${i + 1}`, x, y, side })),
  objects: objects.map(([type, x, y], i) => ({ id: `o${i + 1}`, type, x, y })),
  arrows: arrows.map(([kind, from, to]) => ({ kind, from, to })),
});
const CORNERS = [['cone', 12, 20], ['cone', 56, 20], ['cone', 12, 80], ['cone', 56, 80]];

const drill = (id, over) => ({
  id, durationMinutes: 12, gameType: 'soccer', isFavorite: false, source: 'own', ageMin: 10, ageMax: 12,
  playersMin: 6, playersMax: 12, technicalPoints: [], tacticalPoints: [], createdAt: T, updatedAt: T, ...over,
});
const drills = [
  drill('drill_vis_pairs', {
    name: 'Parisyötöt neliössä', category: 'technical', isFavorite: true, focusTags: ['passing', 'warmup'],
    description: 'Parit syöttävät toisilleen neliön sisällä.\n\nPari vaihtuu kolmen minuutin välein.',
    coachingPoints: ['Katse ylös ennen syöttöä', 'Ensimmäinen kosketus tilaan'],
    technicalPoints: ['Sisäsyrjä, luja syöttö'], tacticalPoints: ['Tarjoa kulma pallolliselle'],
    easier: 'Isompi alue', harder: 'Kaksi kosketusta',
    equipment: [{ type: 'Kartio', quantity: 4, kind: 'cone' }, { type: 'Pallo', quantity: 6, kind: 'ball' }],
    diagram: diagram({
      players: [[22, 34, 'A'], [46, 34, 'A'], [22, 66, 'B'], [46, 66, 'B']],
      objects: [...CORNERS, ['ball', 26, 34], ['ball', 26, 66]],
      arrows: [['pass', [27, 34], [42, 34]], ['pass', [27, 66], [42, 66]], ['run', [46, 38], [46, 52]]],
    }),
  }),
  drill('drill_vis_dribble', {
    name: 'Kuljetus porttien läpi', category: 'technical', focusTags: ['dribbling'],
    description: 'Jokaisella on pallo. Kuljeta mahdollisimman monesta portista.',
    coachingPoints: ['Pallo lähellä jalkaa'], equipment: [{ type: 'Pallo', quantity: 12, kind: 'ball' }],
    diagram: diagram({
      players: [[20, 78, 'A'], [48, 78, 'A']],
      objects: [['cone', 16, 50], ['cone', 26, 50], ['cone', 42, 34], ['cone', 52, 34], ['ball', 22, 74], ['ball', 50, 74]],
      arrows: [['drib', [21, 72], [21, 44]], ['drib', [48, 72], [47, 28]]],
    }),
  }),
  drill('drill_vis_game', {
    name: 'Pienpeli 4v4', category: 'small_sided_game', focusTags: ['small_sided'], durationMinutes: 20,
    description: 'Neljä vastaan neljä kahteen pikkumaaliin.',
    coachingPoints: ['Leveys hyökätessä', 'Heti prässi menetyksestä'], equipment: [{ type: 'Pikkumaali', quantity: 2, kind: 'goal_small' }],
    diagram: diagram({
      players: [[20, 40, 'A'], [48, 40, 'A'], [34, 28, 'A'], [34, 48, 'A'], [20, 62, 'B'], [48, 62, 'B'], [34, 72, 'B'], [34, 56, 'B']],
      objects: [...CORNERS, ['goal_small', 34, 14], ['goal_small', 34, 86], ['ball', 37, 48]],
      arrows: [['pass', [38, 47], [46, 42]]],
    }),
  }),
];

const block = (id, drillIndex, minutes, phase) => {
  const { id: drillId, name: title, diagram: picture, coachingPoints } = drills[drillIndex];
  return { id, type: 'activity', drillId, title, minutes, phase, diagram: picture, coachingPoints };
};
const practice = (id, date, over) => ({
  id, date, startTime: '17:30', durationMinutes: 60, location: VENUE, theme: 'Syöttäminen', coachIds: [], status: 'planned', attendance: [],
  blocks: [
    block(`${id}_1`, 0, 12, 'warmup'),
    block(`${id}_2`, 1, 15, 'main'),
    { id: `${id}_3`, type: 'activity', drillId: null, title: 'Juomatauko', minutes: 3, phase: 'break' },
    block(`${id}_4`, 2, 30, 'main'),
  ],
  createdAt: T, updatedAt: T, ...over,
});
const sessions = [
  practice('session_vis_held', '2026-12-09', { status: 'done', theme: 'Kuljettaminen' }),
  practice('session_vis_today', '2026-12-14'),
  practice('session_vis_next', '2026-12-16', { theme: 'Pienpelit' }),
];

// The match planner: one plan of two games, everybody in, one sub each way.
const lineup = (order) => ['gk', 's0', 's1', 's2', 's3', 's4', 's5', 's6'].map((slotId, i) => ({ slotId, playerId: players[order[i]].id }));
const planGame = (id, label, order, subs) => ({
  id, label, formationId: '8v8-2-1-2-1-1', numberOfPeriods: 2, periodMinutes: 25, included: true, startingSlots: lineup(order),
  subs: subs.map(([slotId, minute, player]) => ({ id: `${id}_${slotId}_${minute}`, slotId, timeSeconds: minute * 60, inPlayerId: players[player].id })),
});
const plan = {
  id: 'plan_vis', name: 'Esimerkkiturnaus', version: 1, teamId: team.id, createdAt: T, updatedAt: T,
  players: players.map(({ id, name }) => ({ id, name })),
  games: [
    planGame('plan_vis_g1', OPPONENTS[3], [0, 1, 2, 3, 4, 5, 6, 7], [['s0', 25, 8], ['s2', 15, 9], ['s4', 25, 10], ['s6', 35, 11]]),
    planGame('plan_vis_g2', OPPONENTS[4], [0, 8, 9, 10, 11, 5, 6, 7], [['s0', 25, 1], ['s1', 25, 2], ['s2', 15, 3], ['s3', 35, 4]]),
  ],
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
  training: {
    slots: [{ id: 'slot_vis_mon', weekday: 1, start: '17:30', end: '18:30', location: VENUE }, { id: 'slot_vis_wed', weekday: 3, start: '17:30', end: '18:30', location: VENUE }],
    slotPeriod: { from: '2026-08-10', to: '2027-01-31' },
    daysOff: [],
    runs: { session_vis_held: { startedAt: Date.parse('2026-12-09T17:30:00+02:00'), endedAt: Date.parse('2026-12-09T18:30:00+02:00'), done: [0, 1, 3], rating: 'good' } },
  },
};

const backup = {
  meta: { schema: 2, exportedAt: T },
  localStorage: {
    savedSoccerGames: games,
    soccerAppSettings: settings,
    soccerSeasons: [season],
    soccerTournaments: [],
    soccerMasterRoster: players,
    soccerTeamsIndex: { [team.id]: team, [futsalTeam.id]: futsalTeam },
    soccerTeamRosters: { [team.id]: players.map(rosterEntry), [futsalTeam.id]: players.slice(0, 9).map(rosterEntry) },
    soccerPlaytimePlans: { [plan.id]: plan },
    soccerPlaytimeGameSubs: {},
    soccerPlaytimePlanLinks: {},
    trainingDrills: drills,
    trainingSessions: sessions,
  },
};

const out = path.join(path.dirname(fileURLToPath(import.meta.url)), 'visual-backup.json');
writeFileSync(out, JSON.stringify(backup, null, 2) + '\n');
process.stdout.write(`wrote ${out}\n`);
