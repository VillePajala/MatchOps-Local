/**
 * App states for the hero and basic videos, built from the fictional demo club (demo/make-demo.mjs).
 * Every state is the full IndexedDB key/value payload the app boots from. Each video's first
 * recording starts from `loadStates`; the later ones from `fromDump`, i.e. from what the previous
 * recording left in the app.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { LANG } from './ui.mjs';
export const pid = (n) => `player_demo_${String(n).padStart(2, '0')}`;
export const FIXTURE = 'game_demo_07';
// 8v8 2-1-2-1-1 (the owner's own formation): gk + 7
export const SLOTS = [[0.5, 0.92], [0.25, 0.82], [0.75, 0.82], [0.5, 0.68], [0.25, 0.52], [0.75, 0.52], [0.5, 0.38], [0.5, 0.24]];
/** Who turned up for the basic-usage match day: the lineup plus three on the bench. */
export const PRESENT = [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11];
/** The fixture was made from the plan's first game (plan_demo_syksy / pg1). The hero's attendance step
 *  re-applies the plan to it, which rebuilds the lineup and the planned-sub schedule, so this link is
 *  all the seed has to provide. */
export const LINKS = { [FIXTURE]: { planId: 'plan_demo_syksy', planGameId: 'pg1' } };
export const goal = (id, time, scorerId, assisterId) => ({ id, type: 'goal', time, scorerId, assisterId });
const ROLES = ['gk', 'lb', 'rb', 'cdm', 'lm', 'rm', 'cam', 'st'];
/** The finish screen's "Toteutuneet pelipaikat": each starter's role from where they stand on the pitch
 *  (nearest 2-1-2-1-1 slot), plus `more` (player number -> role) for those who came on. */
export const positions = (game, more = {}) => {
  const out = {};
  for (const p of game.playersOnField || []) {
    if (p.relX > 0.9) continue; // the sideline bench
    let k = 0, best = Infinity; SLOTS.forEach(([x, y], i) => { const d = (x - p.relX) ** 2 + (y - p.relY) ** 2; if (d < best) { best = d; k = i; } });
    (out[p.id] ||= []).push(ROLES[k]);
  }
  for (const [n, role] of Object.entries(more)) { const id = pid(Number(n)); if (!(out[id] || []).includes(role)) (out[id] ||= []).push(role); }
  return out;
};
/** The coach's own match report on the finish screen (typed after the final whistle in real life). */
export const report = () => (LANG === 'en'
  ? "Strong start: Leevi put us ahead in the first half from Oliver's pass. In the second half the defence stayed compact and Niilo settled it late on. The wingers kept running to the very end."
  : 'Hyvä avaus: Leevi vei meidät johtoon ensimmäisellä jaksolla Oliverin syötöstä. Toisella jaksolla puolustus pysyi tiiviinä ja Niilo ratkaisi pelin lopussa. Laitapelaajien juoksuvoima riitti loppuun asti.');
/** The app's language follows the video's (settings + the plan's name, which is the coach's own text). */
const localise = (d) => { d.soccerAppSettings.language = LANG; if (LANG === 'en') for (const p of Object.values(d.soccerPlaytimePlans || {})) p.name = 'Tournament day'; return d; };

/** The club with no matches yet and no starting point: the state video 1 ends in, for "Luo ottelu". */
export function freshState(backupPath) {
  const d = JSON.parse(JSON.stringify(JSON.parse(fs.readFileSync(backupPath, 'utf8')).localStorage));
  d.savedSoccerGames = {}; d.soccerPlaytimePlans = []; d.soccerPlaytimePlanLinks = {}; d.soccerPlaytimeGameSubs = {};
  delete d.soccerAppSettings.startingPoint; delete d.soccerAppSettings.knownVenues; delete d.soccerAppSettings.currentGameId;
  return d;
}

