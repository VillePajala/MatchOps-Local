/**
 * Club layer scenarios on STAGING (docs/03-active-plans/club-layer-plan.md
 * section 13). One browser context per actor and device; throwaway accounts and
 * a fictional club per scenario (support/seed.ts), removed after the run.
 *
 * Actors: U club user, A coach A, B assistant B, R a coach who is removed /
 * deletes the account, X a coach of another club, P a personal-account user.
 *
 * Each test names its scenario. Parts of a scenario that the plan lists as not
 * built yet are left out here and named in the plan's automation paragraph.
 */
import { test, expect } from '@playwright/test';
import { edge, rest, rpc, sql, q, type Account } from './support/staging';
import { actor, addClubUser, addCoach, day, seedClub, seedOwnData, seedTaso, setClubStatus } from './support/seed';
import { adminTeamCard, bodyText, closeDevice, openClubAdmin, openClubTab, openDevice, reloadHome, type Device } from './support/app';

const opened: Device[] = [];
const open = async (...args: Parameters<typeof openDevice>) => {
  const d = await openDevice(...args);
  opened.push(d);
  return d;
};
test.afterEach(async () => {
  while (opened.length) await closeDevice(opened.pop());
});

const events = async (u: Account, clubId: string) =>
  ((await rpc<{ kind: string; detail: Record<string, unknown> }[]>('get_club_events', { p_club_id: clubId }, u.jwt)).body ?? []);
const hasAccess = async (acc: Account, clubTeamId: string) =>
  (await rpc<boolean>('club_team_has_access', { p_club_team_id: clubTeamId }, acc.jwt)).body === true;

test('C1 a personal-account user sees no change and no club data', async ({ browser }) => {
  const u = await actor('c1-u');
  const club = await seedClub('C1 Esimerkkiseura', ['P2015']);
  await addClubUser(club.id, u.id);
  await seedTaso(club.teams.P2015, [{ id: '1001', first: 'Aada', last: 'Aalto', shirt: '7' }], [{ id: '9001', date: day(5), opponent: 'HJK' }]);
  const p = await actor('c1-p', []); // no flags: a normal personal account
  await seedOwnData(p, { teamId: 'pt', teamName: 'Omat', players: [{ id: 'pp1', name: 'Ville', no: '9' }], games: [{ id: 'pg1', date: day(-3), opponent: 'Vastus' }] });

  // Direct PostgREST: nothing of the club, its team, fixtures, roster or club user.
  for (const table of ['clubs', 'club_teams', 'club_fixtures', 'club_team_players', 'club_members', 'team_access', 'club_events']) {
    const r = await rest<unknown[]>('GET', `${table}?select=*`, p.jwt);
    expect(r.status === 200 ? r.body : [], `${table} visible to P`).toEqual([]);
  }
  // No row of P was rewritten (owner column NULL everywhere).
  const owned = await sql<{ n: number }>(`select (select count(*) from public.games where user_id = ${q(p.id)} and club_team_id is not null)
    + (select count(*) from public.players where user_id = ${q(p.id)} and club_team_id is not null) as n`);
  expect(Number(owned[0].n)).toBe(0);

  // UI: the Seura tab has no club section, no join / link offer, no invitation.
  const d = await open(browser, p, 'phone');
  await expect(d.page.getByTestId('club-invitations')).toHaveCount(0);
  await openClubTab(d.page);
  await expect(d.page.getByTestId('tour-tab-club')).toHaveAttribute('aria-selected', 'true');
  for (const id of ['club-admin-row', 'club-join-row', 'club-link-row']) await expect(d.page.getByTestId(id)).toHaveCount(0);
  expect(await bodyText(d.page)).not.toContain(club.name);
});

test('C2 invite -> accept (U desktop, A phone)', async ({ browser }) => {
  const u = await actor('c2-u');
  const a = await actor('c2-a');
  const b = await actor('c2-b');
  const club = await seedClub('C2 Esimerkkiseura', ['P2015', 'T2014']);
  await addClubUser(club.id, u.id);

  const du = await open(browser, u, 'desktop');
  await openClubAdmin(du.page);
  await adminTeamCard(du.page, 'P2015').getByTestId('club-admin-invite').click();
  await du.page.getByTestId('club-invite-email').fill(a.email.toUpperCase()); // any case
  await du.page.getByTestId('club-invite-name').fill('Aino Valmentaja');
  await du.page.getByTestId('club-invite-submit').click();
  await expect(du.page.getByTestId('club-invite-sent')).toBeVisible();

  // A duplicate invite to the same email and team is refused.
  const dup = await rpc<{ ok: boolean; error?: string }>('club_invite_coach', { p_club_team_id: club.teams.P2015, p_email: a.email, p_name: null }, u.jwt);
  expect(dup.body.ok).toBe(false);

  // A sees the invitation with the privacy text and accepts; B (not invited) sees none.
  const da = await open(browser, a, 'phone');
  const card = da.page.getByTestId('club-invitation-card');
  await expect(card).toBeVisible();
  await expect(card).toContainText('P2015');
  await expect(da.page.getByTestId('club-invitation-privacy')).toBeVisible();
  const db = await open(browser, b, 'phone');
  await expect(db.page.getByTestId('club-invitation-card')).toHaveCount(0);
  await card.getByTestId('club-invitation-accept').click();
  await expect(card).toHaveCount(0);
  expect(await hasAccess(a, club.teams.P2015)).toBe(true);
  expect(await hasAccess(a, club.teams.T2014)).toBe(false);

  // U sees A under P2015 by name with the email under it; the log has both events.
  await reloadHome(du.page);
  await openClubAdmin(du.page);
  const coach = adminTeamCard(du.page, 'P2015').getByTestId('club-admin-coach');
  await expect(coach.getByTestId('club-admin-coach-email')).toContainText(a.email);
  const kinds = (await events(u, club.id)).map((e) => e.kind);
  expect(kinds).toEqual(expect.arrayContaining(['coach_invited', 'invitation_accepted']));
});

