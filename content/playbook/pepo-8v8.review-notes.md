# PEPO 8v8 Pelitapa: intent review and decision log

Second pass (intent, not representation). Companion file: `pepo-8v8.json` in this folder (16 concepts, 103 steps; 15 existing + 1 new, `kaanto`).

Source: "PEPO 8v8 Pelitapa" v1.0, 55 pages. Pages 22, 23, 37, 38 and 41 are black video frames and could not be reviewed; 40, 48, 49, 51, 52 are video stills.

## How the file was checked

- It passes the app's own `validateConcept`: 16 concepts, 0 invalid, unique ids.
- A separate script checked every step for: disc spacing (own-own 5.8, own-opponent 5.1, opponent-opponent 4.4), positions inside the lines, pass and shot lanes clear of other players, offside at the moment of each pass, moving players not passing through standing ones (curved runs followed along the arrow's bend), pass/shot/dribble arrows starting from the ball holder, and at most 4 arrows per step. One deliberate exception remains: the recap step of `vaihtoehdot` has 5 arrows.
- Not checked during the review: how it looks on a tablet; the review checks are geometric. (Rendered afterwards in focus mode at 820x1180 when the file landed in the repo.)
- Engine assumption, as instructed: a player follows the curved path of his run arrow. All bends are within ±0.2.

## Conventions used in the redesign

- Vocabulary follows the PDF: toppari, alempi/ylempi kk, laitapelaaja, kärki. Sentences are short, one idea per step.
- An arrow shows what is about to happen; the next step shows it done.
- Opponents react in every step where a real opponent would; defenders stay goal-side until beaten.
- Sides follow the PDF diagrams (the press trap is on our left, the lost pass in `vetaytyminen` on our right).
- Our goalkeeper stands where the PDF puts him (about 77-80 when we are high, p25, p42).
- Long movements carry `durationMs` (1100-1800).
- Closing questions: the PDF's "Kysymyksiä" slides (p21, p36, p39, p47, p50) each precede a video clip and ask about that clip. The prototype reused them as concept questions. Kept where they fit the animation, rewritten where they pointed at something the animation does not show.

## Errors, ambiguities and inconsistencies found in the PDF

| # | Page | What | Most likely meaning / what I did |
|---|---|---|---|
| 1 | p4-5 vs p4, p7 text | Diagrams put 4, 7 and 8 in one vertical line; the text demands diagonal positioning. | Diagram is a simplification. `perusmuoto` starts in the drawn line and then moves to the diagonal, so the step teaches the difference. |
| 2 | p6 | The three principles are numbered "1., 1., 1."; the text refers to "3. periaate". | Numbering typo; 1, 2, 3 intended. |
| 3 | p7 vs p8 | 4 is left and low, 7 right and high on p7; on p8 they are swapped (7 left in the pocket, 4 right). | Not an error if read with p13 ("topparin kuljettaessa liiku poispäin pallosta"): 4 moves away from the ball, 7 comes into the pocket. Used that reading in `vaihtoehdot`, `kuljetus`. |
| 4 | p7 | The opposing goalkeeper is drawn far outside his goal (about 23 % up the pitch), no one in goal. | Drawing slip. Opponent keeper placed in goal. |
| 5 | p8-9 | Option 6 text says "tyhjään tilaan / selustaan ... kun vastustajan puolustusmuoto on korkealla", but the zones are drawn on both wings at the halfway line, beside the opponent's midfield, not behind its last line. | "Selusta" here means the space behind the players who have come to press. `pitka` now sends the ball to the wide zone the PDF marks. **Owner decision A.** |
| 6 | p8 | Passes 1-3 start from the dribble path, 4-5 from the centre back's original spot. | Intended: sideways/back options are there before dribbling, forward options open up while dribbling. Kept static in `vaihtoehdot`; the dribble is taught in `kuljetus`. |
| 7 | p17-18 | The text describes three options of the wide player on the ball. The diagram shows the moment before: a midfielder has the ball and passes into the wide player's run. Zone "3" is where he receives, not where the dribble goes, and the cross starts from zone 3. | Diagram numbers zones, text numbers options. `laita` now starts with the pass into the run (as drawn) and then shows the three options (as written). |
| 8 | p16 vs p19-20 | p16 says the goal is to create the chance in the zone in front of goal; the p19/p20 diagrams show the central breakthrough at the halfway line against a high line. | Models are the same anywhere; kept `keski` in the final third so it ends in a finish. **Owner decision B.** |
| 9 | p19 | Labels are misplaced: "4." sits by the ball carrier's off-ball run (which belongs to the wall pass, 5), the dribble squiggle has no number, option 2 has a run but no pass arrow. | Followed the text list 1-5. |
| 10 | p25 | Text: the shape "laskee riittävän alas" so the opponent dares to play short. Diagram: our striker is 8 % of the pitch from their centre backs, at the edge of their box. | How deep is a coaching choice the PDF leaves open. Used the diagram's heights (compact, fairly high). **Owner decision C.** |
| 11 | p25/p27 vs p31 | Our goalkeeper is high (about 77 %) on p25-29 and on his goal line on p31. | p31 is a drawing slip; p25 text says he is high. |
| 12 | p27 | The striker's arrow goes straight at the receiving centre back, but the text says he must block the centre back to centre back pass and steer play wide. | A straight run does not block that pass. Kept the curved run (prototype invention, football-correct). |
| 13 | p31 | The last line ("... alivoimatilanteessa → peitetään ja hidastetaan") is cut off by the slide edge. | Text reconstructed from the visible part; used as the last step of `triggerit`. |
| 14 | p31 | Trigger 6 refers to "dia 42"; the immediate press is on slide 43. | Cross-reference off by one. |
| 15 | p32 | Text says wide players and midfielders "tiivistävät lähelle palloa"; the diagram leaves the wide players out wide. | Followed the text (they come in for the second ball). |
| 16 | p33 | The text's example (centre back steps out forward, the other covers, lower midfielder drops) is not what the diagram shows (ball wide, wide player presses, centre backs stay central). The diagram shows the "Huom!" bullet instead. | Both are real intents. `omaalue` now has two parts: the diagram (wide), then the text example (centre). |
| 17 | p43 | The ball is drawn at our player's feet while the opponent next to him has the dribble squiggle; the title says we have just lost it. | Opponent has the ball. |
| 18 | p45 | A solid red arrow runs from our midfielder to where the opponent has the ball; unexplained. The footnote speaks of the opponent being in the majority, but in the diagram we have seven players behind the ball against five. | Red arrow = our pass that was intercepted. Main text covers the general case "press not on, so retreat"; numerical inferiority is one sub-case. `vetaytyminen` redrawn that way. **Owner decision D.** |
| 19 | p21, 36, 39, 47, 50 | Question slides belong to video clips, not to the diagrams. | See "Closing questions" above. |

## Per concept

### 1. `perusmuoto` (p4-5)
- **Intent:** know your number and place in 2-1-3-1; fill the pitch wide and deep; many players in the centre lane; stand on different lanes so passes go diagonally; everyone, the goalkeeper too, has a job.
- **PDF says:** system and reasons (p4), positions and numbers (p5).
- **PDF issue:** #1.
- **Inventions:** line bands (keep), centre-lane rectangle (keep), goalkeeper triangle (keep).
- **Redesign:** starts in the p5 picture (was the goal-kick shape with centre backs in the box). Step 4 now visibly moves 4, 7 and 8 off the line. Texts shortened. New question.
- **Earlier findings:** deep start, jitter of 8, invisible diagonal step: all resolved.

### 2. `avaus` (p7, p10-15)
- **Intent:** at a goal kick everyone takes a place that gives the ball carrier an option: centre backs into the box, wide players to the touchline, striker high, lower midfielder into the triangle, upper midfielder a line higher and diagonal.
- **PDF issue:** #3, #4.
- **Inventions:** "from defensive shape to opening shape" (keep, it shows why we spread); opponents following the wide players (keep, it is what "venyttää" means); the cross-reference to `vaihtoehdot` (keep).
- **Redesign:** one group per step instead of seven players at once: centre backs, then wide players and striker, then the two midfielders, then the pass. The upper midfielder no longer runs into his marker. The striker stands on the centre back's blind shoulder, level, not behind the line. Question: kept the half that fits, replaced "mitä keskikenttäpelaajat voisivat tehdä paremmin" (it refers to a video).
- **Earlier findings:** 7 into a4, 8 offside, missing arrows: resolved.

### 3. `vaihtoehdot` (p8-9)
- **Intent:** the centre back reads the opponent's shape and press height and picks one of six passes (or dribbles); the question is always "kenellä on etu?".
- **PDF issue:** #5, #6.
- **Inventions:** recap step (keep); "maalivahti on avaamisen kolmas pelaaja" (moved to `perusmuoto`).
- **Redesign:** stays a static menu like the PDF picture. Each option now says when to use it. Pocket zone added for option 2. Long-ball zones moved to where the PDF draws them. Positions adjusted so every lane is clear.
- **Kept deliberately:** recap step has 5 arrows plus two zones (PDF picture).
- **Earlier findings:** was OK; the unrealised dribble arrow stays (taught in `kuljetus`).

### 4. `kuljetus` (p8 bullet, p11, p13)
- **Intent:** dribble into free space to make an opponent choose; when he comes, the player behind him is free; pass at that moment. If nobody comes, keep going.
- **PDF says:** one bullet (p8) plus quality factors (p11, p13). No diagram.
- **Inventions:** the whole sequence. The old one continued through the pocket to a striker run ("three lines"), which buried the dribble idea.
- **Redesign:** two readings of the same dribble. A: the opposing wide player jumps, pass to our free wide player. B (cut): nobody comes, dribble on past the first line, their midfielder steps out, pass into the pocket. The opposing striker now chases instead of standing still.
- **Earlier findings:** passive a8, 22-unit run through a4, striker offside: resolved (the last two by removal).

### 5. `pitka` (p8-9 option 6)
- **Intent:** when the opponent presses high and short passes are closed, play over them into space; aim for 2v1 or 1v1 on a big area.
- **PDF issue:** #5.
- **Inventions:** the 2v1 and finish (keep; the PDF names 2v1 as the aim); the pizza quote (keep, shortened to its second half; it is from p15).
- **Redesign:** the pressed centre back kicks (the PDF lists it under his options; was the goalkeeper), to the wide zone the PDF marks. The remaining defender is goal-side, the wide player dribbles at him, passes when he commits, the striker scores.
- **Earlier findings:** "wrong" (defender behind the attackers, then overtaking): resolved by redesign.

### 6. `laita` (p16-18)
- **Intent:** get the wide player to the byline zone at speed; then cross between the last line and the goal (striker near post, far wide player back post, upper midfielder in front of the line), or cut back in front of the line when the cross is covered, or beat the defender.
- **PDF issue:** #7.
- **Inventions:** the finishes (keep); an early cross from deep (dropped).
- **Redesign:** new first step: pass into the run (as drawn). Overview step with the p16 scoring zone. Each option then plays out with its own reason: cross (free), cut-back (defender covers the cross and the line has dropped), take-on (one defender, goal-side, beaten on the outside).
- **Earlier findings:** option 3 defender behind the winger, glide through a6, mismatched cross targets, shot through a2: resolved.

### 7. `keski` (p19-20)
- **Intent:** five tools to break the last line through the middle; runs start at the moment of the pass; the pass goes when the receiver has most space.
- **PDF issue:** #8, #9.
- **Inventions:** the finishing steps (keep); "juoksu lähti vasta syötön hetkellä" (keep, p20 "vältä paitsio").
- **Redesign:** same 12 steps, corrected. The gap between the centre backs is wider and all runs go through its middle. Option 3 now shows why the back pass happens (their midfielder presses) and names the roles correctly (support player = wall, striker = third). Option 4 has a defender who is actually beaten, and the striker moves aside to give room (p20). Option 5's return pass goes behind the line.
- **Earlier findings:** shots at the keeper, arc through a3, wrong "kolmas pelaaja", unbeaten defender, shot through a2, static a5: resolved.

### 8. `prassi` (p24-29, p31 trigger 5)
- **Intent:** let them play short, then steer to one side as a compact block and win the ball in the trap near their goal.
- **PDF issue:** #10, #11, #12.
- **Inventions:** the curved striker run (keep); the win at the end (keep).
- **Redesign:** PDF side (our left) and PDF heights. Opponent in the p27 shape (two midfielders). The upper midfielder stands on the pass lane into the middle. Steps 3-5 are titled with the three T's of p29 (tiiviinä, tunnista, täysillä), so that slide is taught here without a separate concept.
- **Earlier findings:** mirrored, press arc over a4, 7 in no lane, 2 on top of a8, deep start: resolved.

### 9. `triggerit` (p30-31)
- **Intent:** know the signals for going to win the ball, and that without a signal you cover and delay.
- **Inventions:** the three mini-scenes (keep); the text pointing triggers 4 and 5 to `prassi` (changed: 4 was not shown there).
- **Redesign:** triggers 1-4 each get a scene; trigger 4 (no support) is new. One step points 5 and 6 to their concepts. New last step from p31: no signal, do not rush. Trigger 3 uses the lower midfielder on their midfielder (the old pass ran through our own player, who had been moved aside to hide it).
- **Earlier findings:** invisible 1.8-unit sprint, wrong reference, missing caveat: resolved.

### 10. `pitkapuol` (p32)
- **Intent:** if they kick long, drop so the ball cannot fly over the centre backs; the lower midfielder attacks the first ball; many players around for the second ball; goalkeeper high.
- **PDF issue:** #15.
- **Redesign:** seven arrows in one step split into two steps (back three first, then wide players and upper midfielder with the kick). New last step: the second ball is actually won.
- **Earlier findings:** was OK; arrow clutter resolved.

### 11. `omaalue` (p33)
- **Intent:** near our goal, close the middle and steer wide; centre backs stay central; when one steps out, the others close the gap.
- **PDF issue:** #16.
- **Inventions:** the striker's channel run that pulled the centre back out (dropped: it contradicted the step before it, where the wide player had "closed the inside").
- **Redesign:** part 1 is the diagram: ball wide, wide player delays and steers, a midfielder (not a centre back) comes to help, 2v1 at the touchline. Part 2 (cut) is the text example: pass into their striker's feet, centre back steps out, the other tucks in, lower midfielder drops.
- **Earlier findings:** a8 gliding through 4 and the cause-effect contradiction: resolved.

### 12. `tvplus` (p34-35)
- **Intent:** after winning the ball: 1 forward at once while they are disorganised, 2 if not possible keep it and leave the area, 3 near our own goal get it out of danger.
- **Inventions:** the 3v2 (keep, fixed); the combined question (shortened).
- **Redesign:** their wide players start beyond ours, so they really are left behind. The two centre backs are goal-side, one commits, the pass goes to the free wide player. Principle 2 shows the counter-press that makes the back pass necessary and then a switch. Principle 3 is new (one step).
- **Earlier findings:** "wrong" (false 3v2, defenders behind the ball): resolved. Missing principle 3: added.

### 13. `tvmprassi` (p43-44)
- **Intent:** lose the ball where we have numbers, press within seconds: nearest on the ball, the others close the passes, the rest come closer.
- **PDF issue:** #17.
- **Inventions:** the "balance is ready" opening step (dropped: it belongs to `riski`).
- **Redesign:** moved to the left wing, as on p43, where the touchline helps. Opening step counts the players near the ball (4 against 2), which is the PDF's condition for pressing. Dashed links show who closes which pass (the p43 circles).
- **Earlier findings:** overlapping 7 and a4, free forward pass to a7, keeper too high: resolved.

### 14. `vetaytyminen` (p45-46)
- **Intent:** when the press is not on, do not rush; recognise the dangerous area and players, drop and narrow, protect the space behind, see ball and man, beaten players chase back.
- **PDF issue:** #18.
- **Inventions:** the "4 v 3 overload" drama with three opponents sprinting in behind (changed to the PDF's picture).
- **Redesign:** our pass to the striker is intercepted on the right, the interceptor has space, nobody is close. Step 2 names the dangerous area and players. Step 3 shows only our four retreat arrows. Step 4 shows the defender's triangle (p46). Step 5: progress stopped, press possible again.
- **Earlier findings:** eight arrows in one step, 29-unit moves in 0.9 s, mirrored side, keeper too high: resolved.

### 15. `riski` (p42)
- **Intent:** while attacking, some players already prepare for losing the ball; the score decides how many join the attack.
- **Redesign:** PDF picture positions (ball at the halfway area, keeper at 80). Step 1 is only the cover behind the ball; step 2 the choice; steps 3 and 4 the two answers, each with a zone that counts who is behind the ball.
- **Earlier findings:** 4 landing on a4, keeper too high: resolved.

### 16. `kaanto` (NEW; p8-9 options 4-5, p10, p11, p4)
- **Why:** the PDF stresses the goalkeeper's role in opening play (p4) and the far centre back's movement to enable a switch (p11), but the existing concepts only list "pass to the goalkeeper" as a static arrow.
- **Content:** ball side is crowded; pass to the goalkeeper while the far centre back widens; goalkeeper switches; the centre back carries forward; their wide player comes out, ours is free.
- **Owner decision E:** keep or drop.

## Considered and not added

- "Kolme T:tä" (p29) as its own concept: folded into `prassi` step titles instead.
- Role cards (p10-15) and set pieces (p53): text-only pages; better as plain text than as animations.

## Landing in the repo

- The app's `lintConcept` (stricter than the review script for own-opponent spacing: 5.4 instead of 5.1) flagged three near-touching pairs. Each was fixed by moving the opponent half a unit sideways, nothing else changed: `keski` step 12 a2 to [27.5, 17]; `tvplus` step 8 a8 to [35.5, 84]; `tvmprassi` a4 starts at [25.5, 22].
- A focus-mode render at 820x1180 (pitka, tvplus, laita, vetaytyminen) showed players moving THROUGH each other during a step change (two movers crossing; the review script only checked movers against standing players). Fixed with small changes, intent unchanged:
  - `laita` step 4: the right winger's run to the back post curves outside his marker (bend 0.2), the marker a6 tracks to [46, 22] instead of into the runner, a3 steps to [38, 13]; the striker's near-post run curves the other way (bend -0.1) to stay clear of a3. Step 8: the striker finishes at [32, 9.8] (run arrow matches), a3 at [39, 12], a5 at [15.5, 12.5], so nobody sits on the scorer or the keeper.
  - `vetaytyminen` step 4: the left winger drops to [20, 58] on a curved run (bend 0.2) around his opponent, who goes to [18, 50] instead of crossing his path.
  - `tvplus` step 2: the player who lost the ball (a4) steps away to [30, 54.5] instead of walking through our presser. Step 8 (danger in front of our goal): a8 [34.5, 85.5], 3 [41, 89], 2 [27.5, 86.5] so the crowd stays readable; a7 [42, 77] and a3 [45, 44] so the long ball and the run no longer cross opponents.
  - `pitka` step 2: a8 closes to [42, 84.5] instead of sitting on our centre-back.
- Focus mode used to draw discs about 25% larger than the sizes `lintConcept` assumes, so 37 pairs that passed the lint touched on a tablet. Fixed in the engine: the board and the lint now share one disc size (`DISC_RADIUS_RATIO` in `src/pelitapa/types.ts`), and no pair touches at rest any more. That also showed one more crossing: in `avaus` step 4 the opponent a7 now steps to [26, 67] instead of walking through the dropping midfielder.
- `tvplus` step 8: the "Vaarallinen alue" ellipse moved down to the box (cy 92, ry 8) so its label sits in free grass; the keeper stands on his line at [34, 97] and 3 at [42, 88.5] to keep the label clear. Same problem in `vetaytyminen` steps 4-5: their striker a8 stands at [37, 68], just below the "Vaarallinen alue" label instead of on it.
- The only remaining lint warning is the 5-arrow recap step of `vaihtoehdot`, allowed by name in `src/playbook/__tests__/playbookContent.test.ts` (`ALLOWED_LINT_WARNINGS`). Any other warning fails the test.


---

# Deep review 2026-12-23 (owner approved all recommendations)


Revised file: `pepo-8v8.json` (this folder), generated by `tools/gen.py` from `content/playbook/pepo-8v8.json` on `origin/feat/pelikirja-basics` (5c9fff57a). Earlier notes: `content/playbook/pepo-8v8.review-notes.md` on that branch (errors #1–19, owner decisions A–E). Nothing was seeded; the database is untouched.

## Result in numbers

| | Before | After |
|---|---|---|
| Concepts | 16 | 24 (8 new siblings, 0 removed, all 16 old ids kept) |
| Steps | 103 | 107 |
| Longest concept | 12 steps (`keski`) | 6 steps |
| App lints (`validateConcept` + `lintConcept` + `lintConceptMotion`) | 1 allowed + 6 motion failures | **0** |
| Strict 8v8 table (as the built-ins: 3–6 steps, title ≤ 36 chars and ≤ 6 words, text ≤ 2 sentences and ≤ 125 chars, full teams, phase, tags, question) | 73 problems | **0** |

- Checks: `node tools/lint.cjs pepo-8v8.json` (tools/js = tsc output of `src/playbook/{types,resolveStep,motion,validateConcept,lintMotion}.ts` from the branch). Also run for real: with this file in place, `playbookContent.test.ts` passes 41/42; the one failure is the now-stale allowance `vaihtoehdot steps[7].arrows: 5 arrows` in `ALLOWED_LINT_WARNINGS`. **Remove that entry when the file lands** (the 5-arrow recap is gone).
- 4 soft warnings from the extra checks stay, all deliberate: two lead passes where the runner covers more ground than the ball (`keski-seina` step 5, `tvplus` step 4) and the `prassi` steal where 4 and 8 close in while the ball moves 6 units.
- Option menus (`vaihtoehdot` steps 2–4, `laita` step 2, `riski` step 2): their arrows carry option numbers and show choices, not the next move; they never play. This is the PDF's own picture style.

## Structure

Order: perusmuoto → rakentelu → murtautuminen → puolustaminen → siirtymät. Long concepts became **siblings** (same PDF page, one option each), so every concept fits ≤ 6 steps and can be picked as its own game theme.

| # | id | Title | Phase | PDF | Steps (before → after) | Verdict | What changed and why |
|---|---|---|---|---|---|---|---|
| 1 | `perusmuoto` | Perusmuoto 2-1-3-1 | Perusteet | p4–5 | 5 → 5 | Faithful | Opponents added (full-team rule; neutral 2-3-2 block). Band labels removed: they sat under the discs on the new board. Texts shortened (step 4 was 145 chars). |
| 2 | `avaus` | Pelin avaaminen | Hyökkääminen | p7, p10–15 | 5 → 5 | Faithful | "Tilaa keskellä" label hid under 7: zone kept without label. Texts in the owner's voice; question became one what-if. |
| 3 | `vaihtoehdot` | Topparin vaihtoehdot | Hyökkääminen | p8–9 | 8 → 5 | Restructured | One step per option (8 steps) → grouped by direction: forward 1–3, back 4–5, over 6, recap. The 5-arrow recap (the only lint allowance) is gone: the recap now highlights the receivers instead. |
| 4 | `kuljetus` | Kuljeta ja houkuttele | Hyökkääminen | p8, p11, p13 | 7 → 5 | Split (A) | Reading A only: the wide opponent jumps, pass to the free wide player, he goes forward. The pass went through the pressing opponent (motion lint): a5 now presses from the inside, so the lane is open. Dangling dribble at the old branch end now plays. |
| 5 | `kuljetus-ohi` | Kuljeta prässilinjan ohi | Hyökkääminen | p8, p11, p13 | new (3) | Split (B) | Reading B (nobody comes, carry on, next line breaks, pass into the pocket). |
| 6 | `kaanto` | Pelin kääntö maalivahdin kautta | Hyökkääminen | p4, p8–11 | 5 → 6 | Kept (owner E) | The last pass never landed (concept ended on the arrow): one closing step added. Opponents now shift while the keeper's pass travels (they stood frozen for 20 units of ball travel). |
| 7 | `pitka` | Pitkä avaus tilaan | Hyökkääminen | p8–9 (opt. 6) | 5 → 5 | Faithful (owner A) | The striker's run went through their centre back (motion lint): curved the other way. |
| 8 | `laita` | Laidasta 1: keskitys | Hyökkääminen | p16–18 | 9 → 4 | Split | Pass into the run, the three options (menu), cross + runs, goal at the back post. Their keeper moved to the near post so the scorer is not on top of him. |
| 9 | `laita-taakse` | Laidasta 2: syöttö taakse | Hyökkääminen | p17 (2) | new (3) | Split | The cut-back now shows WHY: the defender blocks the cross and the others run to goal (their runs are drawn). |
| 10 | `laita-haasta` | Laidasta 3: haasta ja ohita | Hyökkääminen | p17 (3) | new (3) | Split | The striker stood 6.8 units from (visually on) the keeper: finishes from [34, 13], keeper at the near post. |
| 11 | `keski` | Keskeltä 1–2: juoksu selustaan | Hyökkääminen | p19–20 (owner B) | 12 → 4 | Split | Models 1 and 2 (pass into a run behind the line). Every shot used to go straight at the keeper: keeper and shot lines moved. The through-pass crossed the striker's own disc: bent round him. |
| 12 | `keski-seina` | Keskeltä 3 ja 5: seinäsyötöt | Hyökkääminen | p19 (3, 5) | new (6) | Split | The two combination models together. Their wide player now steps to our wide player before the return pass. |
| 13 | `keski-haasta` | Keskeltä 4: haasta | Hyökkääminen | p19 (4) | new (3) | Split | Dribbler and defender ran through each other: the defender steps across, the dribble goes past his left; the striker clears space first (p20 "ettet vie heiltä tilaa"). |
| 14 | `prassi` | Pelinavauksen puolustaminen | Puolustaminen | p24–29 (owner C) | 5 → 5 | Faithful | Texts only; the three T's stay as step titles. "Lohko" avoided (glossary). |
| 15 | `triggerit` | Triggerit 1–2: pallo karkaa | Puolustaminen | p30–31 | 10 → 5 | Split | Trigger 1: the ball flew from their centre back through the receiver AND our striker straight to the loose spot (motion lint ×2). Now: pass arrives, touch goes wrong, our 7 wins it. |
| 16 | `triggerit-lisaa` | Triggerit 3–4: selkä ja yksin | Puolustaminen | p30–31 | new (6) | Split | Triggers 3–4 plus "no signal: don't rush" (p31). The step that only pointed at triggers 5–6 in other concepts is dropped (both are taught in `prassi` and `tvmprassi`). The "älä ryntää" run never played (branch end): now a step shows 7 in place. |
| 17 | `pitkapuol` | Pitkän avauksen puolustaminen | Puolustaminen | p32 | 4 → 4 | Faithful | Texts only (three were over 2 sentences). |
| 18 | `omaalue` | Omalla alueella: ohjaa laitaan | Puolustaminen | p33 (diagram) | 7 → 4 | Split | The diagram half (wide, midfielder helps, centre backs stay central). |
| 19 | `omaalue-keski` | Omalla alueella: toppari astuu | Puolustaminen | p33 (text) | new (3) | Split | The text example (centre back steps out, the other tucks in, lower midfielder drops). |
| 20 | `tvplus` | TV+ 1: eteenpäin heti | Tilanteenvaihto + | p34–35 | 8 → 5 | Split | Wide players ran 12–17 units while the dribbler moved 4: dribble longer, runs shorter. The finisher shot through the keeper: he now receives at [46, 12]. |
| 21 | `tvplus-pida` | TV+ 2–3: pidä pallo tai pois | Tilanteenvaihto + | p34 | new (5) | Split | Principle 2: the two pressers' arrows never played (frozen opponents): they now close in. Principle 3: the long clearance's target and the runner's end did not meet (2 units apart). |
| 22 | `riski` | Riskitaso ja kenttätasapaino | Tilanteenvaihto − | p42 | 4 → 4 | Faithful | Title was 38 chars; the cut step had no ball. |
| 23 | `tvmprassi` | TV− välitön prässi | Tilanteenvaihto − | p43–44 | 4 → 4 | Faithful | Texts only. |
| 24 | `vetaytyminen` | TV− vetäytyminen | Tilanteenvaihto − | p45–46 (owner D) | 5 → 5 | Picture fixed | Step 2 said "kukaan meistä ei ehdi prässäämään" while our striker and wide player stood ~5 m from the interceptor. Now: "prässi ei ole nyt edullinen" (ball, space and support), which is the p45 condition. The pass went through their midfielder (motion lint). The interceptor moved 6 units without a dribble arrow: arrow added. |

## The 5 worst drawing problems (before)

1. **`keski`: every finish went straight at the keeper.** In all five models the keeper stood on the shot line (one shot ended inside his disc); `laita` 3 and `tvplus` had the same.
2. **`vetaytyminen`: the picture contradicted the text.** "Nobody can press" with two of ours next to the ball.
3. **Frozen pressers in `tvplus` principle 2**: two press arrows that never played; the opponents stood still while "vastustaja tulee heti takaisin päälle".
4. **Balls and passes through players** (6 motion-lint failures the Nov file now fails): `triggerit` (ball through 2 players), `kuljetus`, `vetaytyminen`, `pitka` (run through a defender), `keski` (dribbler through defender).
5. **Length and clutter**: `keski` 12 steps, `triggerit` 10, `laita` 9; the 5-arrow recap; 45 step-text problems (over 2 sentences or over 125 chars); zone labels hidden under discs (`perusmuoto`, `avaus`, `tvplus-pida`).

## New PDF errors and ambiguities (adds to #1–19)

| # | Page | What | What I did |
|---|---|---|---|
| 20 | p27–30 | One diagram is reused for four slides (press shape, roles, three T's, triggers). Triggers 1–4 have no picture; the slide even says "(Kuvassa!)" only for trigger 5. | The trigger scenes in `triggerit` / `triggerit-lisaa` are our own drawings. |
| 21 | p17 vs p18 | The wide breakthrough is drawn twice: horizontal with numbered zones (p17), vertical on our left without numbers (p18). The runs differ slightly (p18: a third runner to the edge of the box). | Followed p17's numbering for the three siblings, p18's side and vertical view. |
| 22 | p19 vs p20 | p20 is p19 redrawn vertically, but the option numbers are gone and the dribble squiggle (model 4) points into a defender instead of past him. | Followed p19's numbering; the take-on goes past the defender. |
| 23 | p10–15 | The six role slides reuse the p7 diagram, but the goalkeeper slide (p10) talks about the open-play support position, which p7 (goal kick) does not show. | No concept change; `kaanto` covers the keeper in open play. |

## Open questions for the owner (one at a time; recommendation after the arrow)

1. **Siblings instead of long concepts** (16 → 24; e.g. `laita` → Laidasta 1/2/3). → Accept: each fits ≤ 6 steps and can be a game theme of its own.
2. **Numbered sibling titles** ("Laidasta 1: keskitys", "Keskeltä 3 ja 5: seinäsyötöt") follow the PDF's option numbers. → Keep: coaches who know the PDF find them.
3. **Opponents in `perusmuoto`** (needed by the full-team rule; neutral 2-3-2). → Keep.
4. **`vetaytyminen` step 2 now says "Prässi ei ole nyt edullinen"** instead of "nobody is close" (decision D unchanged, wording follows p45). → Accept.
5. **Trigger 5–6 pointer step dropped** from `triggerit` (taught in `prassi` / `tvmprassi`). → Accept.
6. **Age tag `U11–U13`** like the MatchOps 8v8 collection (PEPO's 8v8 = P/T10–P/T12, the same kids). → Keep.
7. **Re-seed** after your OK with `scripts/playbook/seed-playbook.mjs`; remove the `vaihtoehdot` allowance in `playbookContent.test.ts` in the same PR. All old ids stay, so existing game themes keep working. → Yes, staging first.

## Files

- `pepo-8v8.json` – the revised collection. `tools/gen.py` builds it; `tools/lint.cjs` checks it.
- `renders/before-<id>.png` (16, the Nov file) and `renders/after-<id>.png` (24) – every step on the new board (ConceptBoard → DrillDiagramBoard), from the throwaway page `src/app/dev-pepo` in the worktree `~/matchops-worktrees/pepo-review` (never committed). `render.mjs cur|new all`.
- `pdf/` – the PDF at 80 dpi (`p-NN.png`), 160 dpi (`hi/`), diagram crops (`crops/dNN.png`).
- `page/` – the review page source (items.json, images) for the template.
- Review page: https://claude.ai/artifact/Kg4SRcr8KXaboUu67u2NQg (private, db collection `review`).
