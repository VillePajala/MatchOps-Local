/**
 * Video 1 "Treenit" (about 100 s, silent; vertical, a 16:9 copy and a 30 s vertical cut): the Treenit
 * tab and its next practice, the slots in the calendar, planning the practice from its slot with a
 * theme, the 45 starter drills with a filter, a drill's picture and adding it to the practice, the
 * timeline (drag the warm-up first, a drinks break, the total), drawing an own drill (area in metres,
 * players, equipment, a pass, phase 2, play), sharing the practice as images, and the practice run on
 * the pitch with its summary. Plan: ~/matchops-design/video-treenit/plan.md.
 *
 * Every recording runs on a pinned clock (Monday 14.12.2026 15:00; the run on the practice day), so
 * the film's "today" never depends on the recording day. Local mode, the fictional demo club.
 *
 * Usage: node scenes/treenit.mjs [home,library,session,draw,share,run]
 */
import fs from 'node:fs';
import path from 'node:path';
import { openRecorder } from '../lib/recorder.mjs';
import { LANG, ui, outDirFor } from '../lib/ui.mjs';
import { treenitBase, treenitPlanned, fromTreenitDump, TREENIT_LOCAL } from '../lib/seeds.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = outDirFor(ROOT.replace(/\/$/, ''), 'treenit');
const only = process.argv[2] ? process.argv[2].split(',') : null;
const BACKUP = path.join(process.env.PROMO_OUT || ROOT, 'out', 'demo-backup.json');
// The demo is anchored on Monday 14.12.2026 (DEMO_DATE in run.sh): the fixture Tuesday, the slots Wednesday and Friday.
const MONDAY = '2026-12-14T15:00:00+02:00';
const PRACTICE_DAY = '2026-12-16';

const CAPTIONS_FI = {
  '1': 'Seuraava treeni näkyy heti',
  '1.5': 'Treenivuorot ja ottelut samassa kalenterissa',
  '2': { text: 'Aika ja paikka tulevat treenivuorosta', pos: 'top' },
  '2.5': 'Valitse treenin teema',
  '3': '45 valmista harjoitetta kuvineen',
  '3.3': { text: 'Suodata iän ja tyypin mukaan', pos: 'top' },
  '3.6': 'Jokaisessa harjoitteessa kuva ja ohjeet',
  '3.8': { text: 'Lisää harjoite treeniin', pos: 'top' },
  '4': 'Harjoitteet aikajanalla',
  '4.3': { text: 'Lämmittely alkuun vetämällä', pos: 'top' },
  '4.6': { text: 'Juomatauko väliin, kokonaisaika päivittyy', pos: 'top' },
  '5': { text: 'Piirrä oma harjoite: valitse kenttä', pos: 'upper' },
  '5.2': { text: 'Vedä alue, koko näkyy metreinä', pos: 'upper' },
  '5.4': { text: 'Pelaajat ja maalivahti napautuksella', pos: 'upper' },
  '5.6': { text: 'Kartiot, maali, valmentaja ja pallot', pos: 'upper' },
  '5.8': { text: 'Syöttö pelaajalta toiselle, pituus metreinä', pos: 'upper' },
  '5.9': { text: 'Vaihe 2: siirrä pelaaja ja piirrä juoksu', pos: 'upper' },
  '5.95': { text: 'Näytä liike pelaajille animaationa', pos: 'upper' },
  '6': { text: 'Jaa treeni: PDF tai kuvat puhelimeen', pos: 'top' },
  '6.5': 'Kuvat aukeavat kentällä ilman PDF-lukijaa',
  '7': 'Kentällä harjoitteen aika kulkee itsestään',
  '7.5': 'Seuraava harjoite yhdellä napautuksella',
  '7.8': { text: 'Lopuksi yhteenveto ja muistiinpano ensi kertaan', pos: 'top' },
};
const CAPTIONS_EN = {
  '1': 'The next practice, right at the top',
  '1.5': 'Practice slots and matches in one calendar',
  '2': { text: 'Time and place come from the slot', pos: 'top' },
  '2.5': 'Pick the theme',
  '3': '45 ready-made drills, each with a picture',
  '3.3': { text: 'Filter by age and type', pos: 'top' },
  '3.6': 'Every drill has a picture and instructions',
  '3.8': { text: 'Add it to the practice', pos: 'top' },
  '4': 'The drills on a timeline',
  '4.3': { text: 'Drag the warm-up to the start', pos: 'top' },
  '4.6': { text: 'A drinks break in between, and the total updates', pos: 'top' },
  '5': { text: 'Draw your own drill: pick the pitch', pos: 'upper' },
  '5.2': { text: 'Drag an area, its size shows in metres', pos: 'upper' },
  '5.4': { text: 'Players and a keeper with a tap', pos: 'upper' },
  '5.6': { text: 'Cones, a goal, the coach and the balls', pos: 'upper' },
  '5.8': { text: 'A pass from player to player, length in metres', pos: 'upper' },
  '5.9': { text: 'Phase 2: move a player and draw the run', pos: 'upper' },
  '5.95': { text: 'Show the players the movement as an animation', pos: 'upper' },
  '6': { text: 'Share the practice: a PDF or images for phones', pos: 'top' },
  '6.5': 'The images open on the pitch, no PDF reader needed',
  '7': 'On the pitch, the drill timer runs by itself',
  '7.5': 'Next drill in one tap',
  '7.8': { text: 'Then a summary and a note for next time', pos: 'top' },
};
export const CAPTIONS = LANG === 'en' ? CAPTIONS_EN : CAPTIONS_FI;
if (!process.env.NO_CAPTIONS_JSON) { fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify(CAPTIONS, null, 1)); }

