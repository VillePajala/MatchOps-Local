/**
 * Taso read trial - MOCK mode fixtures for the taso-sync Edge Function.
 *
 * When the function runs with TASO_MOCK=1 (a staging secret), index.ts hands
 * the handler `createMockTasoFetch` instead of the real fetch: every Taso call
 * is answered from here and nothing reaches the network. The key stored for
 * the account is ignored (it only has to exist, so the normal key / team-pick
 * flow runs unchanged).
 *
 * EVERYTHING HERE IS FICTIONAL. The shapes follow the structure probe of
 * 2026-12-03 (docs/10-analysis/taso-torneopal-api.md section 14: field names
 * and types only, no values were seen). Club "Esimerkkiseura FC", its girls'
 * team T2016, a league group of six invented teams and an invented tournament
 * with two groups. Dates are generated relative to "today", so there are
 * always played games behind and upcoming games ahead.
 *
 * The responses deliberately carry the NOISE the real club key returns - adults'
 * contact details, officials, referees, other clubs' lineups and goal scorers,
 * group player statistics, children's birth years, heights and weights - with
 * obviously fake values, so the allow-list test in
 * src/taso/__tests__/tasoSyncFunction.test.ts is meaningful.
 *
 * Dependency-free (no imports), like taso.ts: Deno and Jest both load it.
 */

type Json = Record<string, unknown>;

/** Structurally the FetchLike of taso.ts (kept import-free on purpose). */
export type MockFetch = (input: string, init?: { signal?: AbortSignal; headers?: Record<string, string> }) => Promise<{
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}>;

export const MOCK_CLUB_ID = '990001';
export const MOCK_CLUB_NAME = 'Esimerkkiseura FC';
/** The girls' team T2016: the team with a full roster and fixtures. */
export const MOCK_TEAM_ID = '880016';
export const MOCK_TEAM_NAME = 'Esimerkkiseura FC T2016';
export const MOCK_LEAGUE_ID = 'esl2026';
export const MOCK_TOURNAMENT_ID = 'est2026';

const DAY = 86_400_000;

// ---------------------------------------------------------------------------
// Noise: the kinds of data the allow-list must never let through
// ---------------------------------------------------------------------------

/** Adult contact details (fake). */
const contact = (who: string) => ({
  contact_id: '5550001',
  first_name: 'Keksitty',
  last_name: who,
  email: `${who.toLowerCase()}@example.invalid`,
  address: 'Kuvitelmakatu 1',
  zipcode: '00000',
  city: 'Esimerkkilä',
  phone: '+358 40 000 0000',
  team_email: 'joukkue@example.invalid',
  invoice_email: 'laskutus@example.invalid',
});

const official = (id: number, role: string) => ({
  official_id: String(600000 + id),
  team_id: MOCK_TEAM_ID,
  first_name: 'Keksitty',
  last_name: `Toimihenkilö${id}`,
  official_role: role,
  match_record: '1',
  player_id: '0',
  warnings: '0',
  suspensions: '0',
  nationality: 'FI',
  nationality_3: 'FIN',
  img_url: '',
});

/** A child's full Taso player record: everything but four fields is noise. */
function playerRecord(id: string, teamId: string, first: string, last: string, shirt: string, i: number): Json {
  return {
    player_id: id,
    team_id: teamId,
    first_name: first,
    last_name: last,
    shirt_number: shirt,
    shirt_name: first.toUpperCase(),
    short_name: `${first} ${last[0]}.`,
    captain: i === 0 ? 'C' : '',
    position: i === 1 ? 'MV' : 'KK',
    position_fi: i === 1 ? 'Maalivahti' : 'Keskikenttä',
    position_en: i === 1 ? 'Goalkeeper' : 'Midfielder',
    birthyear: '2016',
    height: String(128 + i),
    weight: String(26 + i),
    nationality: 'FI',
    nationality_3: 'FIN',
    suek_qualifications: [],
    inactive: '0',
    added: '2026-01-15 12:00:00',
    removed: '0000-00-00 00:00:00',
    matches: 4,
    matches_played: '4',
    goals: String(i % 3),
    assists: String(i % 2),
    playing_time: '100',
    warnings: '0',
    img_url: null,
    licence: 'NOISE-LICENCE',
  };
}

