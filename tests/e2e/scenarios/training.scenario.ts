/**
 * Training planner scenarios on STAGING (docs/03-active-plans/training-planner-plan.md
 * section 12). Same harness as the club scenarios (club.scenario.ts): one browser
 * context per device, throwaway accounts, removed after the run.
 *
 * Actors: A coach with the training flag (A2 = A's second device), N a coach
 * without the flag, O another user.
 */
import { test, expect } from '@playwright/test';
import { rest, rpc, sql, q, grantFeatures } from './support/staging';
import { actor, day, seedOwnData } from './support/seed';
import { closeDevice, openDevice, reloadHome, waitForCloudIdSeen, type Device } from './support/app';

const opened: Device[] = [];
const open = async (...args: Parameters<typeof openDevice>) => {
  const d = await openDevice(...args);
  opened.push(d);
  return d;
};
test.afterEach(async () => {
  while (opened.length) await closeDevice(opened.pop());
});

const TRAINING = ['training'];
const ROSTER = [
  { id: 'p1', name: 'Aada Aalto', no: '7' },
  { id: 'p2', name: 'Bea Berg', no: '9' },
  { id: 'p3', name: 'Cecilia Cook', no: '11' },
  { id: 'p4', name: 'Dora Dahl', no: '4' },
];
/** A stations block as stored BEFORE iteration 1 (read as a groups part, model B, on the device). */
const stationsBlock = (groups?: string[][]) => ({
  id: 'b1', type: 'stations', phase: 'main', minutes: 20, rotationMinutes: 10, groupCount: 2,
  stations: [
    { id: 'st1', label: 'A', coachIds: [], drillId: null, title: 'Syöttely' },
    { id: 'st2', label: 'B', coachIds: [], drillId: null, title: 'Laukaus' },
  ],
  ...(groups ? { groups } : {}),
});
type StoredGroup = { id: string; name?: string; playerIds: string[]; coachIds: string[] };
const sessionRow = async (userId: string, id: string) =>
  (await sql<{
    attendance: { playerId: string; status: string }[];
    blocks: { type: string; model?: string; description?: string; groups?: StoredGroup[] }[];
    team_id: string | null;
    expected_count: number | null;
  }>(`select attendance, blocks, team_id, expected_count from public.training_sessions where user_id = ${q(userId)} and id = ${q(id)}`))[0];

/** The training settings (079): name-by-name attendance is OFF by default (#3); levels (#13). */
const trainingSettings = (userId: string, settings: Record<string, unknown>) =>
  sql(`update public.user_settings set training_settings = ${q(JSON.stringify(settings))}::jsonb, edited_at = now() + interval '1 hour' where user_id = ${q(userId)}`);

async function openTraining(page: Device['page']) {
  await page.getByTestId('home-tab-training').click();
  await expect(page.getByTestId('home-training-panel')).toBeVisible();
}

test('T1 the Treenit tab only with the flag (iPhone SE labels readable)', async ({ browser }) => {
  const a = await actor('t1-a', TRAINING);
  const n = await actor('t1-n', []);
  const da = await open(browser, a, 'iphoneSE');
  const tabs = da.page.getByRole('tab');
  await expect(tabs).toHaveCount(5);
  await expect(da.page.getByTestId('home-tab-training')).toHaveText('Treenit');
  for (const tab of await tabs.all()) {
    const box = await tab.boundingBox();
    expect(box && box.width > 40).toBe(true);
    expect((await tab.innerText()).trim().length).toBeGreaterThan(0);
  }
  const dn = await open(browser, n, 'phone');
  await expect(dn.page.getByRole('tab')).toHaveCount(4);
  await expect(dn.page.getByTestId('home-tab-training')).toHaveCount(0);
  await expect(dn.page.getByTestId('training-week-strip')).toHaveCount(0);
  // Switching the flag on shows the tab on the next load.
  await grantFeatures(n.id, TRAINING);
  await reloadHome(dn.page);
  await expect(dn.page.getByTestId('home-tab-training')).toBeVisible({ timeout: 30_000 });
});