test('C3 cancelled, expired and wrong-email invitations', async ({ browser }) => {
  const u = await actor('c3-u');
  const a = await actor('c3-a');
  const r = await actor('c3-r');
  const club = await seedClub('C3 Esimerkkiseura', ['P2015', 'T2014']);
  await addClubUser(club.id, u.id);

  // (a) invited, then cancelled before A opens Home.
  const inv = await rpc<{ invitation_id: string }>('club_invite_coach', { p_club_team_id: club.teams.P2015, p_email: a.email, p_name: 'A' }, u.jwt);
  expect((await rpc<{ ok: boolean }>('club_cancel_invitation', { p_invitation_id: inv.body.invitation_id }, u.jwt)).body.ok).toBe(true);
  // (b) an invitation whose expiry is past (seeded).
  const inv2 = await rpc<{ invitation_id: string }>('club_invite_coach', { p_club_team_id: club.teams.T2014, p_email: a.email, p_name: 'A' }, u.jwt);
  await sql(`update public.club_invitations set expires_at = now() - interval '1 minute' where id = ${q(inv2.body.invitation_id)}`);
  const da = await open(browser, a, 'phone');
  await expect(da.page.getByTestId('tour-tab-games')).toBeVisible();
  await expect(da.page.getByTestId('club-invitation-card')).toHaveCount(0);

  // (c) R tries to accept A's invitation by id: refused, no access, no detail.
  const inv3 = await rpc<{ invitation_id: string }>('club_invite_coach', { p_club_team_id: club.teams.P2015, p_email: a.email, p_name: 'A' }, u.jwt);
  const stolen = await rpc<{ ok: boolean; error?: string }>('respond_club_invitation', { p_invitation_id: inv3.body.invitation_id, p_accept: true }, r.jwt);
  expect(stolen.body.ok).toBe(false);
  expect(JSON.stringify(stolen.body)).not.toContain(a.email);
  expect(await hasAccess(r, club.teams.P2015)).toBe(false);
  // Accepting twice gives one access row.
  await rpc('respond_club_invitation', { p_invitation_id: inv3.body.invitation_id, p_accept: true }, a.jwt);
  await rpc('respond_club_invitation', { p_invitation_id: inv3.body.invitation_id, p_accept: true }, a.jwt);
  const rows = await sql<{ n: number }>(`select count(*) as n from public.team_access where user_id = ${q(a.id)}`);
  expect(Number(rows[0].n)).toBe(1);
  const kinds = (await events(u, club.id)).map((e) => e.kind);
  expect(kinds).toEqual(expect.arrayContaining(['invitation_cancelled']));
});

test('C4 request by club name -> approve / reject / withdraw', async ({ browser }) => {
  const u = await actor('c4-u');
  const a = await actor('c4-a');
  const c = await actor('c4-c');
  const w = await actor('c4-w');
  const club = await seedClub('C4 Esimerkkiseura', ['P2015', 'T2014', 'P2017'], { off: ['P2017'] });
  await addClubUser(club.id, u.id);
  const paused = await seedClub('C4 Pysaytetty', ['X1'], { status: 'suspended' });

  // A searches by name on the phone and asks to join T2014.
  const da = await open(browser, a, 'phone');
  await openClubTab(da.page);
  await da.page.getByTestId('club-join-row').click();
  await da.page.getByTestId('club-join-search').fill(club.name.slice(0, 30));
  const hit = da.page.getByTestId('club-join-hit').filter({ hasText: club.name });
  await expect(hit).toBeVisible();
  await hit.click();
  // Only teams in use are offered.
  await expect(da.page.getByTestId('club-join-team').filter({ hasText: 'P2017' })).toHaveCount(0);
  await da.page.getByTestId('club-join-team').filter({ hasText: 'T2014' }).getByTestId('club-join-request').click();
  await expect(da.page.getByTestId('club-join-my-requests')).toContainText('T2014');
  // A paused club is not found by search.
  const search = await rpc<unknown[]>('search_join_clubs', { p_query: paused.name }, a.jwt);
  expect(search.body).toEqual([]);

  // U approves under Odottavat.
  const du = await open(browser, u, 'desktop');
  await openClubAdmin(du.page);
  const pending = du.page.getByTestId('club-pending-request').filter({ hasText: a.email });
  await pending.getByTestId('club-pending-approve').click();
  await expect(pending).toHaveCount(0);
  expect(await hasAccess(a, club.teams.T2014)).toBe(true);

  // C asks, U rejects; asking again at once is refused; 7 days later it is allowed.
  const req = await rpc<{ ok: boolean; request_id: string }>('request_team_access', { p_club_team_id: club.teams.T2014 }, c.jwt);
  expect(req.body.ok).toBe(true);
  const pend = await rpc<{ requests: { id: string }[] }>('get_club_pending', { p_club_id: club.id }, u.jwt);
  const reqId = req.body.request_id ?? JSON.stringify(pend.body);
  expect((await rpc<{ ok: boolean }>('club_decide_request', { p_request_id: reqId, p_approve: false }, u.jwt)).body.ok).toBe(true);
  expect((await rpc<{ ok: boolean }>('request_team_access', { p_club_team_id: club.teams.T2014 }, c.jwt)).body.ok).toBe(false);
  await sql(`update public.team_access_requests set decided_at = now() - interval '8 days' where id = ${q(reqId)}`);
  expect((await rpc<{ ok: boolean }>('request_team_access', { p_club_team_id: club.teams.T2014 }, c.jwt)).body.ok).toBe(true);

  // W asks and withdraws: gone from U's list.
  const wr = await rpc<{ ok: boolean; request_id: string }>('request_team_access', { p_club_team_id: club.teams.P2015 }, w.jwt);
  expect((await rpc<{ ok: boolean }>('withdraw_team_access_request', { p_request_id: wr.body.request_id }, w.jwt)).body.ok).toBe(true);
  await reloadHome(du.page);
  await openClubAdmin(du.page);
  await expect(du.page.getByTestId('club-pending-request').filter({ hasText: w.email })).toHaveCount(0);
});

// ---------------------------------------------------------------------------
// Linking an own team (C5, C6, C17) and the pre-move snapshot (requirement 3)
// ---------------------------------------------------------------------------

