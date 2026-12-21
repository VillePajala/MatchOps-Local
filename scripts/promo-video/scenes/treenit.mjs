/**
 * Video 1 "Treenit" v2 (r38; silent; vertical, a 1280x720 wide copy and a 30 s vertical cut), from the owner-approved
 * script ~/matchops-design/video-treenit/script-v2.md: the Treenit tab and its next practice, the calendar, planning
 * from the slot, the 45 starter drills (cards and the list toggle), adding Rondo 5v2, the 60-min timeline (warm-up
 * dragged first, 60 / 60), a long press and Rasteiksi (3 x 10 min), drawing an own drill (the 15 Dec take is reused),
 * sharing, the run (Tauko / Jatka, the rasti set with VAIHTO!), the summary's active time (about 87 %: an estimate from
 * the recorded breaks, players' movement is not measured), editing the measurement, the note, and the plan-free clock.
 *
 * Every recording runs on a pinned clock (Monday 14.12.2026 15:00; the run on the practice day), so the film's
 * "today" never depends on the recording day. Local mode, the fictional demo club.
 *
 * Usage: node scenes/treenit.mjs [home,library,session,share,run,clock,draw]   (draw only when named)
 */
import fs from 'node:fs';
import path from 'node:path';
import { openRecorder } from '../lib/recorder.mjs';
import { LANG, ui, outDirFor } from '../lib/ui.mjs';
import { treenitBase, treenitPlanned, fromTreenitDump, withSessionBlocks, starterBlock, TREENIT_LOCAL } from '../lib/seeds.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = outDirFor(ROOT.replace(/\/$/, ''), 'treenit');
const only = process.argv[2] ? process.argv[2].split(',') : null;
const BACKUP = path.join(process.env.PROMO_OUT || ROOT, 'out', 'demo-backup.json');
// The demo is anchored on Monday 14.12.2026 (DEMO_DATE in run.sh): the fixture Tuesday, the slots Wednesday and Friday.
const MONDAY = '2026-12-14T15:00:00+02:00';
const PRACTICE_DAY = '2026-12-16';

const CAPTIONS_FI = {
  // Feature captions (owner-approved, script v2 section 1 / captions-feature.json): one per feature group, at the
  // group's first id; rendered with --caption-hold 3, so the rest of the group plays without a caption.
  '1': 'Treenit ja ottelut samassa kalenterissa',
  '2': { text: 'Uusi treeni treenivuorosta', pos: 'top' },
  '3': '45 valmista harjoitetta',
  '4': 'Rakenna treeni aikajanalle',
  '4.8': { text: 'Paina pitkään ja tee harjoitteista rastit', pos: 'top' },
  '5': { text: 'Piirrä oma harjoite', pos: 'upper' },
  '5.9': { text: 'Liike animaationa', pos: 'upper' },
  '6': { text: 'Jaa PDF:nä tai kuvina', pos: 'top' },
  '7': { text: 'Kentällä ajastin kuljettaa treeniä eteenpäin', pos: 'top' },
  '7.3': { text: 'Paina Tauko, kun harjoite pysähtyy', pos: 'top' },
  '8': { text: 'Ajastin kertoo, milloin rastia vaihdetaan', pos: 'top' },
  '8.5': { text: 'Aloita kierros, kun ryhmät ovat valmiina', pos: 'top' },
  '9': { text: 'Näet, kuinka suuri osa treenistä oli aktiivista', pos: 'top' },
  '9.2': { text: 'Arvio perustuu kirjattuihin taukoihin.\nPelaajien liikettä ei mitata.', pos: 'top', size: 42 },
  '9.5': { text: 'Muokkaa mittausta, jos unohdit painaa', pos: 'top' },
  '9.8': { text: 'Kirjaa, mitä teette ensi kerralla', pos: 'top' },
  '10': { text: 'Mittaa aktiivinen aika myös ilman suunnitelmaa', pos: 'top' },
};
const CAPTIONS_EN = {
  '1': 'Practices and matches in one calendar',
  '2': { text: 'A new practice from the slot', pos: 'top' },
  '3': '45 ready-made drills',
  '4': 'Build the practice on a timeline',
  '4.8': { text: 'Long-press and turn drills into stations', pos: 'top' },
  '5': { text: 'Draw your own drill', pos: 'upper' },
  '5.9': { text: 'The movement as an animation', pos: 'upper' },
  '6': { text: 'Share as a PDF or as pictures', pos: 'top' },
  '7': { text: 'On the pitch, the timer moves the practice along', pos: 'top' },
  '7.3': { text: 'Press Pause when the drill stops', pos: 'top' },
  '8': { text: 'The timer tells you when to change stations', pos: 'top' },
  '8.5': { text: 'Start the round when the groups are ready', pos: 'top' },
  '9': { text: 'See how much of the practice was active', pos: 'top' },
  '9.2': { text: "An estimate from the breaks you record.\nPlayers' movement is not measured.", pos: 'top', size: 42 },
  '9.5': { text: 'Edit the measurement if you forgot to press', pos: 'top' },
  '9.8': { text: 'Note what to work on next time', pos: 'top' },
  '10': { text: 'Measure active time without a plan, too', pos: 'top' },
};
export const CAPTIONS = LANG === 'en' ? CAPTIONS_EN : CAPTIONS_FI;
if (!process.env.NO_CAPTIONS_JSON) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify(CAPTIONS, null, 1)); }