/** Another club's player as he/she appears in a lineup or a statistics table. */
const otherClubPlayer = (n: number, teamId: string) => ({
  player_id: String(330000 + n),
  team_id: teamId,
  player_name: `Vieras Pelaaja${n}`,
  first_name: 'Vieras',
  last_name: `Pelaaja${n}`,
  shirt_number: String(n),
  birthyear: '2016',
  start: '1',
  captain: '',
  position: 'KK',
  goals: '0',
  assists: '0',
});

// ---------------------------------------------------------------------------
// The club, its teams and the T2016 roster
// ---------------------------------------------------------------------------

const ROSTER: [string, string, string][] = [
  ['Aino', 'Esimerkki', '1'],
  ['Helmi', 'Mallinen', '3'],
  ['Lilja', 'Testinen', '4'],
  ['Venla', 'Kuvitelma', '5'],
  ['Ella', 'Harjoitus', '7'],
  ['Iida', 'Kokeilu', '8'],
  ['Sofia', 'Leikkinen', '9'],
  ['Emma', 'Mallikas', '10'],
  ['Olivia', 'Kertomus', '11'],
  ['Pihla', 'Satunen', '14'],
  ['Siiri', 'Tarinainen', '17'],
  ['Kerttu', 'Unelma', '22'],
];

const OTHER_TEAMS: Record<string, { name: string; roster: [string, string, string][] }> = {
  '880015': { name: 'Esimerkkiseura FC P2015', roster: [['Otto', 'Esimerkki', '6'], ['Eino', 'Mallinen', '9'], ['Leo', 'Testinen', '12']] },
  '880014': { name: 'Esimerkkiseura FC T2014', roster: [['Aada', 'Kuvitelma', '2'], ['Lumi', 'Harjoitus', '13'], ['Nea', 'Kokeilu', '21']] },
};

function primaryCategory(competitionId: string, competitionName: string, categoryId: string, categoryName: string): Json {
  return {
    tournament_id: competitionId,
    tournament_name: competitionName,
    tournament_logo: null,
    tournament_season: '2026',
    tournament_active: '1',
    tournament_sport_id: 'football',
    competition_id: competitionId,
    competition_name: competitionName,
    competition_logo: null,
    competition_season: '2026',
    competition_season_description: 'Kausi 2026',
    competition_active: '1',
    category_id: categoryId,
    category_name_translations: { fi: categoryName },
    category_name: categoryName,
    category_team_name: '',
    category_group_id: '1',
    category_age_group: 'T10',
    register_person_id: '5550002',
    arrival_date: '',
    arrival_time: '',
    group_level: '',
  };
}

function clubTeam(id: string, name: string, ageGroup: string, yob: string, gender: string): Json {
  return {
    team_id: id,
    team_name: name,
    age_group: ageGroup,
    yob,
    gender,
    gender_fi: gender === 'girls' ? 'tytöt' : 'pojat',
    home_venue_id: '440001',
    home_venue_name: 'Esimerkkikenttä TN',
    status: 'active',
    sport_id: 'football',
    primary_category: primaryCategory(MOCK_LEAGUE_ID, 'Esimerkkiliiga 2026', 'T10E', 'T10 Esimerkkialue'),
    contact_name: 'Keksitty Joukkueenjohtaja',
    contact_email: 'jojo@example.invalid',
    active_farm_contract: 0,
    categories: [],
  };
}

