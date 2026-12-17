/**
 * Training planner scenarios on STAGING (docs/03-active-plans/training-planner-plan.md
 * section 12). Same harness as the club scenarios (club.scenario.ts): one browser
 * context per device, throwaway accounts, removed after the run.
 *
 * Actors: A coach with the training flag (A2 = A's second device), N a coach
 * without the flag, O another user. Since the release (2026-12-09, TRAINING_FOR_EVERYONE)
 * the flag no longer decides who sees Treenit; it is kept for a rollback.
 */
import { test, expect, type Download } from '@playwright/test';
import { rest, rpc, sql, q } from './support/staging';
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

/**
 * Home -> Treenit. The panel opens on the calendar (iteration 4, #25); most
 * scenarios read the session list, so it switches to "Lista" unless asked not to.
 */
async function openTraining(page: Device['page'], { list = true }: { list?: boolean } = {}) {
  await page.getByTestId('home-tab-training').click();
  // Tapahtumat | Harjoitteet (phase 1 S): the sessions part, whatever this device chose last.
  await page.getByTestId('training-segment-sessions').click();
  await expect(page.getByTestId('home-training-panel')).toBeVisible();
  if (list) await page.getByTestId('sessions-mode-list').click();
}

test('T1 released: the Treenit tab for every coach, flag or not (iPhone SE labels readable)', async ({ browser }) => {
  const a = await actor('t1-a', TRAINING);
  const n = await actor('t1-n', []);
  const da = await open(browser, a, 'iphoneSE');
  const tabs = da.page.getByRole('tab');
  await expect(tabs).toHaveCount(5);
  // "Uusi" until Treenit is first opened on this device.
  await expect(da.page.getByTestId('home-tab-training')).toContainText('Treenit');
  await expect(da.page.getByTestId('home-tab-training-badge')).toHaveText('Uusi');
  for (const tab of await tabs.all()) {
    const box = await tab.boundingBox();
    expect(box && box.width > 40).toBe(true);
    expect((await tab.innerText()).trim().length).toBeGreaterThan(0);
  }
  // N has no flag and no grant: Treenit all the same (the code switch).
  const dn = await open(browser, n, 'phone');
  await expect(dn.page.getByRole('tab')).toHaveCount(5);
  // No practice and no slot yet: no training row on Pelit (U5).
  await expect(dn.page.getByTestId('training-week-strip')).toHaveCount(0);
  await openTraining(dn.page, { list: false });
  await expect(dn.page.getByTestId('training-intro')).toBeVisible();
  await expect(dn.page.getByTestId('home-tab-training-badge')).toHaveCount(0);
  await reloadHome(dn.page);
  await expect(dn.page.getByTestId('home-tab-training')).toBeVisible({ timeout: 30_000 });
  await expect(dn.page.getByTestId('home-tab-training-badge')).toHaveCount(0);
});

test('T2 a session built offline reaches the second device; a deletion stays deleted', async ({ browser }) => {
  const a = await actor('t2-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER, sessions: [{ id: 'gone', date: day(4), theme: 'Poistuva' }] });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await expect(phone.page.getByTestId('session-row').filter({ hasText: 'Poistuva' })).toBeVisible();

  await phone.context.setOffline(true);
  await phone.page.getByTestId('training-new-session').click();
  await phone.page.getByTestId('training-new-blank').click();
  // r5: date and time in the sheet behind the summary card's pencil; a new theme from "+ teema".
  await phone.page.getByTestId('session-settings-open').click();
  await phone.page.getByTestId('session-date').fill(day(2));
  await phone.page.getByTestId('session-settings-done').click();
  await phone.page.getByTestId('session-theme-new').click();
  await phone.page.getByTestId('session-theme').fill('Offline-harjoitus');
  await phone.page.getByTestId('session-save').click();
  // No drills yet: the editor asks first (design review E7).
  await phone.page.getByRole('button', { name: 'Tallenna silti', exact: true }).click();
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

/**
 * Iteration 2 #20: Ryhmissä is hidden (TRAINING_GROUPS_ENABLED off). An old
 * stations block still reads as a groups part: the card shows its harjoitteet
 * and its groups (no model, no regroup); editing one harjoite saves the part
 * back in the new shape with its groups and players kept.
 */
test('T5 an old stations part: shown with its groups, no groups UI; an edit keeps the groups (converted)', async ({ browser }) => {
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
  // The old stations block reads as a groups part: its harjoitteet and its groups.
  await expect(phone.page.getByTestId('card-part-drills')).toContainText('Syöttely');
  await expect(phone.page.getByTestId('card-part-drills')).toContainText('Laukaus');
  await expect(phone.page.getByTestId('card-groups')).toBeVisible();
  await expect(phone.page.getByTestId('card-model')).toHaveCount(0);
  await expect(phone.page.getByTestId('card-regroup')).toHaveCount(0);
  await expect(phone.page.getByTestId('card-rotation')).toHaveCount(0);
  // Edit one harjoite of the part and save.
  await phone.page.getByTestId('card-edit').click();
  await expect(phone.page.getByTestId('groups-part-legacy')).toBeVisible();
  await expect(phone.page.getByTestId('group-model-same')).toHaveCount(0);
  await phone.page.getByTestId('station-title').first().fill('Syöttely 2');
  await phone.page.getByTestId('session-save').click();
  // Saved back in the new shape (iteration 1): a groups part with group objects, the players kept.
  await expect.poll(async () => (await sessionRow(a.id, 's1')).blocks[0].type, { timeout: 90_000 }).toBe('groups');
  const block = (await sessionRow(a.id, 's1')).blocks[0];
  expect(block.model).toBe('rotate');
  expect(block.groups!.map((g) => g.playerIds)).toEqual([['p1', 'p2'], ['p3', 'p4']]);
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

test('T7 starter drills: 45, filter by age, read-only, copy becomes an own drill (offline too)', async ({ browser }) => {
  const a = await actor('t7-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await phone.context.setOffline(true); // shipped with the app
  await phone.page.getByTestId('training-segment-drills').click();
  await phone.page.getByTestId('drill-browse-starters').click();
  const cards = phone.page.getByTestId('starter-card');
  await expect(cards).toHaveCount(45);
  // #31: the quick age ranges (the starters' ages meet them by overlap).
  await phone.page.getByTestId('starter-age-13-15').click();
  const filtered = await cards.count();
  expect(filtered).toBeGreaterThan(0);
  expect(filtered).toBeLessThan(45);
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
 * strip is ONE slim training row (no game tile). Since 2026-12-07 the training part is
 * always that row and the two-tile strip is gone (T17 covers Home with no upcoming game).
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
 * Iteration 1 PR 2 #2 (whole age group, no team) with iteration 2 #18 - #20:
 * the add row is "Ehdota harjoitteet teemasta" (first) and "Lisää harjoite";
 * no Ryhmissä, no warm-up button, no expected count; the first harjoite opens
 * the picker on the warm-up shelf. Needs migration 079 on staging.
 */
test('T11 whole age group: no team; the add row is the theme suggestion and "Lisää harjoite" (warm-up shelf first)', async ({ browser }) => {
  const a = await actor('t11-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER });
  const phone = await open(browser, a, 'phone');
  await openTraining(phone.page);
  await phone.page.getByTestId('training-new-session').click();
  await phone.page.getByTestId('training-new-blank').click();
  await expect(phone.page.getByTestId('session-team')).toHaveCount(0);
  await phone.page.getByTestId('session-settings-open').click();
  await phone.page.getByTestId('session-date').fill(day(1));
  await phone.page.getByTestId('session-settings-done').click();
  await phone.page.getByTestId('session-theme-new').click();
  await phone.page.getByTestId('session-theme').fill('Koko ikäluokka');
  for (const id of ['session-expected', 'add-groups', 'add-warmup']) await expect(phone.page.getByTestId(id)).toHaveCount(0);
  await expect(phone.page.getByTestId('session-no-blocks')).toHaveText('Aloita teemasta tai lisää harjoitteet yksi kerrallaan.');
  await expect(phone.page.getByTestId('session-suggest')).toBeVisible();
  await expect(phone.page.getByTestId('add-drill')).toHaveText('Harjoite');
  await phone.page.getByTestId('add-drill').click();
  const picker = phone.page.getByTestId('drill-picker');
  await expect(picker.getByTestId('drill-picker-shelf-warmup')).toHaveAttribute('aria-pressed', 'true');
  await picker.getByTestId('drill-picker-starter').first().click();
  await phone.page.getByTestId('session-save').click();
  await expect(phone.page.getByTestId('session-row').filter({ hasText: 'Koko ikäluokka' })).toBeVisible();

  await expect.poll(async () =>
    Number((await sql<{ n: number }>(`select count(*) as n from public.training_sessions where user_id = ${q(a.id)} and theme = 'Koko ikäluokka'`))[0].n),
  { timeout: 90_000 }).toBe(1);
  const [row] = await sql<{ team_id: string | null; expected_count: number | null; blocks: { type: string; phase: string; drillId: string }[] }>(
    `select team_id, expected_count, blocks from public.training_sessions where user_id = ${q(a.id)} and theme = 'Koko ikäluokka'`);
  expect(row.team_id).toBeNull();
  expect(row.expected_count).toBeNull();
  expect(row.blocks).toHaveLength(1);
  expect(row.blocks[0]).toMatchObject({ type: 'activity', phase: 'warmup' });
  expect(row.blocks[0].drillId).toMatch(/^starter_/);
});

test('T12 an old model B part on two devices: its harjoitteet and groups, no coach views (Ryhmissä hidden)', async ({ browser }) => {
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
    // The expected count only sized the groups: not shown (#20).
    await expect(d.page.getByTestId('card-meta')).not.toContainText('≈20');
    await expect(d.page.getByTestId('card-part-drills')).toContainText('Syöttely');
    await expect(d.page.getByTestId('card-part-drills')).toContainText('Laukaus');
    await expect(d.page.getByTestId('card-groups')).toContainText('Leijonat');
    await expect(d.page.getByTestId('card-groups')).toContainText('Karhut');
    for (const id of ['card-station-coach', 'card-viewers', 'card-coach-view', 'card-rotation']) await expect(d.page.getByTestId(id)).toHaveCount(0);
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
      coachingPoints: ['Kehon asento auki', 'Syöttö oikealle jalalle'], tacticalPoints: ['Kolmio auki'], diagram,
    }] }],
  });
  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 760 });
  // The Next.js dev badge (dev server only) sits over the bottom-left corner.
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);

  // A new drill: the empty board offers ready-made layouts (#11).
  await page.getByTestId('training-segment-drills').click();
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
  await page.getByTestId('diagram-turn90').click();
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

  // #9: paragraphs; O10: Painopisteet and a Tekninen sisältö list of its own.
  await page.getByTestId('drill-description').fill('Neljä ympärillä, yksi keskellä.\n\nKeskellä oleva vaihtuu, kun hän voittaa pallon.');
  await page.getByTestId('drill-points').fill('Katse ylös\nKehon asento auki');
  await page.getByTestId('drill-technical-add').click();
  await page.getByTestId('drill-technical-points').fill('Sisäsyrjä');
  await page.getByTestId('drill-save').click();
  await expect(page.getByTestId('drill-editor')).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ technical_points: string[] | null; v: number | null; texts: number | null }>(
      `select technical_points, (diagram->>'v')::int as v, jsonb_array_length(diagram->'texts') as texts from public.drills where user_id = ${q(a.id)}`))[0] ?? null,
  { timeout: 90_000 }).toEqual({ technical_points: ['Sisäsyrjä'], v: 2, texts: 1 });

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
  await expect(card.getByTestId('card-points-heading').first()).toHaveText(/Painopisteet/i);
  await shot(page, 'card');
  await card.getByTestId('card-drill-thumb').first().click();
  const view = page.getByTestId('card-drill-view');
  await expect(view.getByTestId('text-paragraph')).toHaveCount(2);
  await expect(view.getByRole('heading', { name: 'Painopisteet' })).toBeVisible();
  await expect(view.getByRole('heading', { name: 'Taktinen sisältö' })).toBeVisible();
  await expect(view.locator('[data-testid="diagram-arrow"][data-bent="true"]')).toHaveCount(1);
  await expect(view.getByTestId('diagram-text')).toContainText('20 m');
  await shot(page, 'card-drill-v2');
});