const T = LANG === 'en'
  ? { theme: 'Passing', rondo: 'Rondo 5v2', warmup: 'Warm-up movements in lanes', game: '4v4 with goalkeepers', smallGames: 'Small-sided games & rondos', age: '10–12', note: 'Finding the free player', planSlot: 'Plan a practice session', stop: 'Stop', shelfWarmup: 'Warm-up & ball routines', shelfGames: 'Games' }
  : { theme: 'Syöttäminen', rondo: 'Rondo 5v2', warmup: 'Lämmittelyliikkeet radoilla', game: '4v4 + maalivahdit', smallGames: 'Pienpelit ja rondot', age: '10–12', note: 'Vapaan pelaajan löytäminen', planSlot: 'Suunnittele harjoitustapahtuma', stop: 'Lopeta', shelfWarmup: 'Lämmittely ja pallorutiinit', shelfGames: 'Pelit' };

const rec = await openRecorder({ outDir: OUT });
const AFTER_LIBRARY = path.join(OUT, 'state-library.json');
const AFTER_SESSION = path.join(OUT, 'state-session.json');
const drillsLocal = { ...TREENIT_LOCAL, 'matchops.training.segment': 'drills' };
const tab = (page) => page.getByTestId('home-tab-training');

// 1-2.5: Home -> the Treenit tab (with its "Uusi" badge) -> the next practice -> the calendar -> plan it from the slot -> a theme.
const homeLocal = { ...TREENIT_LOCAL }; delete homeLocal['matchops.training.tabSeen'];
await rec.scene('home', treenitBase(BACKUP), { only, local: homeLocal, now: MONDAY, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, hold, mark, orbit, scrollToSelector, scrollPanelTop, tapThroughLoad }) => {
  mark(1); await hold(700);
  await tap(tab(page), 500); await page.getByTestId('practice-hero-primary').waitFor({ timeout: 60000 }); await hold(500); await arm();
  await orbit(page.getByTestId('practice-hero-body').locator('xpath=..')); await hold(300);
  mark(1.5); await scrollToSelector('[data-testid="training-calendar"]', 'start', 1200);
  const grid = page.getByTestId('calendar-month-grid');
  await glide(grid.getByText('16', { exact: true }).first(), 800); await glide(grid.getByText('11', { exact: true }).first(), 800); await hold(400);
  mark(2); await scrollPanelTop('[data-testid="training-calendar"]', 900);
  await tap(page.getByTestId('practice-hero-primary'), 500); await hold(1000); await arm();
  await tapThroughLoad(page.getByText(T.planSlot, { exact: true }).first(), () => page.getByTestId('session-theme-chips').waitFor({ timeout: 60000 }), 600);
  await glide(page.getByTestId('session-last-note'), 700); await glide(page.getByTestId('session-when'), 900);
  mark(2.5); await tap(page.getByTestId('session-theme-chip').filter({ hasText: T.theme }).first(), 500); await hold(500);
  await glideTo(300, 520, 300); await hold(1500);
});