test('T2 a session built offline reaches the second device; a deletion stays deleted', async ({ browser }) => {
  const a = await actor('t2-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER, sessions: [{ id: 'gone', date: day(4), theme: 'Poistuva' }] });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await expect(phone.page.getByTestId('session-row').filter({ hasText: 'Poistuva' })).toBeVisible();

  await phone.context.setOffline(true);
  await phone.page.getByTestId('training-new-session').click();
  await phone.page.getByTestId('session-date').fill(day(2));
  await phone.page.getByTestId('session-theme').fill('Offline-harjoitus');
  await phone.page.getByTestId('session-save').click();
  await expect(phone.page.getByTestId('session-row').filter({ hasText: 'Offline-harjoitus' })).toBeVisible();
  // Meanwhile on A2 the other session is deleted (A2's sync = the delete on the server).
  expect((await rest('DELETE', `training_sessions?id=eq.gone`, a.jwt)).status).toBeLessThan(300);

  await phone.context.setOffline(false);
  await expect.poll(async () =>
    Number((await sql<{ n: number }>(`select count(*) as n from public.training_sessions where user_id = ${q(a.id)} and theme = 'Offline-harjoitus'`))[0].n),
  { timeout: 90_000 }).toBe(1);
  const desk = await open(browser, a, 'desktop');
  await openTraining(desk.page);
  await expect(desk.page.getByTestId('session-row').filter({ hasText: 'Offline-harjoitus' })).toBeVisible();
  // The session deleted on A2 does not come back to the server from the phone.
  await reloadHome(phone.page);
  expect(Number((await sql<{ n: number }>(`select count(*) as n from public.training_sessions where user_id = ${q(a.id)} and id = 'gone'`))[0].n)).toBe(0);
});

/**
 * Hydration's deletion pass (reverseMigrationService removeItemsDeletedElsewhere)
 * removes a session deleted on another device. It keeps a row stamped within 10 s of
 * the launch (a change made just now), so the seed dates sessions an hour back, as a
 * session synced earlier is (seedOwnData).
 */
test('T2b a session deleted on A2 disappears from the phone', async ({ browser }) => {
  const a = await actor('t2b-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER, sessions: [{ id: 'gone', date: day(4), theme: 'Poistuva' }, { id: 'stay', date: day(5), theme: 'Jää' }] });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await expect(phone.page.getByTestId('session-row').filter({ hasText: 'Poistuva' })).toBeVisible();
  // The launch pull records what the cloud has (the deletion pass only removes what it has seen).
  await waitForCloudIdSeen(phone.page, a.id, 'trainingSessions', 'gone');
  expect((await rest('DELETE', `training_sessions?id=eq.gone`, a.jwt)).status).toBeLessThan(300);
  await reloadHome(phone.page);
  await openTraining(phone.page);
  await expect(phone.page.getByTestId('session-row').filter({ hasText: 'Jää' })).toBeVisible();
  await expect(phone.page.getByTestId('session-row').filter({ hasText: 'Poistuva' })).toHaveCount(0, { timeout: 30_000 });
});

test('T3 + T4 Practice Card offline: timer runs; attendance in two states, synced', async ({ browser }) => {
  const a = await actor('t3-a', TRAINING);
  await trainingSettings(a.id, { attendanceEnabled: true });
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    sessions: [
      { id: 's1', date: day(0), time: '17:00', theme: 'Kenttäharjoitus', blocks: [stationsBlock()] },
      { id: 's2', date: day(-7), theme: 'Vanha', attendance: [
        { playerId: 'p1', status: 'late' }, { playerId: 'p2', status: 'excused' }, { playerId: 'p3', status: 'present' }, { playerId: 'p4', status: 'absent' },
      ] },
    ],
  });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  // The coach opens the card at home (this device has pulled the roster), then
  // goes to the field: everything below runs with no network.
  await phone.page.getByTestId('session-row').filter({ hasText: 'Kenttäharjoitus' }).click();
  const card = phone.page.getByTestId('practice-card');
  await expect(card).toBeVisible();
  await expect.poll(async () => {
    await card.getByTestId('card-attendance-open').click();
    const n = await phone.page.getByTestId('attendance-row').count();
    await phone.page.getByTestId('attendance-done').click();
    return n;
  }, { timeout: 60_000 }).toBe(4);
  await phone.context.setOffline(true);
  await expect(phone.page.getByTestId('card-timer')).toBeVisible();
  await phone.page.getByTestId('timer-start').click();
  const first = await phone.page.getByTestId('timer-remaining').innerText();
  await expect.poll(async () => phone.page.getByTestId('timer-remaining').innerText(), { timeout: 10_000 }).not.toBe(first);

  // Attendance: everyone starts present; three to absent, one back.
  await card.getByTestId('card-attendance-open').click();
  const rows = phone.page.getByTestId('attendance-row');
  await expect(rows).toHaveCount(4);
  for (const i of [0, 1, 2]) await rows.nth(i).click();
  await rows.nth(0).click();
  await expect(phone.page.getByTestId('attendance-here')).toContainText('2/4');
  const box = await rows.first().boundingBox();
  expect(box!.height).toBeGreaterThanOrEqual(44);
  await phone.page.getByTestId('attendance-done').click();
  await phone.context.setOffline(false);
  await expect.poll(async () => (await sessionRow(a.id, 's1'))?.attendance?.length ?? 0, { timeout: 90_000 }).toBe(4);
  const saved = await sessionRow(a.id, 's1');
  expect(saved.attendance.filter((e) => e.status === 'absent').map((e) => e.playerId).sort()).toEqual(['p2', 'p3']);
  expect(new Set(saved.attendance.map((e) => e.status))).toEqual(new Set(['present', 'absent'])); // never late / excused

  // A2: the row shows 2/4; the seeded late counts as here, excused as away.
  const desk = await open(browser, a, 'desktop');
  await openTraining(desk.page);
  await expect(desk.page.getByTestId('session-row').filter({ hasText: 'Kenttäharjoitus' }).getByTestId('session-attendance')).toHaveText('2/4');
  await desk.page.getByTestId('sessions-past').click();
  await expect(desk.page.getByTestId('session-row').filter({ hasText: 'Vanha' }).getByTestId('session-attendance')).toHaveText('2/4');
});

