# MatchOps Pelikirja: basic-concepts library - authoring notes

Date: 2026-12-22. Owner decision the same day: no club (PePo) collection; our own universal basics only, limited, across the age groups.

Four built-in collections, 43 concepts:

| File | Name | Format | Age tag | Concepts | Steps |
|---|---|---|---|---|---|
| `matchops-5v5.json` | MatchOps: 5v5-perusteet | football 5v5 (4 + keeper) | U8–U10 | 11 | 3–4 |
| `matchops-8v8.json` | MatchOps: 8v8-perusteet | football 8v8 (7 + keeper) | U11–U13 | 17 | 4–6 |
| `matchops-futsal.json` | MatchOps: futsalin perusteet | futsal 5v5 (4 + keeper) | U9–U13 | 7 | 3–5 |
| `matchops-11v11.json` | MatchOps: 11v11-perusteet | football 11v11 (10 + keeper) | U14–U17 | 8 | 4–5 |

All four ship built-in with the app (`src/playbook/builtInPlaybooks.ts`, in the lazily loaded playbook chunk, so they work offline), not seeded into the database. The authoring workspace is outside the repo (`~/matchops-design/pelikirja/content/`, the source these files are copied from). Renders there: `renders/<collection>/<concept id>.png`, one strip per concept, every step, drawn with the app's own `PlaybookPitch` (static SVG) over a drawn pitch; the grey line under each step lists how far each player and the ball moved into it (grid units). The authoring scripts are in `tools/` (`c8.py`, `c5.py`, `cf.py`, `c11.py` generate the JSON; `zzAuthorCheck.test.tsx` + `run.sh` run the checks; `render.mjs` draws the PNGs).

## Checks (all four files)

- `validateConcept`: 0 errors. `lintConcept`: 0 warnings. `lintConceptMotion`: 0 warnings. No allowances.
- The strict built-in test (`src/playbook/__tests__/playbookContent.test.ts`) now runs on all four files. Playbook tests: 11 suites, 199 tests pass; `tsc --noEmit` and eslint clean.
- Extra checks of my own (authoring harness, not in the repo): every pass reaches the player who gets the ball in the next step; the ball never changes holder without a pass arrow (or a steal); nobody moves more than ~2.2× the dribbler or further than the ball flies in the same move; no run/dribble arrow is left hanging at the end of a branch. One known false positive: 5v5 "Puolusta 1v1" step 2→3, where the tackle is counted as a "pass" (a4 moves 14.6 while the ball goes 13.1 to the defender who wins it).

### Lint config diff (playbookContent.test.ts)

The strict block was written for one 8v8 file (`BUILT_IN_FILES = ['matchops-8v8.json']`, 12–16 concepts, 7 + keeper, 3–6 steps, 125 characters). It is now a per-file table:

```ts
const BUILT_IN_RULES: Record<string, BuiltInRules> = {
  'matchops-8v8.json':    { format: '8v8',   outfield: 7,  concepts: [12, 18], steps: [3, 6], maxChars: 125 },
  'matchops-5v5.json':    { format: '5v5',   outfield: 4,  concepts: [8, 12],  steps: [3, 4], maxChars: 90 },
  'matchops-futsal.json': { format: '5v5',   outfield: 4,  concepts: [5, 8],   steps: [3, 5], maxChars: 110 },
  'matchops-11v11.json':  { format: '11v11', outfield: 10, concepts: [6, 10],  steps: [3, 5], maxChars: 125 },
};
```

- 8v8: the concept range went from 12–16 to 12–18 (17 concepts now).
- "The app ships every built-in file whole, in the library order" checks all four are registered (`BUILT_IN_PLAYBOOKS`) with their names, concept ids and sport; a second test keeps the 14 concept ids `matchops-8v8` shipped with first (game themes point at playbook id + concept id).

## Engine: futsal court and the age-group pre-filter (shipped 2026-12-23)