/** The club with its history plus one coach and one tournament, for the deeper game-form tour. */
export function advancedState(backupPath) {
  const d = JSON.parse(JSON.stringify(JSON.parse(fs.readFileSync(backupPath, 'utf8')).localStorage));
  const now = '2026-09-22T09:00:00.000Z';
  // personnel is a map keyed by id, not an array
  d.soccerPersonnel = { personnel_demo_01: { id: 'personnel_demo_01', name: 'Mika Virtanen', role: 'head_coach', createdAt: now, updatedAt: now } };
  d.soccerTournaments = [{ id: 'tournament_demo_syksy', name: 'Syksyn turnaus', startDate: '2026-10-03', endDate: '2026-10-03', gameType: 'soccer', ageGroup: 'U12', series: [{ id: 'series_demo_a', level: 'A-sarja' }], createdAt: now, updatedAt: now }];
  return d;
}

const clone = (x) => JSON.parse(JSON.stringify(x));

/** Home with the fixture: no lineup yet for the basic video (the coach places it by hand), the
 *  plan's link for the hero (the card offers Näytä suunnitelma / Jaa and the attendance re-plan). */
export function loadStates(backupPath) {
  const base = JSON.parse(fs.readFileSync(backupPath, 'utf8')).localStorage;
  const variant = (mod) => { const d = localise(clone(base)); mod(d.savedSoccerGames[FIXTURE], d); return d; };
  return {
    basicFront: variant((g) => { g.playersOnField = []; g.selectedPlayerIds = PRESENT.map(pid); g.subIntervalMinutes = 5; }),
    heroFront: variant((g, d) => { g.playersOnField = []; d.soccerPlaytimePlanLinks = LINKS; }),
  };
}

/**
 * The match a little before a moment worth filming, built from what the previous recording left in
 * the app (`dump`), so the lineup on film is the one the viewer just saw being made.
 *  - `clock(at)`: first half, clock stopped at `at` seconds, no goals yet.
 *  - `fullTime(at, events, extra, cameOn)`: second half at `at` seconds with `events` already in the
 *    log, positions from the pitch plus `cameOn` (the subs' roles), the coach's report already written.
 */
export function fromDump(dumpPath) {
  const base = JSON.parse(fs.readFileSync(dumpPath, 'utf8'));
  const variant = (mod) => { const d = clone(base); const g = d.savedSoccerGames[FIXTURE]; mod(g, d); d.soccerAppSettings.currentGameId = FIXTURE; return d; };
  const running = { gameStatus: 'inProgress', isTimerRunning: false, startTimestamp: null, isPlayed: false };
  return {
    clock: (at, extra = {}) => variant((g) => Object.assign(g, running, { currentPeriod: 1, timeElapsedInSeconds: at, homeScore: 0, awayScore: 0, gameEvents: [], completedIntervalDurations: [] }, extra)),
    fullTime: (at, events, extra = {}, cameOn = {}) => variant((g) => {
      const ours = events.filter((e) => e.type === 'goal').length, theirs = events.filter((e) => e.type === 'opponentGoal').length;
      const away = g.homeOrAway === 'away';
      Object.assign(g, running, { currentPeriod: 2, timeElapsedInSeconds: at, homeScore: away ? theirs : ours, awayScore: away ? ours : theirs, gameEvents: events, playerPositions: positions(g, cameOn), gameNotes: report() }, extra);
    }),
  };
}

// ---------------------------------------------------------------------------
// Treenit videos (scenes/treenit.mjs, scenes/piirra.mjs)
// ---------------------------------------------------------------------------

