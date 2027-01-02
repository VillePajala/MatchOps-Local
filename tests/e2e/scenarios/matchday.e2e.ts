/**
 * The whole match day on STAGING, on a phone screen (360x694, touch, Finnish):
 * what the owner used to click through by hand before every release.
 *
 *   bash tests/e2e/matchday.sh   (docs/06-testing/e2e-guide.md, "The match day")
 *
 * Same harness as the club and training scenarios: throwaway accounts, one
 * browser context per device, removed after the run. Every test has its own
 * account, so they run side by side and a failure names the part that broke.
 *
 * Results are read twice where it matters: on the screen, and from staging as
 * the coach (what another device would get). The pitch is a canvas, so WHO
 * stands WHERE is read from staging; everything else is on the screen too.
 */
import { test, expect, type Locator, type Page } from '@playwright/test';
import { rest, type Account } from './support/staging';
import { actor, seedOwnData } from './support/seed';
import { closeDevice, openDevice, type Device } from './support/app';

test.describe.configure({ mode: 'parallel', timeout: 150_000 });
test.use({ actionTimeout: 20_000 });

const opened: Device[] = [];
const crashes: string[] = [];
const open = async (...args: Parameters<typeof openDevice>) => {
  const d = await openDevice(...args);
  opened.push(d);
  d.page.on('pageerror', (error) => crashes.push(error.message));
  return d;
};
test.afterEach(async () => {
  while (opened.length) await closeDevice(opened.pop());
  expect(crashes.splice(0), 'errors the app did not handle').toEqual([]);
});

// --- The team (invented) ----------------------------------------------------

const TEAM = 'Tuulilan Pallo';
const NAMES = [
  'Aapo Halla', 'Eetu Koski', 'Joona Laine', 'Kaapo Mäki', 'Leevi Niemi',
  'Niilo Oja', 'Onni Palo', 'Paavo Ranta', 'Roope Salo', 'Topi Vuori',
];
const ROSTER = NAMES.map((name, i) => ({ id: `p${i + 1}`, name, no: String(i + 1) }));
const nameOf = (id: string | null) => (id ? ROSTER.find((p) => p.id === id)?.name ?? id : null);

/** An account with the team and its players, as an existing coach has them. */
async function coach(label: string): Promise<Account> {
  const acc = await actor(label, []);
  await seedOwnData(acc, { teamId: 'tm', teamName: TEAM, ageGroup: 'U10', players: ROSTER });
  return acc;
}

// --- Staging, read as the coach ----------------------------------------------

interface CloudEvent { type: string; time: number; scorer: string | null; assist: string | null }
interface CloudMatch {
  id: string;
  status: string;
  elapsed: number;
  score: string;
  events: CloudEvent[];
  squad: string[];
  /** Name -> [x, y] on the pitch, 0-1. The substitutes stand at the right edge (x > 0.9). */
  spots: Record<string, [number, number]>;
}

async function rows<T>(acc: Account, query: string): Promise<T[]> {
  const answer = await rest<T[]>('GET', query, acc.jwt);
  if (answer.status !== 200) throw new Error(`staging answered ${answer.status} for ${query}: ${JSON.stringify(answer.body)}`);
  return answer.body;
}

/** The coach's match against `opponent` as staging has it; null when it has none. */
async function cloudMatch(acc: Account, opponent: string): Promise<CloudMatch | null> {
  const games = await rows<{ id: string; game_status: string; time_elapsed_in_seconds: number | null; home_score: number; away_score: number }>(
    acc, `games?select=id,game_status,time_elapsed_in_seconds,home_score,away_score&opponent_name=eq.${encodeURIComponent(opponent)}`);
  if (!games.length) return null;
  expect(games, 'one match, not a copy of it').toHaveLength(1);
  const [g] = games;
  const id = encodeURIComponent(g.id);
  const events = await rows<{ event_type: string; time_seconds: number; scorer_id: string | null; assister_id: string | null }>(
    acc, `game_events?select=event_type,time_seconds,scorer_id,assister_id&game_id=eq.${id}&order=order_index`);
  const players = await rows<{ player_name: string; is_selected: boolean; on_field: boolean; rel_x: number; rel_y: number }>(
    acc, `game_players?select=player_name,is_selected,on_field,rel_x,rel_y&game_id=eq.${id}&order=player_name`);
  return {
    id: g.id,
    status: g.game_status,
    elapsed: Math.floor(g.time_elapsed_in_seconds ?? 0),
    score: `${g.home_score}-${g.away_score}`,
    events: events.map((e) => ({
      type: e.event_type, time: e.time_seconds,
      scorer: e.event_type === 'goal' ? nameOf(e.scorer_id) : null, assist: nameOf(e.assister_id),
    })),
    squad: players.filter((p) => p.is_selected).map((p) => p.player_name),
    spots: Object.fromEntries(players.filter((p) => p.on_field).map((p) => [p.player_name, [p.rel_x, p.rel_y]])),
  };
}

/** Wait until staging's copy of the match says what `expected` says. */
async function expectInCloud(acc: Account, opponent: string, expected: Partial<CloudMatch>, timeout = 60_000): Promise<CloudMatch> {
  let last: CloudMatch | null = null;
  await expect.poll(async () => {
    last = await cloudMatch(acc, opponent);
    return last;
  }, { timeout, message: `the match against ${opponent} on staging` }).toMatchObject(expected);
  return last as unknown as CloudMatch;
}

