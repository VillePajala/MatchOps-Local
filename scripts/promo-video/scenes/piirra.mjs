/**
 * Video 2 "Piirrä harjoite" (about 2 min, silent, 16:9 side-caption layout): a calm walkthrough of the drill
 * diagram editor, one chapter per recording, each on its own seeded own drill so the chapters never depend
 * on each other: the pitch (area, eighth piece, grid size), players, equipment, areas, arrows, precision
 * (guides, even gaps, lock), phases, and text, undo and sharing. The editor's drawing is the one place in
 * the app that is dragged (players on the match field are select-and-place). Plan: ~/matchops-design/video-treenit/plan.md.
 *
 * Usage: node scenes/piirra.mjs [kentta,pelaajat,valineet,alueet,nuolet,tarkkuus,vaiheet,teksti]
 */
import fs from 'node:fs';
import path from 'node:path';
import { openRecorder } from '../lib/recorder.mjs';
import { LANG, ui, outDirFor } from '../lib/ui.mjs';
import { treenitBase, withDrills, TREENIT_LOCAL } from '../lib/seeds.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = outDirFor(ROOT.replace(/\/$/, ''), 'piirra');
const only = process.argv[2] ? process.argv[2].split(',') : null;
const BACKUP = path.join(process.env.PROMO_OUT || ROOT, 'out', 'demo-backup.json');
const MONDAY = '2026-12-14T15:00:00+02:00';
const EN = LANG === 'en';

const CAPTIONS_FI = {
  '1': 'Valitse ensin kenttä',
  '1.3': 'Napauta kohta, jossa harjoite tehdään',
  '1.5': 'Kentän voi vaihtaa myöhemmin',
  '1.7': 'Ruudun koko metreinä',
  '2': 'Valitse joukkue ja napauta kenttää',
  '2.5': 'Napauta pelaajaa: vaihda joukkue tai lisää numero',
  '2.7': 'Pitkä painallus valitsee useita',
  '2.8': 'Riviin, jonoon ja numerot yhdellä napautuksella',
  '3': 'Kaikki välineet ovat yhdellä rivillä',
  '3.3': 'Valitse merkki: muuta kokoa ja käännä',
  '4': 'Vedä alue, koko näkyy metreinä',
  '4.3': 'Muuta kokoa kulmista ja reunoista',
  '4.7': 'Valitse väri ja sävy',
  '5': 'Syöttö, kuljetus ja juoksu: vedä pelaajasta',
  '5.3': 'Taivuta nuoli keskikohdasta',
  '5.8': 'Numeroi nuolet järjestykseen',
  '6': 'Apuviivat näyttävät, kun merkit ovat linjassa',
  '6.3': 'Valitse useita vetämällä, sitten tasavälein',
  '6.5': 'Lukitse: merkki pysyy paikallaan',
  '7': 'Lisää vaihe: se alkaa kopiona edellisestä',
  '7.3': 'Siirrä pelaajat ja pallo, piirrä uudet nuolet',
  '7.6': 'Toista, niin liike näkyy animaationa',
  '8': 'Kirjoita teksti kentälle',
  '8.3': 'Kumoa peruu edellisen muutoksen',
  '8.6': 'Tallenna ja jaa kuva',
};
const CAPTIONS_EN = {
  '1': 'First pick the pitch',
  '1.3': 'Tap where on the pitch the drill is played',
  '1.5': 'You can change the pitch later',
  '1.7': 'The grid size in metres',
  '2': 'Pick a team and tap the pitch',
  '2.5': 'Tap a player: change the team or add a number',
  '2.7': 'A long press selects several',
  '2.8': 'In a row, in a column, numbered in one tap',
  '3': 'All the equipment sits on one row',
  '3.3': 'Select a mark: resize and turn it',
  '4': 'Drag an area, its size shows in metres',
  '4.3': 'Resize from the corners and edges',
  '4.7': 'Pick the colour and the shading',
  '5': 'Pass, dribble and run: drag from a player',
  '5.3': 'Bend the arrow from its middle',
  '5.8': 'Number the arrows in order',
  '6': 'Guides show when marks line up',
  '6.3': 'Drag over several, then even gaps',
  '6.5': 'Lock it: the mark stays put',
  '7': 'Add a phase: it starts as a copy of the last',
  '7.3': 'Move the players and the ball, draw new arrows',
  '7.6': 'Play it to see the movement',
  '8': 'Write a text on the pitch',
  '8.3': 'Undo takes back the last change',
  '8.6': 'Save it and share the picture',
};
export const CAPTIONS = EN ? CAPTIONS_EN : CAPTIONS_FI;
fs.mkdirSync(OUT, { recursive: true }); fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify(CAPTIONS, null, 1));