const T = LANG === 'en'
  ? { rondo: 'Rondo 5v2', warmup: 'Warm-up movements in lanes', triangle: 'Passing triangle', gates: '1v1 to four gates', note: 'Finding the free player', planSlot: 'Plan a practice session', stop: 'Stop' }
  : { rondo: 'Rondo 5v2', warmup: 'Lämmittelyliikkeet radoilla', triangle: 'Syöttökolmio', gates: '1v1 neljään porttiin', note: 'Vapaan pelaajan löytäminen', planSlot: 'Suunnittele harjoitustapahtuma', stop: 'Lopeta' };

const rec = await openRecorder({ outDir: OUT });
const AFTER_LIBRARY = path.join(OUT, 'state-library.json');
const AFTER_SESSION = path.join(OUT, 'state-session.json');
const drillsLocal = { ...TREENIT_LOCAL, 'matchops.training.segment': 'drills' };
const tab = (page) => page.getByTestId('home-tab-training');
// SHOTS=1: stills at the key steps (out/<video>/shot-*.png) for checking a take by eye; not part of the film.
const SHOTS = !!process.env.SHOTS;
const snap = (shot, n) => (SHOTS ? shot(n) : null);
// The run screen's one big button: Tauko / Jatka (active-toggle), Aloita kierros N (rasti-start-round), Seuraava: … (measure-next).
const bigButton = (page) => page.locator('[data-testid="active-toggle"],[data-testid="rasti-start-round"],[data-testid="measure-next"]').first();
const row = (page, name) => page.getByTestId('session-block').filter({ hasText: name }).first();

// 1-2: Home -> the Treenit tab (with its "Uusi" badge) -> the next practice -> the calendar -> plan it from the slot.
const homeLocal = { ...TREENIT_LOCAL }; delete homeLocal['matchops.training.tabSeen'];
await rec.scene('home', treenitBase(BACKUP), { only, local: homeLocal, now: MONDAY, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, hold, mark, orbit, scrollToSelector, scrollPanelTop, tapThroughLoad, shot }) => {
  mark(1); await hold(700); await snap(shot, 'home-0');
  await tap(tab(page), 500); await page.getByTestId('practice-hero-primary').waitFor({ timeout: 60000 }); await hold(500); await arm();
  await snap(shot, 'home-1');
  await orbit(page.getByTestId('practice-hero-body').locator('xpath=..')); await hold(300);
  mark(1.5); await scrollToSelector('[data-testid="training-calendar"]', 'start', 1200); await snap(shot, 'home-2');
  const grid = page.getByTestId('calendar-month-grid');
  await glide(grid.getByText('16', { exact: true }).first(), 800); await glide(grid.getByText('11', { exact: true }).first(), 800); await hold(400);
  mark(2); await scrollPanelTop('[data-testid="training-calendar"]', 900);
  await tap(page.getByTestId('practice-hero-primary'), 500); await hold(1000); await arm(); await snap(shot, 'home-3');
  await tapThroughLoad(page.getByText(T.planSlot, { exact: true }).first(), () => page.getByTestId('session-when').waitFor({ timeout: 60000 }), 600);
  await snap(shot, 'home-4');
  await glide(page.getByTestId('session-when'), 900); await glide(page.getByTestId('session-last-note'), 700).catch(() => {});
  await glideTo(300, 520, 300); await hold(1200);
});