- **Sport.** `Concept.sport?: 'futsal'` (absent = football; `validateConcept` accepts only `'futsal'`). The futsal file marks the collection with `"sport": "futsal"` on the `playbook` object; `loadBuiltInPlaybook` stamps it on every concept. The format stays `'5v5'` (4 + keeper, so every count check fits). A club concept can carry `sport` itself.
- **Court.** The board is the Treenit drill board, so the futsal court is the one a Treenit futsal drawing gets: `conceptBoard` gives a futsal concept's diagram `court: 'futsal'` and the drill editor's default court size, 25 × 38 m (`FUTSAL_CONCEPT_COURT` = `courtSizeOf(undefined)` = `FUTSAL_COURT_DEFAULT`; owner 2026-12-23: the same court as a new Treenit futsal drawing, not a second constant), and the board paints `futsalCourtConfig(25, 38)` (blue floor, 6 m arcs, the 6 m and 10 m marks, substitution zones, 3 m goals). The 68 × 100 grid spans the court, so the board's aspect is 25/38 ≈ 0.66 (`conceptAspect`) and 1 unit ≈ 0.37 m across, 0.38 m along (nearly square, so `lintConcept`'s spacing check holds on the board). The collection was first authored on 20 × 40 m; the coordinates stayed, so the players now spread wider. The presentation and focus mode size the board by `conceptAspect`.
- **Pre-filter.** Home's chosen team (its `gameType` and `ageGroup`) opens the library on our collection for it (`builtInIdForTeam`): futsal team → futsal; football U10 and younger → 5v5, U11–U13 → 8v8, U14 and older → 11v11. Only that one of ours is listed (club collections stay) until "Näytä kaikki". No team, or no known age group: every collection. The theme pickers (game settings, the match menu) show every collection.
- **Library.** Our collections are named by the app (`playbook.library.builtIn.<id>` in the header, `playbook.library.builtInShort.<id>` on the pills: 5v5, 8v8, 11v11, Futsal). The format choice shows only when a collection has more than one format.
- Football 5v5 and 11v11 also draw the full-size football markings (penalty area 0.6 × 0.18 of the pitch). That is right for 11v11 and roughly right for 8v8; on a 5v5 pitch the real area is smaller. Not a blocker.

## Choices that apply to every collection

- **Full team on every board** (as in the 8v8 set): 4 + keeper in 5v5 and futsal, 10 + keeper in 11v11. Highlights and zones do the focusing.
- **Shapes:** 5v5 diamond (p, vl, ol, h); futsal 1-2-1 (fixo `f`, alas `va`/`oa`, pivot `pv`); 8v8 2-3-2 (unchanged); 11v11 4-3-3 against a 4-4-2. Texts name roles only when it helps.
- **5v5 is simplest:** 3–4 steps, at most three moves, texts of one or two very short sentences (max 76 characters). Where the 8v8 version branches, the 5v5 version puts the other option in the question ("Mitä teet, jos puolustaja ei tule sinuun?").
- **Questions:** every one is an open "miksi / mitä tapahtuu, jos / mistä tiedät" question.
- **Ids:** unique per collection (a game theme is the pair playbook id + concept id), so the 5v5 "heti-takaisin" and the 8v8 "heti-takaisin" can share an id.
- **Tags:** age band, the principle in Finnish, the research catalogue id (`att.*`, `def.*`, `lose.*`, `win.*`, `sp.*`, `gk.*`, new `fut.*` for futsal-only ideas).
- **Finnish:** written against `suomen-kielen-opas.md` (plain verbs, short sentences, the comma rules V1–V4). No real names; discs show role ids, the app puts the team's own names on them.

## matchops-8v8.json (17 concepts, revised)