test('T5 regroup from the players present (attendance on; old stations groups kept and converted)', async ({ browser }) => {
  const a = await actor('t5-a', TRAINING);
  await trainingSettings(a.id, { attendanceEnabled: true });
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    sessions: [{ id: 's1', date: day(0), theme: 'Asemat', blocks: [stationsBlock([['p1', 'p2'], ['p3', 'p4']])],
      attendance: [{ playerId: 'p1', status: 'absent' }, { playerId: 'p2', status: 'present' }, { playerId: 'p3', status: 'absent' }, { playerId: 'p4', status: 'present' }] }],
  });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await phone.page.getByTestId('session-row').filter({ hasText: 'Asemat' }).click();
  // The old stations block reads as a groups part, model B, with its groups.
  await expect(phone.page.getByTestId('card-model')).toContainText('B');
  await phone.page.getByTestId('card-regroup').click();
  // Saved back in the new shape (iteration 1): a groups part with group objects.
  await expect.poll(async () => (await sessionRow(a.id, 's1')).blocks[0].type, { timeout: 90_000 }).toBe('groups');
  const block = (await sessionRow(a.id, 's1')).blocks[0];
  expect(block.model).toBe('rotate');
  const groups = block.groups!.map((g) => g.playerIds);
  expect(groups.flat().sort()).toEqual(['p2', 'p4']); // only the present players, split evenly
  expect(groups.map((g) => g.length)).toEqual([1, 1]);
});