/** Screenshots and the shared files of PR 4 (#14 / #15 / #8) go to SHOTS_DIR when it is set. */
const shot4 = async (page: Device['page'], name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/treenit-pr4-${name}.png` });
};

test('T14 library + sharing at 360 px: the picker by category and theme, a practice from a theme, the PDF and the phone images', async ({ browser }) => {
  const a = await actor('t14-a', TRAINING);
  const diagram = {
    v: 2, area: 'grid',
    players: [
      { id: 'p1', x: 14, y: 20, side: 'A', label: '1' }, { id: 'p2', x: 54, y: 20, side: 'A', label: '2' },
      { id: 'p3', x: 14, y: 80, side: 'A' }, { id: 'p4', x: 54, y: 80, side: 'A' }, { id: 'p5', x: 34, y: 50, side: 'B' },
    ],
    objects: [{ type: 'cone', x: 8, y: 12 }, { type: 'cone', x: 60, y: 12 }, { type: 'cone', x: 8, y: 88 }, { type: 'cone', x: 60, y: 88 }, { type: 'goal_small', x: 34, y: 96 }],
    arrows: [{ kind: 'pass', from: [14, 20], to: [54, 20], n: 1 }, { kind: 'run', from: [54, 20], to: [54, 70], bend: 0.3, n: 2 }, { kind: 'drib', from: [14, 80], to: [40, 70] }],
    zones: [{ kind: 'rect', x: 4, y: 6, w: 60, h: 88, shade: 'light', color: 'green' }],
    texts: [{ x: 34, y: 4, text: '15 m' }],
  };
  const players = [...ROSTER, { id: 'p5', name: 'Eetu Eskola', no: '5' }, { id: 'p6', name: 'Fanni Forss', no: '6' }];
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players,
    personnel: [{ id: 'c1', name: 'Matti' }, { id: 'c2', name: 'Liisa' }],
    sessions: [
      { id: 'past', date: day(-7), time: '17:00', theme: 'Syöttäminen', blocks: [{ id: 'x1', type: 'activity', phase: 'main', minutes: 15, drillId: 'd_pass', title: 'Syöttöneliö' }] },
      { id: 'share', date: day(1), time: '17:00', theme: 'Syöttäminen', expected: 12, blocks: [
        { id: 'w', type: 'activity', phase: 'warmup', minutes: 15, drillId: null, title: 'Lämmittely', description: 'Kaksi kierrosta hölkkää.\n\nPallo kaikille: kuljetusrutiinit alueella.' },
        { id: 'g', type: 'groups', model: 'rotate', phase: 'main', minutes: 20, rotationMinutes: 10,
          drills: [
            { id: 'g1', drillId: 'd_pass', title: 'Syöttöneliö', minutes: 10, coachIds: ['c1'], diagram, coachingPoints: ['Katse ylös', 'Syöttö vauhtiin'], technicalPoints: ['Sisäsyrjä'],
              description: 'Neljä kartiota, pelaajat kulmissa.\n\nSyötä ja seuraa syöttöäsi.', levelVariants: [{ levelId: 'lv1', text: 'Kilpa: kaksi kosketusta' }] },
            { id: 'g2', drillId: null, title: 'Laukaukset pikkumaaleihin', minutes: 10, coachIds: ['c2'] },
          ],
          groups: [
            { id: 'gA', name: 'Leijonat', playerIds: ['p1', 'p2', 'p3'], coachIds: [], levelId: 'lv1' },
            { id: 'gB', name: 'Karhut', playerIds: ['p4', 'p5', 'p6'], coachIds: [] },
          ] },
        { id: 'f', type: 'activity', phase: 'main', minutes: 20, drillId: null, title: 'Loppupeli 4v4', coachingPoints: ['Pelaa eteenpäin'] },
      ] },
    ],
  });
  const own = (id: string, name: string, category: string, tags: string[], min: number, max: number, extra: Record<string, unknown> = {}) => ({
    // PostgREST's bulk insert needs the same keys in every row.
    user_id: a.id, id, name, category, duration_minutes: 15, focus_tags: tags, player_count_min: min, player_count_max: max,
    diagram: null, description: null, coaching_points: [], ...extra,
  });
  const drills = await rest('POST', 'drills', a.jwt, [
    own('d_pass', 'Syöttöneliö', 'technical', ['passing'], 4, 12, { diagram, description: 'Neljä kartiota, pelaajat kulmissa.', coaching_points: ['Katse ylös'] }),
    own('d_fin', 'Laukaukset pikkumaaleihin', 'finishing', ['shooting'], 4, 10),
    own('d_game', 'Loppupeli 4v4', 'game', ['small_sided'], 8, 12),
    own('d_new', 'Uusi syöttökuvio', 'technical', ['passing'], 6, 14),
  ]);
  expect(drills.status).toBeLessThan(300);
  // A level (#13): never on the shared output.
  await trainingSettings(a.id, { levels: [{ id: 'lv1', name: 'Kilpa' }], playerLevels: { p1: 'lv1' } });

  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 760 });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);

  // --- #14 "Lisää harjoite": theme matches first (last time with this theme on top), categories, filters.
  await page.getByTestId('session-row').filter({ hasText: 'Syöttäminen' }).first().click();
  await page.getByTestId('card-edit').click();
  await page.getByTestId('add-drill').click();
  const picker = page.getByTestId('drill-picker');
  await expect(picker).toBeVisible();
  const themed = picker.getByTestId('drill-picker-section-theme');
  await expect(themed).toBeVisible();
  await expect(themed.getByRole('heading')).toHaveText(/Teemaan sopivat: Syöttäminen/i);
  await expect(themed.getByTestId('drill-picker-item').first()).toContainText('Syöttöneliö');
  await expect(themed.getByTestId('drill-picker-note').first()).toHaveText('Viime kerralla tällä teemalla');
  await expect(picker.getByTestId('drill-picker-shelf-warmup')).toHaveText('Lämmittely ja pallorutiinit');
  await shot4(page, 'picker');
  await picker.getByTestId('drill-picker-shelf-finishing').click();
  await expect(picker.getByTestId('drill-picker-item')).toHaveCount(1);
  await expect(picker.getByTestId('drill-picker-item')).toContainText('Laukaukset pikkumaaleihin');
  await picker.getByTestId('drill-picker-shelf-all').click();
  await picker.getByTestId('drill-picker-search').fill('laukominen');
  await expect(picker.getByTestId('drill-picker-item').first()).toContainText('Laukaukset pikkumaaleihin');
  await shot4(page, 'picker-filtered');
  // The hit targets of the chips on a 360 px phone.
  for (const b of await picker.getByTestId('drill-picker-shelves').getByRole('button').all()) {
    const box = await b.boundingBox();
    expect(box && box.height >= 40).toBeTruthy();
  }
  // The house modals show no X on a touch phone (owner 2026-07-17): Escape / back closes them.
  await page.keyboard.press('Escape');
  await expect(picker).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('session-editor')).toBeHidden();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('practice-card')).toBeHidden();

  // --- #8 "Jaa": the PDF and the phone images, made on the device and saved.
  await page.getByTestId('session-row').filter({ hasText: 'Syöttäminen' }).first().click();
  const card = page.getByTestId('practice-card');
  await expect(card).toBeVisible();
  await card.getByTestId('card-share').click();
  const share = page.getByTestId('practice-share');
  await expect(share).toBeVisible();
  await shot4(page, 'share-sheet');
  // Polish #6: one tap makes the PDF and saves it.
  const [pdf] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), share.getByTestId('share-make-pdf').click()]);
  await expect(share.getByTestId('share-ready')).toContainText('PDF tallennettu', { timeout: 60_000 });
  // The file name: the date, the time and the theme, no word for the session (owner 2026-12-10, W).
  expect(pdf.suggestedFilename()).toMatch(/^\d{4}-\d{2}-\d{2}(-\d{4})?-syottaminen\.pdf$/);
  const pdfPath = SHOTS ? `${SHOTS}/treenit-pr4-practice.pdf` : await pdf.path();
  if (SHOTS) await pdf.saveAs(pdfPath);
  const { readFileSync } = await import('fs');
  const bytes = readFileSync(pdfPath);
  expect(bytes.subarray(0, 8).toString('latin1')).toBe('%PDF-1.4');
  expect(bytes.toString('latin1')).toMatch(/\/Type \/Pages \/Count [1-9]/);

  await share.getByTestId('share-back').click();
  const downloads: Download[] = [];
  page.on('download', (d) => downloads.push(d));
  await share.getByTestId('share-make-images').click();
  await expect(share.getByTestId('share-ready')).toContainText(/Kuva/, { timeout: 60_000 });
  await expect.poll(() => downloads.length, { timeout: 30_000 }).toBeGreaterThan(0);
  for (const d of downloads) {
    expect(d.suggestedFilename()).toMatch(/^\d{2}-[a-z0-9-]+\.png$/);
    if (SHOTS) await d.saveAs(`${SHOTS}/treenit-pr4-phone-${d.suggestedFilename().replace(/^.*?(\d+)?\.png$/, (_m, n) => n ?? '1')}.png`);
  }
  await share.getByTestId('practice-share-close').click();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('practice-card')).toBeHidden();

  // --- #15 / #28 "Uusi harjoitustapahtuma teemasta": the theme's tick list (no roles), 4 ticked with the length split, saved.
  await page.getByTestId('training-new-session').click();
  await page.getByTestId('training-new-from-theme').click();
  const sheet = page.getByTestId('theme-practice');
  await sheet.getByTestId('theme-practice-chip').filter({ hasText: /^Syöttäminen$/ }).click();
  await expect(sheet.getByTestId('theme-practice-matching')).toBeVisible();
  await expect(sheet.locator('[data-slot]')).toHaveCount(0);
  await expect(sheet.getByTestId('theme-practice-swap')).toHaveCount(0);
  await sheet.getByTestId('theme-practice-count-4').click();
  await expect(sheet.getByTestId('theme-practice-total')).toHaveText('4 harjoitetta · 75 / 75 min');
  await shot4(page, 'theme-suggest');
  await sheet.getByTestId('theme-practice-apply').click();
  await expect(page.getByTestId('session-editor')).toBeVisible();
  await expect(page.getByTestId('session-total-minutes')).toHaveText('75 / 75 min');
  await page.getByTestId('session-save').click();
  await expect(page.getByTestId('session-editor')).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ n: number; total: number }>(
      `select jsonb_array_length(blocks) as n, (select sum((b->>'minutes')::int) from jsonb_array_elements(blocks) b) as total
         from public.training_sessions where user_id = ${q(a.id)} and id not in ('past', 'share')`))[0] ?? null,
  { timeout: 90_000 }).toEqual({ n: 4, total: 75 });
});

/** Screenshots of iteration 2 (#18 - #21) go to SHOTS_DIR when it is set. */
const shotR2 = async (page: Device['page'], name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/treenit-r2-${name}.png` });
};