const P2015_TASO = [
  { id: '2001', first: 'Aada', last: 'Aalto', shirt: '7' },
  { id: '2002', first: 'Bea', last: 'Berg', shirt: '9' },
  { id: '2003', first: 'Cecilia', last: 'Cook', shirt: '11' },
];
const OWN_PLAYERS = [
  { id: 'pa', name: 'Aada Aalto', no: '7' },
  { id: 'pb', name: 'Bea Berg', no: '9' },
  { id: 'pc', name: 'Cecilia Cook', no: '12' }, // other number: suggested only
  { id: 'pd', name: 'Dora Dahl', no: '4' },
];

/** Totals that must not change when games change owner (statistics). */
async function stats(userId: string, team: string) {
  const [r] = await sql<{ games: number; goals: number; home: number; away: number }>(
    `select (select count(*) from public.games where user_id = ${q(userId)} and team_id = ${q(team)}) as games,
            (select count(*) from public.game_events e join public.games g on g.user_id = e.user_id and g.id = e.game_id
              where e.user_id = ${q(userId)} and g.team_id = ${q(team)} and e.event_type = 'goal') as goals,
            (select coalesce(sum(home_score), 0) from public.games where user_id = ${q(userId)} and team_id = ${q(team)}) as home,
            (select coalesce(sum(away_score), 0) from public.games where user_id = ${q(userId)} and team_id = ${q(team)}) as away`,
  );
  return r;
}

/** The link view: own team -> mode -> players -> games -> summary. */
async function walkLinkToSummary(page: Device['page'], teamName: string, mode: 'history' | 'forward') {
  await openClubTab(page);
  await page.getByTestId('club-link-row').click();
  await expect(page.getByTestId('club-link-view')).toBeVisible();
  await page.getByTestId('club-link-own-team').filter({ hasText: teamName }).click();
  await page.getByTestId('club-link-next').click();
  await page.getByTestId(`club-link-mode-${mode}`).click();
  await page.getByTestId('club-link-next').click();
  await expect(page.getByTestId('club-link-player').first()).toBeVisible();
  await page.getByTestId('club-link-next').click();
  await page.getByTestId('club-link-next').click();
  await expect(page.getByTestId('club-link-summary')).toBeVisible();
  await expect(page.getByTestId('club-link-sum-games')).toBeVisible();
}

test('C5 link an own team with history: "Lataa kopio", server snapshot, one-way move, undo', async ({ browser }) => {
  const u = await actor('c5-u');
  const a = await actor('c5-a');
  const x = await actor('c5-x');
  const club = await seedClub('C5 Esimerkkiseura', ['P2015']);
  await addClubUser(club.id, u.id);
  await addCoach(club.teams.P2015, a.id);
  await seedTaso(club.teams.P2015, P2015_TASO, [
    { id: '9101', date: day(-14), opponent: 'FC Kontu', status: 'played' },
    { id: '9102', date: day(7), opponent: 'HJK', status: 'fixture' },
  ]);
  await seedOwnData(a, {
    teamId: 'own', teamName: 'Pantterit 2015', players: OWN_PLAYERS,
    games: [
      { id: 'g1', date: day(-14), opponent: 'FC Kontu', notes: 'Hyvä peli', home: 3, away: 1, goals: 3 },
      { id: 'g2', date: day(-21), opponent: 'PK-35', home: 0, away: 2 },
      { id: 'g3', date: day(-28), opponent: 'Honka', notes: 'Raportti', home: 2, away: 2, goals: 2 },
      { id: 'g4', date: day(7), opponent: 'HJK' },
    ],
    sessions: [{ id: 's1', date: day(-2) }, { id: 's2', date: day(3) }],
  });
  await seedOwnData(a, { teamId: 'other', teamName: 'Toinen joukkue', games: [{ id: 'gx', date: day(-5), opponent: 'Muu' }] });
  const before = await stats(a.id, 'own');

  const da = await open(browser, a, 'phone');
  await walkLinkToSummary(da.page, 'Pantterit 2015', 'history');
  await expect(da.page.getByTestId('club-link-warning')).toBeVisible();
  // Nothing has moved yet, and a dry run writes no snapshot.
  expect(Number((await sql<{ n: number }>(`select count(*) as n from public.club_move_snapshots where user_id = ${q(a.id)}`))[0].n)).toBe(0);

  // "Lataa kopio": a full-backup file with the team's games, on the device.
  const [download] = await Promise.all([
    da.page.waitForEvent('download'),
    da.page.getByTestId('club-link-download-copy').click(),
  ]);
  const copy = JSON.parse(await (await import('node:fs/promises')).readFile((await download.path())!, 'utf8')) as Record<string, unknown>;
  expect(JSON.stringify(copy)).toContain('Pantterit 2015');
  expect(JSON.stringify(copy)).toContain('Hyvä peli');
  await expect(da.page.getByTestId('club-link-copy-done')).toBeVisible();

  await da.page.getByTestId('club-link-confirm').click();
  await expect(da.page.getByTestId('club-link-done')).toBeVisible({ timeout: 60_000 });

  // The move: team, roster, every game of the team with child rows, sessions.
  const [own] = await sql<{ team: string; games: number; personal: number; sessions: number; other: string | null; linked: string | null }>(
    `select (select club_team_id from public.teams where user_id = ${q(a.id)} and id = 'own') as team,
            (select count(*) from public.games where user_id = ${q(a.id)} and team_id = 'own' and club_team_id = ${q(club.teams.P2015)}) as games,
            (select count(*) from public.game_events where user_id = ${q(a.id)} and club_team_id is null) as personal,
            (select count(*) from public.training_sessions where user_id = ${q(a.id)} and club_team_id = ${q(club.teams.P2015)}) as sessions,
            (select club_team_id from public.games where user_id = ${q(a.id)} and id = 'gx') as other,
            (select taso_match_id from public.games where user_id = ${q(a.id)} and id = 'g1') as linked`,
  );
  expect(own).toEqual({ team: club.teams.P2015, games: 4, personal: 0, sessions: 2, other: null, linked: '9101' });
  expect(await stats(a.id, 'own')).toEqual(before); // statistics unchanged

  // The server snapshot: one, of the rows as they were, counts = the summary and the log.
  const [snap] = await sql<{ id: string; counts: Record<string, number>; games: number; personal: boolean }>(
    `select id, counts, jsonb_array_length(rows->'games') as games,
            (select bool_and(e->>'club_team_id' is null) from jsonb_array_elements(rows->'games') e) as personal
       from public.club_move_snapshots where user_id = ${q(a.id)}`,
  );
  expect(snap.games).toBe(4);
  expect(snap.personal).toBe(true);
  const linked = (await events(u, club.id)).filter((e) => e.kind === 'team_linked');
  expect(linked).toHaveLength(1);
  expect(linked[0].detail).toMatchObject({ mode: 'history', games: snap.counts.games, players: snap.counts.players, sessions: snap.counts.sessions });
  expect(JSON.stringify(linked[0].detail)).not.toContain('Aada'); // counts only, no names

  // A retry changes nothing and writes no second snapshot.
  const rerun = await rpc<{ ok: boolean; changed: number; snapshot: boolean }>('club_link_own_team', {
    p_team_id: 'own', p_club_team_id: club.teams.P2015, p_mode: 'history', p_dry_run: false,
  }, a.jwt);
  expect(rerun.body).toMatchObject({ ok: true, changed: 0, snapshot: false });
  // Nobody outside reads it: the snapshot (any client) and the moved games (X, another account).
  for (const who of [a, u, x]) {
    const r = await rest<unknown[]>('GET', 'club_move_snapshots?select=id', who.jwt);
    expect(r.status === 200 ? r.body : []).toEqual([]);
  }
  expect((await rest<unknown[]>('GET', 'games?select=id', x.jwt)).body).toEqual([]);

  // C17 (a): opening the linked fixture opens the linked game, no second game.
  await da.page.getByTestId('club-link-finish').click();
  await reloadHome(da.page);
  const row = da.page.getByTestId('club-fixture-row').filter({ hasText: 'HJK' });
  if (await row.count()) {
    await row.first().click();
    await da.page.waitForTimeout(3000);
  }
  expect(Number((await sql<{ n: number }>(`select count(*) as n from public.games where user_id = ${q(a.id)} and opponent_name ilike 'HJK%'`))[0].n)).toBe(1);

  // Support's undo from the snapshot: the same data as before, personal again.
  await sql(`select public.club_move_snapshot_restore(${q(snap.id)})`);
  const [back] = await sql<{ owned: number }>(
    `select (select count(*) from public.games where user_id = ${q(a.id)} and club_team_id is not null)
          + (select count(*) from public.players where user_id = ${q(a.id)} and club_team_id is not null)
          + (select count(*) from public.teams where user_id = ${q(a.id)} and club_team_id is not null)
          + (select count(*) from public.training_sessions where user_id = ${q(a.id)} and club_team_id is not null) as owned`,
  );
  expect(Number(back.owned)).toBe(0);
  expect(await stats(a.id, 'own')).toEqual(before);
});

