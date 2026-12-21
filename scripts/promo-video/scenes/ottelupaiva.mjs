/**
 * Video "Ottelupäivä" (match day) v2, plan ~/matchops-design/video-match/plan.md section 3.1, captions from the
 * owner's review page (db "captions", ids v1-*). One feature caption per group, rendered with --caption-hold 3.
 * Home's next-match card -> the tournament-day plan "Syksyn turnaus" (empty) -> Ehdota kokoonpanot -> the three
 * games -> a position swap -> Tasapaino (planned minutes) -> an absence on Home (the plan is redone) -> the match on
 * the plan's lineup -> the clock with the next planned change -> a goal -> the half-time change (orange, red, Tehty ✓)
 * -> the second half -> full time, Viimeistele ottelu, Pöytäkirja, the report and its share -> Tilastot.
 *
 * ONE continuous recording ("day") on a pinned clock (Friday 2.10.2026 15:00, the fixture tomorrow; the demo is made
 * with DEMO_DATE=2026-10-02): no joins inside the video at all. Match time passes on screen under the "⏩ +N min" pill
 * (skipTo), never under a navy dip. Loading screens are cut out in the edit list (ids x.01 are the loads, dropped).
 * The report text is seeded as the coach's own (never generated on film; the dictation button is never pressed).
 *
 * Usage: PROMO_OUT=... [VLANG=en] node scenes/ottelupaiva.mjs   (SHOTS=1 writes stills at the key steps)
 */
import fs from 'node:fs';
import path from 'node:path';
import { openRecorder } from '../lib/recorder.mjs';
import { LANG, ui, outDirFor } from '../lib/ui.mjs';
import { ottelupaivaFront, MATCH_LOCAL, FIXTURE, pid, report } from '../lib/seeds.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = outDirFor(ROOT.replace(/\/$/, ''), 'ottelupaiva');
const BACKUP = path.join(process.env.PROMO_OUT || ROOT, 'out', 'demo-backup.json');
const NOW = '2026-10-02T15:00:00+03:00'; const MATCH_DAY = '2026-10-03';
const SHOTS = !!process.env.SHOTS;
const snap = async (shot, n) => { if (SHOTS) await shot(n); };
const roster = JSON.parse(fs.readFileSync(BACKUP, 'utf8')).localStorage.soccerMasterRoster;
const nameOf = (n) => roster.find((p) => p.id === pid(n)).name;
const nickOf = (n) => roster.find((p) => p.id === pid(n)).nickname;

// The owner-approved texts (review page db "captions", 2026-12-21; v1-4 and v1-5 as edited there).
const CAPTIONS_FI = {
  '1': 'Seuraava ottelu ja lähtöaika etusivulla',
  '2': 'Suunnittele koko turnauspäivä kerralla',
  '3': { text: 'Kokoonpanot ja vaihdot jokaiseen peliin', pos: 'top' },
  '4': { text: 'Vaihda pelaajien paikkoja keskenään', pos: 'top' },
  '5': 'Tasapaino näyttää suunnitellut minuutit ottelukokonaisuudessa',
  '6': { text: 'Joku poissa? Suunnitelma tehdään uudelleen', pos: 'top' },
  '7': 'Ottelu aukeaa suunnitelman kokoonpanolla',
  '8': 'Kello näyttää seuraavan vaihdon',
  '9': { text: 'Kirjaa maali: tekijä ja syöttäjä', pos: 'top' },
  '10': 'Vaihdon hetkellä kello muuttuu punaiseksi',
  '11': 'Loppuvihellys: viimeistele ottelu',
  '12': { text: 'Pöytäkirjan tiedot yhdessä paikassa', pos: 'top' },
  '13': 'Otteluraportti joukkueen chattiin',
  '14': 'Tilastot kertyvät jokaisesta ottelusta',
};
const CAPTIONS_EN = {
  '1': 'The next match and when to leave, on Home',
  '2': 'Plan the whole tournament day at once',
  '3': { text: 'Line-ups and subs for every game', pos: 'top' },
  '4': { text: 'Swap two players by pressing each', pos: 'top' },
  '5': 'Balance shows the planned minutes for the whole day',
  '6': { text: 'Someone away? The plan is redone', pos: 'top' },
  '7': 'The match opens with the planned line-up',
  '8': 'The clock shows the next change',
  '9': { text: 'Log a goal: scorer and assist', pos: 'top' },
  '10': 'The clock turns red when a change is due',
  '11': 'Final whistle: finish the game',
  '12': { text: 'Everything for the match sheet in one place', pos: 'top' },
  '13': 'A match report for the team chat',
  '14': 'Stats build up from every match',
};
export const CAPTIONS = LANG === 'en' ? CAPTIONS_EN : CAPTIONS_FI;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify(CAPTIONS, null, 1));