/**
 * Iteration 2 (plan section 13.7): the add row at 360 px (#18 / #19 / #20); the
 * diagram editor on the full screen in portrait and landscape, the phone's
 * back closing only the full screen and keeping the drawing (#21); the picture
 * large on the Practice Card; an old session with a groups part still shown.
 */
test('T15 iteration 2 at 360 px: add row, full screen diagram editor (portrait / landscape / back), full screen picture, old groups part', async ({ browser }) => {
  const a = await actor('t15-a', TRAINING);
  const diagram = {
    v: 2, area: 'half',
    players: [
      { id: 'p1', x: 14, y: 30, side: 'A', label: '1' }, { id: 'p2', x: 54, y: 30, side: 'A', label: '2' },
      { id: 'p3', x: 34, y: 62, side: 'B' }, { id: 'p4', x: 34, y: 10, side: 'B', gk: true },
    ],
    objects: [{ type: 'goal', x: 34, y: 3 }, { type: 'marker', x: 8, y: 80, color: 'red' }],
    arrows: [{ kind: 'pass', from: [14, 30], to: [54, 30], bend: 0.3, n: 1 }, { kind: 'run', from: [54, 30], to: [44, 14], n: 2 }],
    zones: [{ kind: 'rect', x: 4, y: 52, w: 60, h: 44, shade: 'light' }],
    texts: [{ x: 34, y: 92, text: '20 m' }],
  };
  // The owner's case: an old session whose stations became a groups part (with named groups).
  const oldPart = {
    id: 'gp', type: 'groups', model: 'rotate', phase: 'main', minutes: 20, rotationMinutes: 10,
    drills: [
      { id: 'd1', drillId: null, title: 'Syöttely', minutes: 10, coachIds: ['c_anna'], diagram },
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
    sessions: [{ id: 's1', date: day(1), time: '17:00', theme: 'Vanhat pisteet', teamless: true, expected: 20, blocks: [
      { id: 'b1', type: 'activity', phase: 'main', minutes: 15, drillId: null, title: 'Kolmiopeli', description: 'Kolme hyökkääjää, yksi puolustaja.', diagram },
      oldPart,
    ] }],
  });
  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);

  // --- #18 / #19 / #20: the add row of a new practice.
  await page.getByTestId('training-new-session').click();
  await page.getByTestId('training-new-blank').click();
  await page.getByTestId('session-theme-new').click();
  await page.getByTestId('session-theme').fill('Syöttäminen');
  await page.getByTestId('session-suggest').scrollIntoViewIfNeeded();
  // r5: "+ Harjoite" and "Tauko" in the list; the theme list under it.
  await expect(page.getByTestId('add-drill')).toHaveText('Harjoite');
  await expect(page.getByTestId('add-break')).toHaveText('Tauko');
  await expect(page.getByTestId('session-suggest')).toBeVisible();
  await shotR2(page, 'add-row');

  // --- #21: a new harjoite, its picture on the full screen.
  await page.getByTestId('add-drill').click();
  await page.getByTestId('drill-picker-new').click();
  await page.getByTestId('drill-name').fill('Koko näytön testi');
  await page.getByTestId('diagram-quick-rondo4v1').click();
  await expect(page.getByTestId('diagram-player')).toHaveCount(5);
  await page.getByTestId('diagram-done').click();
  await page.getByTestId('diagram-fullscreen-open').click();
  const full = page.getByTestId('diagram-fullscreen');
  await expect(full).toBeVisible();
  await expect(full).toHaveAttribute('data-orientation', 'portrait');
  // The pitch across the width; the tools below it; every tool a usable target.
  const portraitBoard = (await full.getByTestId('drill-diagram-surface').boundingBox())!;
  expect(portraitBoard.width).toBeGreaterThan(320);
  for (const b of await full.getByRole('toolbar').getByRole('button').all()) {
    const box = (await b.boundingBox())!;
    expect(box.height >= 40 && box.width >= 40).toBeTruthy();
    expect(box.y).toBeGreaterThan(portraitBoard.y + portraitBoard.height - 1);
  }
  // A player placed on the full screen.
  await full.getByTestId('diagram-tool-playerB').click();
  await page.mouse.click(portraitBoard.x + portraitBoard.width / 2, portraitBoard.y + portraitBoard.height * 0.8);
  await expect(page.getByTestId('diagram-player')).toHaveCount(6);
  await shotR2(page, 'fullscreen-portrait');

  // Turn the phone: the pitch over the height, the tools at the side; the drawing stays.
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(full).toHaveAttribute('data-orientation', 'landscape');
  await expect(page.getByTestId('diagram-player')).toHaveCount(6);
  const landscapeBoard = (await full.getByTestId('drill-diagram-surface').boundingBox())!;
  // Iteration 3 (#22): the pitch bar sits on top of the pitch; the board takes the rest of the height.
  expect(landscapeBoard.height).toBeGreaterThan(280);
  const tools = (await full.getByTestId('diagram-fullscreen-tools').boundingBox())!;
  expect(tools.x).toBeGreaterThanOrEqual(landscapeBoard.x + landscapeBoard.width - 1);
  await shotR2(page, 'fullscreen-landscape');

  // The phone's back closes the full screen only: the drill editor stays, the drawing too.
  await page.setViewportSize({ width: 360, height: 740 });
  await page.goBack();
  await expect(full).toBeHidden();
  await expect(page.getByTestId('drill-editor')).toBeVisible();
  await expect(page.getByTestId('diagram-player')).toHaveCount(6);
  await page.getByTestId('drill-save').click();
  await expect(page.getByTestId('drill-editor')).toBeHidden();
  await expect(page.getByTestId('session-editor')).toBeVisible();
  await page.keyboard.press('Escape');
  // Leaving the unsaved practice asks first.
  await page.getByRole('button', { name: 'Hylkää', exact: true }).click();
  await expect(page.getByTestId('session-editor')).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ n: number }>(`select jsonb_array_length(diagram->'players') as n from public.drills where user_id = ${q(a.id)} and name = 'Koko näytön testi'`))[0]?.n ?? null,
  { timeout: 90_000 }).toBe(6);

  // --- The old session: its groups part shown (no groups UI); the picture large, read-only.
  await reloadHome(page);
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);
  await page.getByTestId('session-row').filter({ hasText: 'Vanhat pisteet' }).click();
  const card = page.getByTestId('practice-card');
  await expect(card).toBeVisible();
  await expect(card.getByTestId('card-groups')).toContainText('Leijonat');
  await expect(card.getByTestId('card-part-drills')).toContainText('Laukaus');
  for (const id of ['card-viewers', 'card-rotation', 'card-station-coach', 'card-model']) await expect(card.getByTestId(id)).toHaveCount(0);
  await card.getByTestId('card-groups').scrollIntoViewIfNeeded();
  await shotR2(page, 'card-old-groups');
  await card.getByTestId('card-drill-thumb').first().click();
  await page.getByTestId('card-drill-diagram').click();
  const viewer = page.getByTestId('diagram-fullscreen-view');
  await expect(viewer).toHaveAttribute('data-orientation', 'portrait');
  await expect(viewer.getByTestId('diagram-text')).toContainText('20 m');
  await shotR2(page, 'viewer-portrait');
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(viewer).toHaveAttribute('data-orientation', 'landscape');
  await shotR2(page, 'viewer-landscape');
  await page.goBack();
  await expect(viewer).toBeHidden();
  await expect(page.getByTestId('card-drill-view')).toBeVisible();
});