test('T6 warm-up: an old warm-up block reads as an ordinary harjoite with its text; Treenit opens the same plan', async ({ browser }) => {
  const a = await actor('t6-a', TRAINING);
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    sessions: [{ id: 's1', date: day(1), theme: 'Lämmittelyllä', blocks: [
      { id: 'w1', type: 'warmup', phase: 'warmup', minutes: 15, drillId: null, sections: [{ title: 'Juoksu', content: 'Vanha versio' }] },
    ] }],
  });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await phone.page.getByTestId('training-warmup-row').click();
  await expect(phone.page.getByRole('dialog').first()).toBeVisible();
  await phone.page.keyboard.press('Escape');
  await reloadHome(phone.page);
  await openTraining(phone.page);
  await phone.page.getByTestId('session-row').filter({ hasText: 'Lämmittelyllä' }).click();
  await expect(phone.page.getByTestId('card-description').first()).toContainText('Juoksu');
  await expect(phone.page.getByTestId('card-description').first()).toContainText('Vanha versio');
});

test('T7 starter drills: 25, filter by age, read-only, copy becomes an own drill (offline too)', async ({ browser }) => {
  const a = await actor('t7-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await phone.context.setOffline(true); // shipped with the app
  await phone.page.getByTestId('training-drills-row').click();
  await phone.page.getByTestId('drill-browse-starters').click();
  const cards = phone.page.getByTestId('starter-card');
  await expect(cards).toHaveCount(25);
  await phone.page.getByTestId('starter-age-9-11').click();
  const filtered = await cards.count();
  expect(filtered).toBeGreaterThan(0);
  expect(filtered).toBeLessThan(25);
  await phone.context.setOffline(false);
  await cards.first().getByTestId('starter-card-copy').click();
  await expect.poll(async () =>
    Number((await sql<{ n: number }>(`select count(*) as n from public.drills where user_id = ${q(a.id)}`))[0].n), { timeout: 90_000 }).toBe(1);
});

test('T8 simplified view: the next training as one row, card without Edit (attendance off: no attendance step)', async ({ browser }) => {
  const a = await actor('t8-a', TRAINING);
  const n = await actor('t8-n', TRAINING);
  await sql(`update public.user_settings set app_layout = 'basic', edited_at = now() + interval '1 hour' where user_id in (${q(a.id)}, ${q(n.id)})`);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER, sessions: [{ id: 's1', date: day(1), time: '18:00', theme: 'Huomenna', blocks: [stationsBlock()] }] });
  await seedOwnData(n, { teamId: 'tm', teamName: 'P2015', players: ROSTER });
  const phone = await open(browser, a, 'phone');
  const row = phone.page.getByTestId('basic-next-training');
  await expect(row).toBeVisible();
  await row.click();
  await expect(phone.page.getByTestId('practice-card')).toBeVisible();
  await expect(phone.page.getByTestId('card-edit')).toHaveCount(0);
  await expect(phone.page.getByTestId('card-attendance-open')).toHaveCount(0);
  const other = await open(browser, n, 'phone'); // no planned session -> no row
  await expect(other.page.getByTestId('home-tab-content')).toBeVisible();
  await expect(other.page.getByTestId('basic-next-training')).toHaveCount(0);
});

/**
 * Since iteration 1 PR 1 (#1): when the big next-match card shows the next game, the
 * strip is ONE slim training row (no game tile). The two-tile strip and its "Tällä
 * viikolla" / "Seuraavaksi" heading are covered by the unit tests (stripHeading).
 */
test('T9 the training strip on Pelit: one slim row beside the next-match card', async ({ browser }) => {
  const a = await actor('t9-a', TRAINING);
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    games: [{ id: 'g1', date: day(1), opponent: 'Viikon vastus' }],
    sessions: [{ id: 's1', date: day(1), time: '23:30', theme: 'Viikon treeni' }],
  });
  const phone = await open(browser, a, 'phone');
  const strip = phone.page.getByTestId('training-week-strip');
  const row = strip.getByTestId('week-training-row');
  await expect(row).toContainText('Viikon treeni');
  await expect(strip.getByTestId('week-next-game')).toHaveCount(0);
  await row.click();
  await expect(phone.page.getByTestId('practice-card')).toBeVisible();
  await expect(phone.page.getByTestId('card-edit')).toBeVisible();
});