function getClub(): Json {
  return {
    club: {
      club_id: MOCK_CLUB_ID,
      name: MOCK_CLUB_NAME,
      club_sport_id: 'football',
      abbrevation: 'ESFC',
      country: 'FI',
      city_id: '1',
      city_name: 'Esimerkkilä',
      www: 'https://example.invalid',
      crest: 'https://example.invalid/crest/esimerkkiseura.png',
      district: 'esim',
      district_name: 'Esimerkkialue',
      home_venue_id: '440001',
      home_venue_name: 'Esimerkkikenttä TN',
      officials: [['Keksitty Puheenjohtaja', 'puheenjohtaja@example.invalid']],
      contact_name: 'Keksitty Toiminnanjohtaja',
      contact_address: 'Kuvitelmakatu 1',
      contact_zipcode: '00000',
      contact_city: 'Esimerkkilä',
      contact_phone: '+358 40 000 0001',
      contact_email: 'toimisto@example.invalid',
      category_groups: [{ category_group: '1', category_group_name: 'Juniorit' }],
      teams: [
        clubTeam(MOCK_TEAM_ID, MOCK_TEAM_NAME, 'T10', '2016', 'girls'),
        clubTeam('880015', OTHER_TEAMS['880015'].name, 'P11', '2015', 'boys'),
        clubTeam('880014', OTHER_TEAMS['880014'].name, 'T12', '2014', 'girls'),
      ],
    },
  };
}

function getTeam(teamId: string): Json | null {
  const name = teamId === MOCK_TEAM_ID ? MOCK_TEAM_NAME : OTHER_TEAMS[teamId]?.name;
  if (!name) return null;
  const roster = teamId === MOCK_TEAM_ID ? ROSTER : OTHER_TEAMS[teamId].roster;
  const players = roster.map(([first, last, shirt], i) => playerRecord(String(770100 + i + Number(teamId) % 100 * 100), teamId, first, last, shirt, i));
  return {
    team: {
      team_id: teamId,
      sport_id: 'football',
      team_name: name,
      team_officiality: 'official',
      club_id: MOCK_CLUB_ID,
      club_name: MOCK_CLUB_NAME,
      club_abbrevation: 'ESFC',
      contact_info: contact('Yhteyshenkilö'),
      crest: 'https://example.invalid/crest/esimerkkiseura-t2016.png',
      crest_dark_bg: '',
      photo: '',
      age_group: 'T10',
      birthyear: '2016',
      gender: 'girls',
      gender_fi: 'tytöt',
      home_venue_id: '440001',
      home_venue_name: 'Esimerkkikenttä TN',
      club_www: 'https://example.invalid',
      kit_1_front: 'https://example.invalid/kit/1-front.png',
      kit_1_back: 'https://example.invalid/kit/1-back.png',
      kit_1_primary_color: '1D4ED8',
      kit_2_front: 'https://example.invalid/kit/2-front.png',
      kit_2_back: 'https://example.invalid/kit/2-back.png',
      kit_2_primary_color: 'FFFFFF',
      kit_gk__front: 'https://example.invalid/kit/gk-front.png',
      kit_gk__back: 'https://example.invalid/kit/gk-back.png',
      kit_gk__primary_color: '16A34A',
      contact_person: { official_id: '600009', first_name: 'Keksitty', last_name: 'Valmentaja', email: 'valmentaja@example.invalid', phone: '+358 40 000 0002' },
      primary_category: primaryCategory(MOCK_LEAGUE_ID, 'Esimerkkiliiga 2026', 'T10E', 'T10 Esimerkkialue'),
      players,
      removed_players: [playerRecord('770199', teamId, 'Poistettu', 'Pelaaja', '99', 5)],
      players_count: players.length,
      removed_players_count: 1,
      tournament_passes: [],
      officials: [official(1, 'Vastuuvalmentaja'), official(2, 'Valmentaja')],
      officials_valmentaja: [official(1, 'Vastuuvalmentaja')],
      officials_jojo: [official(3, 'Joukkueenjohtaja')],
      categories: [],
      groups: [],
      suspensions: [],
      sponsors: [],
      invoices: [],
      obstacles: [{ team_obstacle_id: '1', team_id: teamId, competition_id: MOCK_LEAGUE_ID, date: '2026-12-24', date_end: '2026-12-26', description: 'Keksitty este' }],
    },
  };
}