// ---- the seeded own drills (quarter: x 0..68 across = 34 m, y 0..100 along = 52.5 m) ----
const Q = (extra) => ({ v: 2, area: 'quarter', sizes: 2, players: [], objects: [], arrows: [], zones: [], texts: [], ...extra });
const pl = (id, x, y, side = 'A', more = {}) => ({ id, x, y, side, ...more });
const ob = (id, type, x, y, more = {}) => ({ id, type, x, y, ...more });
const DRILLS = {
  empty: { id: 'drill_v2_empty', name: EN ? 'Players' : 'Pelaajat', diagram: Q({}) },
  kit: { id: 'drill_v2_kit', name: EN ? 'Equipment' : 'Välineet', diagram: Q({ players: [pl('p1', 22, 62), pl('p2', 30, 52), pl('p3', 22, 42)] }) },
  zone: { id: 'drill_v2_zone', name: EN ? 'Areas' : 'Alueet', diagram: Q({ players: [pl('p1', 20, 30), pl('p2', 48, 30, 'B')] }) },
  arrows: { id: 'drill_v2_arrows', name: EN ? 'Arrows' : 'Nuolet', diagram: Q({
    players: [pl('p1', 20, 80), pl('p2', 48, 62), pl('p3', 34, 36)],
    objects: [ob('c1', 'cone', 30, 72), ob('c2', 'cone', 38, 64), ob('c3', 'cone', 30, 56), ob('c4', 'cone', 38, 48), ob('b1', 'ball', 22.5, 77.5)] }) },
  precise: { id: 'drill_v2_precise', name: EN ? 'Precision' : 'Tarkkuus', diagram: Q({
    objects: [ob('c1', 'cone', 12, 70), ob('c2', 'cone', 21, 71.5), ob('c3', 'cone', 33, 69.5), ob('c4', 'cone', 41, 70.8), ob('c5', 'cone', 56, 70), ob('g1', 'goal_small', 34, 22)],
    zones: [{ kind: 'rect', x: 10, y: 30, w: 48, h: 28 }] }) },
  phases: { id: 'drill_v2_phases', name: EN ? '2v1 to a small goal' : '2v1 pikkumaaliin', diagram: Q({
    players: [pl('a1', 24, 72), pl('a2', 46, 66), pl('b1', 34, 48, 'B')],
    objects: [ob('ball', 'ball', 26.5, 69.5), ob('g1', 'goal_small', 34, 24)],
    arrows: [{ kind: 'pass', from: [26, 70], to: [44, 65] }] }) },
};
// Chapter 8: the finished 2v1 with its second phase (the ball moved on, a dribble to goal).
DRILLS.text = { id: 'drill_v2_text', name: EN ? '2v1 to goal' : '2v1 maalille', diagram: { ...DRILLS.phases.diagram,
  phases: [{ at: { a1: { x: 24, y: 72 }, a2: { x: 44, y: 52 }, b1: { x: 36, y: 40 }, ball: { x: 42.5, y: 54.5 }, g1: { x: 34, y: 24 } }, arrows: [{ kind: 'drib', from: [44, 50], to: [40, 28] }] }] }, durationMinutes: 10, description: '' };
const state = (key) => withDrills(treenitBase(BACKUP), [DRILLS[key]]);
const local = { ...TREENIT_LOCAL, 'matchops.training.segment': 'drills' };

const rec = await openRecorder({ outDir: OUT });
const tab = (page) => page.getByTestId('home-tab-training');