test('T10 isolation and delete-all cover drills and sessions', async () => {
  const a = await actor('t10-a', TRAINING);
  const o = await actor('t10-o', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER, sessions: [{ id: 's1', date: day(1), attendance: [{ playerId: 'p1', status: 'absent' }] }] });
  expect((await rest('POST', 'drills', a.jwt, { user_id: a.id, id: 'd1', name: 'Oma harjoite', category: 'technical' })).status).toBeLessThan(300);
  for (const table of ['training_sessions', 'drills']) {
    expect((await rest<unknown[]>('GET', `${table}?select=id`, o.jwt)).body).toEqual([]);
    const anon = await rest<unknown[]>('GET', `${table}?select=id`, null);
    expect(anon.status >= 400 || (Array.isArray(anon.body) && anon.body.length === 0)).toBe(true);
  }
  await rest('PATCH', `training_sessions?id=eq.s1`, o.jwt, { theme: 'Muutettu' });
  expect((await sql<{ theme: string | null }>(`select theme from public.training_sessions where user_id = ${q(a.id)} and id = 's1'`))[0].theme).toBeNull();
  expect((await rpc('clear_all_user_data', {}, a.jwt)).status).toBeLessThan(300);
  const [left] = await sql<{ n: number }>(`select (select count(*) from public.training_sessions where user_id = ${q(a.id)}) + (select count(*) from public.drills where user_id = ${q(a.id)}) as n`);
  expect(Number(left.n)).toBe(0);
});

/**
 * Iteration 1 PR 2 (plan section 13 #2 / #3 / #7 / #10 / #12): a practice for
 * the whole age group with an expected count, built with a part in groups;
 * the groups named in advance with a coach each; the coach's own view on the
 * card. Needs migration 079 on staging.
 */
test('T11 whole age group: no team, expected count, a part in groups with named groups and their coaches', async ({ browser }) => {
  const a = await actor('t11-a', TRAINING);
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    personnel: [{ id: 'c_anna', name: 'Anna Valmentaja' }, { id: 'c_ben', name: 'Ben Valmentaja' }],
  });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await phone.page.getByTestId('training-new-session').click();
  await expect(phone.page.getByTestId('session-team')).toHaveCount(0);
  await phone.page.getByTestId('session-date').fill(day(1));
  await phone.page.getByTestId('session-theme').fill('Koko ikäluokka');
  await phone.page.getByTestId('session-expected-count').fill('30');
  await phone.page.getByTestId('add-groups').click();
  await phone.page.getByTestId('group-count-less').click();
  await expect(phone.page.getByTestId('group-sizing')).toContainText('30');
  await phone.page.getByTestId('edit-groups').click();
  const editor = phone.page.getByTestId('groups-editor');
  await editor.getByTestId('group-name').first().fill('Leijonat');
  await editor.getByTestId('group-coaches').first().getByRole('button', { name: 'Anna Valmentaja' }).click();
  await editor.getByTestId('groups-done').click();
  await phone.page.getByTestId('session-save').click();
  await expect(phone.page.getByTestId('session-row').filter({ hasText: 'Koko ikäluokka' })).toBeVisible();

  await expect.poll(async () =>
    Number((await sql<{ n: number }>(`select count(*) as n from public.training_sessions where user_id = ${q(a.id)} and theme = 'Koko ikäluokka'`))[0].n),
  { timeout: 90_000 }).toBe(1);
  const [row] = await sql<{ team_id: string | null; expected_count: number; blocks: { type: string; model: string; groups: StoredGroup[] }[] }>(
    `select team_id, expected_count, blocks from public.training_sessions where user_id = ${q(a.id)} and theme = 'Koko ikäluokka'`);
  expect(row.team_id).toBeNull();
  expect(row.expected_count).toBe(30);
  expect(row.blocks[0]).toMatchObject({ type: 'groups', model: 'same' });
  expect(row.blocks[0].groups[0]).toMatchObject({ name: 'Leijonat', coachIds: ['c_anna'] });
  // Everyone (attendance off): all four players in the two groups.
  expect(row.blocks[0].groups.flatMap((g) => g.playerIds).sort()).toEqual(['p1', 'p2', 'p3', 'p4']);

  // The card: the coach's own view.
  await phone.page.getByTestId('session-row').filter({ hasText: 'Koko ikäluokka' }).click();
  await phone.page.getByTestId('card-viewers').getByRole('button', { name: 'Anna Valmentaja' }).click();
  await expect(phone.page.getByTestId('card-coach-view')).toContainText('Leijonat');
  await expect(phone.page.getByTestId('card-attendance-open')).toHaveCount(0);
});