// 3-3.8: the starter drills (cards, a look at the list), Rondo 5v2's picture, add it to the practice planned for Wednesday.
await rec.scene('library', treenitPlanned(BACKUP, PRACTICE_DAY), { only, local: drillsLocal, now: MONDAY, toasts: true, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, hold, mark, veiled, scrollToSelector, dump, shot }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('drill-view-starter').waitFor({ timeout: 60000 }); await hold(800); });
  mark(3); await tap(page.getByTestId('drill-view-starter'), 600); await hold(900); await arm(); await snap(shot, 'lib-1');
  await glide(page.getByTestId('starter-drills').locator('h2,h3').first(), 500).catch(() => {}); await glideTo(280, 560, 500); await hold(600);
  await tap(page.getByTestId('drill-layout-toggle'), 500); await hold(1200); await snap(shot, 'lib-2');
  await tap(page.getByTestId('drill-layout-toggle'), 400); await hold(900); await snap(shot, 'lib-3');
  mark(3.6); const card = page.getByRole('button', { name: new RegExp(T.rondo) }).first();
  await card.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(900);
  await tap(card, 600); await page.getByTestId('drill-detail').waitFor({ timeout: 30000 }); await hold(900); await arm();
  await glide(page.getByTestId('drill-detail-hero'), 1600); await scrollToSelector('[data-testid="drill-detail-points"]', 'center', 1300); await hold(1200); await snap(shot, 'lib-4');
  mark(3.8); await tap(page.getByTestId('drill-detail-add'), 700); await hold(1000); await arm(); await snap(shot, 'lib-5');
  await glide(page.getByTestId('add-to-session-row').first(), 900);
  await tap(page.getByTestId('add-to-session-row').first(), 400); await hold(2400); await snap(shot, 'lib-6');
  await dump(AFTER_LIBRARY, 'MatchOpsLocal');
});

// 4-4.8: the practice's timeline (seeded with the rest of the plan, 50 / 60), the warm-up from the picker dragged first
// (60 / 60), then a long press and two taps turn Rondo, Syöttökolmio and 1v1 into a rasti section (3 x 10 min).
const S4 = () => withSessionBlocks(fromTreenitDump(AFTER_LIBRARY), [
  starterBlock('blk_demo_triangle', 'starter_passing_triangle', 10), starterBlock('blk_demo_gates', 'starter_1v1_four_gates', 10),
  starterBlock('blk_demo_game', 'starter_4v4_with_keepers', 20)]);