/** Stored free text is the coach's own and never translated by the app: the English films get English. */
const TREENIT_EN = {
  Kuljettaminen: 'Dribbling', Puolustaminen: 'Defending', 'Syöttäminen': 'Passing', 'Syötöt heikommalla jalalla': 'Passing with the weaker foot',
  'Kuljetusrutiinit alueella': 'Dribbling routines in an area', '1v1 neljään porttiin': '1v1 to four gates', '4v4 + maalivahdit': '4v4 with goalkeepers',
  'Lämmittelyliikkeet radoilla': 'Warm-up movements in lanes', 'Puolustaminen 1v1 kaistalla': '1v1 defending in a lane', 'Pallorutiinit pareittain': 'Ball routines in pairs', 'Syöttökolmio': 'Passing triangle',
};
const en = (s) => (LANG === 'en' && s && TREENIT_EN[s]) || s;
/** The UI state every Treenit recording starts from: no intro card, no hints, the month calendar. */
export const TREENIT_LOCAL = {
  'matchops.training.tabSeen': '1', 'matchops.training.introDismissed': '1', 'matchops.training.segment': 'sessions', 'matchops.training.calendarView': 'month',
  'matchops.training.thumbHintSeen': '1', 'matchops.training.dragHintSeen': '1', 'matchops.training.diagramSnap': 'guides',
  // The "Uutta: Treenit" launch sheet answered; the library starts on the cards (r36 E1). No rastiMine.* key:
  // the rasti run shows "Kaikki rastit", not the Oma rasti view.
  'matchops.training.intro': 'seen', 'matchops.training.drillLayout': 'grid',
};
/** The demo club with its practice slots and three held practices (demo/make-demo.mjs), localised. */
export function treenitBase(backupPath) {
  const d = localise(clone(JSON.parse(fs.readFileSync(backupPath, 'utf8')).localStorage));
  for (const s of Object.values(d.trainingSessions || {})) { s.theme = en(s.theme); if (s.nextNote) s.nextNote = en(s.nextNote); for (const b of s.blocks) b.title = en(b.title); }
  return d;
}
/** The next slot's practice already saved with its theme and no drills yet (video 1 scene 3 on). */
export const NEXT_SESSION = 'session_demo_next';
export function treenitPlanned(backupPath, date) {
  const d = treenitBase(backupPath); const now = new Date().toISOString();
  d.trainingSessions[NEXT_SESSION] = { id: NEXT_SESSION, date, startTime: '17:30', location: 'Metsäkylän kenttä', theme: en('Syöttäminen'), coachIds: [], status: 'planned', attendance: [], blocks: [], durationMinutes: 60, createdAt: now, updatedAt: now };
  return d;
}
/** A state a previous recording left (`dump`), as the next one's seed. */
export const fromTreenitDump = (dumpPath) => JSON.parse(fs.readFileSync(dumpPath, 'utf8'));
/** Base plus own drills (video 2's chapters), each `{ id, name, diagram, ... }` made a full own Drill. */
export function withDrills(d, drills) {
  const now = new Date().toISOString();
  for (const x of drills) d.trainingDrills[x.id] = { category: 'small_sided_game', durationMinutes: 10, description: '', coachingPoints: [], equipment: [], gameType: 'soccer', isFavorite: false, source: 'own', createdAt: now, updatedAt: now, ...x };
  return d;
}

/**
 * The app's own starter drills (src/training/starterDrills.ts, type-only imports, so Node reads it with
 * type stripping) in the video's language, as the session blocks the app makes when a drill is added
 * (sessionBuilder.activityFromDrill / drillCopy).
 */
let STARTERS = null;
const starters = () => {
  if (STARTERS) return STARTERS;
  const file = new URL('../../../src/training/starterDrills.ts', import.meta.url).pathname;
  const js = `import(${JSON.stringify(file)}).then((m) => process.stdout.write(JSON.stringify(m.getStarterDrills(${JSON.stringify(LANG)}))))`;
  STARTERS = JSON.parse(execFileSync(process.execPath, ['--experimental-strip-types', '--no-warnings', '--input-type=module', '-e', js], { encoding: 'utf8', maxBuffer: 64e6 }));
  return STARTERS;
};
export const starterBlock = (id, drillId, minutes) => {
  const d = starters().find((x) => x.id === drillId); if (!d) throw new Error(`no starter drill ${drillId}`);
  return { id, type: 'activity', phase: d.category === 'warmup' ? 'warmup' : d.category === 'cooldown' ? 'cooldown' : 'main', minutes,
    drillId: d.id, title: d.name, diagram: d.diagram,
    ...(d.coachingPoints?.length ? { coachingPoints: [...d.coachingPoints] } : {}), ...(d.technicalPoints?.length ? { technicalPoints: [...d.technicalPoints] } : {}),
    ...(d.tacticalPoints?.length ? { tacticalPoints: [...d.tacticalPoints] } : {}), ...(d.description?.trim() ? { description: d.description } : {}),
    ...(d.easier?.trim() ? { easier: d.easier } : {}), ...(d.harder?.trim() ? { harder: d.harder } : {}) };
};
/** A break block as "+ Tauko" makes it (phase break, untitled: the run shows "Tauko"). */
export const breakBlock = (id, minutes) => ({ id, type: 'activity', phase: 'break', minutes, drillId: null });
/** The next practice in a dump with `blocks` appended (script v2 1.1: the plan before the timeline scene). */
export function withSessionBlocks(d, blocks, sessionId = NEXT_SESSION) {
  const s = d.trainingSessions?.[sessionId]; if (!s) throw new Error(`withSessionBlocks: no session ${sessionId}`);
  s.blocks = [...(s.blocks || []), ...blocks];
  return d;
}

