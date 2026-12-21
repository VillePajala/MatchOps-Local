/**
 * Video "Aloitus" (getting started) v2, plan ~/matchops-design/video-match/plan.md section 3.3, captions from the
 * owner's review page (db "captions", ids al-*; al-3..al-6 as edited there). From an empty app to the first planned
 * match: players (three typed on film, the rest cut), the team MePa (U12 as its own field) with all players, the
 * league Syysliiga made right from the team form with its three opponents, a three-game plan (team and league
 * prefilled), Ehdota kokoonpanot, Luo kaikki pelit (opponents, dates), and Home's next-match card.
 *
 * ONE continuous recording ("start") on a pinned clock (Friday 2.10.2026 15:00), local mode, an empty app
 * (`aloitusState`). Typing is filmed at a human pace and sped up in the edit list; the other eleven players are
 * typed fast inside id 1.5, which the edit list drops (the cut cross-fades to the full list).
 *
 * Usage: PROMO_OUT=... [VLANG=en] node scenes/aloitus.mjs   (SHOTS=1 writes stills at the key steps)
 */
import fs from 'node:fs';
import path from 'node:path';
import { openRecorder } from '../lib/recorder.mjs';
import { LANG, ui, outDirFor } from '../lib/ui.mjs';
import { aloitusState, MATCH_LOCAL } from '../lib/seeds.mjs';

const ROOT = new URL('..', import.meta.url).pathname;
const OUT = outDirFor(ROOT.replace(/\/$/, ''), 'aloitus');
const BACKUP = path.join(process.env.PROMO_OUT || ROOT, 'out', 'demo-backup.json');
const NOW = '2026-10-02T15:00:00+03:00';
const SHOTS = !!process.env.SHOTS;
const snap = async (shot, n) => { if (SHOTS) await shot(n); };
// The demo club's 14 players (demo/make-demo.mjs), first names only ("Etunimi tai lempinimi riittää"); three typed on film.
const roster = JSON.parse(fs.readFileSync(BACKUP, 'utf8')).localStorage.soccerMasterRoster.map((p) => [p.nickname, p.jerseyNumber]);
const FIRST = ['Leevi', 'Oliver', 'Niilo'];
const ORDER = [...FIRST.map((n) => roster.find((r) => r[0] === n)), ...roster.filter((r) => !FIRST.includes(r[0]))];
const OPPONENTS = ['Rantakylän FC', 'Kuusiston Kiri', 'Joen Pallo'];
const DATES = [['2026-10-03', '13:00'], ['2026-10-10', '12:00'], ['2026-10-17', '11:00']];

// The owner-approved texts (review page db "captions", 2026-12-21).
const CAPTIONS_FI = {
  '1': { text: 'Lisää pelaajat numeroineen', pos: 'top' },
  '2': { text: 'Luo joukkue ja valitse sen pelaajat', pos: 'top' },
  '3': { text: 'Luo sarja suoraan joukkueen sivulta', pos: 'top' },
  '4': { text: 'Suunnittelija tekee kokoonpanot ja vaihdot', pos: 'top' },
  '5': { text: 'Luo suunnitelman pelit yhdellä kerralla', pos: 'top' },
  '6': 'Valmis: seuraava ottelu odottaa etusivulla',
};
const CAPTIONS_EN = {
  '1': { text: 'Add players with their numbers', pos: 'top' },
  '2': { text: 'Create the team and pick its players', pos: 'top' },
  '3': { text: 'Create the league right from the team form', pos: 'top' },
  '4': { text: 'The planner makes the line-ups and subs', pos: 'top' },
  '5': { text: "Create the plan's games in one go", pos: 'top' },
  '6': 'Done: the next match waits on Home',
};
export const CAPTIONS = LANG === 'en' ? CAPTIONS_EN : CAPTIONS_FI;
fs.mkdirSync(OUT, { recursive: true });
fs.writeFileSync(path.join(OUT, 'captions.json'), JSON.stringify(CAPTIONS, null, 1));

const L = LANG === 'en'
  ? { name: 'Enter player name', number: 'e.g., 10', addNext: 'Add next', add: 'Add', newTeam: 'Create new team', teamName: 'Enter team name', addPlayers: '+ Add players', selectAll: 'Select All',
      league: 'League', newLeague: '+ New league', seasonName: 'Enter a name', opponent: 'Add a team', create: 'Create', planGames: /^Plan the games/, createPlan: 'Create plan', createAll: /^Create all games/, createN: /^Create 3 games/ }
  : { name: 'Syötä pelaajan nimi', number: 'esim. 10', addNext: 'Lisää seuraava', add: 'Lisää', newTeam: 'Luo uusi joukkue', teamName: 'Syötä joukkueen nimi', addPlayers: '+ Lisää pelaajia', selectAll: 'Valitse kaikki',
      league: 'Sarja', newLeague: '+ Luo uusi sarja', seasonName: 'Syötä nimi', opponent: 'Lisää joukkue', create: 'Luo', planGames: /^Suunnittele pelit/, createPlan: 'Luo suunnitelma', createAll: /^Luo kaikki pelit/, createN: /^Luo 3 peliä/ };