/** Shared editor helpers for one recording's harness. */
function tools(h) {
  const { page, tap, hold } = h;
  const tool = async (k) => { const sel = `[data-testid="diagram-tool-${k}"]`;
    await page.evaluate((sel) => { const el = document.querySelector(sel); let s = el?.parentElement; while (s && s.scrollWidth <= s.clientWidth + 2) s = s.parentElement;
      if (s && el) { const r = el.getBoundingClientRect(), sr = s.getBoundingClientRect(); if (r.left < sr.left + 8 || r.right > sr.right - 8) { s.scrollTo({ left: s.scrollLeft + r.left - sr.left - sr.width / 2 + r.width / 2, behavior: 'smooth' }); return true; } } return false; }, sel)
      .then((moved) => moved && hold(550)); await tap(page.locator(sel), 450); await hold(150); };
  const at = (x, y) => h.boardPoint(x, y);
  const place = async (x, y, rest = 300) => { const [px, py] = await at(x, y); await h.tapAt(px, py, rest); await hold(150); };
  const unselect = async () => { const b = page.getByRole('button', { name: ui.deselect }); if (await b.count() && await b.first().isVisible()) { await tap(b.first(), 300); await hold(300); } };
  const dragU = async (a, b, o = {}) => { const [x1, y1] = await at(...a), [x2, y2] = await at(...b); const via = []; for (const p of o.via || []) via.push(await at(...p)); await h.drag(x1, y1, x2, y2, { lead: 400, ...o, path: via }); };
  /** Open a seeded own drill's picture in the editor, all under the veil. */
  const openDrill = (name) => h.veiled(async () => {
    await tab(page).click(); await page.getByTestId('drill-view-own').waitFor({ timeout: 90000 }); await page.getByTestId('drill-view-own').click(); await hold(500);
    await page.getByRole('button', { name: new RegExp(name) }).first().click(); await page.getByTestId('drill-detail-edit').waitFor({ timeout: 60000 }); await page.getByTestId('drill-detail-edit').click();
    await page.getByTestId('drill-editor-diagram').waitFor({ timeout: 60000 }); await page.getByTestId('drill-editor-diagram').locator('button').first().click();
    await page.getByTestId('drill-diagram-box').waitFor({ timeout: 60000 }); await hold(800);
    const blank = page.getByTestId('diagram-start-blank'); if (await blank.isVisible().catch(() => false)) { await blank.click(); await hold(800); } });
  return { tool, at, place, unselect, dragU, openDrill };
}

// 1 Kenttä: the start card (five areas, the eighth's piece), Ruutu and its size, change the pitch later.
await rec.scene('kentta', state('empty'), { only, local, now: MONDAY, startCur: [250, 640] }, async (h) => {
  const { page, tap, glide, glideTo, hold, mark, arm, shot } = h; const { unselect } = tools(h);
  await h.veiled(async () => { await tab(page).click(); await page.getByTestId('drill-view-own').waitFor({ timeout: 90000 }); await page.getByTestId('drill-view-own').click(); await hold(400);
    await page.getByTestId('drill-new').click(); await page.getByTestId('drill-editor-diagram').waitFor({ timeout: 60000 }); await page.getByTestId('drill-editor-diagram').locator('button').first().click();
    await page.getByTestId('diagram-start-area-grid').waitFor({ timeout: 60000 }); await hold(1200); });
  mark(1); for (const a of ['full', 'half', 'quarter', 'eighth', 'grid']) await glide(page.getByTestId(`diagram-start-area-${a}`), 300, 250); await hold(300);
  mark(1.3); await tap(page.getByTestId('diagram-start-area-eighth'), 600); await hold(1300);
  await h.glideTo(70, 330, 300); await h.glideTo(120, 238, 700); await h.tapAt(120, 238, 200); await hold(1600); await arm();
  mark(1.5); await tap(page.getByTestId('diagram-actions-open'), 600); await hold(1000); await arm();
  await tap(page.getByTestId('diagram-area-grid'), 600); await hold(1200);
  mark(1.7); await tap(page.getByTestId('diagram-actions-open'), 600); await hold(900); await arm();
  await glide(page.getByTestId('diagram-grid-size-value'), 700); await tap(page.getByTestId('diagram-grid-size-30x20'), 600); await hold(1200);
  await tap(page.getByTestId('diagram-actions-open'), 400); await hold(600); await glideTo(200, 420, 300); await hold(1400);
});