const S = ottelupaivaFront(BACKUP, MATCH_DAY);
S.savedSoccerGames[FIXTURE].gameNotes = report(); // the coach's own text, written after the final whistle in real life
const rec = await openRecorder({ outDir: OUT });
const FIELD = '[data-testid="plan-field-backdrop"]';
const chip = (page, label) => page.getByRole('button', { name: new RegExp('^' + label) }).first();

await rec.scene('day', S, { local: MATCH_LOCAL, now: NOW, startCur: [195, 600] }, async (h) => {
  const { page, arm, tap, glide, glideTo, touchTap, hold, mark, orbit, scrollToSelector, scrollPanelTop, scrollToHeading, shot, ffBadge, fastForward } = h;
  /** Tap something that shows a loading screen: the load gets its own id (`id`.01), dropped in the edit list. */
  const tapLoad = async (loc, ready, id, rest = 600) => { await tap(loc, rest); mark(id + 0.01); await ready(); await hold(300); await arm(); mark(id + 0.02); };
  const smooth = async (loc, block = 'center', ms = 1200) => { await loc.evaluate((el, block) => el.scrollIntoView({ block, behavior: 'smooth' }), block); await hold(ms); };

  // 1: Home, the next-match card
  const card = page.getByTestId('next-match-mark-absences').locator('xpath=..');
  mark(1); await hold(900); await snap(shot, '01-home'); await orbit(card); await hold(700);
  // 2: the planner, the plan "Syksyn turnaus" with three empty games
  await tapLoad(page.getByRole('button', { name: ui.planner }).first(), () => page.getByRole('button', { name: ui.tournamentPlan }).first().waitFor({ timeout: 30000 }), 1);
  mark(2); await hold(700); await tap(page.getByRole('button', { name: ui.tournamentPlan }).first(), 500); await page.locator('#planner-tab-plan').waitFor({ timeout: 30000 }); await arm(); await hold(1800);
  await snap(shot, '02-plan'); await glide(chip(page, 'Kuusiston Kiri'), 500); await glide(chip(page, 'Joen Pallo'), 900); await hold(400);
  // 3: Ehdota kokoonpanot (on the Asetukset tab) -> the sheet -> Ehdota; game 1 fills, then games 2 and 3
  mark(3); await tap(page.locator('#planner-tab-plan'), 500); await hold(900); await arm();
  await smooth(page.getByRole('button', { name: ui.suggest }).first(), 'center', 1600);
  await tap(page.getByRole('button', { name: ui.suggest }).first(), 600); await hold(1800); await arm(); await snap(shot, '03-sheet');
  await tap(page.getByRole('button', { name: ui.suggestOk, exact: true }).last(), 500); await hold(1200); await arm();
  await scrollPanelTop('#planner-panel-plan', 1000); await tap(page.locator('#planner-tab-games'), 500); await hold(1200); await arm();
  await smooth(page.locator(FIELD), 'center', 2400); await snap(shot, '03-game1');
  await scrollPanelTop(FIELD, 900); await tap(chip(page, 'Kuusiston Kiri'), 500); await hold(800); await smooth(page.locator(FIELD), 'center', 2000);
  await scrollPanelTop(FIELD, 900); await tap(chip(page, 'Joen Pallo'), 500); await hold(800);
  // 4: in game 3, press Elias (full game) and Oliver (first half): they swap places, the minutes follow
  await smooth(page.locator(FIELD), 'start', 1300);
  mark(4); await hold(400);
  const disc = (re) => page.locator(`button[aria-label^="${re}"]`).first();
  await tap(disc('#1: '), 700); await hold(900); await snap(shot, '04-sel');
  await tap(disc('#2: '), 700); await hold(2400); await snap(shot, '04-swapped');
  // 5: Tasapaino - each player's planned minutes over the three games
  await scrollPanelTop(FIELD, 1000);
  mark(5); await tap(page.locator('#planner-tab-minutes'), 600); await hold(1800); await arm(); await snap(shot, '05-balance');
  await smooth(page.getByText(/^Aatos$/).last(), 'center', 1400); await hold(2200);
  // back to Home
  await scrollPanelTop('#planner-panel-minutes', 700); await tap(page.getByRole('button', { name: ui.close }).first(), 500); await hold(1000); await arm();
  const closeList = page.getByRole('button', { name: ui.close }).first(); if (await closeList.isVisible().catch(() => false)) { await tap(closeList, 400); await hold(900); await arm(); }
  // 6: Merkitse poissaolijat -> Aapo -> Tallenna; the lineup is remade from the plan
  mark(6); await tap(page.getByTestId('next-match-mark-absences'), 600); await page.getByRole('button', { name: nickOf(5), exact: true }).waitFor({ timeout: 30000 }); await hold(900); await arm();
  await tap(page.getByRole('button', { name: nickOf(5), exact: true }), 700); await hold(2600); await snap(shot, '06-absent');
  await tap(page.getByRole('button', { name: ui.save }).first(), 600); await hold(900); await arm();
  await smooth(page.getByTestId('next-match-mark-absences'), 'center', 1200); await hold(1200); await snap(shot, '06-saved');
  // 7: Avaa ottelu -> the match view on the plan's lineup
  await tapLoad(page.getByRole('button', { name: ui.openGame }).first(), () => page.getByRole('button', { name: ui.openTimer }).waitFor({ timeout: 90000 }), 6);
  mark(7); await hold(1600); await snap(shot, '07-match'); await glide(page.getByTestId('player-bar'), 900); await glideTo(195, 420, 1400); await hold(600);
  // 8: the clock: Käynnistä; the next change shows below
  await tap(page.getByRole('button', { name: ui.openTimer }), 400); await hold(900); await arm();
  mark(8); await hold(500); await tap(page.getByTestId('tour-timer-startpause'), 700); const t0 = Date.now(); let jumped = 0; await hold(1200);
  await glide(page.getByTestId('planned-sub-group'), 2400); await snap(shot, '08-clock');
  const since = () => Date.now() - t0 + jumped;
  const ff = async (t) => { const d = t - since(); if (d > 0) { jumped += d; await fastForward(d, { dip: false }); } };
  const skipTo = async (target, at = [], steps = 30) => { const from = since(); const m = Math.round((target - from) / 60_000);
    await ffBadge(true, m >= 1 ? `+${m} min` : `+${Math.round((target - from) / 1000)} s`);
    for (let i = 1; i <= steps; i++) { const t = from + (target - from) * i / steps; while (at.length && at[0].t <= t) { const c = at.shift(); await ff(c.t); await c.fn(); } await ff(t); }
    await hold(400); await ffBadge(false); };
  // 9: (to 3:40) Maali meille -> Kuka teki? Leevi -> Kuka syötti? Oliver
  await skipTo(3 * 60_000 + 40_000); await hold(500);
  mark(9); await tap(page.getByRole('button', { name: ui.goalForUs }).first(), 600); await hold(900); await arm();
  const names = page.getByTestId('quick-goal-names');
  await tap(names.getByRole('button', { name: nameOf(10), exact: true }), 700); await hold(900); await arm(); await snap(shot, '09-assist');
  await tap(names.getByRole('button', { name: nameOf(7), exact: true }), 600); await hold(2000); await snap(shot, '09-goal');
  // 10: (to 23:50) a minute before the change the clock turns orange; at 25:00 the half ends, red; Tehty ✓
  await skipTo(23 * 60_000 + 50_000, [
    { t: 17 * 60_000 + 20_000, fn: async () => { await page.getByRole('button', { name: ui.opponentGoal }).first().click(); await hold(400);
      await page.locator('[aria-labelledby="confirmation-modal-title"] button').last().click(); await hold(300); await arm(); } },
  ]); await hold(300);
  mark(10); await glide(page.getByTestId('planned-sub-group'), 400); await skipTo(24 * 60_000 + 2_000, [], 8); await hold(2200); await snap(shot, '10-orange');
  await skipTo(25 * 60_000 + 1_000, [], 12); await hold(2600); await snap(shot, '10-red');
  await tap(page.getByTestId('planned-sub-done'), 700); await hold(2400); await snap(shot, '10-done');
  // 11: the second half (their goal, our second), 50:00, Viimeistele ottelu
  await tap(page.getByTestId('tour-timer-startpause'), 600); jumped += 0; const t2 = since(); await hold(1200);
  await skipTo(50 * 60_000 + 3_000, [
    { t: 44 * 60_000, fn: async () => { await page.getByRole('button', { name: ui.goalForUs }).first().click(); await hold(400);
      await names.getByRole('button', { name: nameOf(9), exact: true }).click(); await hold(400); await names.getByRole('button', { name: nameOf(11), exact: true }).click(); await hold(400); await arm(); } },
  ]); void t2;
  await page.getByTestId('timer-finish-game').waitFor({ timeout: 30000 }); await hold(1600); await snap(shot, '11-fulltime');
  await tapLoad(page.getByTestId('timer-finish-game'), () => page.getByRole('button', { name: ui.matchSheet }).first().waitFor({ timeout: 30000 }), 10);
  mark(11); await hold(1500); await snap(shot, '11-finish'); await scrollToHeading(ui.goalLogHeading, 1400); await hold(1800); await snap(shot, '11-events');
  // 12: Pöytäkirja
  await smooth(page.getByRole('button', { name: ui.matchSheet }).first(), 'center', 900);
  mark(12); await tap(page.getByRole('button', { name: ui.matchSheet }).first(), 600); await hold(2400); await arm(); await snap(shot, '12-sheet');
  await page.evaluate(() => { const d = [...document.querySelectorAll('[role=dialog]')].pop(); let s = d; const all = d ? [d, ...d.querySelectorAll('*')] : []; s = all.find((e) => e.scrollHeight > e.clientHeight + 40 && getComputedStyle(e).overflowY !== 'visible'); s?.scrollBy({ top: 420, behavior: 'smooth' }); }); await hold(2600);
  await tap(page.getByRole('button', { name: ui.close }).last(), 500); await hold(800); await arm();
  // 13: Toteutuneet pelipaikat (a glimpse), the report, Jaa otteluraportti
  mark(13); await scrollToSelector('[data-testid="positions-editor"]', 'start', 1300); await hold(600);
  await scrollToHeading(ui.reportHeading, 1300); await hold(1600); await snap(shot, '13-report');
  await tap(page.getByRole('button', { name: ui.shareReport }).first(), 600); await hold(3800); await arm(); await snap(shot, '13-share');
  // 14: Home -> Tilastot: the season card, then one player's stats
  for (let k = 0; k < 4; k++) { const x = page.locator(`[role=dialog] button[aria-label="${ui.close}"], [role=dialog] button[aria-label="${ui.done}"]`).last(); if (!(await x.isVisible().catch(() => false))) break; await tap(x, 400); await hold(800); await arm(); }
  await tap(page.getByRole('button', { name: ui.menu, exact: true }), 400); await hold(800); await arm();
  await tapLoad(page.getByRole('button', { name: new RegExp(`^${ui.home}$`) }).first(), () => page.getByTestId('home-tab-content').waitFor({ timeout: 60000 }), 13);
  mark(14); await hold(500); await tap(page.getByText(ui.tabStats, { exact: true }).last(), 500); await hold(1800); await arm(); await snap(shot, '14-stats');
  await glide(page.getByText(/V–T–H|W–D–L/).first(), 1600);
  await tap(page.getByTestId('home-stats-player'), 600); await hold(1300); await arm();
  await tap(page.getByRole('button', { name: ui.pickPlayer }).first(), 600); await hold(900); await arm();
  await tap(page.getByRole('option', { name: new RegExp(nickOf(10)) }).first(), 600); await hold(3400); await snap(shot, '14-player');
});
await rec.close();