await rec.scene('session', only && !only.includes('session') ? null : S4(), { only, local: TREENIT_LOCAL, now: MONDAY, toasts: true, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, drag, press, hold, mark, veiled, dump, shot }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('practice-hero-edit').waitFor({ timeout: 60000 }); await page.getByTestId('practice-hero-edit').click(); await page.getByTestId('session-total').waitFor({ timeout: 60000 }); await hold(700); });
  mark(4); await snap(shot, 'ses-1'); await glide(page.getByTestId('session-block').first(), 1100); await glide(page.getByTestId('session-total'), 1000);
  await tap(page.getByTestId('add-drill'), 600); await hold(900); await arm(); await snap(shot, 'ses-2');
  await tap(page.getByTestId('drill-picker-shelf-warmup'), 500); await hold(600);
  const warm = page.locator('[data-testid="drill-picker-starter"]').filter({ hasText: T.warmup }).first();
  await warm.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(600);
  await tap(warm, 500); await hold(1000); await snap(shot, 'ses-3');
  await tap(page.getByTestId('drill-picker-done'), 500); await hold(1000); await arm(); await snap(shot, 'ses-4');
  const handles = page.getByTestId('block-drag'); await handles.last().scrollIntoViewIfNeeded(); await hold(400);
  const hb = await handles.last().boundingBox(); const tb = await handles.first().boundingBox();
  await drag(hb.x + hb.width / 2, hb.y + hb.height / 2, tb.x + tb.width / 2, tb.y + tb.height / 2 - 12, { dur: 1400, holdEnd: 250, rest: 700 });
  await page.evaluate(() => document.querySelector('[data-testid="session-total"]')?.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(700);
  await glide(page.getByTestId('session-total'), 1100); await snap(shot, 'ses-5');
  mark(4.8); { const r = row(page, T.rondo); await r.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(700);
    const b = await r.boundingBox(); await press(b.x + b.width * 0.62, b.y + b.height / 2, 800, 700); }
  await page.getByTestId('selection-head').waitFor({ timeout: 10000 }); await arm(); await hold(500); await snap(shot, 'ses-6');
  await tap(row(page, T.triangle), 500); await hold(300);
  await tap(row(page, T.gates), 500); await hold(700); await snap(shot, 'ses-7');
  await tap(page.getByTestId('selection-rasti'), 600); await hold(1600); await arm(); await snap(shot, 'ses-8');
  await glide(page.getByTestId('rasti-section'), 1600); await snap(shot, 'ses-9');
  await tap(page.getByTestId('session-save'), 700); await hold(1500);
  await dump(AFTER_SESSION, 'MatchOpsLocal');
});

// 5-5.95: draw an own drill on a quarter: an area in metres, players, equipment, a pass, phase 2, play.
// Re-recorded on 15a9f2ee2 (r38: the area hint now reads "Paina kohtaa", a drawn area opens its sheet); runs only when asked for by name.
await rec.scene('draw', only && only.includes('draw') ? treenitBase(BACKUP) : null, { only: only || ['-'], local: drillsLocal, now: MONDAY, fast: true, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, tapAt, drag, hold, mark, veiled, boardPoint }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('drill-new-first').waitFor({ timeout: 60000 }); await page.getByTestId('drill-new-first').click();
    await page.getByTestId('drill-editor-diagram').waitFor({ timeout: 60000 }); await page.getByTestId('drill-editor-diagram').locator('button').first().click(); await page.getByTestId('diagram-start-area-quarter').waitFor({ timeout: 60000 }); await hold(600); });
  const tool = async (k) => { const sel = `[data-testid="diagram-tool-${k}"]`; await page.evaluate((sel) => { const el = document.querySelector(sel); let s = el?.parentElement; while (s && s.scrollWidth <= s.clientWidth + 2) s = s.parentElement; if (s && el) { const r = el.getBoundingClientRect(), sr = s.getBoundingClientRect(); if (r.left < sr.left + 8 || r.right > sr.right - 8) s.scrollTo({ left: s.scrollLeft + r.left - sr.left - sr.width / 2 + r.width / 2, behavior: 'smooth' }); } }, sel); await hold(450); await tap(page.locator(sel)); await hold(150); };
  const at = (x, y) => boardPoint(x, y);
  const place = async (x, y) => { const [px, py] = await at(x, y); await tapAt(px, py, 200); await hold(100); };
  const unselect = async () => { const b = page.getByRole('button', { name: ui.deselect }); if (await b.count() && await b.first().isVisible()) { await b.first().click(); await hold(200); } };
  mark(5); await tap(page.getByTestId('diagram-start-area-quarter'), 500); await hold(900);
  await tap(page.getByTestId('diagram-start-blank'), 400); await hold(700); await arm();
  mark(5.2); await tool('zone_rect');
  { const [x1, y1] = await at(10, 30), [x2, y2] = await at(58, 68.1); await drag(x1, y1, x2, y2, { dur: 1000, holdEnd: 1500, rest: 500, lead: 250 }); }
  await unselect();
  mark(5.4); await tool('playerA'); for (const p of [[20, 47], [30, 58], [40, 45]]) await place(...p);
  await tool('playerB'); for (const p of [[26, 40], [44, 55], [50, 62]]) await place(...p);
  await tool('gkA'); await place(34, 65); await hold(500);
  mark(5.6); await tool('goal_small'); await place(34, 73); await unselect();
  await tool('cone'); await place(14, 26); await place(54, 26); await unselect();
  await tool('coach'); await place(4, 50); await unselect();
  await tool('balls'); await place(5, 58); await unselect(); await hold(500);
  mark(5.8); await tool('pass');
  { const [x1, y1] = await at(30, 58), [x2, y2] = await at(40, 45); await drag(x1, y1, x2, y2, { dur: 800, holdEnd: 1300, rest: 400, lead: 250 }); }
  await unselect();
  mark(5.9); await tap(page.getByRole('button', { name: ui.addPhase }), 400); await hold(700); await arm();
  await tool('select');
  { const [x1, y1] = await at(40, 45), [x2, y2] = await at(46, 36); await drag(x1, y1, x2, y2, { dur: 700, holdEnd: 150, rest: 300, lead: 250 }); }
  await unselect();
  await tool('run');
  { const [x1, y1] = await at(20, 47), [x2, y2] = await at(24, 36); await drag(x1, y1, x2, y2, { dur: 700, holdEnd: 300, rest: 300, lead: 250 }); }
  await unselect(); await hold(100);
  mark(5.95); await tap(page.getByRole('button', { name: ui.play }).first(), 400); await glideTo(360, 700, 300); await hold(3000);
});