Sources: the 8v8 review (`review-8v8/review.md`), its linted fixes (`linted-fixes-sample.json`, #2, 3, 7, 9, 10, 11, 13), the research report §4.2 (Palloliitto's U10–U11 targets). Order: attacking basics, finishing, switching, build-up, transitions, defending, restart.

| # | id | Title | Intent | Change |
|---|---|---|---|---|
| 1 | tee-kentasta-iso | Tee kentästä iso | Width and depth make space. | Review fix: centre backs get run arrows (in step 3, so step 2 keeps 4 arrows), "Laitapelaajat", "Ahdasta" label clear of the discs. |
| 2 | tee-kolmio | Tee kolmio | Two passing directions; don't hide behind an opponent. | Linted fix; new question. |
| 3 | vilkaise-olan-yli | Vilkaise olan yli | Look before the ball comes. | Linted fixes; new question; the trailing run arrow at the end removed. |
| 4 | kolme-kahta-vastaan | Kolme kahta vastaan | 3v2: make a defender choose. | Review fix: pass inside to [47,20] (curved round the presser), keeper moves to the shooter's side, "seuraavat juoksijoita"; new question. |
| 5 | ohita-ulkokautta | **Kierrä ulkokautta** | A real overlap makes 2v1 on the wing, finished with a pull-back. | **Rewritten** (6 steps): the runner starts inside and behind the carrier, the carrier dribbles in and the defender follows, the wide opponent tracks the runner, pass into the run, drive to the byline while two players attack the box, pull-back to the penalty spot, shot. No longer the same decision as #4. Title changed from "Ohita ulkokautta". |
| 6 | tayta-maalin-edusta | Täytä maalin edusta | **New.** Three different runs (near post, far post, back); the free one gets the ball. | Branch A: the defender watches the ball, pass to the near post. Branch B: he follows to the near post, pass back. |
| 7 | vaihda-puolta | Vaihda puolta | Crowded side → switch with three short passes. | The 25 m long diagonal branch removed (too long for U10–11); a new last step instead of the hanging dribble arrow; new question. |
| 8 | maalivahti-mukana | Maalivahti mukana pelissä | **New.** The keeper as the eighth passer switches the play. | Back pass to the keeper beside the goal, first-time pass to the other centre back. |
| 9 | avaa-maalivahdilta | Avaa peli maalivahdilta | Split centre backs: 3v2 against their forwards. | Linted fix; new question. |
| 10 | pelaa-prassin-yli | Pelaa prässin yli | Man-marking press → the space is behind it. | Review fix: lay-off receiver ~6 m from his marker, the bypassed forwards turn and chase, "korkealla", new last text; tagged U11–U13. |
| 11 | lapi-ympari-vai-yli | Läpi, ympäri vai yli? | Three routes; the opponent's shape tells which. | Linted fix; the "over" ball starts higher (29 grid units, about 16 m, was 22 m); tagged U11–U13. |
| 12 | heti-takaisin | Heti takaisin! | React at once after losing the ball. | Linted fix; comma fixed ("kiinni eikä jää"). |
| 13 | juokse-maalin-puolelle | Juokse maalin puolelle | Ball far away → run goal-side, not at the ball. | Linted fix reworked: the dribbler moves 6–7 units per step, the runners 12–17 (was 3.4 vs 15.5); the centre back backs off while delaying; ends on a pressure/cover triangle, no hanging press arrow. |
| 14 | tiiviina-ja-yhdessa | Tiiviinä ja yhdessä | Compact block that moves with the ball. | New last text ("Kukaan meistä ei jää yksin") and question. |
| 15 | paine-tuki-tasapaino | Paine, tuki, tasapaino | Pressure, cover, balance. | Linted fix; question without the comma. |
| 16 | hyokkaa-vai-turvaa | Riisto: hyökkää vai turvaa? | After a steal: go if there is space, keep it if not. | Review fix: the steal is at the opponent's feet, he is left off balance; comma fix. |
| 17 | heitto | Rajaheitto: pois ja vastaan | **New.** Run away, come back, throw to feet; the thrower is the free player. | 5 steps; the thrower steps on to the pitch and gets the ball back. |

Questions rewritten from memory-only to open: #2, #3, #4, #7, #9, #14 (and #15's comma).

## matchops-5v5.json (11 concepts, U8–U10)

Source: the research report §4 5v5 list (12 concepts); "Kuljeta vapaaseen tilaan" and "Näet maalin – laukaise!" are merged into one concept.

| id | Title | Intent |
|---|---|---|
| kuljeta-ja-laukaise | Tilaa edessä? Kuljeta ja laukaise! | Nobody in front: dribble into the space and shoot when you see the goal. |
| ohita-puolustaja | Ohita puolustaja | 1v1: dribble at the defender, change direction when he stops. |
| irrottaudu | Irrottaudu pelattavaksi | Step out of the opponent's shadow so the pass can reach you. |
| kaksi-yhta-vastaan | Kaksi yhtä vastaan | 2v1: the defender comes to you → pass. The other option is the question. |
| seinasyotto | Seinäsyöttö | Pass, run past the defender at once, get it back. |
| tee-kentasta-iso | Tee kentästä iso | Bunched → wide and high; the pass opens. |
| avaus-maalivahdilta | Avaus maalivahdilta | Wide players go wide; one forward cannot cover everyone. |
| heti-takaisin | Heti takaisin! | Nearest presses at once; the hurried pass is cut out. |
| juokse-maalin-puolelle | Juokse maalin puolelle | Ball far away: get between the ball and our goal. |
| puolusta-1v1 | Puolusta 1v1 | Close fast, slow down near, stand side-on, take the ball when it runs loose. |
| prassi-ja-tuki | Prässi ja tuki | The nearest presses, the second covers diagonally behind. |

## matchops-futsal.json (7 concepts, futsal 5v5)

Futsal-correct: the restart is the **kick-in** (four seconds), there is **no offside** (nothing relies on it), the court is ~40 × 20 m, the keeper may play with his feet as a fifth outfield player.

| id | Title | Intent |
|---|---|---|
| timantti | Timantti: leveys ja syvyys | The 1-2-1 diamond gives the ball holder a passing direction every time. |
| seinasyotto | Seinäsyöttö pivotin kautta | Pass into the pivot coming short, run past, one-touch lay-off. |
| syota-ja-liiku | Syötä ja liiku | The simplest rotation: pass and move; a team-mate fills the place you left. |
| maalivahti-mukaan | Maalivahti viidenneksi pelaajaksi | All four outfield players marked → the keeper is the free fifth passer. |
| prassataan-yhdessa | Prässätään yhdessä | Everyone presses at the same time; the hurried pass is cut out. |
| nopea-vastahyokkays | Nopea vastahyökkäys | After a steal play forward at once; 2v1, pass to the far post. |
| potkuraja | Potkuraja: pois ja vastaan | Kick-in: the pivot runs away and comes back; the kicker supports. |

## matchops-11v11.json (8 concepts, U14+)

Basic team ideas, not tactics-heavy. Sources: research report catalogue ids, Palloliitto's youth principles (compactness, immediate reaction, build-up through the keeper).

| id | Title | Intent |
|---|---|---|
| takalinja-tue-ja-peita | Takalinja: tue ja peitä | The back four steps diagonally behind each other; when one is beaten, the next is there. |
| vaihda-puolta | Vaihda puolta | Switch through the centre backs to the free full back. |
| linjojen-lapi | Pelaa linjojen läpi | A midfielder between the lines receives, turns, and the next pass finds the free winger. |
| laitapuolustaja-ohi | Laitapuolustaja kiertää | The full back's overlap makes 2v1 on the wing and ends in a cross. |
| vastaprassi | Vastaprässi | Three nearest react at once after losing the ball high up. |
| tiivis-lohko | Tiivis lohko | Squeeze the lines, then the whole block slides to the ball side. |
| keskitys-ja-juoksut | Keskitys ja juoksut maalille | Near post, far post, back: three runs, cross to the free one. |
| avaus-maalivahdilta | Avaus maalivahdilta | Centre backs split, the full backs go high, the keeper finds the free one. |

## Open questions for the owner

1. **Register the three new collections?** (Answered: yes; all four ship, see the engine section.)
2. **Age tags vs the 2027 formats.** From 2027 football 5v5 is P/T8–10 and 8v8 is P/T11–13 (`officialFieldSize.ts`). The 5v5 file is tagged U8–U10, the 11v11 file U14–U17. The 8v8 file keeps U10–U11 (#10 and #11 U11–U13), which fits 2026 but not 2027. Retag 8v8 to U11–U13 when the 2027 table takes effect?
3. **Throw-in in 8v8.** Some districts play the 8v8 restart as a kick-in. The concept assumes a throw. Confirm the local rule (the review's point A).
4. **#5 title.** "Kierrä ulkokautta" (matches the run) instead of "Ohita ulkokautta" (reads as dribbling past). The id stays `ohita-ulkokautta`, so existing game themes keep working.
5. **#5 and #6 both end with a pull-back.** #5 teaches the overlap, #6 teaches the three box runs and the near-post-or-back choice. Keep both, or make #6's branch B a far-post ball (needs a lofted cross)?
6. **Futsal back-pass rule.** "Maalivahti viidenneksi pelaajaksi" starts in open play: the fixo passes back to the keeper, who has not had the ball. After the keeper has released the ball he may not touch it again in his own half from a team-mate's pass until an opponent touches it, and he has four seconds in his own half. The concept respects this; check the wording if you want the rule shown.
7. **11v11 age.** The set is tagged U14–U17; nothing in it needs adult tactics. Fine to show to U13 teams moving up?

## Round 2 (2026-12-23): owner's answers and the text rewrite

Owner's answers (review page, doc `_kysymykset`): q1 register the three collections: yes. q2 8v8 → U11–U13: yes (done, every 8v8 concept). q3 8v8 restart is the throw-in (kept). q4 #5 title "Ohita ulkokautta" (done). q7 11v11 may be shown to U13: yes.

Decided here (owner: "you decide"):
- **q5:** keep both #5 and #6 as they are. #5 teaches the overlap, #6 the three box runs and the near-post-or-back choice; a lofted far-post cross in #6 would need new geometry and is harder for U11–U13.
- **q6:** the futsal back-pass rule is not shown in the step texts (they stay short); the concept already respects it (the keeper has not had the ball before the pass).

Texts: 8v8 and 11v11 rewritten in the owner's voice (`owner-voice.md`), with the terms in `terminology.md`. 5v5 and futsal: the owner's round-1 edits applied, with typo fixes, and the futsal roles renamed pohjapelaaja / laitapelaaja / pivot; the kick-in is "rajapotku" (tag too). Pre-rewrite files are in `prev/`. Lints: 10 playbook suites, 198 tests pass; authoring check 0 lint, 0 motion warnings.