/** Screenshots of iteration 3 (#22 / #23) go to SHOTS_DIR when it is set. */
const shotR3 = async (page: Device['page'], name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/treenit-r3-${name}.png` });
};

/** The centre of an element on the screen. */
const centre = async (loc: ReturnType<Device['page']['getByTestId']>) => {
  const b = (await loc.boundingBox())!;
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/**
 * Iteration 3 (plan section 13.8): one slim bar on the pitch (#22) - the area
 * chip and its menu, the "..." menu, full screen; the tip on the pitch that
 * fades - and the full screen board as large as the screen allows, its display
 * turned where that is bigger (#23): taps and drags land under the finger on a
 * turned board, and the stored drawing never changes with the phone.
 */
test('T16 iteration 3 at 360 px: the pitch bar and its menus; the full screen board fills the screen (turned where bigger)', async ({ browser }) => {
  const a = await actor('t16-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER });
  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);

  await page.getByTestId('training-segment-drills').click();
  await page.getByTestId('drill-new-first').click();
  await page.getByTestId('drill-name').fill('Palkin testi');
  await page.getByTestId('diagram-quick-rondo4v1').click();
  await expect(page.getByTestId('diagram-player')).toHaveCount(5);
  await page.getByTestId('diagram-done').click();

  // --- #22: one bar directly on the pitch: [area] ... [...] [full screen]; no rows for the rest.
  const bar = page.getByTestId('diagram-bar');
  const pitch = page.getByTestId('drill-diagram-box');
  await pitch.scrollIntoViewIfNeeded();
  const barBox = (await bar.boundingBox())!;
  const pitchBox = (await pitch.boundingBox())!;
  expect(Math.abs(barBox.y + barBox.height - pitchBox.y)).toBeLessThan(2);
  await expect(bar.getByRole('button')).toHaveCount(3);
  for (const id of ['diagram-snap', 'diagram-multi', 'diagram-clear']) await expect(page.getByTestId(id)).toHaveCount(0);
  // The tip fades by itself; screen readers keep the words.
  await expect(page.getByTestId('diagram-tip')).toHaveAttribute('data-visible', 'false', { timeout: 5_000 });
  await expect(page.getByTestId('drill-diagram-hint')).not.toBeEmpty();
  await shotR3(page, 'editor-bar');

  // The area menu: pictograms, the current one checked; Escape closes only it.
  await page.getByTestId('diagram-area-open').click();
  const areaMenu = page.getByTestId('diagram-area-menu');
  await expect(areaMenu.getByRole('menuitemradio')).toHaveCount(3);
  await expect(page.getByTestId('diagram-area-half')).toHaveAttribute('aria-checked', 'true');
  await expect(page.getByTestId('diagram-area-half')).toBeFocused();
  await shotR3(page, 'area-menu');
  await page.keyboard.press('Escape');
  await expect(areaMenu).toBeHidden();
  await expect(page.getByTestId('drill-editor')).toBeVisible();

  // The "..." menu: snapping on, then clear and undo.
  await page.getByTestId('diagram-actions-open').click();
  await shotR3(page, 'actions-menu');
  await page.getByTestId('diagram-snap').click();
  await expect(page.getByTestId('diagram-grid')).toBeVisible();
  await page.getByTestId('diagram-actions-open').click();
  await page.getByTestId('diagram-snap').click();
  await page.getByTestId('diagram-actions-open').click();
  await page.getByTestId('diagram-clear').click();
  await expect(page.getByTestId('diagram-player')).toHaveCount(0);
  await page.getByTestId('diagram-undo').click();
  await expect(page.getByTestId('diagram-player')).toHaveCount(5);

  // --- #23: full screen portrait, half pitch: turned, about two thirds of the height.
  await page.getByTestId('diagram-fullscreen-open').click();
  const full = page.getByTestId('diagram-fullscreen');
  await expect(full).toHaveAttribute('data-orientation', 'portrait');
  const box = full.getByTestId('drill-diagram-box');
  await expect(box).toHaveAttribute('data-turned', 'true');
  const halfBox = (await box.boundingBox())!;
  expect(halfBox.height).toBeGreaterThan(740 * 0.55);
  expect(halfBox.width).toBeGreaterThan(330);
  const toolsBox = (await full.getByTestId('diagram-fullscreen-tools').boundingBox())!;
  expect(toolsBox.y).toBeGreaterThanOrEqual(halfBox.y + halfBox.height - 1);
  await expect(full.getByTestId('diagram-bar').getByRole('button')).toHaveCount(4);
  // The area's name is whole in the chip (no ellipsis) on a 360 px phone.
  const chip = full.getByTestId('diagram-area-open');
  expect(await chip.locator('span.truncate').evaluate((el) => el.scrollWidth <= el.clientWidth)).toBe(true);
  // A tap lands under the finger on the turned board.
  await full.getByTestId('diagram-tool-playerB').click();
  const tapAt = { x: halfBox.x + halfBox.width * 0.3, y: halfBox.y + halfBox.height * 0.7 };
  await page.mouse.click(tapAt.x, tapAt.y);
  await expect(page.getByTestId('diagram-player')).toHaveCount(6);
  const placed = await centre(page.getByTestId('diagram-player').last());
  expect(Math.abs(placed.x - tapAt.x)).toBeLessThan(3);
  expect(Math.abs(placed.y - tapAt.y)).toBeLessThan(3);
  // A drag carries it under the finger too.
  await page.mouse.move(placed.x, placed.y);
  await page.mouse.down();
  await page.mouse.move(placed.x + 40, placed.y - 30, { steps: 6 });
  await page.mouse.move(placed.x + 80, placed.y - 60, { steps: 6 });
  await page.mouse.up();
  // (The selection panel takes room from the board once the finger lifts; "Done" gives it back.)
  await page.getByTestId('diagram-done').click();
  await expect(page.getByTestId('diagram-selection')).toHaveCount(0);
  const dragged = await centre(page.getByTestId('diagram-player').last());
  expect(Math.abs(dragged.x - (placed.x + 80))).toBeLessThan(3);
  expect(Math.abs(dragged.y - (placed.y - 60))).toBeLessThan(3);
  await shotR3(page, 'fullscreen-portrait-half');

  // The area changes on the full screen (owner asked): a full pitch stands upright and fills the width.
  await full.getByTestId('diagram-area-open').click();
  await shotR3(page, 'fullscreen-area-menu');
  await full.getByTestId('diagram-area-full').click();
  await expect(box).not.toHaveAttribute('data-turned', 'true');
  const fullBox = (await box.boundingBox())!;
  expect(fullBox.width).toBeGreaterThan(330);
  expect(fullBox.height).toBeGreaterThan(740 * 0.6);
  await shotR3(page, 'fullscreen-portrait-full');

  // Landscape: the full pitch turns to fill the height; turning the phone never changes the drawing.
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(full).toHaveAttribute('data-orientation', 'landscape');
  await expect(box).toHaveAttribute('data-turned', 'true');
  const landBox = (await box.boundingBox())!;
  expect(landBox.height).toBeGreaterThan(280);
  expect(landBox.width).toBeGreaterThan(landBox.height * 1.4);
  const side = (await full.getByTestId('diagram-fullscreen-side').boundingBox())!;
  expect(side.x).toBeGreaterThanOrEqual(landBox.x + landBox.width - 1);
  await expect(page.getByTestId('diagram-player')).toHaveCount(6);
  await full.getByTestId('diagram-tool-playerA').click();
  const tap2 = { x: landBox.x + landBox.width * 0.75, y: landBox.y + landBox.height * 0.4 };
  await page.mouse.click(tap2.x, tap2.y);
  await expect(page.getByTestId('diagram-player')).toHaveCount(7);
  const placed2 = await centre(page.getByTestId('diagram-player').last());
  expect(Math.abs(placed2.x - tap2.x)).toBeLessThan(3);
  expect(Math.abs(placed2.y - tap2.y)).toBeLessThan(3);
  await shotR3(page, 'fullscreen-landscape');

  await page.setViewportSize({ width: 360, height: 740 });
  await full.getByTestId('diagram-fullscreen-done').click();
  await expect(full).toBeHidden();
  await page.getByTestId('drill-save').click();
  await expect(page.getByTestId('drill-editor')).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ n: number; area: string }>(
      `select jsonb_array_length(diagram->'players') as n, diagram->>'area' as area from public.drills where user_id = ${q(a.id)} and name = 'Palkin testi'`))[0] ?? null,
  { timeout: 90_000 }).toEqual({ n: 7, area: 'full' });
});

/** Screenshots of iteration 4 (#25 / #26) go to SHOTS_DIR when it is set. */
const shotR4 = async (page: Device['page'], name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/treenit-r4-${name}.png` });
};
/** ISO weekday (1 = Monday) of a yyyy-mm-dd date. */
const isoDay = (date: string) => new Date(`${date}T12:00:00Z`).getUTCDay() || 7;
const helsinkiHour = () => Number(new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Helsinki', hour: '2-digit', hourCycle: 'h23' }).format(new Date()));
const noHorizontalScroll = (page: Device['page']) =>
  page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1);