// 6-6.5: the practice card's rasti section, the share sheet, images for phones, the overview picture the app makes.
await rec.scene('share', only && !only.includes('share') ? null : fromTreenitDump(AFTER_SESSION), { only, local: TREENIT_LOCAL, now: MONDAY, startCur: [250, 640] }, async ({ page, arm, tap, glide, hold, mark, veiled, showShared, shot }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('practice-hero-primary').waitFor({ timeout: 60000 }); await page.getByTestId('practice-hero-primary').click(); await page.getByTestId('card-share').waitFor({ timeout: 60000 }); await hold(600); });
  mark(6); await snap(shot, 'share-1');
  const rasti = page.getByTestId('card-block-rasti').first();
  await rasti.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })).catch(() => {}); await hold(800);
  await glide(rasti, 1500); await snap(shot, 'share-2');
  await page.getByTestId('card-share').evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(700);
  await tap(page.getByTestId('card-share'), 700); await hold(1000); await arm(); await snap(shot, 'share-3');
  await glide(page.getByTestId('share-make-pdf'), 900); await glide(page.getByTestId('share-make-images'), 900);
  mark(6.5); await tap(page.getByTestId('share-make-images'), 600); await page.getByTestId('share-send').waitFor({ timeout: 60000 }); await hold(1500); await arm();
  await tap(page.getByTestId('share-send'), 600); await hold(500);
  // The overview, then one item large (the Rondo page): each drill gets its own clean page.
  await showShared(2600, 0, { keep: true }); await showShared(2800, 2);
});

// 7-9.8: the practice day; the clock is pinned at 17:29:56, so Aloita lands at about 17:30:00. Aloita; Tauko / Jatka in the warm-up; the rasti set (cue, Aloita kierros 1, VAIHTO!,
// Aloita kierros 2); the rest under dips; Lopeta; the summary's active time, its edit, the rating and the note.
// The pauses (script v2 1.1): 1:20 warm-up, about 0:40 at the set start, about 0:20 at the second change; no drinks break (owner r38: coaches rarely plan one).
// Time passes ON SCREEN (owner r38: no black dips): the clock races in small steps under a "+N min" pill.
// `at` runs taps at app times on the way (a pause pressed and released inside the fast-forward reads as
// sped-up footage). `since()` = the app clock since Aloita (real time + the jumps).
const skipper = ({ page, fastForward, ffBadge, hold }) => { let jumped = 0, t0 = Date.now();
  const since = () => Date.now() - t0 + jumped;
  const ff = async (t) => { const d = t - since(); if (d > 0) { jumped += d; await fastForward(d, { dip: false }); } };
  const skipTo = async (target, at = []) => { const from = since(); const m = Math.round((target - from) / 60_000);
    await ffBadge(true, m >= 1 ? `+${m} min` : `+${Math.round((target - from) / 1000)} s`); const steps = 30;
    for (let i = 1; i <= steps; i++) { const t = from + (target - from) * i / steps; while (at.length && at[0].t <= t) { const c = at.shift(); await ff(c.t); await c.fn(); } await ff(t); }
    await hold(500); await ffBadge(false); };
  return { start: () => { t0 = Date.now(); jumped = 0; }, since, skipTo }; };