test('C6 the assistant links an own team too: same players join, same matches stay theirs', async ({ browser }) => {
  const u = await actor('c6-u');
  const a = await actor('c6-a');
  const b = await actor('c6-b');
  const club = await seedClub('C6 Esimerkkiseura', ['P2015']);
  await addClubUser(club.id, u.id);
  await addCoach(club.teams.P2015, a.id);
  await addCoach(club.teams.P2015, b.id);
  await seedTaso(club.teams.P2015, P2015_TASO, []);
  await seedOwnData(a, {
    teamId: 'own', teamName: 'Pantterit 2015', players: OWN_PLAYERS,
    games: [{ id: 'g1', date: day(-14), opponent: 'FC Kontu', home: 3, away: 1 }, { id: 'g2', date: day(-21), opponent: 'PK-35' }],
  });
  const linkA = await rpc<{ ok: boolean }>('club_link_own_team', {
    p_team_id: 'own', p_club_team_id: club.teams.P2015, p_mode: 'history',
    p_player_links: [{ player_id: 'pa', taso_player_id: '2001' }], p_dry_run: false,
  }, a.jwt);
  expect(linkA.body.ok).toBe(true);

  await seedOwnData(b, {
    teamId: 'bt', teamName: 'P2015 apuvalmentaja',
    players: [{ id: 'qa', name: 'Aada Aalto', no: '7' }, { id: 'qd', name: 'Dora Dahl', no: '4' }, { id: 'qe', name: 'Eeva Eskola', no: '5' }],
    games: [
      { id: 'h1', date: day(-14), opponent: 'fc  kontu', notes: 'Minun versioni', home: 2, away: 1 },
      { id: 'h2', date: day(-21), opponent: 'PK-35' },
      { id: 'h3', date: day(-35), opponent: 'Uusi vastus' },
    ],
  });
  const db = await open(browser, b, 'desktop');
  await walkLinkToSummary(db.page, 'P2015 apuvalmentaja', 'history');
  await expect(db.page.getByTestId('club-link-merged')).toContainText('Aada Aalto');
  await expect(db.page.getByTestId('club-link-merged')).toContainText('Dora Dahl');
  await expect(db.page.getByTestId('club-link-conflicts')).toBeVisible();
  await db.page.getByTestId('club-link-confirm').click();
  await expect(db.page.getByTestId('club-link-done')).toBeVisible({ timeout: 60_000 });

  const games = await sql<{ id: string; owner: string | null }>(`select id, club_team_id as owner from public.games where user_id = ${q(b.id)} order by id`);
  expect(games).toEqual([
    { id: 'h1', owner: null }, // same match as A's: the club keeps A's game, B's stays B's own
    { id: 'h2', owner: null },
    { id: 'h3', owner: club.teams.P2015 },
  ]);
  const [g1] = await sql<{ notes: string }>(`select game_notes as notes from public.games where user_id = ${q(a.id)} and id = 'g1'`);
  expect(g1.notes).toBe(''); // A's game untouched
  // One identity per person: B's Aada and Dora share A's rows' reference; Eeva is new.
  const refs = await sql<{ id: string; ref: string | null }>(
    `select id, club_player_ref as ref from public.players where (user_id = ${q(a.id)} and id in ('pa','pd')) or (user_id = ${q(b.id)} and id in ('qa','qd','qe')) order by id`,
  );
  const ref = Object.fromEntries(refs.map((r) => [r.id, r.ref]));
  expect(ref.qa).toBe(ref.pa);
  expect(ref.qd).toBe(ref.pd);
  expect(ref.qe).toBeNull();
});