test('T17 calendar + practice slots: month / week, a day with a game and a practice, an unplanned slot planned from its mark, the Home reminder', async ({ browser }) => {
  // --- Owner 2026-12-07 addition: no upcoming game -> one slim training row, no game tile at all.
  // (A played game only, as the owner: Home is the dashboard, with no upcoming game for its card.)
  // A past practice: the row is only for a coach who uses Treenit (release review U5).
  const b = await actor('t17-b', TRAINING);
  await seedOwnData(b, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    games: [{ id: 'g_past', date: day(-3), opponent: 'Mennyt vastus', home: 2, away: 1 }],
    sessions: [{ id: 's_past', date: day(-4), theme: 'Mennyt treeni', teamless: true }],
  });
  const empty = await open(browser, b, 'phone');
  await empty.page.setViewportSize({ width: 360, height: 740 });
  await empty.page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  const emptyStrip = empty.page.getByTestId('training-week-strip');
  await expect(emptyStrip.getByTestId('week-training-row')).toContainText('Suunnittele harjoitustapahtuma');
  await expect(emptyStrip.getByTestId('week-next-game')).toHaveCount(0);
  await expect(empty.page.getByTestId('week-no-game')).toHaveCount(0);
  await expect(empty.page.getByTestId('week-no-training')).toHaveCount(0);
  expect((await emptyStrip.getByTestId('week-training-row').boundingBox())!.height).toBeLessThan(60);
  await shotR4(empty.page, 'home-nogame');
  await closeDevice(opened.pop());

  // --- A: two slots (tomorrow's weekday 17:00 at Kimpinen, and the day after tomorrow + 1), a game
  // and a practice on the same day, an earlier practice with harjoitteet.
  const a = await actor('t17-a', TRAINING);
  const slotA = { id: 'slot_a', weekday: isoDay(day(1)), start: '17:00', end: '18:15', location: 'Kimpinen' };
  const slotB = { id: 'slot_b', weekday: isoDay(day(3)), start: '18:00', end: '19:30' };
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    games: [{ id: 'g1', date: day(2), time: '18:30', opponent: 'Kalenterivastus' }],
    sessions: [
      { id: 's_game_day', date: day(2), time: '16:30', theme: 'Pelipäivän treeni', teamless: true },
      { id: 's_before', date: day(-5), time: '17:00', theme: 'Syötöt', teamless: true,
        blocks: [{ id: 'pb1', type: 'activity', phase: 'main', minutes: 20, drillId: null, title: 'Rondo 4v1' }] },
    ],
  });
  await trainingSettings(a.id, { slots: [slotA, slotB] });

  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });

  // Home: tomorrow's slot has nothing planned -> the reminder, one line.
  const row = page.getByTestId('week-training-row');
  await expect(row).toHaveAttribute('data-state', 'reminder-tomorrow');
  // The short text fits 320 px (U4); the full sentence is the row's accessible name.
  await expect(row).toContainText('Huomenna 17:00: suunnittele');
  await expect(row).toHaveAttribute('aria-label', /17:00 – harjoitustapahtumaa ei ole vielä suunniteltu/);
  expect((await row.boundingBox())!.height).toBeLessThan(60);
  await shotR4(page, 'home-tomorrow');

  // Treenit: the month view (the default) with the marks.
  await openTraining(page, { list: false });
  await expect(page.getByTestId('calendar-month-grid')).toBeVisible();
  const cell = (date: string) => page.locator(`[data-testid="calendar-day"][data-date="${date}"]`);
  await expect(cell(day(0))).toHaveAttribute('aria-current', 'date');
  await expect(cell(day(1))).toHaveAttribute('aria-label', /Harjoitusvuoro 17:00 Suunnittelematta/);
  await expect(cell(day(2))).toHaveAttribute('aria-label', /Harjoitustapahtuma 16:30 · Pelipäivän treeni, Peli 18:30 · vs Kalenterivastus/);
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.getByTestId('calendar-month-grid').scrollIntoViewIfNeeded();
  await shotR4(page, 'month');

  // A day with both: the day's list.
  await cell(day(2)).click();
  const list = page.getByTestId('calendar-day-list');
  await expect(list.getByTestId('day-list-practice')).toContainText('Pelipäivän treeni');
  await expect(list.getByTestId('day-list-game')).toContainText('Kalenterivastus');
  await shotR4(page, 'day-game-practice');
  await page.keyboard.press('Escape');
  await expect(list).toBeHidden();

  // The week view: remembered; the week holding tomorrow's slot.
  await page.getByTestId('calendar-week').click();
  const weekDay = (date: string) => page.locator(`[data-testid="calendar-week-day"][data-date="${date}"]`);
  if ((await weekDay(day(1)).count()) === 0) await page.getByTestId('calendar-next').click();
  const unplanned = weekDay(day(1)).getByTestId('calendar-mark-unplanned');
  await expect(unplanned).toContainText('17:00 Suunnittelematta');
  await page.getByTestId('calendar-week-list').scrollIntoViewIfNeeded();
  await shotR4(page, 'week');
  await shotR4(page, 'unplanned');

  // Plan from the unplanned mark: the slot's date, time and place; "Toistuu joka viikko" OFF (r5).
  await unplanned.click();
  const editor = page.getByTestId('session-editor');
  await expect(editor).toBeVisible();
  await page.getByTestId('session-settings-open').click();
  await expect(page.getByTestId('session-date')).toHaveValue(day(1));
  await expect(page.getByTestId('session-time')).toHaveValue('17:00');
  await expect(page.getByRole('button', { name: 'Kimpinen', pressed: true })).toBeVisible();
  const repeat = page.getByTestId('session-repeat');
  await expect(repeat).toHaveAttribute('aria-checked', 'false');
  await repeat.scrollIntoViewIfNeeded();
  await shotR4(page, 'repeat-switch');
  await page.getByTestId('session-settings-done').click();
  await page.getByTestId('session-theme-new').click();
  await page.getByTestId('session-theme').fill('Vuorosta suunniteltu');
  await page.getByTestId('session-save').click();
  await page.getByRole('button', { name: 'Tallenna silti', exact: true }).click();
  await expect(editor).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ session_date: string; start_time: string; location: string; duration_minutes: number }>(
      `select session_date::text, start_time, location, duration_minutes from public.training_sessions where user_id = ${q(a.id)} and theme = 'Vuorosta suunniteltu'`))[0] ?? null,
  { timeout: 90_000 }).toEqual({ session_date: day(1), start_time: '17:00', location: 'Kimpinen', duration_minutes: 75 });
  // The mark is now the practice; the slot is planned.
  await expect(weekDay(day(1)).getByTestId('calendar-mark-practice')).toContainText('Vuorosta suunniteltu');
  await expect(weekDay(day(1)).getByTestId('calendar-mark-unplanned')).toHaveCount(0);
  // The slots were not changed by saving a practice that was already on one.
  expect((await sql<{ s: unknown }>(`select training_settings->'slots' as s from public.user_settings where user_id = ${q(a.id)}`))[0].s).toEqual([slotA, slotB]);

  // The slots in Treenit's own settings.
  await page.getByTestId('training-settings-row').click();
  await expect(page.getByTestId('settings-slot')).toHaveCount(2);
  await page.getByTestId('settings-slots').scrollIntoViewIfNeeded();
  await shotR4(page, 'slots-settings');
  await page.keyboard.press('Escape');

  // 320 px and a phone on its side: the month view fits.
  await page.getByTestId('calendar-month').click();
  await page.setViewportSize({ width: 320, height: 640 });
  await expect(page.getByTestId('calendar-month-grid')).toBeVisible();
  expect(await noHorizontalScroll(page)).toBe(true);
  await page.getByTestId('calendar-month-grid').scrollIntoViewIfNeeded();
  await shotR4(page, 'month-320');
  await page.setViewportSize({ width: 740, height: 360 });
  expect(await noHorizontalScroll(page)).toBe(true);
  await shotR4(page, 'month-landscape');

  // --- Today's reminder (a second device after a slot for today is added): plan or use last time's.
  test.skip(helsinkiHour() >= 23, 'Too late in the day for a slot that has not ended yet.');
  await trainingSettings(a.id, { slots: [slotA, slotB, { id: 'slot_today', weekday: isoDay(day(0)), start: '23:00', end: '23:59' }] });
  const second = await open(browser, a, 'phone');
  const p2 = second.page;
  await p2.setViewportSize({ width: 360, height: 740 });
  await p2.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  const todayRow = p2.getByTestId('week-training-row');
  await expect(todayRow).toHaveAttribute('data-state', 'reminder-today');
  await expect(todayRow).toContainText('Tänään 23:00: suunnittele');
  await expect(todayRow).toHaveAttribute('aria-label', 'Tänään 23:00 – suunnittele tai käytä viime kerran pohjaa');
  expect((await todayRow.boundingBox())!.height).toBeLessThan(60);
  await shotR4(p2, 'home-today');
  await todayRow.click();
  await expect(p2.getByTestId('reminder-choice')).toBeVisible();
  await shotR4(p2, 'home-today-choice');
  await p2.getByTestId('reminder-use-previous').click();
  await expect(p2.getByTestId('session-editor')).toBeVisible();
  await p2.getByTestId('session-settings-open').click();
  await expect(p2.getByTestId('session-date')).toHaveValue(day(0));
  await expect(p2.getByTestId('session-time')).toHaveValue('23:00');
  await expect(p2.getByTestId('session-editor')).toContainText('Rondo 4v1');
});