// ---------------------------------------------------------------------------
// Matches
// ---------------------------------------------------------------------------

interface Venue {
  name: string;
  city: string;
  lat: string;
  lon: string;
}

const HOME: Venue = { name: 'Esimerkkikenttä TN', city: 'Esimerkkilä', lat: '61.20410', lon: '25.11820' };
const LEAGUE_TEAMS: [string, string, Venue][] = [
  ['660001', 'Kuvitteellinen PS T10', { name: 'Kuvitelmapuiston kenttä', city: 'Kuvitelma', lat: '61.30120', lon: '25.40210' }],
  ['660002', 'Mallikylän Pallo', { name: 'Mallikylän urheilupuisto', city: 'Mallikylä', lat: '61.10330', lon: '24.90550' }],
  ['660003', 'Testilän Urheilijat T2016', { name: 'Testilän halli', city: 'Testilä', lat: '', lon: '' }],
  ['660004', 'Esimerkkilän Kisa sininen', { name: 'Kisakenttä 2', city: 'Esimerkkilä', lat: '61.21000', lon: '25.13000' }],
  ['660005', 'Harjoitusjoen Jalkapallo', { name: 'Harjoitusjoen nurmi', city: 'Harjoitusjoki', lat: '61.40000', lon: '25.70000' }],
];

interface MatchSpec {
  id: string;
  day: string;
  time: string;
  status: string;
  a: [string, string];
  b: [string, string];
  venue: Venue;
  competition: [string, string];
  category: [string, string];
  group: [string, string];
  periods: [string, string];
  fs?: [number, number];
  hts?: [number, number];
}

/** A getMatches row: the allow-listed fields plus a heap of realistic noise. */
function matchRow(m: MatchSpec): Json {
  const played = m.status === 'Played';
  return {
    match_id: m.id,
    last_modified: '2026-11-30 12:00:00',
    match_number: m.id.slice(-3),
    competition_id: m.competition[0],
    competition_name: m.competition[1],
    category_id: m.category[0],
    category_name: m.category[1],
    group_id: m.group[0],
    group_name: m.group[1],
    round_id: '1',
    round_name: 'Kierros',
    date: m.day,
    time: m.time,
    time_end: '',
    time_zone: 'EET',
    club_A_id: '1', club_A_name: 'Seura A', club_A_crest: 'https://example.invalid/a.png',
    team_A_id: m.a[0],
    team_A_name: m.a[1],
    club_B_id: '2', club_B_name: 'Seura B', club_B_crest: 'https://example.invalid/b.png',
    team_B_id: m.b[0],
    team_B_name: m.b[1],
    status: m.status,
    winner: '',
    fs_A: played && m.fs ? String(m.fs[0]) : '',
    fs_B: played && m.fs ? String(m.fs[1]) : '',
    hts_A: played && m.hts ? String(m.hts[0]) : '',
    hts_B: played && m.hts ? String(m.hts[1]) : '',
    venue_id: '440009',
    venue_name: m.venue.name,
    venue_lat: m.venue.lat,
    venue_lon: m.venue.lon,
    venue_city_name: m.venue.city,
    playing_time_min: String(Number(m.periods[0]) * Number(m.periods[1])),
    period_count: m.periods[0],
    period_min: m.periods[1],
    // Noise: officials, referees and live fields.
    secretary_name: 'Keksitty Sihteeri',
    referee_1_id: '1', referee_1_name: 'Keksitty Tuomari',
    assistant_referee_1_name: 'Keksitty Avustava',
    delegate_1_name: 'Keksitty Delegaatti',
    live_time_mmss: '00:00',
    stream_url: '',
    // Noise the listing does not carry for real, here to prove it is never read:
    lineups: played ? [otherClubPlayer(1, m.a[0]), otherClubPlayer(2, m.b[0])] : [],
    lineup_officials: played ? [{ name: 'Keksitty Valmentaja', official_role: 'Valmentaja', team_id: m.b[0] }] : [],
    goals: played ? [{ event_id: '1', team_id: m.b[0], player_id: '330002', player_name: 'Vieras Pelaaja2', time_min: '12', score_A: '0', score_B: '1' }] : [],
    events: [],
  };
}