// ---------------------------------------------------------------------------
// Paused club, removal, account deletion, delete-all (C9, C10, C12, C13)
// ---------------------------------------------------------------------------

test('C9 club suspended: read-only for both roles, then active again', async ({ browser }) => {
  const u = await actor('c9-u');
  const a = await actor('c9-a');
  const club = await seedClub('C9 Esimerkkiseura', ['P2015']);
  await addClubUser(club.id, u.id);
  await addCoach(club.teams.P2015, a.id);
  await seedTaso(club.teams.P2015, [], [{ id: '9301', date: day(4), opponent: 'HJK' }]);
  await seedOwnData(a, { teamId: 'own', teamName: 'Oma', players: OWN_PLAYERS.slice(0, 2) });
  await setClubStatus(club.id, 'suspended');

  const du = await open(browser, u, 'desktop');
  await openClubAdmin(du.page);
  await expect(du.page.getByTestId('club-admin-paused')).toBeVisible();
  await expect(du.page.getByTestId('club-admin-invite')).toHaveCount(0);
  const invite = await rpc<{ ok: boolean; error?: string }>('club_invite_coach', { p_club_team_id: club.teams.P2015, p_email: 'x@example.com', p_name: null }, u.jwt);
  expect(invite.body.ok).toBe(false);
  const link = await rpc<{ ok: boolean; error?: string }>('club_link_own_team', { p_team_id: 'own', p_club_team_id: club.teams.P2015, p_mode: 'forward' }, a.jwt);
  expect(link.body).toMatchObject({ ok: false, error: 'paused' });
  const sync = await edge<{ ok: boolean; error?: string }>('club-sync', { action: 'sync', club_id: club.id }, u.jwt);
  expect(sync.body).toMatchObject({ ok: false, error: 'paused' });
  // A still reads the fixtures; the personal team works normally.
  expect(((await rest<unknown[]>('GET', `club_fixtures?select=taso_match_id&club_team_id=eq.${club.teams.P2015}`, a.jwt)).body).length).toBe(1);
  expect((await rest('POST', 'games', a.jwt, { id: 'pg', user_id: a.id, team_id: 'own', team_name: 'Oma', opponent_name: 'X', game_date: day(1) })).status).toBe(201);

  await setClubStatus(club.id, 'active');
  expect((await rpc<{ ok: boolean }>('club_invite_coach', { p_club_team_id: club.teams.P2015, p_email: 'x@example.com', p_name: null }, u.jwt)).body.ok).toBe(true);
  expect((await rest<unknown[]>('GET', `club_fixtures?select=taso_match_id&club_team_id=eq.${club.teams.P2015}`, a.jwt)).body).toHaveLength(1);
});

test('C10 coach removed: access ends, the data stays with the team, new records stay personal', async ({ browser }) => {
  const u = await actor('c10-u');
  const r = await actor('c10-r');
  const club = await seedClub('C10 Esimerkkiseura', ['P2015']);
  await addClubUser(club.id, u.id);
  await addCoach(club.teams.P2015, r.id);
  await seedTaso(club.teams.P2015, [], [{ id: '9401', date: day(4), opponent: 'HJK' }]);
  await seedOwnData(r, { teamId: 'own', teamName: 'R:n joukkue', players: OWN_PLAYERS.slice(0, 2), games: [{ id: 'rg1', date: day(-3), opponent: 'FC Kontu', notes: 'R kirjasi' }] });
  expect((await rpc<{ ok: boolean }>('club_link_own_team', { p_team_id: 'own', p_club_team_id: club.teams.P2015, p_mode: 'history', p_dry_run: false }, r.jwt)).body.ok).toBe(true);

  const du = await open(browser, u, 'desktop');
  await openClubAdmin(du.page);
  const card = adminTeamCard(du.page, 'P2015');
  await card.getByTestId('club-admin-coach').filter({ hasText: r.email }).getByTestId('club-admin-remove-coach').click();
  await du.page.getByTestId('club-remove-confirm').click();
  await expect(card.getByTestId('club-admin-coach').filter({ hasText: r.email })).toHaveCount(0);

  expect(await hasAccess(r, club.teams.P2015)).toBe(false);
  expect((await rest<unknown[]>('GET', 'club_fixtures?select=taso_match_id', r.jwt)).body).toEqual([]);
  // What R recorded stays with the team.
  const [kept] = await sql<{ owner: string }>(`select club_team_id as owner from public.games where user_id = ${q(r.id)} and id = 'rg1'`);
  expect(kept.owner).toBe(club.teams.P2015);
  // A new record R makes now in that team stays personal (no owner without access).
  await rest('POST', 'games', r.jwt, { id: 'rg2', user_id: r.id, team_id: 'own', team_name: 'R:n joukkue', opponent_name: 'Y', game_date: day(2) });
  const [fresh] = await sql<{ owner: string | null }>(`select club_team_id as owner from public.games where user_id = ${q(r.id)} and id = 'rg2'`);
  expect(fresh.owner).toBeNull();
  expect((await events(u, club.id)).map((e) => e.kind)).toContain('coach_removed');
});