const onPitch = (m: CloudMatch) => Object.keys(m.spots).filter((n) => m.spots[n][0] < 0.9).sort();
const onSideline = (m: CloudMatch) => Object.keys(m.spots).filter((n) => m.spots[n][0] >= 0.9).sort();

// --- The app, as a coach uses it ----------------------------------------------

/** The menu button only: "Muodostelmavalikko" is another one. */
const menuButton = (page: Page) => page.getByRole('button', { name: 'Valikko', exact: true });
const home = (page: Page) => page.getByTestId('home-tab-content');
const matchView = (page: Page) => page.getByTestId('match-control-strip');
const clockPill = (page: Page) => page.getByTestId('control-timer-pill');
const clockView = (page: Page) => page.getByTestId('timer-clock');
const startPause = (page: Page) => page.getByTestId('tour-timer-startpause');

async function matchMenu(page: Page, item: string): Promise<void> {
  await menuButton(page).tap();
  // A row may end with its progress ("Viimeistele ottelu 2/2").
  await page.getByTestId('settings-side-panel').getByRole('button', { name: new RegExp(`^${item.replace('?', '\\?')}( \\d+/\\d+)?$`) }).tap();
}

const seconds = (text: string) => {
  const m = /(\d+):(\d\d)/.exec(text);
  if (!m) throw new Error(`no clock in "${text}"`);
  return Number(m[1]) * 60 + Number(m[2]);
};
/** The running time in the bar under the pitch. */
const clock = async (page: Page) => seconds(await clockPill(page).getByTestId('steady-digits').innerText());

/** The running clock now, and the real time (s) it was read at. */
const running = async (page: Page) => ({ clock: await clock(page), at: Date.now() / 1000 });
/** Since `from` the clock has counted what really passed, and it still runs. */
async function expectClockKept(page: Page, from: { clock: number; at: number }): Promise<void> {
  const now = await running(page);
  expect(Math.abs((now.clock - from.clock) - (now.at - from.at)), 'the match clock against real time (s)').toBeLessThanOrEqual(2);
  await expect.poll(() => clock(page), { message: 'the clock still runs' }).toBeGreaterThan(now.clock);
}

async function openClock(page: Page): Promise<void> {
  await clockPill(page).tap();
  await expect(clockView(page)).toBeVisible();
}
async function closeClock(page: Page): Promise<void> {
  await clockPill(page).tap();
  await expect(clockView(page)).toBeHidden();
}

/** Our score and theirs in the match view's top bar. */
async function expectScore(page: Page, us: number, them: number): Promise<void> {
  await expect(page.getByTestId('match-top-panel').getByTestId('steady-digits').locator('.sr-only')).toHaveText([String(us), String(them)]);
}

/** Kick-off has not been pressed: the bar offers "Käynnistä" and shows no time. */
async function expectNotStarted(page: Page): Promise<void> {
  await expect(clockPill(page)).toHaveText('Käynnistä');
  await expect(clockPill(page).getByTestId('steady-digits')).toHaveCount(0);
}

async function kickOff(page: Page): Promise<void> {
  await openClock(page);
  await expect(startPause(page)).toHaveText('Käynnistä');
  await startPause(page).tap();
  await expect(startPause(page)).toHaveText('Tauko');
  await expect.poll(() => clock(page), { message: 'the clock moves after kick-off' }).toBeGreaterThan(0);
}

/**
 * A goal sheet ignores taps in its first moments (useDoubleTapGuard): a robot is
 * quicker than that, a thumb is not. Taps again until the app has answered.
 */
async function tapUntil(target: Locator, answered: () => Promise<void>): Promise<void> {
  await expect(async () => {
    if (await target.isVisible()) await target.tap();
    await answered();
  }).toPass();
}

/** "Maali meille" with its scorer and assist, from the clock view. Returns the time the app logged. */
async function ourGoal(page: Page, scorer: string, assist: string): Promise<number> {
  await page.getByTestId('tour-log-goal').tap();
  const sheet = page.getByTestId('quick-goal-sheet');
  await expect(sheet).toContainText('Kuka teki?');
  const time = seconds(await sheet.getByText(/^Maali kirjattu/).innerText());
  await tapUntil(sheet.getByRole('button', { name: scorer, exact: true }), () => expect(sheet).toContainText('Kuka syötti?', { timeout: 500 }));
  await expect(sheet).toContainText(`Maalintekijä: ${scorer}`);
  await tapUntil(sheet.getByRole('button', { name: assist, exact: true }), () => expect(sheet).toBeHidden({ timeout: 500 }));
  return time;
}

async function theirGoal(page: Page): Promise<void> {
  await page.getByTestId('timer-goal-buttons').getByRole('button', { name: 'Vastustaja +1' }).tap();
}

/** "Päätä jakso" / "Päätä ottelu" and its question. */
async function endPeriod(page: Page, which: 'Päätä jakso' | 'Päätä ottelu'): Promise<void> {
  await page.getByTestId('timer-end-period').tap();
  await page.getByRole('dialog', { name: which }).getByRole('button', { name: which, exact: true }).tap();
  await expect(page.getByTestId('timer-end-period')).toHaveCount(0);
}