// 2 Pelaajat: a team magnet and taps, the keeper and the neutral, a player's panel, a long press, line them up.
await rec.scene('pelaajat', state('empty'), { only, local, now: MONDAY, startCur: [250, 640] }, async (h) => {
  const { page, tap, glide, glideTo, hold, mark, arm, shot } = h; const { tool, at, place, unselect, openDrill } = tools(h);
  await openDrill(DRILLS.empty.name);
  mark(2); await hold(300); await tool('playerA'); for (const p of [[18, 70], [34, 62], [50, 70]]) await place(...p);
  await tool('playerB'); for (const p of [[26, 50], [42, 50]]) await place(...p);
  await tool('gkA'); await place(34, 88); await hold(700);
  mark(2.5); await tool('select'); await place(42, 50, 500); await hold(700); await arm();
  await glide(page.getByTestId('diagram-player-team'), 600).catch(() => {});
  await h.type(page.getByTestId('diagram-player-label-input'), '7', { rest: 400 }); await hold(800); await unselect(); await hold(400);
  mark(2.7); { const [x, y] = await at(18, 70); await h.press(x, y, 750, 400); } await arm();
  await place(34, 62, 300); await place(50, 70, 300); await hold(500);
  mark(2.8); await tap(page.getByTestId('diagram-align-row'), 400); await hold(700); await tap(page.getByTestId('diagram-number-players'), 400); await hold(700);
  await tap(page.getByTestId('diagram-align-column'), 400); await hold(1500);
});

// 3 Välineet: the equipment row, a ladder's size and turn.
await rec.scene('valineet', state('kit'), { only, local, now: MONDAY, startCur: [250, 640] }, async (h) => {
  const { page, tap, glide, glideTo, hold, mark, arm } = h; const { tool, at, place, unselect, openDrill } = tools(h);
  await openDrill(DRILLS.kit.name);
  mark(3); await glideTo(200, 700, 400); await h.scrollRow('[data-testid="diagram-tool-coach"]', 'end', 2600); await h.scrollRow('[data-testid="diagram-tool-coach"]', 0, 1600);
  mark(3.3); await tool('ladder'); await place(48, 50, 400); await hold(300); await unselect();
  await tool('select'); await place(48, 50, 500); await hold(500); await arm();
  await tap(page.getByTestId('diagram-item-size-more'), 400); await hold(400); await tap(page.getByTestId('diagram-item-size-more'), 300); await hold(600);
  await tap(page.getByTestId('diagram-turn90'), 500); await hold(1500); await unselect();
});

// 4 Alueet: drag an area (metres while held), resize it from a corner, its colour and shading.
await rec.scene('alueet', state('zone'), { only, local, now: MONDAY, startCur: [250, 640] }, async (h) => {
  const { page, tap, glide, hold, mark, arm } = h; const { tool, place, unselect, dragU, openDrill } = tools(h);
  await openDrill(DRILLS.zone.name);
  mark(4); await tool('zone_rect'); await dragU([10, 56], [42, 80], { dur: 1100, holdEnd: 1500, rest: 400 }); await arm();
  mark(4.3); await dragU([42, 80], [58, 88], { dur: 900, holdEnd: 1400, rest: 400, lead: 500 });
  mark(4.7); await tap(page.getByTestId('diagram-zone-color-sky'), 500); await hold(700); await tap(page.getByTestId('diagram-zone-color-gold'), 500); await hold(700);
  await tap(page.getByTestId('diagram-zone-shade-dark'), 500); await hold(1500); await unselect();
});

// 5 Nuolet: pass, dribble and run dragged from players; bend the pass; number the arrows.
await rec.scene('nuolet', state('arrows'), { only, local, now: MONDAY, startCur: [250, 640] }, async (h) => {
  const { page, tap, hold, mark, arm } = h; const { tool, place, unselect, dragU, openDrill } = tools(h);
  await openDrill(DRILLS.arrows.name);
  mark(5); await tool('pass'); await dragU([20, 80], [48, 62], { dur: 800, holdEnd: 700, rest: 200 }); await unselect();
  await tool('drib'); await dragU([48, 62], [50, 42], { dur: 700, holdEnd: 200, rest: 200 }); await unselect();
  await tool('run'); await dragU([34, 36], [18, 24], { dur: 700, holdEnd: 200, rest: 400 }); await unselect();
  mark(5.3); await tool('select'); await place(34, 71, 500); await hold(400); await arm();
  await dragU([34, 71], [27, 62], { dur: 900, holdEnd: 1300, rest: 600, lead: 500 });
  mark(5.8); await tap(page.getByTestId('diagram-arrow-number-add'), 500); await hold(700); await unselect();
  await place(49, 52, 500); await hold(300); await tap(page.getByTestId('diagram-arrow-number-add'), 500); await hold(1500); await unselect();
});