test('T12 model B on the card: the piste coach sees the groups coming; a second device sees the same', async ({ browser }) => {
  const a = await actor('t12-a', TRAINING);
  const part = {
    id: 'gp', type: 'groups', model: 'rotate', phase: 'main', minutes: 20, rotationMinutes: 10,
    drills: [
      { id: 'd1', drillId: null, title: 'Syöttely', minutes: 10, coachIds: ['c_anna'] },
      { id: 'd2', drillId: null, title: 'Laukaus', minutes: 10, coachIds: ['c_ben'] },
    ],
    groups: [
      { id: 'g1', name: 'Leijonat', playerIds: ['p1', 'p2'], coachIds: [] },
      { id: 'g2', name: 'Karhut', playerIds: ['p3', 'p4'], coachIds: [] },
    ],
  };
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    personnel: [{ id: 'c_anna', name: 'Anna Valmentaja' }, { id: 'c_ben', name: 'Ben Valmentaja' }],
    sessions: [{ id: 's1', date: day(1), time: '17:00', theme: 'Pisteet', teamless: true, expected: 20, blocks: [part] }],
  });
  for (const device of ['phone', 'desktop'] as const) {
    const d = await open(browser, a, device);
    await openTraining(d.page);
    await d.page.getByTestId('session-row').filter({ hasText: 'Pisteet' }).click();
    await expect(d.page.getByTestId('card-meta')).toContainText('20');
    await expect(d.page.getByTestId('card-station-coach')).toHaveText(['Anna Valmentaja', 'Ben Valmentaja']);
    await d.page.getByTestId('card-viewers').getByRole('button', { name: 'Ben Valmentaja' }).click();
    await expect(d.page.getByTestId('card-coach-sequence')).toContainText('Karhut');
    await expect(d.page.getByTestId('card-coach-sequence')).toContainText('Leijonat');
  }
});