/** Screenshots of iteration 5 (#28 / #29) go to SHOTS_DIR when it is set. */
const shotR5 = async (page: Device['page'], name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/treenit-r5-${name}.png` });
};

/**
 * Iteration 5 (plan section 13.11): the theme's tick list with its sticky
 * footer, the count chips, the ticked drills added in list order, the
 * harjoitteet heading "x / 80 min" and "Jaa aika tasan" in the practice (with
 * Undo), the list at 320 px.
 */
test('T18 iteration 5 at 360 / 320 px: the theme tick list, count chips, the heading total, "Jaa aika tasan" with Undo', async ({ browser }) => {
  const a = await actor('t18-a', TRAINING);
  await seedOwnData(a, {
    teamId: 'tm', teamName: 'P2015', players: ROSTER,
    sessions: [{ id: 'past', date: day(-7), time: '17:00', theme: 'Syöttäminen', teamless: true,
      blocks: [{ id: 'x1', type: 'activity', phase: 'main', minutes: 15, drillId: null, title: 'Vanha harjoite' }] }],
  });
  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);

  // A new practice with a theme: "Valitse teemaan sopivat" opens the tick list on that theme.
  await page.getByTestId('training-new-session').click();
  await page.getByTestId('training-new-blank').click();
  await page.getByTestId('session-theme-new').click();
  await page.getByTestId('session-theme').fill('Syöttäminen');
  await expect(page.getByTestId('session-suggest')).toHaveText('Valitse teemaan sopivat');
  await page.getByTestId('session-suggest').click();
  const sheet = page.getByTestId('theme-practice');
  await expect(sheet.getByRole('heading', { level: 2 })).toHaveText('Valitse teemaan sopivat');
  await sheet.getByTestId('theme-practice-minutes').fill('80');
  const rows = sheet.getByTestId('theme-practice-item');
  expect(await rows.count()).toBeGreaterThanOrEqual(5);
  // No roles on the rows (the theme chips above may still offer "Lämmittely" as a theme).
  await expect(rows.getByText(/^(Lämmittely|Loppupeli|Teeman harjoite)$|Sopii teemaan/)).toHaveCount(0);
  await expect(sheet.getByTestId('theme-practice-split')).toBeInViewport();
  await expect(sheet.getByTestId('theme-practice-total')).toContainText(/^\d+ harjoite(tta)? · \d+ \/ 80 min$/);
  // The minutes never wrap and every row is a full-size target.
  for (const r of (await rows.all()).slice(0, 5)) {
    expect((await r.boundingBox())!.height).toBeGreaterThanOrEqual(44);
    const meta = r.getByTestId('theme-practice-meta');
    expect((await meta.boundingBox())!.height).toBeLessThan(24);
  }
  await expect(page.getByTestId('theme-practice-apply')).toBeInViewport();
  await shotR5(page, 'tick-list');

  // "Harjoitteita: 5": the first five, 80 split evenly (15, 15, 15, 15, 20).
  await sheet.getByTestId('theme-practice-count-5').click();
  await expect(sheet.getByTestId('theme-practice-total')).toHaveText('5 harjoitetta · 80 / 80 min');
  await shotR5(page, 'count-chips');
  // Untick the first: 4 left, 65 / 80; added in list order.
  const tickedNames = async () => {
    const out: string[] = [];
    for (const r of await rows.all()) if (await r.getByTestId('theme-practice-tick').isChecked()) out.push(await r.getByTestId('theme-practice-name').innerText());
    return out;
  };
  await rows.filter({ has: page.locator('input:checked') }).first().click();
  await expect(sheet.getByTestId('theme-practice-total')).toHaveText('4 harjoitetta · 65 / 80 min');
  const names = await tickedNames();
  await sheet.getByTestId('theme-practice-apply').click();
  await expect(sheet).toBeHidden();
  // The plain name (r23: a long Finnish name shows soft hyphens to the eye, with a
  // screen-reader-only plain copy - HyphenatedText).
  const blockNames = () =>
    page.getByTestId('block-name').evaluateAll((els) => els.map((e) => (e.querySelector('.sr-only') ?? e).textContent));
  await expect.poll(blockNames).toEqual(names);

  // The summary card: 65 / 80 by the progress bar.
  const heading = page.getByTestId('session-blocks-total');
  await expect(heading).toHaveText('65 / 80 min');
  await expect(heading).toHaveAttribute('data-balanced', 'false');
  await page.getByTestId('session-summary').scrollIntoViewIfNeeded();
  await shotR5(page, 'heading-total');

  // "Jaa aika tasan": 80 over 4 = 20 each; Undo puts the minutes back; again, then saved.
  await page.getByTestId('session-menu').click();
  await page.getByTestId('session-split').click();
  await expect(heading).toHaveText('80 / 80 min');
  await expect(heading).toHaveAttribute('data-balanced', 'true');
  await page.getByTestId('session-summary').scrollIntoViewIfNeeded();
  await shotR5(page, 'split');
  await page.getByRole('button', { name: 'Kumoa' }).click();
  await expect(heading).toHaveText('65 / 80 min');
  await page.getByTestId('session-menu').click();
  await page.getByTestId('session-split').click();
  await expect(heading).toHaveText('80 / 80 min');
  await page.getByTestId('session-save').click();
  await expect(page.getByTestId('session-editor')).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ minutes: number[]; planned: number }>(
      `select (select array_agg((b->>'minutes')::int order by o) from jsonb_array_elements(blocks) with ordinality as x(b, o)) as minutes,
              duration_minutes as planned
         from public.training_sessions where user_id = ${q(a.id)} and id <> 'past'`))[0] ?? null,
  { timeout: 90_000 }).toEqual({ minutes: [20, 20, 20, 20], planned: 80 });

  // 320 px: the list from Home, nothing wider than the screen, the footer whole.
  await page.setViewportSize({ width: 320, height: 640 });
  await page.getByTestId('training-new-session').click();
  await page.getByTestId('training-new-from-theme').click();
  const narrow = page.getByTestId('theme-practice');
  await narrow.getByTestId('theme-practice-chip').filter({ hasText: /^Syöttäminen$/ }).click();
  await expect(narrow.getByTestId('theme-practice-matching')).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  // The note may take a second line at 320 px; the minutes never break.
  for (const r of (await narrow.getByTestId('theme-practice-item').all()).slice(0, 4)) {
    expect((await r.getByTestId('theme-practice-meta').locator('span').first().boundingBox())!.height).toBeLessThan(24);
  }
  await expect(page.getByTestId('theme-practice-apply')).toBeInViewport();
  await expect(narrow.getByTestId('theme-practice-count-6')).toBeInViewport();
  await expect(narrow.getByTestId('theme-practice-split')).toBeInViewport();
  await shotR5(page, 'list-320');
});

/** Screenshots of iteration 6 (#31) go to SHOTS_DIR when it is set. */
const shotR6 = async (page: Device['page'], name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/treenit-r6-${name}.png` });
};