// ---------------------------------------------------------------------------
// Match-side videos v2 (scenes/ottelupaiva.mjs, scenes/aloitus.mjs; plan ~/matchops-design/video-match/plan.md)
// ---------------------------------------------------------------------------

/** Treenit is in the tab bar on the filmed build: its UUSI badge, intro card and "Uutta: Treenit" sheet already seen. */
export const MATCH_LOCAL = { 'matchops.training.tabSeen': '1', 'matchops.training.introDismissed': '1', 'matchops.training.intro': 'seen' };
export const TOURNAMENT_ID = 'tournament_demo_syksy';
/** The tournament day's name (the plan and the tournament): a proper name, the same in both languages. */
export const TOURNAMENT_NAME = 'Syksyn turnaus';
/**
 * Home the day before the tournament: the fixture tied to "Syksyn turnaus" (A-sarja, U12) and to the plan's
 * first game; the plan "Syksyn turnaus" with three games and NO lineups yet, so Ehdota kokoonpanot fills them on film.
 */
export function ottelupaivaFront(backupPath, day) {
  const d = localise(clone(JSON.parse(fs.readFileSync(backupPath, 'utf8')).localStorage));
  const now = new Date().toISOString();
  d.soccerTournaments = [{ id: TOURNAMENT_ID, name: TOURNAMENT_NAME, startDate: day, endDate: day, gameType: 'soccer', ageGroup: 'U12', gender: 'boys',
    series: [{ id: 'series_demo_a', level: 'A-sarja' }], location: 'Rantakylän tekonurmi', archived: false, createdAt: now, updatedAt: now }];
  const g = d.savedSoccerGames[FIXTURE];
  Object.assign(g, { tournamentId: TOURNAMENT_ID, tournamentSeriesId: 'series_demo_a', tournamentLevel: 'A-sarja', seasonId: '', playersOnField: [] });
  for (const p of Object.values(d.soccerPlaytimePlans)) { p.name = TOURNAMENT_NAME; p.competition = { kind: 'tournament', id: TOURNAMENT_ID, seriesId: 'series_demo_a' }; for (const pg of p.games) { pg.startingSlots = []; pg.subs = []; } }
  d.soccerPlaytimePlanLinks = LINKS;
  return d;
}

/** "Aloitus": an empty local app (no players, team, league, games or plans), only the settings a new coach has
 *  after choosing local mode; the starting point "Koti" is kept so the last scene's card can show the departure. */
export function aloitusState(backupPath) {
  const b = localise(clone(JSON.parse(fs.readFileSync(backupPath, 'utf8')).localStorage));
  const s = b.soccerAppSettings;
  const settings = { language: s.language, hasSeenAppGuide: true, useDemandCorrection: false, clubSeasonStartDate: s.clubSeasonStartDate, clubSeasonEndDate: s.clubSeasonEndDate,
    hasConfiguredSeasonDates: true, homeView: 'dashboard', appLayout: 'full', startingPoint: s.startingPoint, arrivalBufferMinutes: 30, assessmentsEnabled: false };
  return { soccerAppSettings: settings, savedSoccerGames: {}, soccerSeasons: [], soccerTournaments: [], soccerMasterRoster: [], soccerTeamsIndex: {}, soccerTeamRosters: {},
    soccerPlaytimePlans: {}, soccerPlaytimeGameSubs: {}, soccerPlaytimePlanLinks: {}, trainingSessions: {}, trainingDrills: {} };
}