const isoDay = (ms: number) => new Date(ms).toISOString().slice(0, 10);

function leagueMatches(todayMs: number): Json[] {
  const day = (n: number) => isoDay(todayMs + n * DAY);
  const own: [string, string] = [MOCK_TEAM_ID, MOCK_TEAM_NAME];
  const base = {
    competition: [MOCK_LEAGUE_ID, 'Esimerkkiliiga 2026'] as [string, string],
    category: ['T10E', 'T10 Esimerkkialue'] as [string, string],
    group: ['4401', 'Lohko 1'] as [string, string],
    periods: ['2', '25'] as [string, string],
  };
  // [offset, time, status, opponent index, home?, fs ours-theirs, hts ours-theirs]
  const plan: [number, string, string, number, boolean, [number, number]?, [number, number]?][] = [
    [-28, '17:30:00', 'Played', 0, true, [3, 1], [1, 0]],
    [-21, '18:00:00', 'Played', 1, false, [2, 2], [1, 2]],
    [-14, '10:00:00', 'Played', 2, true, [0, 1], [0, 0]],
    [-7, '12:15:00', 'Played', 3, false, [4, 2], [2, 1]],
    [4, '17:30:00', 'Fixture', 4, true],
    [11, '18:00:00', 'Fixture', 0, false],
    [18, '17:30:00', 'Canceled', 1, true],
    [25, '00:00:00', 'Planned', 2, false],
    [32, '10:00:00', 'Fixture', 3, true],
    [39, '12:15:00', 'Fixture', 4, false],
  ];
  const rows = plan.map(([offset, time, status, oi, home, fs, hts], i) => {
    const [oppId, oppName, oppVenue] = LEAGUE_TEAMS[oi];
    const opp: [string, string] = [oppId, oppName];
    return matchRow({
      ...base,
      id: String(5_100_001 + i),
      day: day(offset),
      time,
      status,
      a: home ? own : opp,
      b: home ? opp : own,
      venue: home ? HOME : oppVenue,
      fs: fs && (home ? fs : [fs[1], fs[0]]),
      hts: hts && (home ? hts : [hts[1], hts[0]]),
    });
  });
  // Two games of the other teams in the same group (a group listing would carry them).
  rows.push(matchRow({ ...base, id: '5100091', day: day(4), time: '19:00:00', status: 'Fixture', a: LEAGUE_TEAMS[0].slice(0, 2) as [string, string], b: LEAGUE_TEAMS[1].slice(0, 2) as [string, string], venue: LEAGUE_TEAMS[0][2] }));
  rows.push(matchRow({ ...base, id: '5100092', day: day(-7), time: '19:00:00', status: 'Played', a: LEAGUE_TEAMS[2].slice(0, 2) as [string, string], b: LEAGUE_TEAMS[3].slice(0, 2) as [string, string], venue: LEAGUE_TEAMS[2][2], fs: [1, 1], hts: [0, 1] }));
  return rows;
}

// --- The tournament: two groups of four, then placement games -----------------