/**
 * Iteration 6, #31 (plan section 13.12): a drill's age range and its Helpota /
 * Vaikeuta in the editor (saved to the database, migration 083), the picker
 * starting on the practice's age group (the team's "U10"), and the Practice
 * Card showing the notes.
 */
test('T19 ages + Helpota / Vaikeuta at 360 px: the editor, the database, the picker on the team age group, the Practice Card', async ({ browser }) => {
  const a = await actor('t19-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2016', ageGroup: 'U10', players: ROSTER });
  const teens = await rest('POST', 'drills', a.jwt, {
    user_id: a.id, id: 'd_teens', name: 'Prässipeli isoille', category: 'game', duration_minutes: 15, age_min: 13, age_max: 15,
  });
  expect(teens.status).toBeLessThan(300);
  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);

  // --- The editor: Ikä chips, then Helpota / Vaikeuta (buttons until used).
  await page.getByTestId('training-segment-drills').click();
  await page.getByTestId('drill-new').click();
  const editor = page.getByTestId('drill-editor');
  await editor.getByTestId('drill-name').fill('Syöttökolmio pienille');
  await expect(editor.getByTestId('drill-easier')).toHaveCount(0);
  await editor.getByTestId('drill-age-6-9').click();
  await expect(editor.getByTestId('drill-age-6-9')).toHaveAttribute('aria-pressed', 'true');
  await editor.getByTestId('drill-age').scrollIntoViewIfNeeded();
  await shotR6(page, 'editor-age');
  await editor.getByTestId('drill-age-custom').click();
  await editor.getByTestId('drill-age-min').selectOption('7');
  await editor.getByTestId('drill-age-max').selectOption('10');
  await editor.getByTestId('drill-age').scrollIntoViewIfNeeded();
  await shotR6(page, 'editor-age-custom');
  await editor.getByTestId('drill-easier-add').click();
  await editor.getByTestId('drill-easier').fill('Isompi kolmio ja vapaat kosketukset.');
  await editor.getByTestId('drill-harder-add').click();
  await editor.getByTestId('drill-harder').fill('Syöttö suoraan, vain heikompi jalka.');
  await editor.getByTestId('drill-adapt').scrollIntoViewIfNeeded();
  await shotR6(page, 'editor-adapt');
  // Nothing wider than the phone.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await page.getByTestId('drill-save').click();
  await expect(editor).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ age_min: number; age_max: number; easier: string; harder: string }>(
      `select age_min, age_max, easier, harder from public.drills where user_id = ${q(a.id)} and name = 'Syöttökolmio pienille'`))[0] ?? null,
  { timeout: 90_000 }).toEqual({ age_min: 7, age_max: 10, easier: 'Isompi kolmio ja vapaat kosketukset.', harder: 'Syöttö suoraan, vain heikompi jalka.' });
  // Harjoitteet is in place (phase 1 S): back to Tapahtumat.
  await page.getByTestId('training-segment-sessions').click();
  await expect(page.getByTestId('home-training-panel')).toBeVisible();

  // --- "Lisää harjoite": the age filter starts on the team's U10 (9-10); the drill for 13-15 is out.
  await page.getByTestId('training-new-session').click();
  await page.getByTestId('training-new-blank').click();
  await page.getByTestId('session-theme-new').click();
  await page.getByTestId('session-theme').fill('Syöttäminen');
  await page.getByTestId('add-drill').click();
  const picker = page.getByTestId('drill-picker');
  await expect(picker).toBeVisible();
  const age = picker.getByTestId('drill-picker-age');
  await expect(age).toHaveValue('9-10');
  await expect(age.locator('option:checked')).toHaveText(/^U10 \(9\W+10\sv\)$/);
  await picker.getByTestId('drill-picker-shelf-own').click();
  await expect(picker.getByTestId('drill-picker-item')).toHaveCount(1);
  await expect(picker.getByTestId('drill-picker-item')).toContainText('Syöttökolmio pienille');
  await expect(picker.getByTestId('drill-picker-item')).toContainText(/7\W+10\sv/);
  await picker.getByTestId('drill-picker-shelf-all').click();
  await expect(picker.getByText('Prässipeli isoille')).toHaveCount(0);
  await shotR6(page, 'picker-age');
  await age.selectOption('');
  await expect(picker.getByText('Prässipeli isoille')).toHaveCount(1);
  await age.selectOption('9-10');
  await picker.getByTestId('drill-picker-shelf-own').click();
  await picker.getByTestId('drill-picker-item').first().click();
  await expect(picker).toBeHidden();
  await page.getByTestId('session-save').click();
  await expect(page.getByTestId('session-editor')).toBeHidden();
  await expect.poll(async () =>
    (await sql<{ easier: string; harder: string }>(
      `select b->>'easier' as easier, b->>'harder' as harder from public.training_sessions s, jsonb_array_elements(s.blocks) b where s.user_id = ${q(a.id)}`))[0] ?? null,
  { timeout: 90_000 }).toEqual({ easier: 'Isompi kolmio ja vapaat kosketukset.', harder: 'Syöttö suoraan, vain heikompi jalka.' });

  // --- The Practice Card: compact notes under the harjoite, and the drill view.
  await page.getByTestId('session-row').first().click();
  const card = page.getByTestId('card-adaptations');
  await expect(card).toContainText('Helpota:');
  await expect(card).toContainText('Vaikeuta:');
  await card.scrollIntoViewIfNeeded();
  await shotR6(page, 'card');
  await page.getByTestId('card-block-open').first().click();
  const view = page.getByTestId('card-drill-adaptations');
  await expect(view.getByRole('heading', { name: 'Helpota' })).toBeVisible();
  await view.scrollIntoViewIfNeeded();
  await shotR6(page, 'card-drill');
});

/** Screenshots of #33 (phases) go to SHOTS_DIR when it is set. */
const shotPhases = async (page: Device['page'], name: string) => {
  if (SHOTS) await page.screenshot({ path: `${SHOTS}/phases-${name}.png` });
};

/**
 * #33 phases (plan section 13.12): a phased starter (Rondo 4v1) copied into an
 * own drill keeps its frames; the editor's frame strip ("Vaihe 1 2 3 +") in
 * portrait and on the full screen; a fourth frame added and a player moved in
 * it; the frames stored in drills.diagram (JSONB, no migration); the Practice
 * Card playing them (a sequence of frames of the tween); the PDF and the phone
 * images with the frames side by side.
 */