test('C12 coach deletes the account: club-team data stays, personal data and the snapshot go', async () => {
  const u = await actor('c12-u');
  const r = await actor('c12-r');
  const club = await seedClub('C12 Esimerkkiseura', ['P2015']);
  await addClubUser(club.id, u.id);
  await addCoach(club.teams.P2015, r.id);
  await seedTaso(club.teams.P2015, [], [{ id: '9501', date: day(4), opponent: 'HJK' }]);
  await seedOwnData(r, { teamId: 'own', teamName: 'Linkattu', players: OWN_PLAYERS.slice(0, 2), games: [{ id: 'g1', date: day(-3), opponent: 'A' }, { id: 'g2', date: day(-10), opponent: 'B' }] });
  await seedOwnData(r, { teamId: 'mine', teamName: 'Henkilokohtainen', games: [{ id: 'gp', date: day(-3), opponent: 'C' }] });
  expect((await rpc<{ ok: boolean }>('club_link_own_team', { p_team_id: 'own', p_club_team_id: club.teams.P2015, p_mode: 'history', p_dry_run: false }, r.jwt)).body.ok).toBe(true);
  expect(Number((await sql<{ n: number }>(`select count(*) as n from public.club_move_snapshots where user_id = ${q(r.id)}`))[0].n)).toBe(1);

  // The app's path: the delete-account function (clears the data, then deletes the user).
  const del = await edge('delete-account', {}, r.jwt);
  expect(del.status).toBe(200);
  const [after] = await sql<{ users: number; rows: number; snaps: number; access: number; fixtures: number }>(
    `select (select count(*) from auth.users where id = ${q(r.id)}) as users,
            (select count(*) from public.games where user_id = ${q(r.id)}) as rows,
            (select count(*) from public.club_move_snapshots where user_id = ${q(r.id)}) as snaps,
            (select count(*) from public.team_access where user_id = ${q(r.id)}) as access,
            (select count(*) from public.club_fixtures where club_team_id = ${q(club.teams.P2015)}) as fixtures`,
  );
  expect(after).toEqual({ users: 0, rows: 0, snaps: 0, access: 0, fixtures: 1 });
  // Kept with the team, without the creator; the personal team's game is not among them.
  const kept = await rest<{ source_table: string; row_id: string; data: Record<string, unknown> }[]>(
    'GET', `club_team_kept_rows?select=source_table,row_id,data&club_team_id=eq.${club.teams.P2015}`, u.jwt);
  const games = kept.body.filter((k) => k.source_table === 'games').map((k) => k.row_id).sort();
  expect(games).toEqual(['g1', 'g2']);
  expect(kept.body.every((k) => !('user_id' in k.data))).toBe(true);
  // U's coach list no longer shows R.
  const coaches = await rpc<unknown>('get_club_coaches', { p_club_id: club.id }, u.jwt);
  expect(JSON.stringify(coaches.body)).not.toContain(r.email);
});

test('C13 coach uses "delete all cloud data": personal rows go, the team keeps its rows and access', async ({ browser }) => {
  const a = await actor('c13-a');
  const club = await seedClub('C13 Esimerkkiseura', ['P2015']);
  await addCoach(club.teams.P2015, a.id);
  await seedTaso(club.teams.P2015, [], [{ id: '9601', date: day(4), opponent: 'HJK' }]);
  await seedOwnData(a, { teamId: 'own', teamName: 'Linkattu', players: OWN_PLAYERS.slice(0, 2), games: [{ id: 'g1', date: day(-3), opponent: 'A' }], sessions: [{ id: 's1', date: day(2) }] });
  await seedOwnData(a, { teamId: 'mine', teamName: 'Henkilokohtainen', games: [{ id: 'gp', date: day(-3), opponent: 'C' }], sessions: [{ id: 'sp', date: day(2) }] });
  expect((await rpc<{ ok: boolean }>('club_link_own_team', { p_team_id: 'own', p_club_team_id: club.teams.P2015, p_mode: 'history', p_dry_run: false }, a.jwt)).body.ok).toBe(true);
  await sql(`insert into public.account_features (user_id, feature) values (${q(a.id)}, 'e2e_marker') on conflict do nothing`);

  const r = await rpc('clear_all_user_data', {}, a.jwt);
  expect(r.status).toBeLessThan(300);
  const [after] = await sql<Record<string, number>>(
    `select (select count(*) from public.games where user_id = ${q(a.id)} and club_team_id is null) as personal_games,
            (select count(*) from public.training_sessions where user_id = ${q(a.id)} and club_team_id is null) as personal_sessions,
            (select count(*) from public.teams where user_id = ${q(a.id)} and id = 'mine') as personal_team,
            (select count(*) from public.games where user_id = ${q(a.id)} and club_team_id is not null) as team_games,
            (select count(*) from public.training_sessions where user_id = ${q(a.id)} and club_team_id is not null) as team_sessions,
            (select count(*) from public.team_access where user_id = ${q(a.id)}) as access,
            (select count(*) from public.account_features where user_id = ${q(a.id)}) as flags`,
  );
  expect(after).toMatchObject({ personal_games: 0, personal_sessions: 0, personal_team: 0, team_games: 1, team_sessions: 1, access: 1 });
  expect(Number(after.flags)).toBeGreaterThanOrEqual(2);
  // A fresh device still sees the club team's fixtures.
  const da = await open(browser, a, 'phone');
  await expect(da.page.getByTestId('club-fixtures-team').filter({ hasText: 'P2015' })).toBeVisible();
});

// ---------------------------------------------------------------------------
// Taso key and the versioned Taso mock (C14, C15)
// ---------------------------------------------------------------------------

type SyncAnswer = { ok: boolean; outcome?: string; fixtures_changed?: number; players_changed?: number; error?: string };
const sync = (u: Account, clubId: string) => edge<SyncAnswer>('club-sync', { action: 'sync', club_id: clubId }, u.jwt);
/** Lets "Hae nyt" run again at once (the 10-minute limit is tested on its own). */
const allowNextSync = (clubId: string) =>
  sql(`update public.club_sync_runs set started_at = started_at - interval '1 hour', finished_at = coalesce(finished_at, now()) - interval '1 hour' where club_id = ${q(clubId)}`);
const setKey = (u: Account, clubId: string, key: string) =>
  edge<{ ok: boolean; error?: string }>('club-sync', { action: 'set_key', club_id: clubId, key }, u.jwt);