/** Screenshots of PR 3 (#17 / #9 / #11) go to SHOTS_DIR when it is set. */
const SHOTS = process.env.SHOTS_DIR;
const shot = async (page: Device['page'], name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/treenit-pr3-${name}.png` });
};

test('T13 diagram editor v2 at 360 px: layouts, palette, turn, curved numbered arrows, text, shaded zone; Practice Card draws v2', async ({ browser }) => {
  const a = await actor('t13-a', TRAINING);
  const diagram = {
    v: 2, area: 'half',
    players: [
      { id: 'p1', x: 14, y: 30, side: 'A', label: '1' }, { id: 'p2', x: 54, y: 30, side: 'A', label: '2' },
      { id: 'p3', x: 34, y: 62, side: 'B' }, { id: 'p4', x: 34, y: 10, side: 'B', gk: true },
    ],
    objects: [{ type: 'goal', x: 34, y: 3 }, { type: 'marker', x: 8, y: 80, color: 'red' }, { type: 'mannequin', x: 34, y: 44, rot: 90 }],
    arrows: [{ kind: 'pass', from: [14, 30], to: [54, 30], bend: 0.3, n: 1 }, { kind: 'run', from: [54, 30], to: [44, 14], n: 2 }],
    zones: [{ kind: 'rect', x: 4, y: 52, w: 60, h: 44, shade: 'dark', color: 'blue' }],
    texts: [{ x: 34, y: 92, text: '20 m' }],
  };
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    sessions: [{ id: 's1', date: day(1), time: '17:30', theme: 'Kuvat', blocks: [{
      id: 'b1', type: 'activity', phase: 'main', minutes: 15, drillId: null, title: 'Kolmiopeli',
      description: 'Kolme hyökkääjää, yksi puolustaja.\n\nPallo kiertää kolmiossa; puolustaja yrittää katkaista.',
      coachingPoints: ['Kehon asento auki', 'Syöttö oikealle jalalle'], pointsHeading: 'tactical', diagram,
    }] }],
  });
  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 760 });
  // The Next.js dev badge (dev server only) sits over the bottom-left corner.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);

  // A new drill: the empty board offers ready-made layouts (#11).
  await page.getByTestId('training-drills-row').click();
  await page.getByTestId('drill-new-first').click();
  await page.getByTestId('drill-name').fill('Rondo kuvalla');
  await expect(page.getByTestId('diagram-empty-cta')).toBeVisible();
  await page.getByTestId('diagram-quick-rondo4v1').click();
  await expect(page.getByTestId('diagram-player')).toHaveCount(5);
  const board = page.getByTestId('drill-diagram-surface');
  await board.scrollIntoViewIfNeeded();
  await shot(page, 'editor-rondo');

  // Toolbar hit targets on a 360 px phone.
  for (const b of await page.getByRole('toolbar').getByRole('button').all()) {
    const box = await b.boundingBox();
    expect(box && box.height >= 40 && box.width >= 40).toBeTruthy();
  }

  // The palette sheet: a goal, turned a quarter.
  await page.getByTestId('diagram-done').click();
  await page.getByTestId('diagram-palette-open').click();
  await expect(page.getByTestId('diagram-palette')).toBeVisible();
  await shot(page, 'palette');
  await page.getByTestId('diagram-palette').getByTestId('diagram-tool-goal').click();
  // The board's place on screen, read fresh each time: the page scrolls as panels open and close.
  const at = async (x: number, y: number) => {
    await board.scrollIntoViewIfNeeded();
    const bb = (await board.boundingBox())!;
    return [bb.x + (x / 68) * bb.width, bb.y + (y / 100) * bb.height] as const;
  };
  await page.mouse.click(...(await at(6, 50)));
  await page.getByTestId('diagram-tool-select').click();
  await page.mouse.click(...(await at(6, 50)));
  await page.getByTestId('diagram-rotate').click();
  await expect(page.locator('[data-testid="diagram-object"][data-object="goal"]')).toHaveAttribute('data-rot', '90');
  await page.getByTestId('diagram-done').click();

  // A pass drawn by dragging, bent by its middle handle and numbered.
  await page.getByTestId('diagram-tool-pass').click();
  await page.mouse.move(...(await at(10, 80)));
  await page.mouse.down();
  await page.mouse.move(...(await at(30, 85)), { steps: 4 });
  await page.mouse.move(...(await at(58, 80)), { steps: 4 });
  await page.mouse.up();
  await page.getByTestId('diagram-tool-select').click();
  await page.mouse.click(...(await at(50, 80)));
  const bend = (await page.getByTestId('diagram-handle-bend').boundingBox())!;
  await page.mouse.move(bend.x + bend.width / 2, bend.y + bend.height / 2);
  await page.mouse.down();
  await page.mouse.move(bend.x + bend.width / 2, bend.y + bend.height / 2 + 30, { steps: 4 });
  await page.mouse.up();
  await page.getByTestId('diagram-arrow-number-add').click();
  await expect(page.locator('[data-testid="diagram-arrow"][data-bent="true"]')).toHaveCount(1);
  await page.getByTestId('diagram-done').click();
  // A run, numbered 2.
  await page.getByTestId('diagram-tool-run').click();
  await page.mouse.move(...(await at(62, 88)));
  await page.mouse.down();
  await page.mouse.move(...(await at(62, 62)), { steps: 4 });
  await page.mouse.up();
  await page.getByTestId('diagram-tool-select').click();
  await page.mouse.click(...(await at(62, 75)));
  await page.getByTestId('diagram-arrow-number-add').click();
  await page.getByTestId('diagram-done').click();

  // A text label and a dark shaded zone.
  await page.getByTestId('diagram-palette-open').click();
  await page.getByTestId('diagram-palette').getByTestId('diagram-tool-text').click();
  await page.mouse.click(...(await at(34, 94)));
  await page.getByTestId('diagram-text-input').fill('15 m');
  await page.getByTestId('diagram-done').click();
  await page.getByTestId('diagram-palette-open').click();
  await page.getByTestId('diagram-palette').getByTestId('diagram-tool-zone_rect').click();
  await page.mouse.move(...(await at(4, 62)));
  await page.mouse.down();
  await page.mouse.move(...(await at(30, 75)), { steps: 4 });
  await page.mouse.move(...(await at(64, 90)), { steps: 4 });
  await page.mouse.up();
  await page.getByTestId('diagram-zone-shade-dark').click();
  await page.getByTestId('diagram-done').click();
  await expect(page.locator('[data-testid="diagram-zone"][data-shade="dark"]')).toHaveCount(1);
  // The rondo layout's own pass is numbered too.
  await expect(page.getByTestId('diagram-arrow-number')).toHaveCount(3);
  await expect(page.getByTestId('diagram-text')).toContainText('15 m');
  await board.scrollIntoViewIfNeeded();
  await shot(page, 'editor-full');

  // #9: paragraphs and the goals heading.
  await page.getByTestId('drill-description').fill('Neljä ympärillä, yksi keskellä.\n\nKeskellä oleva vaihtuu, kun hän voittaa pallon.');
  await page.getByTestId('drill-points-heading-technical').click();
  await page.getByTestId('drill-points').fill('Katse ylös\nKehon asento auki');
  await page.getByTestId('drill-save').click();
  await expect(page.getByTestId('drill-editor')).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ points_heading: string | null; v: number | null; texts: number | null }>(
      `select points_heading, (diagram->>'v')::int as v, jsonb_array_length(diagram->'texts') as texts from public.drills where user_id = ${q(a.id)}`))[0] ?? null,
  { timeout: 90_000 }).toEqual({ points_heading: 'technical', v: 2, texts: 1 });

  // A warm-up starter drill with its picture and paragraphs (#11).
  await page.getByTestId('drill-section-starter').click();
  await page.getByTestId('starter-card').filter({ hasText: 'Pallorutiinit pareittain' }).getByRole('button').first().click();
  const starter = page.getByTestId('starter-drill-view');
  await expect(starter).toBeVisible();
  await expect(starter.getByTestId('text-paragraph')).toHaveCount(3);
  await shot(page, 'starter-warmup');

  // The Practice Card draws the v2 picture, the paragraphs and the heading.
  await reloadHome(page);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);
  await page.getByTestId('session-row').filter({ hasText: 'Kuvat' }).click();
  const card = page.getByTestId('practice-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('card-points-heading').first()).toHaveText(/Taktinen sisältö/i);
  await shot(page, 'card');
  await card.getByTestId('card-drill-thumb').first().click();
  const view = page.getByTestId('card-drill-view');
  await expect(view.getByTestId('text-paragraph')).toHaveCount(2);
  await expect(view.getByRole('heading', { name: 'Taktinen sisältö' })).toBeVisible();
  await expect(view.locator('[data-testid="diagram-arrow"][data-bent="true"]')).toHaveCount(1);
  await expect(view.getByTestId('diagram-text')).toContainText('20 m');
  await shot(page, 'card-drill-v2');
});