test('T20 phases at 360 px: the frame strip, the database, playback on the Practice Card, the shared frames', async ({ browser }) => {
  const a = await actor('t20-a', TRAINING);
  await seedOwnData(a, { teamId: 'tm', teamName: 'P2015', players: ROSTER });
  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.setViewportSize({ width: 360, height: 740 });
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page);

  // --- The starter view plays; "Kopioi omaksi" keeps the frames.
  await page.getByTestId('training-segment-drills').click();
  await page.getByTestId('drill-browse-starters').click();
  await page.getByTestId('starter-search').fill('Rondo 4v1');
  await page.getByTestId('starter-card').first().getByRole('button', { name: /Rondo 4v1$/ }).first().click();
  const starter = page.getByTestId('starter-drill-view');
  await expect(starter.getByTestId('phase-controls-dot-3')).toBeVisible();
  await starter.getByTestId('starter-drill-copy').click();
  const editor = page.getByTestId('drill-editor');
  await expect(editor).toBeVisible();

  // --- The frame strip under the pitch (portrait, 360 px).
  const strip = editor.getByTestId('diagram-frames');
  await expect(strip.getByTestId('diagram-frame-3')).toBeVisible();
  await editor.getByTestId('drill-diagram-surface').scrollIntoViewIfNeeded();
  await strip.scrollIntoViewIfNeeded();
  await shotPhases(page, 'editor');
  await strip.getByTestId('diagram-frame-2').click();
  await expect(strip.getByTestId('diagram-frame-2')).toHaveAttribute('aria-pressed', 'true');
  // "+" copies frame 3 into frame 4; move the defender there.
  await strip.getByTestId('diagram-frame-3').click();
  await strip.getByTestId('diagram-frame-add').click();
  await expect(strip.getByTestId('diagram-frame-4')).toHaveAttribute('aria-pressed', 'true');
  await expect(strip.getByTestId('diagram-frame-add')).toHaveCount(0);
  const defender = editor.locator('[data-testid="diagram-player"][data-side="B"]').first();
  const box = (await defender.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 + 20, box.y + box.height / 2 + 30, { steps: 6 });
  await page.mouse.up();
  // The strip and the toolbar fit the phone (nothing wider than 360 px), also at 320 px.
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  await shotPhases(page, 'editor-frame4');
  await page.setViewportSize({ width: 320, height: 640 });
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth + 1)).toBe(true);
  // Every strip button inside the pitch's width.
  const boardBox = (await editor.getByTestId('drill-diagram-box').boundingBox())!;
  for (const b of await strip.getByRole('button').all()) {
    const bb = (await b.boundingBox())!;
    expect(bb.x + bb.width).toBeLessThanOrEqual(boardBox.x + boardBox.width + 1);
  }
  await shotPhases(page, 'editor-320');
  await page.setViewportSize({ width: 360, height: 740 });

  // --- The full screen editor: the strip under the pitch (portrait), at the side (landscape).
  await editor.getByTestId('diagram-fullscreen-open').click();
  const full = page.getByTestId('diagram-fullscreen');
  await expect(full.getByTestId('diagram-frames')).toBeVisible();
  await shotPhases(page, 'editor-fullscreen');
  await page.setViewportSize({ width: 740, height: 360 });
  await expect(full).toHaveAttribute('data-orientation', 'landscape');
  await expect(full.getByTestId('diagram-fullscreen-side').getByTestId('diagram-frames')).toBeVisible();
  await shotPhases(page, 'editor-fullscreen-landscape');
  await page.setViewportSize({ width: 360, height: 740 });
  await full.getByTestId('diagram-fullscreen-done').click();
  await expect(full).toBeHidden();
  await page.getByTestId('drill-save').click();
  await expect(editor).toBeHidden();

  // --- Stored in drills.diagram (JSONB): frame 1 + three phases, the moved defender in frame 4.
  await expect.poll(async () =>
    (await sql<{ n: number }>(
      `select jsonb_array_length(diagram->'phases') as n from public.drills where user_id = ${q(a.id)} and name = 'Rondo 4v1'`))[0]?.n ?? null,
  { timeout: 90_000 }).toBe(3);
  // Harjoitteet is in place (phase 1 S): back to Tapahtumat.
  await page.getByTestId('training-segment-sessions').click();
  await expect(page.getByTestId('home-training-panel')).toBeVisible();

  // --- A practice with it; the Practice Card's drill view plays the frames.
  await page.getByTestId('training-new-session').click();
  await page.getByTestId('training-new-blank').click();
  await page.getByTestId('session-theme-new').click();
  await page.getByTestId('session-theme').fill('Rondot');
  await page.getByTestId('add-drill').click();
  const picker = page.getByTestId('drill-picker');
  await picker.getByTestId('drill-picker-shelf-own').click();
  await expect(picker.getByTestId('drill-picker-item').first().getByTestId('diagram-phases-badge')).toHaveText('4');
  await picker.getByTestId('drill-picker-item').first().click();
  await expect(picker).toBeHidden();
  await page.getByTestId('session-save').click();
  await expect(page.getByTestId('session-editor')).toBeHidden();
  await page.getByTestId('session-row').filter({ hasText: 'Rondot' }).first().click();
  const card = page.getByTestId('practice-card');
  await expect(card).toBeVisible();
  await shotPhases(page, 'card');
  await card.getByTestId('card-block-open').first().click();
  const picture = page.getByTestId('card-drill-diagram');
  await expect(picture).toHaveAttribute('data-frame', '1');
  await shotPhases(page, 'anim-1');
  await page.getByTestId('card-phase-controls-play').click();
  // The hold (0.7 s), then the move (1.2 s): pictures along the way.
  // (A screenshot itself takes a moment: the pictures fall along the first moves.)
  await page.waitForTimeout(800);
  await shotPhases(page, 'anim-2');
  await shotPhases(page, 'anim-3');
  await shotPhases(page, 'anim-4');
  await shotPhases(page, 'card-playing');
  await expect(picture).toHaveAttribute('data-frame', '4', { timeout: 15_000 });
  await expect(page.getByTestId('card-phase-controls-play')).toHaveAccessibleName('Toista');
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('card-drill-view')).toBeHidden();

  // --- "Jaa": the PDF and the phone images draw the frames side by side.
  await card.getByTestId('card-share').click();
  const share = page.getByTestId('practice-share');
  // Polish #6: one tap makes the PDF and saves it.
  const [pdf] = await Promise.all([page.waitForEvent('download', { timeout: 60_000 }), share.getByTestId('share-make-pdf').click()]);
  await expect(share.getByTestId('share-ready')).toContainText('PDF tallennettu', { timeout: 60_000 });
  if (SHOTS) {
    await pdf.saveAs(`${SHOTS}/phases-practice.pdf`);
    const { execFileSync } = await import('child_process');
    execFileSync('pdftoppm', ['-png', '-r', '70', '-f', '1', '-l', '1', '-singlefile', `${SHOTS}/phases-practice.pdf`, `${SHOTS}/phases-pdf`]);
  }
  await share.getByTestId('share-back').click();
  const downloads: Download[] = [];
  page.on('download', (d) => downloads.push(d));
  await share.getByTestId('share-make-images').click();
  await expect(share.getByTestId('share-ready')).toContainText(/Kuva/, { timeout: 60_000 });
  await expect.poll(() => downloads.length, { timeout: 30_000 }).toBeGreaterThan(0);
  if (SHOTS) await downloads[0].saveAs(`${SHOTS}/phases-phone.png`);
});

/**
 * Back guard (2026-12, owner: the phone's back on an unsaved drill closed the
 * app). The device back is the browser's own back (page.goBack); after each
 * one the app is still on its page, inside Treenit, with only the top layer
 * closed. Once everything is closed, the app's history is back to where it
 * started (the spares and guards all retired).
 */
test('T21 back guard: the device back on an unsaved drill never leaves the app', async ({ browser }) => {
  const a = await actor('t21-a', TRAINING);
  const phone = await open(browser, a, 'phone');
  const page = phone.page;
  await page.addStyleTag({ content: 'nextjs-portal { display: none !important; }' });
  await openTraining(page, { list: false });
  await page.getByTestId('training-segment-drills').click();
  const appUrl = page.url();
  const baseLength = await page.evaluate(() => history.length);

  const editor = page.getByTestId('drill-editor');
  const question = page.getByRole('dialog', { name: 'Hylätäänkö muutokset?' });
  const back = async () => {
    await page.goBack({ waitUntil: 'commit' }).catch(() => null);
    expect(page.url()).toBe(appUrl);
    await expect(page.getByTestId('home-training-drills')).toBeAttached();
  };

  // "+ Uusi", a name typed: back asks, back keeps editing - twice over, no tap between.
  await page.getByTestId('drill-new').click();
  await editor.getByTestId('drill-name').fill('Kolmiosyötöt');
  for (let i = 0; i < 2; i += 1) {
    await back();
    await expect(question).toBeVisible();
    await back();
    await expect(question).toBeHidden();
    await expect(editor).toBeVisible();
  }

  // The picture's full screen and its menu: back closes the menu, the full screen, then asks.
  await editor.getByTestId('diagram-fullscreen-open').click();
  await page.getByTestId('diagram-actions-open').click();
  await expect(page.getByTestId('diagram-actions-menu')).toBeVisible();
  await back();
  await expect(page.getByTestId('diagram-actions-menu')).toBeHidden();
  await expect(page.getByTestId('diagram-fullscreen')).toBeVisible();
  await back();
  await expect(page.getByTestId('diagram-fullscreen')).toBeHidden();
  await expect(editor).toBeVisible();
  await back();
  await expect(question).toBeVisible();
  await question.getByRole('button', { name: 'Hylkää' }).click();
  await expect(editor).toBeHidden();

  // An own drill (saved here first): read view -> Muokkaa -> a change -> back asks; discard; back closes the read view.
  await page.getByTestId('drill-new').click();
  await editor.getByTestId('drill-name').fill('Oma rondo');
  await editor.getByTestId('drill-save').click();
  await expect(editor).toBeHidden();
  await page.getByTestId('drill-own-section').getByRole('button', { name: /Oma rondo/ }).click();
  await page.getByTestId('drill-detail-edit').click();
  await editor.getByTestId('drill-name').fill('Oma rondo 2');
  await back();
  await expect(question).toBeVisible();
  await back();
  await expect(question).toBeHidden();
  await back();
  await question.getByRole('button', { name: 'Hylkää' }).click();
  await expect(page.getByTestId('drill-detail-edit')).toBeVisible();
  await back();
  await expect(page.getByTestId('drill-detail-edit')).toBeHidden();

  // Everything closed: the history is back to the page's own entries.
  await expect.poll(() => page.evaluate(() => history.length)).toBeGreaterThanOrEqual(baseLength);
  await expect.poll(() => page.evaluate(() => (history.state as Record<string, unknown> | null)?.liftedSpare ?? null)).toBeNull();
});