const M = (m, s = 0) => m * 60_000 + s * 1000;

// 7-9.8: the planned run with a real practice's pauses (owner r38: 97 % is impossible, passing 80 % is a good
// result): explaining the warm-up 1:20, a ball chase 1:16, setting up the stations about 2:20, two changes,
// a ball chase in round 2 1:00, an unplanned water stop in 4v4 2:50 -> about 84 %, 7 pauses, the longest 2:50.
await rec.scene('run', only && !only.includes('run') ? null : fromTreenitDump(AFTER_SESSION), { only, local: TREENIT_LOCAL, now: `${PRACTICE_DAY}T17:29:56+02:00`, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, type, hold, mark, veiled, fastForward, ffBadge, shot, scrollToSelector }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('practice-hero-primary').waitFor({ timeout: 60000 }); await page.getByTestId('practice-hero-primary').click(); await page.getByTestId('timer-start').waitFor({ timeout: 60000 }); await hold(600); });
  const sk = skipper({ page, fastForward, ffBadge, hold }); const { skipTo } = sk;
  const press = (label) => async () => { await page.getByTestId('active-toggle').click(); await hold(250); };
  mark(7); await tap(page.getByTestId('timer-start'), 700); sk.start(); await page.getByTestId('timer-remaining').waitFor({ timeout: 30000 }); await hold(1500); await arm();
  await snap(shot, 'run-1'); await glide(page.getByTestId('measure-line'), 1600);
  // Explaining the warm-up (0:20-1:40), then on to 8:30.
  await skipTo(M(8, 30), [{ t: M(0, 20), fn: press() }, { t: M(1, 40), fn: press() }]); await hold(900);
  mark(7.3); await tap(bigButton(page), 700); await hold(2200); await snap(shot, 'run-2');
  await skipTo(M(9, 46)); await hold(700);
  await tap(bigButton(page), 700); await hold(1500); await snap(shot, 'run-3');
  // The warm-up runs out on screen (about 10 s), then the set-start cue.
  await page.getByTestId('rasti-set-cue').waitFor({ timeout: 30000 });
  mark(8); await arm(); await hold(2200); await snap(shot, 'run-4');
  await tap(page.getByTestId('rasti-set-cue'), 300); await hold(1200); await snap(shot, 'run-5');
  // Setting up the stations (the set-start pause runs to 12:20), round 1, to its last seconds (amber), VAIHTO!
  await skipTo(M(20) - 7_000, [{ t: M(12, 20), fn: async () => { await page.getByTestId('rasti-start-round').click(); await hold(300); } }]);
  await page.getByTestId('rasti-flash').waitFor({ timeout: 15000 }); await hold(2600); await snap(shot, 'run-8');
  await tap(page.getByTestId('rasti-flash'), 300); await page.getByTestId('rasti-flash').waitFor({ state: 'detached', timeout: 10000 });
  mark(8.5); await hold(1800); await snap(shot, 'run-9');
  await tap(page.getByTestId('rasti-start-round'), 600); await hold(1800); await snap(shot, 'run-10');
  // One fast-forward: a ball chase in round 2, the change (0:50), round 3, into the closing game; a stop there.
  const closeFlash = async () => { const f = page.getByTestId('rasti-flash'); if (await f.isVisible().catch(() => false)) { await f.click().catch(() => {}); await hold(150); } };
  await skipTo(M(40, 40), [{ t: M(24), fn: press() }, { t: M(25), fn: press() },
    { t: M(30, 1), fn: async () => { await page.getByTestId('rasti-flash').waitFor({ timeout: 15000 }); await hold(250); await page.getByTestId('rasti-flash').click(); await hold(150); } },
    { t: M(30, 50), fn: async () => { await page.getByTestId('rasti-start-round').click(); await hold(200); } },
    { t: M(40, 2), fn: async () => { await hold(300); await closeFlash(); } }]);
  await closeFlash(); await hold(3000); await snap(shot, 'run-11');
  // An unplanned water stop in 4v4 (47:00-49:50), on to the end.
  await skipTo(M(60) - 4_000, [{ t: M(47), fn: press() }, { t: M(49, 50), fn: press() }]); await hold(6000); await snap(shot, 'run-13');
  if (await page.getByTestId('timer-stop').isVisible().catch(() => false)) {
    await tap(page.getByTestId('timer-stop'), 700); await hold(900); await arm(); await snap(shot, 'run-14');
    await tap(page.getByRole('button', { name: T.stop, exact: true }).last(), 500); await hold(1000); await arm(); }
  mark(9); await page.getByTestId('active-card').waitFor({ timeout: 30000 }); await arm(); await hold(600); await snap(shot, 'run-15');
  await glide(page.getByTestId('active-card-pct'), 1800);
  mark(9.2); await scrollToSelector('[data-testid="active-card"]', 'end', 1600); await hold(1500); await snap(shot, 'run-16');
  mark(9.5); await tap(page.getByTestId('active-edit'), 700); await hold(1300); await arm(); await snap(shot, 'run-17');
  await tap(page.getByTestId('seam-pause').first(), 700); await hold(1000); await snap(shot, 'run-18');
  await tap(page.getByTestId('seam-minus'), 600); await hold(1500); await snap(shot, 'run-19');
  await tap(page.getByTestId('editor-save'), 700); await hold(1800); await arm(); await snap(shot, 'run-20');
  mark(9.8); await page.getByTestId('summary-rating-good').evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(900);
  await tap(page.getByTestId('summary-rating-good'), 600); await hold(400);
  await type(page.getByTestId('summary-note'), T.note); await hold(900); await snap(shot, 'run-21');
  await tap(page.getByTestId('summary-save'), 700); await hold(1500); await snap(shot, 'run-22');
});