const rec = await openRecorder({ outDir: OUT });
await rec.scene('start', aloitusState(BACKUP), { local: MATCH_LOCAL, now: NOW, startCur: [195, 560] }, async (h) => {
  const { page, arm, tap, type, glide, hold, mark, pickFromSelect, scrollPanelTop, shot } = h;
  const smooth = async (loc, block = 'center', ms = 1100) => { await loc.evaluate((el, block) => el.scrollIntoView({ block, behavior: 'smooth' }), block); await hold(ms); };
  const dlgBtn = (name) => page.locator('[role=dialog]').last().getByRole('button', { name, exact: true }).last();
  // 1: players: three typed with Lisää seuraava, the other eleven fast (id 1.5, dropped), the list of 14
  mark(1); await hold(1200); await snap(shot, '01-home');
  await tap(page.getByTestId('hero-add-players'), 600); await hold(1000); await arm();
  await tap(page.getByTestId('tour-add-player'), 500); await page.getByPlaceholder(L.name).waitFor({ timeout: 20000 }); await hold(700); await arm();
  const nameIn = page.getByPlaceholder(L.name), numIn = page.getByPlaceholder(L.number);
  for (const [n, j] of ORDER.slice(0, 3)) { await type(nameIn, n, { delay: 90, rest: 200 }); await type(numIn, j, { delay: 120, rest: 200 }); await hold(300); await tap(page.getByRole('button', { name: L.addNext }), 300); await hold(700); }
  await snap(shot, '01-three');
  mark(1.5); for (const [k, [n, j]] of ORDER.slice(3).entries()) { await nameIn.fill(n); await numIn.fill(j); await page.getByRole('button', { name: k === ORDER.length - 4 ? L.add : L.addNext, exact: true }).click(); await hold(250); }
  await page.getByPlaceholder(L.name).waitFor({ state: 'detached', timeout: 10000 }).catch(() => {}); await hold(800); await arm();
  mark(1.8); await hold(2200); await snap(shot, '01-list');
  await tap(page.getByRole('button', { name: ui.done }).first(), 500); await hold(1200); await arm();
  // 2: the team: MePa, Ikäluokka U12 (its own field), all players
  mark(2); await tap(page.getByTestId('hero-create-team'), 600); await hold(1000); await arm();
  await tap(page.getByRole('button', { name: L.newTeam }), 500); await page.getByPlaceholder(L.teamName).waitFor({ timeout: 20000 }); await hold(600); await arm();
  await type(page.getByPlaceholder(L.teamName), 'MePa', { delay: 110 }); await hold(400);
  const ageSel = page.locator('[role=dialog] select').first(); await ageSel.evaluate((el) => { el.id = el.id || 'team-age-select'; });
  await pickFromSelect('#' + (await ageSel.getAttribute('id')), 'U12'); await hold(300);
  await smooth(page.getByRole('button', { name: L.addPlayers }), 'center', 1000);
  await tap(page.getByRole('button', { name: L.addPlayers }), 500); await hold(900); await arm();
  await tap(page.getByText(L.selectAll, { exact: true }).last(), 500); await hold(1300); await snap(shot, '02-all');
  await tap(dlgBtn(ui.done), 500); await hold(900); await arm();
  // 3: the league from the team form: Sarja -> + Luo uusi sarja -> Syysliiga and its three opponents -> Luo; the team -> Luo
  await smooth(page.getByRole('button', { name: L.league, exact: true }), 'center', 900);
  mark(3); await tap(page.getByRole('button', { name: L.league, exact: true }), 500); await hold(700);
  await tap(page.getByRole('button', { name: L.newLeague }), 500); await page.getByPlaceholder(L.seasonName).waitFor({ timeout: 20000 }); await hold(600); await arm();
  await type(page.getByPlaceholder(L.seasonName), 'Syysliiga', { delay: 90 }); await hold(300);
  const opp = page.locator(`input[aria-label="${L.opponent}"]`);
  await smooth(opp, 'center', 900);
  for (const o of OPPONENTS) { await type(opp, o, { delay: 60, rest: 150 }); await hold(200); await opp.press('Enter'); await hold(500); }
  await hold(900); await snap(shot, '03-league');
  await tap(dlgBtn(L.create), 500); await hold(1300); await arm(); await snap(shot, '03-back');
  await tap(dlgBtn(L.create), 500); await hold(1600); await arm(); await snap(shot, '03-team');
  await tap(page.getByRole('button', { name: ui.done }).first(), 500); await hold(1200); await arm();
  // 4: the planner: team and league prefilled; 3 games, 2-1-2-1-1, 2 x 25 min -> Luo suunnitelma -> Ehdota kokoonpanot
  mark(4); await tap(page.getByRole('button', { name: L.planGames }), 600); await page.locator('#setup-games').waitFor({ timeout: 30000 }); await hold(1500); await arm(); await snap(shot, '04-setup');
  await smooth(page.locator('#setup-games'), 'start', 1400);
  await tap(page.locator('#setup-games'), 300); await page.locator('#setup-games').fill('3'); await hold(500);
  const sels = page.locator('[role=dialog] select'); const fsel = sels.nth(2); await fsel.evaluate((el) => { el.id = 'setup-formation'; }); await sels.nth(3).evaluate((el) => { el.id = 'setup-periods'; });
  await pickFromSelect('#setup-formation', await fsel.locator('option', { hasText: /^2-1-2-1-1$/ }).getAttribute('value'));
  await pickFromSelect('#setup-periods', '2');
  const mins = page.locator('[role=dialog] input').last(); await tap(mins, 300); await mins.fill(''); await mins.pressSequentially('25', { delay: 120 }); await hold(800); await snap(shot, '04-filled');
  await tap(page.getByRole('button', { name: L.createPlan }), 600); await page.locator('#planner-tab-plan').waitFor({ timeout: 30000 }); await hold(1300); await arm();
  await tap(page.locator('#planner-tab-plan'), 500); await hold(800); await arm();
  await smooth(page.getByRole('button', { name: ui.suggest }).first(), 'center', 1100);
  await tap(page.getByRole('button', { name: ui.suggest }).first(), 500); await hold(1300); await arm();
  await tap(page.getByRole('button', { name: ui.suggestOk, exact: true }).last(), 500); await hold(900); await arm();
  await scrollPanelTop('#planner-panel-plan', 800); await tap(page.locator('#planner-tab-games'), 500); await hold(800); await arm();
  await smooth(page.locator('[data-testid="plan-field-backdrop"]'), 'center', 2200); await snap(shot, '04-lineup');
  // 5: Luo kaikki pelit: opponents, dates, kick-offs -> Luo 3 peliä
  const createAll = page.getByRole('button', { name: L.createAll }).last(); await smooth(createAll, 'center', 1000);
  mark(5); await tap(createAll, 500); await page.getByRole('button', { name: L.createN }).waitFor({ timeout: 20000 }); await hold(1000); await arm(); await snap(shot, '05-sheet');
  for (let i = 0; i < 3; i++) {
    if (i > 0) { const head = page.getByRole('button', { name: new RegExp(`^(Peli|Game) ${i + 1}`) }).last(); await smooth(head, 'start', 700); await tap(head, 400); await hold(700); await arm(); }
    const chipBtn = page.locator('[role=dialog]').last().getByRole('button', { name: OPPONENTS[i], exact: true }).last(); await smooth(chipBtn, 'center', 600); await tap(chipBtn, 400); await hold(400);
    const date = page.locator('[id^="plan-create-date-"]').nth(i); await tap(date, 300); await date.fill(DATES[i][0]); await hold(400);
    const time = page.locator('[id^="plan-create-time-"]').nth(i); await tap(time, 300); await time.fill(DATES[i][1]).catch(async () => { await time.pressSequentially(DATES[i][1].replace(':', ''), { delay: 90 }); }); await hold(700);
  }
  await snap(shot, '05-filled');
  await tap(page.getByRole('button', { name: L.createN }), 600); await hold(2200); await arm(); await snap(shot, '05-created');
  // 6: back on Home: the next match
  await scrollPanelTop('[data-testid="plan-field-backdrop"]', 1000);
  for (let k = 0; k < 3; k++) { const x = page.locator(`[role=dialog] button[aria-label="${ui.close}"], [role=dialog] button[aria-label="${ui.done}"]`).last(); if (!(await x.isVisible().catch(() => false))) break; await tap(x, 400); await hold(900); await arm(); }
  mark(6); await hold(800); await glide(page.getByRole('button', { name: ui.openGame }).first(), 1800); await hold(1800); await snap(shot, '06-home');
});
await rec.close();