/** Home -> "Uusi ottelu": the opponent and who plays; everything else as the form suggests. */
async function newMatch(page: Page, opponent: string, leaveOut: string[] = []): Promise<void> {
  await page.getByTestId('tour-new-game').tap();
  const form = page.getByRole('dialog', { name: 'Luo uusi ottelu' });
  // The team and its players are filled in a moment after the form opens.
  await expect(form.getByText('10 / 10 valittuna')).toBeVisible();
  await form.getByRole('textbox', { name: /^Vastustajan nimi/ }).fill(opponent);
  for (const name of leaveOut) await form.getByRole('checkbox', { name }).uncheck();
  await form.getByRole('button', { name: 'Luo ottelu', exact: true }).tap();
  await expect(matchView(page)).toBeVisible();
  await expect(page.getByTestId('match-top-panel')).toContainText(opponent);
}

const planner = (page: Page) => page.getByRole('dialog', { name: 'Ottelusuunnittelu' });
const subSheet = (page: Page) => page.getByRole('dialog', { name: /^Vaihto · / });

/**
 * The planner from Home: one match, 2-2 and a keeper, 2 x 10 min, nine of the
 * ten players; a line-up, and two changes: Niilo for Kaapo at 1', Roope for
 * Leevi at half-time.
 */
async function makePlan(page: Page): Promise<void> {
  // The row is one of the first steps until the coach has a match or a plan.
  await page.getByTestId('onboarding-step-plan').or(page.getByTestId('home-planner-row')).tap();
  const p = planner(page);
  await p.getByRole('checkbox', { name: 'Topi Vuori' }).uncheck();
  // These labels are not tied to their fields, so the field is found next to its label.
  const field = (label: string) => p.getByText(label, { exact: true }).locator('..');
  await field('Otteluiden määrä').getByRole('textbox').fill('1');
  await field('Muodostelma').getByRole('combobox').selectOption({ label: '2-2' });
  await field('Minuuttia per jakso').getByRole('textbox').fill('10');
  await p.getByRole('button', { name: 'Luo suunnitelma' }).tap();

  // Line-up: tap the spot, then the player on the bench.
  const lineup: [string, string][] = [
    ['MV', 'Eetu Koski'], ['#1', 'Aapo Halla'], ['#2', 'Joona Laine'], ['#3', 'Kaapo Mäki'], ['#4', 'Leevi Niemi'],
  ];
  for (const [spot, name] of lineup) {
    await p.getByRole('button', { name: `${spot}: tyhjä`, exact: true }).tap();
    await p.getByRole('button', { name: new RegExp(`^${name.split(' ')[0]} \\d`) }).tap();
    await expect(p.getByRole('button', { name: `${spot}: ${name}`, exact: true })).toBeVisible();
  }

  // Changes: tap the player going off, "Vaihto…", the minute, the one coming on.
  await p.getByRole('button', { name: '#3: Kaapo Mäki', exact: true }).tap();
  await p.getByRole('button', { name: 'Vaihto…' }).tap();
  const sheet = subSheet(page);
  await sheet.getByRole('button', { name: '-5', exact: true }).tap();
  for (let i = 0; i < 4; i++) await sheet.getByRole('button', { name: '-1', exact: true }).tap();
  await sheet.getByRole('button', { name: /^Niilo Oja/ }).tap();
  await expect(p.getByRole('button', { name: /1' Niilo Oja kentälle, Kaapo Mäki vaihtoon/ })).toBeVisible();
  // The closed sheet lets go of him: the next tap chooses, it does not swap.

  await p.getByRole('button', { name: '#4: Leevi Niemi', exact: true }).tap();
  await p.getByRole('button', { name: 'Vaihto…' }).tap();
  await expect(sheet).toContainText('puoliaika');
  await sheet.getByRole('button', { name: /^Roope Salo/ }).tap();
  await expect(p.getByRole('button', { name: /10' Roope Salo kentälle, Leevi Niemi vaihtoon/ })).toBeVisible();
}

/** "Luo ottelu" in the planner, back to Home, and the new match opened from its card there. */
async function matchFromPlan(page: Page, opponent: string): Promise<void> {
  const p = planner(page);
  await p.getByTestId('planner-footer-create').tap();
  const sheet = page.getByRole('dialog', { name: 'Luo ottelut' });
  await sheet.getByRole('textbox', { name: /^Vastustaja/ }).fill(opponent);
  await sheet.getByRole('button', { name: 'Luo ottelu', exact: true }).tap();
  await expect(sheet).toBeHidden();
  await p.getByRole('button', { name: 'Sulje', exact: true }).tap();
  await expect(p).toBeHidden();
  await expect(home(page)).toContainText(opponent);
  await home(page).getByRole('button', { name: 'Avaa ottelu' }).tap();
  await expect(matchView(page)).toBeVisible();
}

/** The match menu's "Ketkä ovat paikalla?": one player is not here. */
async function markAbsent(page: Page, name: string): Promise<void> {
  await matchMenu(page, 'Ketkä ovat paikalla?');
  const sheet = page.getByTestId('attendance-sheet');
  await expect(sheet.getByTestId('attendance-count')).toHaveText('9 / 9');
  await sheet.getByRole('button', { name, exact: true }).tap();
  await expect(sheet.getByTestId('attendance-count')).toHaveText('8 / 9');
  await sheet.getByTestId('attendance-save').tap();
  await expect(sheet).toBeHidden();
}

// --- Reading a finished match --------------------------------------------------

const finishPage = (page: Page) => page.getByRole('dialog', { name: 'Viimeistele ottelu' });

/** The Goals card's rows, one line each: "7s Leevi Niemi Syöttö: Eetu Koski". A goal without a minute starts with "–". */
async function listedEvents(page: Page): Promise<string[]> {
  const card = finishPage(page).getByTestId('goals-card');
  await expect(card).toBeVisible();
  return (await card.getByTestId('goal-row').allInnerTexts()).map((row) => {
    const [time, ...rest] = row.split('\n').map((l) => l.trim()).filter(Boolean);
    return [/^\d+:\d\d$/.test(time) ? `${seconds(time)}s` : time, ...rest].join(' ');
  });
}
const goalLine = (time: number, scorer: string, assist: string) => `${time}s ${scorer} Syöttö: ${assist}`;

/** From Home: the finished match in the recent ones, its result, and its finish page. */
async function openFinished(page: Page, opponent: string, result: string): Promise<void> {
  await page.getByTestId('tour-tab-games').tap();
  const row = home(page).getByRole('button').filter({ hasText: opponent }).filter({ has: page.getByTestId('home-recent-score') });
  await expect(row.getByTestId('home-recent-score')).toHaveText(result);
  await row.tap();
  await expect(matchView(page)).toBeVisible();
  await matchMenu(page, 'Viimeistele ottelu');
  await expect(finishPage(page).getByText(result, { exact: true })).toBeVisible();
}

/** Home -> Tilastot -> Kokonaistilastot: goals for and against, and [matches, goals, assists] of players. */
async function expectStats(page: Page, goals: [us: number, them: number], players: Record<string, [number, number, number]>): Promise<void> {
  await page.getByRole('tab', { name: 'Tilastot' }).tap();
  await page.getByTestId('home-stats-overall').tap();
  const stats = page.getByRole('dialog', { name: 'Kokonaistilastot' });
  const figure = (label: string): Locator => stats.getByText(label, { exact: true }).locator('..');
  await expect(figure('Ottelut')).toHaveText(/^Ottelut\s*1$/);
  await expect(figure('Tehdyt maalit')).toHaveText(new RegExp(`^Tehdyt maalit\\s*${goals[0]}$`));
  await expect(figure('Päästetyt maalit')).toHaveText(new RegExp(`^Päästetyt maalit\\s*${goals[1]}$`));
  for (const [name, [matches, scored, assisted]] of Object.entries(players)) {
    const cells = stats.getByRole('table').first().getByRole('row', { name }).getByRole('cell');
    await expect(cells.nth(1)).toHaveText(String(matches));
    await expect(cells.nth(2)).toHaveText(String(scored));
    await expect(cells.nth(3)).toHaveText(String(assisted));
  }
}

// --- The match day ---------------------------------------------------------------

test('M1 plan: line-up and changes from the planner stand in the match; an absent player is replaced; no clock runs', async ({ browser }) => {
  const acc = await coach('m1');
  const { page } = await open(browser, acc, 'smallPhone');
  await makePlan(page);

  // The phone's back closes the open sheet only; the plan behind it is untouched.
  const p = planner(page);
  await p.getByRole('button', { name: '#1: Aapo Halla', exact: true }).tap();
  await p.getByRole('button', { name: 'Vaihto…' }).tap();
  await expect(subSheet(page)).toBeVisible();
  await page.goBack();
  await expect(subSheet(page)).toBeHidden();
  await expect(p.getByRole('button', { name: /1' Niilo Oja kentälle, Kaapo Mäki vaihtoon/ })).toBeVisible();

  await matchFromPlan(page, 'Honkalan Haukat');
  await expectNotStarted(page);
  // Both planned changes are written on the pitch; one opened shows who comes for whom.
  const changes = page.getByTestId('plan-box');
  await expect(changes).toHaveCount(2);
  for (const [box, off, on] of [[0, 'Kaapo Mäki', "1' Niilo Oja"], [1, 'Leevi Niemi', "10' Roope Salo"]] as const) {
    await changes.nth(box).tap();
    const chain = page.getByTestId('plan-chain-rows');
    await expect(chain).toContainText(off);
    await expect(chain).toHaveText(new RegExp(on.replace("' ", "'\\s*")));
    await page.getByTestId('plan-chain-expanded').getByRole('button', { name: 'Sulje' }).tap();
    await expect(chain).toBeHidden();
  }
  const planned = await expectInCloud(acc, 'Honkalan Haukat', { status: 'notStarted', elapsed: 0, score: '0-0', events: [] });
  expect(onPitch(planned)).toEqual(['Aapo Halla', 'Eetu Koski', 'Joona Laine', 'Kaapo Mäki', 'Leevi Niemi']);
  expect(onSideline(planned)).toEqual(['Niilo Oja', 'Roope Salo']);
  expect(planned.squad).not.toContain('Topi Vuori');

  // Match day: Joona is ill. A substitute takes his exact spot; the others stay.
  await markAbsent(page, 'Joona Laine');
  await expect(page.getByTestId('player-bar')).not.toContainText('Joona Laine');
  await expect(changes).toHaveCount(2);
  await expect.poll(async () => (await cloudMatch(acc, 'Honkalan Haukat'))?.squad, { timeout: 60_000 }).not.toContain('Joona Laine');
  const today = (await cloudMatch(acc, 'Honkalan Haukat'))!;
  expect(onPitch(today)).toEqual(['Aapo Halla', 'Eetu Koski', 'Kaapo Mäki', 'Leevi Niemi', 'Onni Palo']);
  expect(today.spots['Onni Palo']).toEqual(planned.spots['Joona Laine']);
  for (const name of ['Aapo Halla', 'Eetu Koski', 'Kaapo Mäki', 'Leevi Niemi']) expect(today.spots[name]).toEqual(planned.spots[name]);

  // Looking at the clock, or opening the app again, does not start the match.
  await openClock(page);
  await expect(startPause(page)).toHaveText('Käynnistä');
  await expect(clockView(page)).toContainText('00:00');
  await page.reload();
  await expect(matchView(page)).toBeVisible();
  await expectNotStarted(page);
  expect(await cloudMatch(acc, 'Honkalan Haukat')).toMatchObject({ status: 'notStarted', elapsed: 0 });
});

test('M2 play: goals, planned changes, half-time, full time; result, events and statistics, also on a second device', async ({ browser }) => {
  const acc = await coach('m2');
  const { page } = await open(browser, acc, 'smallPhone');
  const opponent = 'Honkalan Haukat';
  await makePlan(page);
  await matchFromPlan(page, opponent);
  await markAbsent(page, 'Joona Laine');
  await expectNotStarted(page);

  await kickOff(page);
  const first = await ourGoal(page, 'Leevi Niemi', 'Eetu Koski');
  await expectScore(page, 1, 0);
  await theirGoal(page);
  await expectScore(page, 1, 1);

  // The planned change at 1': the app offers it, the coach makes it.
  const next = page.getByTestId('planned-sub-group');
  await expect(next.getByTestId('planned-sub-on')).toContainText('Niilo Oja');
  await expect(next.getByTestId('planned-sub-off')).toContainText('Kaapo Mäki');
  await next.getByTestId('planned-sub-make').tap();
  await expect(next.getByTestId('planned-sub-on')).toContainText('Roope Salo');

  await endPeriod(page, 'Päätä jakso');
  // Half-time: the clock stands at 10:00 until the coach starts the second half,
  // whatever is done meanwhile (a look at the pitch, a reload, the planned change).
  await expect(startPause(page)).toHaveText('Aloita jakso 2');
  await expect(clockView(page)).toContainText('10:00');
  await closeClock(page);
  await expectInCloud(acc, opponent, { status: 'periodEnd', elapsed: 600, score: '1-1' });
  await page.reload();
  await expect(matchView(page)).toBeVisible();
  await openClock(page);
  await expect(next).toContainText('10:00 (tauolla)');
  await next.getByTestId('planned-sub-make').tap();
  await expect(next).toHaveCount(0);
  await expect(startPause(page)).toHaveText('Aloita jakso 2');
  expect(await clock(page)).toBe(600);

  await startPause(page).tap();
  await expect(startPause(page)).toHaveText('Tauko');
  await expect.poll(() => clock(page)).toBeGreaterThan(600);
  const second = await ourGoal(page, 'Roope Salo', 'Niilo Oja');
  expect(second).toBeGreaterThanOrEqual(600);
  await endPeriod(page, 'Päätä ottelu');
  await expect(startPause(page)).toHaveText('Ottelu ohi');
  await expect(startPause(page)).toBeDisabled();
  expect(await clock(page)).toBe(1200);
  await expectScore(page, 2, 1);

  // Finish: the result and the events, then the statistics.
  await page.getByTestId('timer-finish-game').tap();
  await expect(finishPage(page).getByText('2–1', { exact: true })).toBeVisible();
  const listed = await listedEvents(page);
  expect(listed).toEqual([
    goalLine(first, 'Leevi Niemi', 'Eetu Koski'),
    expect.stringMatching(/^\d+s Vastustajan maali$/),
    goalLine(second, 'Roope Salo', 'Niilo Oja'),
  ]);
  // The report to share opens on top: back closes only it.
  await finishPage(page).getByRole('button', { name: 'Jaa otteluraportti' }).tap();
  const report = page.getByRole('dialog', { name: 'Jaa otteluraportti' });
  await expect(report.getByRole('textbox')).toHaveValue(/Leevi/);
  await page.goBack();
  await expect(report).toBeHidden();
  await expect(finishPage(page).getByText('2–1', { exact: true })).toBeVisible();
  await finishPage(page).getByRole('button', { name: 'Valmis', exact: true }).tap();
  await expect(home(page)).toBeVisible();
  const players: Parameters<typeof expectStats>[2] = {
    'Leevi Niemi': [1, 1, 0], 'Roope Salo': [1, 1, 0], 'Eetu Koski': [1, 0, 1], 'Niilo Oja': [1, 0, 1], 'Aapo Halla': [1, 0, 0],
  };
  await expectStats(page, [2, 1], players);

  // Staging has the same, and the changes: each one took the spot of the one who went off.
  const saved = await expectInCloud(acc, opponent, {
    status: 'gameEnd', elapsed: 1200, score: '2-1',
    events: [
      { type: 'goal', time: first, scorer: 'Leevi Niemi', assist: 'Eetu Koski' },
      { type: 'opponentGoal', time: expect.any(Number) as unknown as number, scorer: null, assist: null },
      { type: 'goal', time: second, scorer: 'Roope Salo', assist: 'Niilo Oja' },
    ],
  });
  expect(onPitch(saved)).toEqual(['Aapo Halla', 'Eetu Koski', 'Niilo Oja', 'Onni Palo', 'Roope Salo']);
  expect(saved.spots['Niilo Oja'][0]).toBeLessThan(0.5); // Kaapo's side
  expect(saved.spots['Roope Salo'][0]).toBeGreaterThan(0.5); // Leevi's side

  // A second phone of the same coach: the same match.
  const other = await open(browser, acc, 'smallPhone');
  await openFinished(other.page, opponent, '2–1');
  expect(await listedEvents(other.page)).toEqual(listed);
  await finishPage(other.page).getByRole('button', { name: 'Valmis', exact: true }).tap();
  await expectStats(other.page, [2, 1], players);
});

test('M3 mid-match: the phone\'s back button and a reload keep the score, the clock, the players and the events', async ({ browser }) => {
  const acc = await coach('m3');
  const { page } = await open(browser, acc, 'smallPhone');
  const opponent = 'Kaislan Kuohu';
  await newMatch(page, opponent, ['Topi Vuori']);
  await expectNotStarted(page);
  const before = await expectInCloud(acc, opponent, { status: 'notStarted' });
  expect(before.squad).toHaveLength(9);

  // Select and place: tap the player in the bar, then the pitch. Never a drag.
  const pitch = page.getByTestId('soccer-field');
  const place = async (name: string, [x, y]: [number, number]) => {
    await page.getByTestId('player-bar').getByText(name).tap();
    const box = (await pitch.boundingBox())!;
    await pitch.tap({ position: { x: box.width * x, y: box.height * y } });
  };
  // On another player: the substitute and he change places.
  expect(onSideline(before)).toEqual(['Roope Salo']);
  await place('Roope Salo', before.spots['Paavo Ranta']);
  await expect.poll(async () => onSideline((await cloudMatch(acc, opponent))!), { timeout: 60_000 }).toEqual(['Paavo Ranta']);
  // On free grass: he stands there.
  await place('Leevi Niemi', [0.2, 0.2]);
  await expect.poll(async () => (await cloudMatch(acc, opponent))!.spots['Leevi Niemi'][1], { timeout: 60_000 }).toBeCloseTo(0.2, 1);
  const placed = (await cloudMatch(acc, opponent))!;
  expect(placed.spots['Leevi Niemi'][0]).toBeCloseTo(0.2, 1);
  expect(placed.spots['Roope Salo']).toEqual(before.spots['Paavo Ranta']);
  for (const name of ['Aapo Halla', 'Eetu Koski', 'Joona Laine', 'Kaapo Mäki', 'Niilo Oja', 'Onni Palo']) {
    expect(placed.spots[name]).toEqual(before.spots[name]);
  }

  // Back closes the goal question; the goal is logged all the same. Back again closes the clock view.
  await kickOff(page);
  await page.getByTestId('tour-log-goal').tap();
  await expect(page.getByTestId('quick-goal-sheet')).toBeVisible();
  await page.goBack();
  await expect(page.getByTestId('quick-goal-sheet')).toBeHidden();
  await expect(clockView(page)).toBeVisible();
  const named = await ourGoal(page, 'Kaapo Mäki', 'Roope Salo');
  await theirGoal(page);
  await page.goBack();
  await expect(clockView(page)).toBeHidden();
  await expect(matchView(page)).toBeVisible();
  // Back closes the menu.
  await menuButton(page).tap();
  await expect(page.getByTestId('settings-side-panel')).toBeInViewport();
  await page.goBack();
  await expect(page.getByTestId('settings-side-panel')).not.toBeInViewport();
  await expect(matchView(page)).toBeVisible();
  await expectScore(page, 2, 1);

  // Reload while the clock runs: it has counted the time the app was away.
  const atReload = await running(page);
  await page.reload();
  await expect(matchView(page)).toBeVisible();
  await expectClockKept(page, atReload);
  await expectScore(page, 2, 1);
  await openClock(page);
  await expect(startPause(page)).toHaveText('Tauko');
  await closeClock(page);

  // Back from the match goes Home, where the match is under way; "Jatka ottelua" returns to it.
  const atHome = await running(page);
  await page.goBack();
  await expect(home(page).getByTestId('hero-under-way')).toBeVisible();
  await expect(home(page).getByTestId('hero-score')).toHaveText('2–1');
  await home(page).getByRole('button', { name: 'Jatka ottelua' }).tap();
  await expect(matchView(page)).toBeVisible();
  await expectClockKept(page, atHome);

  // Everything is still there: on the finish page and on staging.
  await matchMenu(page, 'Viimeistele ottelu');
  await expect(finishPage(page).getByText('2–1', { exact: true })).toBeVisible();
  const listed = await listedEvents(page);
  expect(listed).toHaveLength(3);
  expect(listed[1]).toBe(goalLine(named, 'Kaapo Mäki', 'Roope Salo'));
  expect(listed[2]).toMatch(/^\d+s Vastustajan maali$/);
  const kept = await expectInCloud(acc, opponent, { status: 'inProgress', score: '2-1' });
  expect(kept.events.map((e) => [e.type, e.scorer, e.assist])).toEqual([
    ['goal', null, null], ['goal', 'Kaapo Mäki', 'Roope Salo'], ['opponentGoal', null, null],
  ]);
  expect(kept.spots).toEqual(placed.spots);
});

test('M4 no network: goals logged offline survive a reload and reach the cloud when the network is back', async ({ browser }) => {
  const acc = await coach('m4');
  const { page, context } = await open(browser, acc, 'smallPhone');
  const opponent = 'Mustikan Myrsky';
  // Offline the app opens from the phone itself: wait until it has installed itself there.
  await page.evaluate(async () => { await navigator.serviceWorker.ready; });
  await newMatch(page, opponent);
  await kickOff(page);
  await expectInCloud(acc, opponent, { status: 'inProgress', score: '0-0' });

  await context.setOffline(true);
  const time = await ourGoal(page, 'Aapo Halla', 'Topi Vuori');
  await theirGoal(page);
  await expectScore(page, 1, 1);
  await closeClock(page);
  await expect(page.getByRole('button', { name: /^Ei verkkoyhteyttä/ })).toBeVisible();
  const atReload = await running(page);
  await page.reload();
  await expect(matchView(page)).toBeVisible();
  await expectScore(page, 1, 1);
  await expectClockKept(page, atReload);
  // Nothing has left the phone yet.
  expect(await cloudMatch(acc, opponent)).toMatchObject({ score: '0-0', events: [] });

  // Back online the goals go at once, not at the next half-minute round: the coach may put the phone away.
  await context.setOffline(false);
  await expectInCloud(acc, opponent, {
    status: 'inProgress', score: '1-1',
    events: [
      { type: 'goal', time, scorer: 'Aapo Halla', assist: 'Topi Vuori' },
      { type: 'opponentGoal', time: expect.any(Number) as unknown as number, scorer: null, assist: null },
    ],
  }, 15_000);
  await expect(page.getByRole('button', { name: 'Kaikki tiedot synkronoitu pilveen' })).toBeVisible();
  await expectScore(page, 1, 1);
});

test('M5 backup: a deleted match comes back from the backup file with its result and events', async ({ browser }, testInfo) => {
  const acc = await coach('m5');
  const { page } = await open(browser, acc, 'smallPhone');
  const opponent = 'Vanamon Vauhti';
  await newMatch(page, opponent);
  await kickOff(page);
  const time = await ourGoal(page, 'Joona Laine', 'Onni Palo');
  await theirGoal(page);
  await endPeriod(page, 'Päätä jakso');
  await startPause(page).tap();
  await expect(startPause(page)).toHaveText('Tauko');
  await endPeriod(page, 'Päätä ottelu');
  await page.getByTestId('timer-finish-game').tap();
  const listed = await listedEvents(page);
  expect(listed).toEqual([goalLine(time, 'Joona Laine', 'Onni Palo'), expect.stringMatching(/^\d+s Vastustajan maali$/)]);
  // The Goals card: a goal added afterwards has no minute and moves the result; deleting it puts both back.
  const goals = finishPage(page).getByTestId('goals-card');
  await goals.getByTestId('goals-add-opponent').tap();
  await expect(finishPage(page).getByText('1–2', { exact: true })).toBeVisible();
  await goals.getByTestId('goal-row').filter({ hasText: '–' }).getByRole('button').tap();
  await tapUntil(page.getByTestId('goal-delete'), () => expect(page.getByTestId('goal-delete')).toBeHidden({ timeout: 500 }));
  await expect(finishPage(page).getByText('1–1', { exact: true })).toBeVisible();
  expect(await listedEvents(page)).toEqual(listed);
  await finishPage(page).getByRole('button', { name: 'Valmis', exact: true }).tap();
  await expect(home(page)).toBeVisible();
  const saved = await expectInCloud(acc, opponent, { status: 'gameEnd', score: '1-1' });
  expect(saved.events).toHaveLength(2);

  const backupSettings = async () => {
    await page.getByRole('button', { name: 'Asetukset', exact: true }).tap();
    await page.getByRole('button', { name: 'Varmuuskopiointi ja palautus' }).tap();
    return page.getByRole('dialog', { name: 'Asetukset' });
  };
  let settings = await backupSettings();
  const download = page.waitForEvent('download');
  await settings.getByRole('button', { name: 'Lataa varmuuskopio laitteelle' }).tap();
  const file = testInfo.outputPath('backup.json');
  await (await download).saveAs(file);
  await page.goBack();
  await expect(settings).toBeHidden();

  // Delete it: gone from the phone and from the cloud.
  await page.getByRole('button', { name: 'Tallennetut ottelut' }).tap();
  const saves = page.getByRole('dialog', { name: 'Tallennetut ottelut' });
  const item = saves.getByTestId(`game-item-${saved.id}`);
  await item.getByRole('button', { name: 'Ottelun toiminnot' }).tap();
  await page.getByRole('menuitem', { name: 'Poista' }).tap();
  await page.getByRole('dialog', { name: 'Poistetaanko ottelu?' }).getByRole('button', { name: 'Poista', exact: true }).tap();
  await expect(item).toHaveCount(0);
  await expect.poll(() => cloudMatch(acc, opponent), { timeout: 60_000 }).toBeNull();
  await page.goBack();
  await expect(saves).toBeHidden();
  await expect(home(page)).not.toContainText(opponent);

  settings = await backupSettings();
  const chooser = page.waitForEvent('filechooser');
  await settings.getByRole('button', { name: 'Palauta varmuuskopiosta', exact: true }).tap();
  await (await chooser).setFiles(file);
  await page.getByRole('dialog', { name: 'Palauta varmuuskopiosta?' }).getByRole('button', { name: 'Palauta', exact: true }).tap();
  // It opens over the settings dialog, inside it: the innermost of the two.
  const results = page.getByRole('dialog').filter({ hasText: 'Varmuuskopion palautus valmis' }).last();
  await expect(results).toBeVisible({ timeout: 60_000 });
  await expect(results.getByTestId('restore-stat-grid')).toHaveText(/^1\s*Ottelu\s*10\s*Pelaajaa/);
  // "Jatka" opens the app again with the restored data.
  await Promise.all([page.waitForEvent('load'), results.getByRole('button', { name: 'Jatka', exact: true }).tap()]);

  // Back: on the phone, in the statistics, and in the cloud exactly as it was.
  await expect(home(page)).toBeVisible({ timeout: 60_000 });
  await openFinished(page, opponent, '1–1');
  expect(await listedEvents(page)).toEqual(listed);
  await finishPage(page).getByRole('button', { name: 'Valmis', exact: true }).tap();
  await expectStats(page, [1, 1], { 'Joona Laine': [1, 1, 0], 'Onni Palo': [1, 0, 1] });
  await expectInCloud(acc, opponent, saved);
});

test('M6 undo: a sub made by dragging, and a deleted match with its plan, can be taken back', async ({ browser }) => {
  const acc = await coach('m6');
  const { page, context } = await open(browser, acc, 'smallPhone');
  const opponent = 'Honkalan Haukat';
  await makePlan(page);
  await matchFromPlan(page, opponent);
  const before = await expectInCloud(acc, opponent, { status: 'notStarted' });
  expect(onSideline(before)).toEqual(['Niilo Oja', 'Roope Salo']);

  // Drag Roope from the side of the pitch onto Joona: it is a substitution, with its undo.
  const box = (await page.getByTestId('soccer-field').boundingBox())!;
  const cdp = await context.newCDPSession(page);
  // Where the two are drawn on this screen (the subs' column is not where they are stored).
  const from = [0.914, 0.516] as const;
  const to = [0.733, 0.7] as const;
  const finger = (type: 'touchStart' | 'touchMove' | 'touchEnd', x = 0, y = 0) =>
    cdp.send('Input.dispatchTouchEvent', { type, touchPoints: type === 'touchEnd' ? [] : [{ x: box.x + x * box.width, y: box.y + y * box.height }] });
  await finger('touchStart', ...from);
  for (let i = 1; i <= 8; i++) await finger('touchMove', from[0] + ((to[0] - from[0]) * i) / 8, from[1] + ((to[1] - from[1]) * i) / 8);
  await finger('touchEnd');
  await expect(page.getByText(/^Vaihto: Roope.* ↔ Joona/)).toBeVisible();
  await page.getByRole('button', { name: 'Kumoa', exact: true }).last().tap();
  await expect(page.getByText(/^Vaihto: Roope/)).toBeHidden();
  await expect.poll(async () => (await cloudMatch(acc, opponent))?.spots, { timeout: 60_000 }).toEqual(before.spots);

  // Delete the match, wait until the cloud has lost it too, and take it back.
  await page.goBack();
  await expect(home(page)).toBeVisible();
  const planRows = async () => [
    await rows(acc, `playtime_plan_links?select=plan_id,plan_game_id&game_id=eq.${encodeURIComponent(before.id)}`),
    await rows<{ subs: unknown }>(acc, `playtime_game_subs?select=subs&game_id=eq.${encodeURIComponent(before.id)}`),
  ];
  const planBefore = await planRows();
  expect(planBefore.map((r) => r.length)).toEqual([1, 1]);
  await page.getByRole('button', { name: 'Tallennetut ottelut' }).tap();
  const saves = page.getByRole('dialog', { name: 'Tallennetut ottelut' });
  const item = saves.getByTestId(`game-item-${before.id}`);
  const undo = page.getByRole('button', { name: 'Kumoa', exact: true });
  for (const waitForCloud of [false, true]) {
    await item.getByRole('button', { name: 'Ottelun toiminnot' }).tap();
    await page.getByRole('menuitem', { name: 'Poista' }).tap();
    await page.getByRole('dialog', { name: 'Poistetaanko ottelu?' }).getByRole('button', { name: 'Poista', exact: true }).tap();
    await expect(item).toHaveCount(0);
    await expect(page.getByText('Ottelu poistettu', { exact: true })).toBeVisible();
    if (waitForCloud) await expect.poll(() => cloudMatch(acc, opponent), { timeout: 8_000, intervals: [300] }).toBeNull();
    await undo.tap();
    await expect(item).toBeVisible();
    await expect(page.getByText('Ottelu palautettu', { exact: true })).toBeVisible();
    await expectInCloud(acc, opponent, before);
    await expect.poll(planRows, { timeout: 60_000 }).toEqual(planBefore);
  }

  // It opens as it was, its planned changes on the pitch.
  await page.goBack();
  await expect(saves).toBeHidden();
  await home(page).getByRole('button', { name: 'Avaa ottelu' }).tap();
  await expect(matchView(page)).toBeVisible();
  await expect(page.getByTestId('plan-box')).toHaveCount(2);
  await expectInCloud(acc, opponent, before);
});