// 10: the clock without a plan: Tapahtumat -> Mittaa aktiivinen aika -> one press, Aloita treeni.
await rec.scene('clock', treenitBase(BACKUP), { only, local: TREENIT_LOCAL, now: `${PRACTICE_DAY}T17:29:40+02:00`, startCur: [250, 640] }, async ({ page, arm, tap, glide, hold, mark, veiled, shot, fastForward, ffBadge }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('active-clock-row').waitFor({ timeout: 60000 });
    await page.getByTestId('active-clock-row').evaluate((el) => el.scrollIntoView({ block: 'center' })); await hold(600); });
  mark(10); await snap(shot, 'clock-1'); await tap(page.getByTestId('active-clock-row'), 700); await page.getByTestId('active-clock-start').waitFor({ timeout: 30000 }); await hold(1200); await arm(); await snap(shot, 'clock-2');
  await tap(page.getByTestId('active-clock-start'), 700); const sk = skipper({ page, fastForward, ffBadge, hold }); sk.start(); await hold(1800);
  // Two pauses on the way (owner r38: a real practice is never 100 %): 2:40-4:20 and 6:10-7:00 -> about 80 % at 12 min.
  const press = async () => { await page.getByTestId('active-clock-controls').locator('button').first().click(); await hold(250); };
  await sk.skipTo(M(12), [{ t: M(2, 40), fn: press }, { t: M(4, 20), fn: press }, { t: M(6, 10), fn: press }, { t: M(7), fn: press }]); await hold(3200); await snap(shot, 'clock-3');
});
await rec.close();