const T_GROUP_A: [string, string][] = [
  [MOCK_TEAM_ID, MOCK_TEAM_NAME],
  ['660011', 'Turnausseura Punainen'],
  ['660012', 'Kuvitelman Kiri'],
  ['660013', 'Mallilan Mahti'],
];
const T_GROUP_B: [string, string][] = [
  ['660014', 'Testijoen Tähdet'],
  ['660015', 'Esimerkkikylän Ilves'],
  ['660016', 'Harjoituslahden Haukat'],
  ['660017', 'Leikkilän Luistelijat FC'],
];
const T_VENUE: Venue = { name: 'Esimerkkihalli', city: 'Esimerkkilä', lat: '61.19870', lon: '25.09440' };

function tournamentMatches(todayMs: number): Json[] {
  const d1 = isoDay(todayMs + 14 * DAY);
  const d2 = isoDay(todayMs + 15 * DAY);
  const base = {
    competition: [MOCK_TOURNAMENT_ID, 'Esimerkkiturnaus Talvi 2026'] as [string, string],
    category: ['T10T', 'T10 tytöt'] as [string, string],
    venue: T_VENUE,
    periods: ['1', '20'] as [string, string],
    status: 'Fixture',
  };
  const pairs: [number, number][] = [[0, 1], [2, 3], [0, 2], [1, 3], [0, 3], [1, 2]];
  const times = ['09:00:00', '09:30:00', '11:00:00', '11:30:00', '13:00:00', '13:30:00'];
  const rows: Json[] = [];
  let n = 0;
  for (const [groupId, groupName, teams] of [['4501', 'Lohko A', T_GROUP_A], ['4502', 'Lohko B', T_GROUP_B]] as const) {
    pairs.forEach(([x, y], i) => {
      rows.push(matchRow({ ...base, id: String(5_200_001 + n++), day: d1, time: times[i], group: [groupId, groupName], a: teams[x], b: teams[y] }));
    });
  }
  // Placement games: teams not known yet (no ids), so no team's game until Taso fills them.
  rows.push(matchRow({ ...base, id: '5200091', day: d2, time: '10:00:00', group: ['4503', 'Sijoitus 1-2'], a: ['', 'A1'], b: ['', 'B1'] }));
  rows.push(matchRow({ ...base, id: '5200092', day: d2, time: '10:30:00', group: ['4504', 'Sijoitus 3-4'], a: ['', 'A2'], b: ['', 'B2'] }));
  return rows;
}

function categoryTeam(id: string, name: string): Json {
  return { club_abbrevation: 'X', club_id: '1', club_name: name, crest: 'https://example.invalid/c.png', crest_dark_bg: '', final_standing: 0, matches: '3', matches_played: '0', status: 'ok', team_country_id: 'FI', team_id: id, team_name: name };
}

function getCompetitions(type: string, todayMs: number): Json {
  const day = (n: number) => isoDay(todayMs + n * DAY);
  const comp = (id: string, name: string, t: string, start: string, end: string) => ({
    competition_id: id, competition_name: name, competition_status: 'active', competition_start_date: start, competition_end_date: end,
    season_id: '2026', info: '', organiser: 'esim', organiser_name: 'Keksitty Järjestäjä', owner: '1', competition_officiality: 'official',
    sport_id: 'football', official_competition: '1', competition_type: t, competition_location_name: 'Esimerkkilä', competition_city_name: 'Esimerkkilä',
    competition_logo: '', resultsite: '', categories: [],
  });
  const all = [
    comp(MOCK_TOURNAMENT_ID, 'Esimerkkiturnaus Talvi 2026', 'tournament', day(14), day(15)),
    comp('mkc2027', 'Mallikylän Kevätcup', 'tournament', day(60), day(61)),
    comp('old2026', 'Mennyt Syysturnaus', 'tournament', day(-40), day(-39)),
    comp(MOCK_LEAGUE_ID, 'Esimerkkiliiga 2026', 'league', day(-60), day(120)),
  ];
  return { competitions: all.filter((c) => !type || c.competition_type === type) };
}