// 3-3.8: the starter drills, a filter, Rondo 5v2's picture, add it to the practice planned for Wednesday.
// Shows the drill page's full-screen button: record after r22 (the round icon button) is on the branch.
await rec.scene('library', treenitPlanned(BACKUP, PRACTICE_DAY), { only, local: drillsLocal, now: MONDAY, toasts: true, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, hold, mark, orbit, veiled, scrollToSelector, dump }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('drill-view-starter').waitFor({ timeout: 60000 }); await hold(800); });
  mark(3); await tap(page.getByTestId('drill-view-starter'), 600); await hold(700); await arm();
  await glide(page.getByTestId('starter-drills').locator('h2,h3').first(), 500).catch(() => {}); await glideTo(280, 560, 600); await hold(900);
  mark(3.3); await tap(page.getByTestId('drill-filter-open'), 600); await hold(900); await arm();
  const sheet = page.getByTestId('library-filter-sheet');
  await tap(sheet.getByRole('button', { name: T.age, exact: true }).first(), 600); await hold(500);
  await tap(sheet.getByRole('button', { name: T.smallGames }).first(), 600); await hold(900);
  await tap(page.getByTestId('filter-done'), 600); await hold(1100); await arm();
  mark(3.6); const card = page.getByRole('button', { name: new RegExp(T.rondo) }).first();
  await card.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(900);
  await tap(card, 600); await page.getByTestId('drill-detail').waitFor({ timeout: 30000 }); await hold(900); await arm();
  await glide(page.getByTestId('drill-detail-hero'), 1600); await scrollToSelector('[data-testid="drill-detail-points"]', 'center', 1300); await hold(1200);
  mark(3.8); await tap(page.getByTestId('drill-detail-add'), 700); await hold(1000); await arm();
  await glide(page.getByTestId('add-to-session-row').first(), 900);
  await tap(page.getByTestId('add-to-session-row').first(), 400); await hold(2400);
  await dump(AFTER_LIBRARY, 'MatchOpsLocal');
});

// 4-4.6: the practice's timeline: the warm-up from the picker dragged first, a drinks break, the game, the total.
const S4 = () => { const d = fromTreenitDump(AFTER_LIBRARY); return d; };
await rec.scene('session', only && !only.includes('session') ? null : S4(), { only, local: TREENIT_LOCAL, now: MONDAY, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, drag, hold, mark, veiled, dump, scrollRow }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('practice-hero-edit').waitFor({ timeout: 60000 }); await page.getByTestId('practice-hero-edit').click(); await page.getByTestId('session-total').waitFor({ timeout: 60000 }); await hold(700); });
  mark(4); await glide(page.getByTestId('session-block').first(), 1300); await glide(page.getByTestId('session-total'), 1200);
  mark(4.3); await tap(page.getByTestId('add-drill'), 600); await hold(800); await arm();
  const shelf = page.getByTestId('drill-picker-shelves');
  await tap(shelf.getByRole('button', { name: T.shelfWarmup }).first(), 500).catch(() => {}); await hold(400);
  const warm = page.getByRole('button', { name: new RegExp('^' + T.warmup) }).first();
  await warm.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(600);
  await tap(warm, 500); await hold(900); await arm();
  const handles = page.getByTestId('block-drag'); const hb = await handles.last().boundingBox(); const tb = await handles.first().boundingBox();
  await drag(hb.x + hb.width / 2, hb.y + hb.height / 2, tb.x + tb.width / 2, tb.y + tb.height / 2 - 12, { dur: 1100, holdEnd: 200, rest: 600 });
  mark(4.6); await tap(page.getByTestId('add-break'), 600); await hold(700);
  await tap(page.getByTestId('add-drill'), 600); await hold(800); await arm();
  await tap(shelf.getByRole('button', { name: T.shelfGames, exact: true }).first(), 500).catch(() => {}); await hold(400);
  const game = page.getByRole('button', { name: new RegExp('^' + T.game.replace('+', '\\+')) }).first();
  await game.evaluate((el) => el.scrollIntoView({ block: 'center', behavior: 'smooth' })); await hold(600);
  await tap(game, 500); await hold(900); await arm();
  await glide(page.getByTestId('session-total'), 1600);
  await tap(page.getByTestId('session-save'), 700); await hold(1500);
  await dump(AFTER_SESSION, 'MatchOpsLocal');
});