// 6 Tarkkuus: guides while dragging, a lasso and even gaps, a lock.
await rec.scene('tarkkuus', state('precise'), { only, local, now: MONDAY, startCur: [250, 640] }, async (h) => {
  const { page, tap, hold, mark, arm, glideTo } = h; const { tool, place, unselect, dragU, openDrill } = tools(h);
  await openDrill(DRILLS.precise.name);
  mark(6); await tool('select'); await dragU([21, 71.5], [21, 70], { dur: 900, holdEnd: 1500, rest: 400, via: [[24, 76]] }); await unselect();
  mark(6.3); await dragU([5, 63], [63, 78], { dur: 1100, holdEnd: 200, rest: 700 }); await arm();
  await tap(page.getByTestId('diagram-align-spread'), 500); await hold(1600); await unselect();
  mark(6.5); await place(34, 22, 500); await hold(300); await arm(); await tap(page.getByTestId('diagram-lock'), 500); await hold(500); await unselect();
  await dragU([34, 22], [46, 14], { dur: 800, holdEnd: 200, rest: 1200 });
});

// 7 Vaiheet: add phase 2 (a copy), move the players and the ball, a dribble to goal, play.
await rec.scene('vaiheet', state('phases'), { only, local, now: MONDAY, startCur: [250, 640] }, async (h) => {
  const { page, tap, hold, mark, arm, glideTo } = h; const { tool, place, unselect, dragU, openDrill } = tools(h);
  await openDrill(DRILLS.phases.name);
  mark(7); await tap(page.getByRole('button', { name: ui.addPhase }), 600); await hold(1500); await arm();
  mark(7.3); await tool('select');
  await dragU([46, 66], [44, 52], { dur: 700, holdEnd: 100, rest: 200 }); await unselect();
  await dragU([26.5, 69.5], [42.5, 54.5], { dur: 700, holdEnd: 100, rest: 200 }); await unselect();
  await dragU([34, 48], [36, 40], { dur: 600, holdEnd: 150, rest: 200 }); await unselect();
  await tool('drib'); await dragU([44, 50], [40, 28], { dur: 800, holdEnd: 200, rest: 300 }); await unselect();
  mark(7.6); await tap(page.getByRole('button', { name: ui.play }).first(), 600); await glideTo(360, 600, 300); await hold(4200);
});

// 8 Teksti ja jakaminen: a text on the pitch, undo, save the drill and share its picture.
// Shows the drill page's full-screen button: record after r22 (the round icon button) is on the branch.
await rec.scene('teksti', state('text'), { only, local, now: MONDAY, startCur: [250, 640] }, async (h) => {
  const { page, tap, hold, mark, arm, glideTo, glide } = h; const { tool, place, unselect, dragU, openDrill } = tools(h);
  await openDrill(DRILLS.text.name);
  mark(8); await tool('text'); await place(14, 88, 400); await hold(500); await arm();
  await page.getByTestId('diagram-text-input').fill(''); await h.type(page.getByTestId('diagram-text-input'), EN ? 'Start' : 'Aloitus', { rest: 300 }); await hold(700); await unselect();
  mark(8.3); await tool('select'); await dragU([14, 88], [50, 20], { dur: 800, holdEnd: 150, rest: 600 }); await unselect();
  await tap(page.getByTestId('diagram-undo'), 500); await hold(1400);
  mark(8.6); await tap(page.getByTestId('diagram-fullscreen-done'), 500); await hold(1200); await arm();
  await tap(page.getByRole('button', { name: ui.saveDrill }).last(), 500); await page.getByTestId('drill-detail-share').waitFor({ timeout: 30000 }); await hold(1200); await arm();
  await tap(page.getByTestId('drill-detail-share'), 600); await hold(700);
  await h.showShared(2800);
});

await rec.close();