function getCategories(competitionId: string): Json {
  const cat = (id: string, name: string, teams: [string, string][]) => ({
    competition_id: competitionId, category_id: id, category_name: name, period_count: '1', period_time_min: '20',
    organiser_name: 'Keksitty Järjestäjä', teams: teams.map(([tid, tn]) => categoryTeam(tid, tn)),
  });
  if (competitionId === MOCK_TOURNAMENT_ID) {
    return { categories: [cat('T10T', 'T10 tytöt', [...T_GROUP_A, ...T_GROUP_B]), cat('P11T', 'P11 pojat', [['660021', 'Joku Muu P11']])] };
  }
  if (competitionId === 'mkc2027') return { categories: [cat('T10K', 'T10', [['660031', 'Toinen Seura T10']])] };
  return { categories: [] };
}

/** Never requested by taso-sync; here so the mock covers the noisiest responses too. */
function getGroup(): Json {
  return {
    group: {
      group_id: '4401',
      group_name: 'Lohko 1',
      teams: LEAGUE_TEAMS.map(([id, name]) => ({ team_id: id, team_name: name, points: '3' })),
      live_standings: LEAGUE_TEAMS.map(([id, name], i) => ({ team_id: id, team_name: name, current_standing: String(i + 1), points: '3', matches_played: '1', matches_won: '1', matches_tied: '0', matches_lost: '0', goals_for: '2', goals_against: '1' })),
      player_statistics: [otherClubPlayer(7, '660001'), otherClubPlayer(8, '660002')],
      rounds: [],
    },
  };
}

// ---------------------------------------------------------------------------
// The fetch
// ---------------------------------------------------------------------------

const ok = (body: unknown, method: string, params: Record<string, string>) => ({
  ok: true,
  status: 200,
  json: async () => ({ call: { method, parameters: params, status: 'ok', mock: true }, ...(body as Json) }),
});
const notFound = { ok: false, status: 404, json: async () => ({ error: 'not found' }) };

/**
 * A fetch that answers Taso REST URLs from the fixtures above. It parses the
 * method and parameters from the URL the client built; `api_key` is ignored
 * and never echoed. Anything it does not know is a 404.
 */
export function createMockTasoFetch(now: () => number): MockFetch {
  return async (input: string) => {
    const url = new URL(input);
    const method = url.pathname.split('/').pop() ?? '';
    const params: Record<string, string> = {};
    url.searchParams.forEach((v, k) => {
      if (k !== 'api_key') params[k] = v;
    });
    const todayMs = Date.parse(`${isoDay(now())}T00:00:00Z`);
    switch (method) {
      case 'getClub':
        return ok(getClub(), method, params);
      case 'getTeam': {
        const team = getTeam(params.team_id ?? '');
        return team ? ok(team, method, params) : notFound;
      }
      case 'getMatches': {
        let rows: Json[] = [];
        if (params.team) {
          rows = leagueMatches(todayMs).filter((m) => m.team_A_id === params.team || m.team_B_id === params.team);
          if (params.start_date) rows = rows.filter((m) => String(m.date) >= params.start_date);
          if (params.end_date) rows = rows.filter((m) => String(m.date) <= params.end_date);
        } else if (params.competition_id === MOCK_TOURNAMENT_ID && params.category_id === 'T10T') {
          rows = tournamentMatches(todayMs);
        } else if (params.competition_id === MOCK_LEAGUE_ID) {
          rows = leagueMatches(todayMs);
        }
        return ok({ matches: rows }, method, params);
      }
      case 'getCompetitions':
        return ok(getCompetitions(params.competition_type ?? '', todayMs), method, params);
      case 'getCategories':
        return ok(getCategories(params.competition_id ?? ''), method, params);
      case 'getMatch': {
        const match = [...leagueMatches(todayMs), ...tournamentMatches(todayMs)].find((m) => m.match_id === params.match_id);
        return match ? ok({ match }, method, params) : notFound;
      }
      case 'getGroup':
        return ok(getGroup(), method, params);
      default:
        return notFound;
    }
  };
}