test('C14 Taso key: malformed, another club, set, replace, remove; never readable', async ({ browser }) => {
  const u = await actor('c14-u');
  const a = await actor('c14-a');
  const club = await seedClub('C14 Esimerkkiseura', ['P2015']);
  await addClubUser(club.id, u.id);
  await addCoach(club.teams.P2015, a.id);

  const du = await open(browser, u, 'desktop');
  await openClubAdmin(du.page);
  const taso = du.page.getByTestId('club-admin-taso');
  const input = taso.getByTestId('club-taso-key-input');
  await input.fill('two words');
  await taso.getByTestId('club-taso-save-key').click();
  await expect(taso.getByRole('alert')).toBeVisible();
  await input.fill('mock:1'); // answers for another club
  await taso.getByTestId('club-taso-save-key').click();
  await expect(taso.getByRole('alert')).toBeVisible();
  await expect(taso.getByTestId('club-taso-key-set')).toHaveCount(0);
  await input.fill(`mock:${club.tasoClubId}`);
  await taso.getByTestId('club-taso-save-key').click();
  await expect(taso.getByTestId('club-taso-key-set')).toBeVisible();
  await expect(du.page.getByTestId('club-taso-key-input')).toHaveCount(0); // the field is gone; only the state shows
  expect(await bodyText(du.page)).not.toContain(`mock:${club.tasoClubId}`);

  // The key is never readable, not even by the club user; only U may set one.
  for (const who of [u, a]) {
    const r = await rest<unknown[]>('GET', 'club_taso_keys?select=*', who.jwt);
    expect(r.status === 200 ? r.body : []).toEqual([]);
  }
  expect((await setKey(a, club.id, `mock:${club.tasoClubId}`)).body.ok).toBe(false);

  // Replace, then remove: one event each, data kept.
  expect((await setKey(u, club.id, `mock:${club.tasoClubId}:changed`)).body.ok).toBe(true);
  await reloadHome(du.page);
  await openClubAdmin(du.page);
  await du.page.getByTestId('club-taso-remove').click();
  await du.page.getByTestId('club-taso-remove-yes').click();
  await expect(du.page.getByTestId('club-taso-key-set')).toHaveCount(0);
  const kinds = (await events(u, club.id)).map((e) => e.kind);
  expect(kinds).toEqual(expect.arrayContaining(['key_added', 'key_changed', 'key_removed']));
  expect((await sync(u, club.id)).body).toMatchObject({ ok: false, error: 'not_configured' });
});

test('C15 Taso mock sync: base, changed, failing team, rerun, 10-minute limit', async ({ browser }) => {
  const u = await actor('c15-u');
  const a = await actor('c15-a');
  const club = await seedClub('C15 Esimerkkiseura', ['P2015', 'T2014'], { tasoTeamIds: { P2015: '880015', T2014: '880014' } });
  await addClubUser(club.id, u.id);
  await addCoach(club.teams.P2015, a.id);
  const fixtures = async (team: string) =>
    sql<{ id: string; time: string | null; status: string; removed: boolean }>(
      `select taso_match_id as id, time, status, removed_at is not null as removed from public.club_fixtures where club_team_id = ${q(team)} order by taso_match_id`);

  // Run 1: base.
  expect((await setKey(u, club.id, `mock:${club.tasoClubId}`)).body.ok).toBe(true);
  const r1 = await sync(u, club.id);
  expect(r1.body.ok).toBe(true);
  // New Taso teams arrive switched off; only teams in use are synced.
  const off = await sql<{ n: number }>(`select count(*) as n from public.club_teams where club_id = ${q(club.id)} and enabled = false`);
  expect(Number(off[0].n)).toBeGreaterThan(0);
  const base = await fixtures(club.teams.P2015);
  expect(base.length).toBeGreaterThan(5);
  const t2014Base = await fixtures(club.teams.T2014);
  // "Hae nyt" twice within 10 minutes is refused.
  expect((await sync(u, club.id)).body.ok).toBe(false);

  // Run 2: changed.
  await allowNextSync(club.id);
  expect((await setKey(u, club.id, `mock:${club.tasoClubId}:changed`)).body.ok).toBe(true);
  const r2 = await sync(u, club.id);
  expect(r2.body.ok).toBe(true);
  expect(r2.body.fixtures_changed).toBeGreaterThan(0);
  expect(r2.body.players_changed).toBeGreaterThan(0);
  const changed = await fixtures(club.teams.P2015);
  const byId = new Map(base.map((f) => [f.id, f]));
  expect(changed.filter((f) => !byId.has(f.id))).toHaveLength(1); // the new fixture
  expect(changed.filter((f) => byId.get(f.id) && byId.get(f.id)!.time !== f.time).map((f) => f.time?.slice(0, 5))).toEqual(['18:30']);
  expect(changed.filter((f) => byId.get(f.id) && byId.get(f.id)!.status !== f.status && !f.removed).map((f) => f.status)).toEqual(['canceled']);
  expect(changed.filter((f) => f.removed)).toHaveLength(1); // gone from the listing: kept, marked removed
  const newPlayer = await sql<{ n: number }>(`select count(*) as n from public.club_team_players where club_team_id = ${q(club.teams.P2015)} and first_name = 'Uusi' and removed_at is null`);
  expect(Number(newPlayer[0].n)).toBe(1);
  // A sees the new fixture on the phone.
  const da = await open(browser, a, 'phone');
  await expect(da.page.getByTestId('club-fixtures-team').filter({ hasText: 'P2015' })).toBeVisible();

  // Run 3: T2014's calls fail - nothing of T2014 is marked removed.
  await allowNextSync(club.id);
  expect((await setKey(u, club.id, `mock:${club.tasoClubId}:failing`)).body.ok).toBe(true);
  await sync(u, club.id);
  const t2014 = await fixtures(club.teams.T2014);
  expect(t2014.filter((f) => f.removed)).toHaveLength(0);
  expect(t2014.length).toBe(t2014Base.length);

  // Run 4: the same as run 2 again - nothing changes.
  await allowNextSync(club.id);
  expect((await setKey(u, club.id, `mock:${club.tasoClubId}:changed`)).body.ok).toBe(true);
  const r4 = await sync(u, club.id);
  expect(r4.body).toMatchObject({ ok: true, fixtures_changed: 0, players_changed: 0 });
});