// 5-5.95: draw an own drill on a quarter: an area in metres, players, equipment, a pass, phase 2, play.
await rec.scene('draw', treenitBase(BACKUP), { only, local: drillsLocal, now: MONDAY, fast: true, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, tapAt, drag, hold, mark, veiled, boardPoint, scrollRow, shot }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('drill-new-first').waitFor({ timeout: 60000 }); await page.getByTestId('drill-new-first').click();
    await page.getByTestId('drill-editor-diagram').waitFor({ timeout: 60000 }); await page.getByTestId('drill-editor-diagram').locator('button').first().click(); await page.getByTestId('diagram-start-area-quarter').waitFor({ timeout: 60000 }); await hold(600); });
  const tool = async (k) => { const sel = `[data-testid="diagram-tool-${k}"]`; await page.evaluate((sel) => { const el = document.querySelector(sel); const row = el?.closest('[data-testid="diagram-magnet-row"]') || el?.parentElement; let s = el?.parentElement; while (s && s.scrollWidth <= s.clientWidth + 2) s = s.parentElement; if (s && el) { const r = el.getBoundingClientRect(), sr = s.getBoundingClientRect(); if (r.left < sr.left + 8 || r.right > sr.right - 8) s.scrollTo({ left: s.scrollLeft + r.left - sr.left - sr.width / 2 + r.width / 2, behavior: 'smooth' }); } }, sel); await hold(450); await tap(page.locator(sel)); await hold(150); };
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

// 6-6.5: the practice's share sheet, images for phones, the overview picture the app makes.
await rec.scene('share', only && !only.includes('share') ? null : fromTreenitDump(AFTER_SESSION), { only, local: TREENIT_LOCAL, now: MONDAY, startCur: [250, 640] }, async ({ page, arm, tap, glide, hold, mark, orbit, veiled, showShared }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('practice-hero-primary').waitFor({ timeout: 60000 }); await page.getByTestId('practice-hero-primary').click(); await page.getByTestId('card-share').waitFor({ timeout: 60000 }); await hold(600); });
  mark(6); await tap(page.getByTestId('card-share'), 700); await hold(1000); await arm();
  await glide(page.getByTestId('share-make-pdf'), 1100); await glide(page.getByTestId('share-make-images'), 1100);
  mark(6.5); await tap(page.getByTestId('share-make-images'), 600); await page.getByTestId('share-send').waitFor({ timeout: 60000 }); await hold(1500); await arm();
  await tap(page.getByTestId('share-send'), 600); await hold(500);
  await showShared(2800);
});

// 7-7.8: the practice day, 17:29:40: Aloita, the timer runs out and moves on, Seuraava, Lopeta, the summary.
await rec.scene('run', only && !only.includes('run') ? null : fromTreenitDump(AFTER_SESSION), { only, local: TREENIT_LOCAL, now: `${PRACTICE_DAY}T17:29:40+02:00`, startCur: [250, 640] }, async ({ page, arm, tap, glide, glideTo, type, hold, mark, veiled, fastForward }) => {
  await veiled(async () => { await tab(page).click(); await page.getByTestId('practice-hero-primary').waitFor({ timeout: 60000 }); await page.getByTestId('practice-hero-primary').click(); await page.getByTestId('timer-start').waitFor({ timeout: 60000 }); await hold(600); });
  mark(7); await tap(page.getByTestId('timer-start'), 700); await page.getByTestId('timer-remaining').waitFor({ timeout: 30000 }); await hold(1800); await arm();
  await fastForward(592_000 - 2000); await glide(page.getByTestId('timer-remaining'), 400); await hold(9000);
  mark(7.5); await fastForward(600_000); await hold(1400);
  await tap(page.getByTestId('timer-next'), 700); await hold(1500);
  // Run the last drill out (a drill stopped early does not count as done); the summary may open by itself.
  await fastForward(1_203_000); await hold(1500);
  if (await page.getByTestId('timer-stop').isVisible().catch(() => false)) {
    await tap(page.getByTestId('timer-stop'), 700); await hold(900); await arm();
    await tap(page.getByRole('button', { name: T.stop, exact: true }).last(), 500); await hold(1000); await arm(); }
  mark(7.8); await page.getByTestId('summary-tiles').waitFor({ timeout: 30000 }); await glide(page.getByTestId('summary-tiles'), 1500);
  await tap(page.getByTestId('summary-rating-good'), 600); await hold(400);
  await type(page.getByTestId('summary-note'), T.note); await hold(900);
  await tap(page.getByTestId('summary-save'), 700); await hold(1500);
});
await rec.close();