// ---------------------------------------------------------------------------
// Fixtures -> games on two devices (C16, C17 c), views (C19), isolation (C8, C20)
// ---------------------------------------------------------------------------

test('C16 + C17c opening a fixture on two devices creates one game; then linking an own team is refused', async ({ browser }) => {
  const a = await actor('c16-a');
  const club = await seedClub('C16 Esimerkkiseura', ['P2015']);
  await addCoach(club.teams.P2015, a.id);
  await seedTaso(club.teams.P2015, P2015_TASO, [{ id: '9701', date: day(2), opponent: 'HJK Valkoinen' }]);
  const gamesFor = async () =>
    Number((await sql<{ n: number }>(`select count(*) as n from public.games where user_id = ${q(a.id)} and taso_match_id = '9701'`))[0].n);

  const phone = await open(browser, a, 'phone');
  await phone.page.getByTestId('club-fixture-row').filter({ hasText: 'HJK Valkoinen' }).first().click();
  await expect.poll(gamesFor, { timeout: 60_000 }).toBe(1);
  const desk = await open(browser, a, 'desktop');
  await desk.page.getByTestId('club-fixture-row').filter({ hasText: 'HJK Valkoinen' }).first().click();
  await desk.page.waitForTimeout(5000);
  expect(await gamesFor()).toBe(1);
  const teams = await sql<{ n: number }>(`select count(*) as n from public.teams where user_id = ${q(a.id)} and club_team_id = ${q(club.teams.P2015)}`);
  expect(Number(teams[0].n)).toBe(1); // the club team's team, created once

  // C17 (c): the club team already has A's MatchOps team -> linking another own team is refused.
  await seedOwnData(a, { teamId: 'own', teamName: 'Oma', players: OWN_PLAYERS.slice(0, 1) });
  const r = await rpc<{ ok: boolean; error?: string }>('club_link_own_team', { p_team_id: 'own', p_club_team_id: club.teams.P2015, p_mode: 'history' }, a.jwt);
  expect(r.body).toMatchObject({ ok: false, error: 'other_team_linked' });
});

test('C19 club user in the simplified view and on desktop; a normal coach unchanged', async ({ browser }) => {
  const u = await actor('c19-u');
  const n = await actor('c19-n', []);
  const club = await seedClub('C19 Esimerkkiseura', ['P2015']);
  await addClubUser(club.id, u.id);
  // The layout was chosen on another device; a new device takes it from the
  // cloud when it hydrates, which needs some data on the account.
  await seedOwnData(u, { teamId: 'own', teamName: 'Oma' });
  await seedOwnData(n, { teamId: 'own', teamName: 'Oma' });
  await sql(`update public.user_settings set app_layout = 'basic', edited_at = now() + interval '1 hour' where user_id in (${q(u.id)}, ${q(n.id)})`);

  const phone = await open(browser, u, 'phone');
  await openClubAdmin(phone.page); // the Seura tab is there in the simplified view
  await expect(phone.page.getByTestId('club-admin-team').filter({ hasText: 'P2015' })).toBeVisible();
  const desk = await open(browser, u, 'desktop');
  await openClubAdmin(desk.page);
  await expect(desk.page.getByTestId('club-admin-invite')).toBeVisible();
  const coach = await open(browser, n, 'phone');
  await expect(coach.page.getByTestId('tour-tab-club')).toHaveCount(0); // no tab bar in the coach's simplified view
});

test('C8 + C20 isolation: two clubs, one coach; each actor sees only their own', async ({ browser }) => {
  const u = await actor('c20-u');
  const a = await actor('c20-a');
  const x = await actor('c20-x');
  const club = await seedClub('C20 Esimerkkiseura', ['P2015', 'T2014']);
  const other = await seedClub('C20 Seura X', ['X2015']);
  await addClubUser(club.id, u.id);
  await addCoach(club.teams.P2015, a.id);
  await addCoach(other.teams.X2015, a.id);
  await addCoach(other.teams.X2015, x.id);
  await seedTaso(club.teams.P2015, [], [{ id: '9801', date: day(3), opponent: 'Vastus P' }]);
  await seedTaso(club.teams.T2014, [], [{ id: '9802', date: day(3), opponent: 'Vastus T' }]);
  await seedTaso(other.teams.X2015, [], [{ id: '9803', date: day(3), opponent: 'Vastus X' }]);
  const fx = async (acc: Account) =>
    ((await rest<{ taso_match_id: string }[]>('GET', 'club_fixtures?select=taso_match_id&order=taso_match_id', acc.jwt)).body ?? []).map((f) => f.taso_match_id);

  expect(await fx(a)).toEqual(['9801', '9803']); // both own teams, not T2014
  expect(await fx(x)).toEqual(['9803']); // nothing of Esimerkkiseura
  expect(await fx(u)).toEqual(['9801', '9802']); // every team of the club, nothing of club X
  const otherCoaches = await rpc<unknown>('get_club_coaches', { p_club_id: other.id }, u.jwt);
  expect(JSON.stringify(otherCoaches.body)).not.toContain(x.email);
  // No client can set the owner column.
  await rest('POST', 'games', x.jwt, { id: 'xg', user_id: x.id, team_name: 'X', opponent_name: 'Y', game_date: day(1), club_team_id: club.teams.P2015 });
  expect((await sql<{ owner: string | null }>(`select club_team_id as owner from public.games where user_id = ${q(x.id)} and id = 'xg'`))[0].owner).toBeNull();

  // UI: A sees both teams' fixtures, each under its own club.
  const da = await open(browser, a, 'phone');
  await expect(da.page.getByTestId('club-fixtures-team').filter({ hasText: 'P2015' })).toBeVisible();
  await expect(da.page.getByTestId('club-fixtures-team').filter({ hasText: 'X2015' })).toBeVisible();
  await expect(da.page.getByTestId('club-fixtures-team').filter({ hasText: 'T2014' })).toHaveCount(0);

  // Removing A in one club leaves the other untouched.
  await sql(`delete from public.team_access where user_id = ${q(a.id)} and club_team_id = ${q(club.teams.P2015)}`);
  expect(await fx(a)).toEqual(['9803']);
});
