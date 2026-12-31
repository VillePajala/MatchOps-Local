# Training planner plan (Harjoitukset, inside MatchOps)

**Released to everyone (2026-12-09, PR `feat/treenit-release`):** Treenit is on for every coach,
cloud and local mode, with no SQL grant - the code switch `TRAINING_FOR_EVERYONE` in
`src/training/feature.ts` is the one rollback (false = only accounts with the `training` flag see
the UI). The training data paths (cloud->local download and delete-cloud check, launch hydration,
the deletion pass, sync, backup, migration, data / account deletion) are never gated. The basic
layout has a "Treenit" row that opens the whole planner; the tab carries an "Uusi" badge until first
opened; a one-time "Näin aloitat" card on the tab; the Pelit training row shows only for coaches
with a practice or a slot. Groups (`TRAINING_GROUPS_ENABLED`), the club layer and the AI sketch
(labs) stay off. LATER (after the 1-2 month watch): remove the flag, the switch and the prod
`account_features` training rows (release review 1.3 option A).

**Structure (2026-12-10, owner, pre-release phase 1 S, PR `feat/treenit-structure`):** Treenit opens with a
segmented control "Tapahtumat | Harjoitteet" (kept per device). Tapahtumat: one "+ Uusi harjoitustapahtuma"
(a sheet: Tyhjä · Teemasta · Kuvasta (AI)), the month calendar / week / list unchanged, then Treeniasetukset
and Lämmittely. Harjoitteet: the drill library in place (no longer a modal behind a row), own +
Perusharjoitteet with the filters; "+ Uusi harjoite" opens a sheet Käsin · Luonnoksesta (AI) · Kuvasta (AI),
or the editor at once when the AI is not connected (a one-row sheet is a wasted tap). AI rows only with the
AI connected (labs + consent + key). The "Näin aloitat" card says where things are and its "Selaa
perusharjoitteita" opens Harjoitteet on the starters; the "Uusi" badge also goes on a swipe to Treenit and
shows on the basic layout's Treenit row.

**Status (2026-12-04):** owner decisions of 2026-12-04 recorded (all open questions closed, section
11). **The MVP starts now** on coaches' own accounts, behind an account flag. **Built so far
(PR 1, foundation, branch `feat/training-p1-foundation`):** the data model (`src/training/`),
`TrainingStore` on all three DataStores with sync (entities `drill` / `trainingSession`, newer edit
wins), flag-gated cloud hydration, migration **071** (`drills`, `training_sessions`, `clear_all_user_data` extended to both; applied
to staging only, 2026-12-04), the `training` account flag and the fifth tab with an empty state. **PR 2 (drill library, branch
`feat/training-p2-drill-library`):** the coach's own drills (list, search, type / favourite filter,
create / edit / duplicate / delete) and the select-and-place diagram editor (players A / B, cones,
small goals, balls, pass / run / dribble arrows; half / full / grid area; undo, clear), drawn with
the Pelikirja board's canvas and arrows (`src/training/DrillDiagramBoard.tsx`). Owner 2026-12-04:
drills also get a **player count (min-max)** and **focus tags** (a fixed list + the coach's own),
both library filters; migration **073** (additive columns on `drills`, staging only). Zones, labels,
age-group filter (starter drills only, part 5). **PR 3 (session builder, branch
`feat/training-p3-session-builder`):** the Harjoitukset tab lists the selected team's sessions
(upcoming / past) and "Uusi harjoitus" opens the session editor: team, date, time, place (the
venue book), theme, planned length; blocks in order - a library drill (a copy), a free block or a
stations block - moved with up / down buttons, the blocks' total shown against the planned length
(`durationMinutes` holds the planned length). A stations block has 2-4 stations (a drill or free
text each, and **none, one or more coaches** - owner 2026-12-04: a multi-select, all chosen names
shown on the station; stored as `coachIds` in the block JSON, an older single-coach value is read as
a one-item list, no migration), rotation minutes, the players split into groups (auto-split evenly, then
select-and-place: tap a player, tap a group; absent / excused players left out) and the rotation
schedule. Groups are stored in the block JSON (`groups: string[][]`), **no migration**. **Part 4
(Practice Card + attendance, behind `training`, no migration):** tapping a session in the list opens
its Practice Card (`PracticeCard`; Edit opens the editor): blocks with clock times from the start,
the block on now highlighted (by the clock on the session day, or by the block timer), stations as
one grid (station picture + drill + coaches per column, a row per turn, the current turn
highlighted), drill pictures open full size with the coaching points, keep-awake; the card scrolls
(big text) and on opening, and whenever the timer moves on, scrolls to the block on now; the timer
bar stays fixed at the bottom. A block timer (start / next block / stop, time to the next station
change; kept in sessionStorage) gives a **short vibration** at each station change and at each
block's end (`navigator.vibrate` where supported; no sound, no new permissions), with an on/off
toggle on the card (default on, remembered on the device). Attendance is a roster sheet with **two
states only, Paikalla / Poissa** - one tap toggles - saved at once with the session (marking anyone
records the whole roster); "Jaa uudelleen paikalla olevista" re-splits a stations block's groups
from the players marked Paikalla; the list row shows "Paikalla / recorded" (e.g. 11/14).
**Owner decisions 2026-12-04 (PR #1152):** (1) tapping a session opens the Practice Card; (2) big
text and scrolling are fine - the no-scroll requirement (A4) is dropped, the card auto-scrolls to
the current block and the timer bar is fixed; (3) the UI shows two attendance states, Paikalla /
Poissa: the data model keeps `late` (hidden from the UI) and still reads `excused`, but the card
never writes either - a stored `late` shows and counts as Paikalla (they came), `excused` as Poissa;
(4) a short vibration at each rotation and block end, with an on/off toggle (default on). Attendance is in `training_sessions.attendance`,
so `clear_all_user_data` (071) and account deletion (FK cascade) remove it. The card's code is
fetched when the Training tab opens so it opens offline. **Part 5 (warm-up block, starter drills,
"Tällä viikolla", light version; branch `feat/training-p5-warmup-starters`, behind `training`, no
migration):** (1) the session editor's "Lämmittely" adds the coach's warm-up plan as a block - a
snapshot copy of its sections (`warmupBlockFromPlan`), minutes set in the block (default 15); the
Harjoitukset tab gets a "Lämmittely" row that opens the same plan as Seura > Valmennus and the match
menu (one plan, edited in one place; nothing changes for coaches without the flag and no stored plan
is touched). (2) **MatchOps-perusharjoitteet**: 22 own starter drills for ages 6-8 / 9-11 / 12-14
(`src/training/starterDrills.ts`, fi + en side by side, a diagram each), shipped with the app and
not stored per user; the drill library has an "Omat harjoitteet | Perusharjoitteet" switch, an
age-group filter and a read-only view whose "Kopioi omaksi" saves an own copy and opens it; the
session's drill picker lists them after the coach's own. **Each drill still needs the owner's
approval before the flag reaches pilot coaches** (review list from the same file). (3) The Pelit tab
starts with a "Tällä viikolla" strip: the next training (a tap opens its Practice Card, Edit
included) and the next game (a tap opens the game); with no session planned the tile opens
Harjoitukset. (4) Basic layout: the next training as one row on Home that opens its Practice Card
(attendance included, no Edit).
**Owner decisions 2026-12-05 (PR #1154):** (1) the 22 starter drills are **approved as written**
(review list `perusharjoitteet-tarkistettavaksi.md`); (2) the strip always shows the next training and
the next game with their dates; its heading reads **"Tällä viikolla"** only when both fall in the
current (Monday-Sunday) week, otherwise **"Seuraavaksi"** (en "This week" / "Up next"); (3) the
warm-up block's default length stays **15 min**; (4) the Finnish tab label is **"Treenit"** (was
"Harjoitukset"; English stays "Training"), used wherever the tab / section is named (the tab, the
panel heading, the "Treenit > Harjoitteet" path); a single session is still "harjoitus".
**Section 4.2 data coverage (part 6, PR "training p6"):** full backup / restore (backup schema 2;
schema 1 files still restore), local <-> cloud migration services, the deletion pass (drills and
sessions deleted on another device), the cloud bulk push of a restore and player / personnel
cascades are built. Excel / CSV exports do not include training data (they export games and
statistics only). No migration was needed; 071 / 073 still have to reach prod before the flag does.
**Iteration 1 (owner observations 2026-12-06, section 13):** 17 observations from the first real
use; they revise the team requirement, Q6 (attendance) and the warm-up block (Q4). Delivered in four
PRs (sections 13.3-13.6); **Iteration 1 is complete** (PR 4, 2026-12-06: the library by category,
a practice from a theme, sharing as PDF / phone images). Migrations 079-081 must reach production
before the flag goes to anyone but the owner.
**Iteration 2 (owner observations 2026-12-06, section 13.7, #18-#21):** the warm-up button goes
(the warm-up is an ordinary harjoite), "Ehdota harjoitteet teemasta" comes first, **"Ryhmissä" is
hidden for now** (#20 revises #7 / #10 / #12 / #13: code and data kept behind
`TRAINING_GROUPS_ENABLED`) and the diagram editor and the picture open on the full screen in either
orientation. No migration.
**Iteration 3 (owner observations 2026-12-06, section 13.8, #22-#23):** the picture's settings move
into one slim bar on the pitch (area chip, "...", full screen), the same bar on the full screen
([Undo] [area] [...] [Valmis]); the hint becomes a fading tip on the pitch; on the full screen the
board takes the largest size the screen allows, its display turned 90 degrees where the area's long
side then lies along the screen's. No migration.
**Iteration 4 (owner observations 2026-12-07, section 13.10, #25-#26):** a month / week calendar in
the Treenit tab (practices, games and unplanned slot days; Kalenteri / Lista), regular practice slots
("Harjoitusvuorot") with a period and days off in the training settings, "Toistuu joka viikko" in the
practice form, and an in-app reminder on the Home training row; the Home training part is always the
slim row (the two-tile strip is withdrawn). No migration (additive keys in `training_settings`).
**Decision (owner, 2026-12-03):** the training planner is **part of MatchOps** - one app for the
coach's whole week - not a separate "MatchOps Practice" app. One install, one account, one data core
(teams, players, personnel, seasons, games).

**Sources this plan builds on (read them for detail; they are not repeated here):**
- [`docs/11-blueprint/`](../11-blueprint/README.md) - the Feb 2026 "MatchOps Practice" build blueprint.
  The product content is in [`18-app-vision.md`](../11-blueprint/18-app-vision.md) (features, flows,
  screens) and [`17-data-model-sketch.md`](../11-blueprint/17-data-model-sketch.md) (entities, schema);
  mockups in `docs/11-blueprint/mockups/`. **The blueprint is source material.** Where it and this
  plan disagree, this plan wins.
- [`UNIFIED-ROADMAP.md`](./UNIFIED-ROADMAP.md) - "Owner's position and direction", Pelikirja (P3),
  "Do NOT build these".
- [`club-layer-plan.md`](./club-layer-plan.md) (PR #1143, not yet merged) - `club_teams`,
  `team_access`, the playbook read pattern.
- [`warmup-plan.md`](../04-features/warmup-plan.md), Pelikirja (`src/playbook/`, merged in #1110
  behind the `pelitapa` account flag), the match report headings (`src/utils/reportSections.ts`).

---

## 1. What we take from the blueprint, what we change, what we drop

| Blueprint item | Verdict | In MatchOps |
|---|---|---|
| Exercise library (name, category, duration, intensity, player count, coaching points, equipment, variations) | **Take** | Called **harjoite / drill**. MVP keeps name, category, duration, description, coaching points, equipment, diagram, favourite. Age suitability, variations, progressions, player-count range come in Phase 2. |
| Practice session = ordered blocks; block = activity or stations; station rotation (2-4 stations, coach per station, rotation minutes) | **Take** | Called **harjoitus / training session**. Same structure. |
| **Practice Card** (whole session as one glanceable grid, readable at arm's length) | **Take** - core output | The field view of a session (section 5). |
| Field diagram: relative 0-1 coordinates, players A/B/neutral, cones, goals, arrows, zones, text; **select-and-place, never drag** | **Take, but reuse** | Do not build a third pitch renderer. Use the Pelikirja pitch and its arrow kinds (`src/playbook/types.ts`, `PlaybookPitch`) as the drawing engine; a drill diagram is a single still frame. MVP: players, cones, small goals, ball, arrows (pass/run/dribble), one zone type. Text labels, multi-point paths, rotation: Phase 2. |
| Attendance per session | **Take, narrowed** | Stored statuses **present / absent / late / excused** only; the card shows and sets two, Paikalla / Poissa (owner 2026-12-04). No `injured` status and no free-text note per child (roadmap "Do NOT build": no health data about children). |
| Templates | **Change** | "Copy a previous session" in MVP; real templates in Phase 4. |
| Season & calendar (month view, week view, copy week) | **Change** | A **week view** that shows trainings **and** games together (section 3). Month view in Phase 4. |
| Reflection (what worked / what to improve / per-player notes) | **Change** | One short "Mitä seuraavaksi" note per session in MVP. No per-player notes (personal data with little benefit; the Pelaajakooste and Kirjuri cover players). |
| Equipment aggregation | **Take** (simple sum, as the blueprint says for v1) | MVP. |
| Share as image / PDF | **Take, later** | Phase 3. The app already has canvas/PDF export code to reuse. |
| Separate app, own name "MatchOps Practice", own icon, own tagline, own repo | **Drop** | One app. |
| Local mode, first-launch mode choice, separate auth screens, PWA, i18n, sync engine, DataStore from scratch (blueprint 01-16) | **Drop** | Already built in MatchOps; training reuses them. New users are cloud-only; local mode keeps working for existing local users because the data goes through the same DataStore. |
| Route-per-feature app (`/practice`, `/exercises`, `/calendar`) | **Drop** | MatchOps is one page with Home tabs and modals; training follows that pattern. |
| Domain-split stores (PlayerStore, PracticeStore, ...) | **Take for the new part** | Add training as its own `TrainingStore` interface instead of growing the 76-method `DataStore` further; `DataStore` extends it. |
| Single-user, no collaboration | **Change** | Training sessions are **team data**: in the phase after the club layer, every coach with access to the team sees and edits them (section 4.3). |
| Pre-built exercise database ("out of scope") | **Change** | **MVP: a small set (~15-25) of our own basic starter drills by age group**, written by us and approved by the owner; no club or Palloliitto material (Q5, decided). Later a **club drill bank**, shared like Pelikirja collections, only with the club's written permission (section 6). |

---

## 2. Words (fi / en)

| fi | en | Code |
|---|---|---|
| Treenit (the tab) | Training | `training.*` i18n keys, `src/training/` |
| harjoitustapahtuma (Palloliitto's term; owner 2026-12-10, replaces "harjoitus"; inflected: harjoitustapahtuman, -tapahtumaa, -tapahtumat, -tapahtumassa, -tapahtumaan) | practice session | `TrainingSession` |
| harjoite | drill | `Drill` |
| Painopisteet (a drill's list; was "Valmennuspisteet", share heading was "Tavoitteet") | Key points | `coachingPoints` (+ `pointsHeading`, default `goals`) |
| Teemat (a drill's tags; were "Painopisteet") | Themes | `focusTags` |
| osio | block | `TrainingBlock` |
| pisteet / piste | stations / station | `Station` |
| Harjoituskortti (internal name; the UI says "avattu harjoitustapahtuma") | Practice Card | `PracticeCard` component |
| harjoitepankki | drill bank (club) | `drill_banks` |
| läsnäolo | attendance | `attendance` |

Where space is very tight (calendar cells, the Home training row, share file names) only the time and the
theme show, without the word "harjoitustapahtuma" (owner 2026-12-10). "Harjoitusvuoro" (practice slot) keeps its name.

---

## 3. Where it lives in the app

| Place | What | Phase |
|---|---|---|
| **New fifth Home tab "Harjoitukset"** (after Pelit; order **Pelit · Harjoitukset · Seura · Kilpailut · Tilastot**; decided 2026-12-04, Q1) | This week's and upcoming sessions for the selected team, "Uusi harjoitus", "Harjoitteet" (own drill library + starter drills), "Lämmittely" (the warm-up block, section 6), past sessions | MVP |
| **Pelit tab, top: the training row** (was the "Tällä viikolla" strip; revised 2026-12-06 #1 and 2026-12-07, section 13.10) | One slim training row (next practice, a slot reminder or "Suunnittele harjoitus"); a slim game row only when the next-match card does not show the game | MVP |
| **Seura tab > Valmennus** | A "Harjoitteet" row next to Lämmittely, Pelikirja, Säännöt | MVP (row), Phase 3 (club drill bank shown here too) |
| **Basic layout (Kevennetty näkymä)** | A **light version** (decided 2026-12-04, Q2): the next training on Home, one tap opens its Practice Card (incl. attendance). Building sessions and the drill library are in the full view only. | MVP |
| **Game** | Optional link "valmistaa ottelua X" on a session; the game's report "Mitä kehitetään" can start the next session (section 6) | Phase 5 |

Five tabs fit a phone only with short Finnish labels; the tab bar is checked on the iPhone SE profile
before merge. The five-tab order is decided (Q1); if a label does not fit, the label or icon size is
adjusted - no tab is folded into another.

---

## 4. Data model on the existing core

### 4.1 Entities (app side)

- **`Drill`**: `id`, `name`, `category` (warm-up / technical / tactical / physical / small-sided
  game / rondo / set piece / goalkeeping / cool-down / other), `durationMinutes`, `description`,
  `coachingPoints: string[]`, `equipment: {type, quantity, color?}[]`, `diagram: DrillDiagram | null`,
  `gameType` (soccer/futsal), `isFavorite`, `source` (`own` / `starter` / `club:<bankId>`),
  `ageMin?` / `ageMax?` (years 3-25, either end open; every drill, a library filter - #31, migration
  083; replaced the starter-only `ageGroups?: string[]`, read as the range), `easier?` / `harder?`
  ("Helpota" / "Vaikeuta", #31), `playersMin?` / `playersMax?`
  (1-99, either end open) and `focusTags?: string[]` (fixed ids warmup / passing / dribbling /
  shooting / defending / attacking / transitions / goalkeeping / small_sided / physical, plus the
  coach's own tags; owner 2026-12-04, migration 073), `createdAt`, `updatedAt`.
- **Starter drills** (MVP, Q5): ~15-25 of our own basic drills, tagged by age group, each approved by
  the owner before it ships; no club or Palloliitto material. Shipped with the app (our own content),
  read-only; "Kopioi omaksi" makes an editable own copy. They are not stored per user and need no
  sync.
- **`DrillDiagram`**: the Pelikirja coordinate system and arrow kinds, one frame: `area`
  (full / half / quarter / grid), `players: {id, x, y, side: 'A'|'B'|'N', label?}[]`,
  `objects: {type: 'cone'|'goal_small'|'ball', x, y, color?}[]`, `arrows` (Pelikirja `ConceptArrow`
  subset), `zones` (rect only in MVP). Versioned (`v: 1`) so Phase 2 can add fields.
- **`TrainingSession`**: `id`, `teamId` (required; **revised 2026-12-06, section 13 #2**: a practice is for the whole age group, team selection is dropped in iteration 1 PR 2), `seasonId?`, `date`, `startTime`,
  `durationMinutes` (computed, overridable), `location?`, `theme?`, `coachIds: string[]` (personnel),
  `status` (`planned` / `done` / `cancelled`), `blocks: TrainingBlock[]`, `attendance:
  {playerId, status}[]`, `nextNote?`, `linkedGameId?` (reserved, Phase 5), `createdAt`, `updatedAt`.
- **`TrainingBlock`**: `id`, `phase` (warm-up / main / cool-down / break), `type` (`activity` /
  `stations` / `warmup`), activity: `drillId | null`, `title?` (free block), `minutes`, `focus?`,
  `diagram?` (override); stations: `stations: {id, label, drillId | null, title?, coachIds (none, one or more; owner 2026-12-04), focus?}[]`,
  `rotationMinutes`, `groupCount` (= stations by default), `groups` (the player ids of each group; group i starts at station i); warmup: a snapshot of the coach's warm-up
  plan (section 6, Q4).
- **Groups follow attendance** (Q6; **revised 2026-12-06, section 13 #3**: an expected count sizes the groups, name-by-name attendance optional and off by default): station groups are formed from the players marked present (or
  late); when attendance changes, group sizes are recomputed and shown on the Practice Card.
- A session stores **copies** of the drill name and diagram it uses (a snapshot at the time it was
  added), so an edited or deleted drill, or a lost club bank, never breaks a past session.

### 4.2 Storage and sync

| Layer | Plan |
|---|---|
| IndexedDB (LocalDataStore) | Two new stores: drills, training sessions. Blocks and attendance live inside the session document (one record = one atomic save). |
| `TrainingStore` interface | `getDrills/saveDrill/deleteDrill`, `getTrainingSessions(range?)/saveTrainingSession/deleteTrainingSession`. Implemented by LocalDataStore, SupabaseDataStore and SyncedDataStore; `DataStore` extends it. |
| SyncedDataStore / SyncQueue | Two new entity types. Conflict rule = the existing **newer-edit-wins with deleted-stays-deleted** for non-game records (migration 059). Sessions are small documents; no version-check RPC needed in MVP. |
| Supabase tables | `drills` and `training_sessions`, both with `user_id` + RLS `auth.uid() = user_id` exactly like today's per-user tables (MVP; team ownership in Phase 6, section 4.3). `blocks`, `attendance`, `diagram`, `equipment`, `coaching_points` as JSONB (no child tables: nothing queries them server-side, and one row keeps sync atomic). Empty string ↔ NULL and `??` defaults per the CLAUDE.md transform rules. |
| Migrations | Additive only (two new tables). Number = the next free one at build time (069 is the Taso trial on staging; the club layer plan claims 070+). |
| Existing server functions | `clear_all_user_data` and the `delete-account` Edge Function must delete the new tables. `clear_all_user_data` is recreated in 071 (066 verbatim + the two tables); before 071 goes to prod, diff prod's `pg_get_functiondef` of it and of `sync_write_check` against 066 / 059 (CLAUDE.md rule). Account deletion cascades (FK). |
| Backup / restore, cloud ↔ local migration | `fullBackup.ts` export + import and the migration service include drills and sessions. |
| Cascades | Deleting a player removes them from sessions' `attendance` (like personnel Rule 7); deleting a team keeps its sessions but shows them as "no team"; deleting a personnel member removes their id from `coachIds` and station `coachIds`. |

### 4.3 Team-shared sessions (after the club layer)

Decided 2026-12-04 (Q8): **the MVP starts now on coaches' own accounts**; it does not wait for the
club layer. The club layer's data-ownership rule (club-layer-plan §2.1, decided 2026-12-04) applies
to training too: data created for a club team belongs to the team, is shared by its coaches, and the
club user can see all of it.

- **MVP:** sessions are the coach's own (per-user RLS). Co-coaches get the plan as a shared image or
  PDF (Phase 3).
- **Phase 6 (team sharing):** `training_sessions` gets a nullable `club_team_id` (the club layer's
  owner column). When the club layer arrives, a coach's existing sessions of a team that is linked to
  a club team (`teams.club_team_id`) **move to the team automatically** (the column is set; nothing
  for the coach to do). From then on RLS gives every coach with `team_access` read + write, and the
  **club user read access** - so the club can then see these sessions and their attendance. Writes by
  co-coaches go through the same newer-edit-wins rule; the session shows "last edited by". A coach
  who leaves or is removed loses access to them; they stay with the team. Drills stay personal unless
  put in a club drill bank. Additive migration; no change for coaches without a club.
- Coaches are told before the move, in the app, that the team's sessions become visible to the club
  (the club layer's privacy text, club-layer-plan §7.2).

---

## 5. The field: the Practice Card on the phone

- **Big text, scrolling allowed** (owner 2026-12-04; the earlier "one screen, no scrolling" goal is
  dropped): header (team, date, theme, total minutes, coaches), then the blocks; stations side by side
  with mini diagrams, minutes and the coach at each station. On opening the card scrolls to the block
  on now; the timer bar stays fixed at the bottom. Tap a cell for the full drill (diagram, coaching
  points). Large type, high contrast, works in sunlight; portrait (the app is portrait-locked).
- **Offline-first:** the session and the drills it uses are already in IndexedDB (local-first), so
  the card opens with no connection. Club drill bank content used in a session is copied into it
  (section 4.1), so it works offline too.
- **Attendance on the field:** a roster sheet from the card; everyone starts Paikalla, one tap toggles
  Paikalla ↔ Poissa (two states only, owner 2026-12-04; a stored `late` shows as Paikalla, `excused`
  as Poissa). Big tap targets (at least 44 px; the roadmap notes ~36 px today).
  Station groups adapt to who is present (section 4.1).
- **Keep-awake** while the card is open (the existing wake-lock hook).
- **Select-and-place** in the diagram editor: tap a tool (player A, cone, arrow), tap the pitch to
  place; tap a placed item to select, then tap where it goes, or delete. **Never drag.** Same
  interaction as the match field and the tactics board.
- **Planning at home** happens in the same app (phone or tablet); the session editor is a full-screen
  modal like the other editors, using the existing modal and safe-area patterns.

---

## 6. Links to existing features

| Feature | Link | Phase |
|---|---|---|
| **Pelikirja** | Shares the pitch engine and arrow kinds. A drill can name the Pelikirja concept it practises ("Harjoittelee: Tee kolmio"); from a concept, "Harjoitteet tähän" lists drills that practise it. A session can open the concept for the kids before the drill (same presentation view). | Engine reuse: MVP. Links: Phase 5 |
| **Warm-up plan** (pre-match routine, `TrainingResourcesModal`) | **Becomes part of training** (decided 2026-12-04, Q4): a reusable **warm-up block** that can be added to any session (block `type: 'warmup'`, a snapshot copy like drills), and it is **still openable before a game** from the match view as today. One warm-up plan, edited in one place (Harjoitukset > Lämmittely; the existing entry points open the same plan). Linking warm-up sections to drills stays Phase 5. **Revised 2026-12-06 (section 13 #7, #11):** inside a practice the warm-up becomes an ordinary harjoite (diagram + explanation); the pre-game plan stays. | Block: MVP. Drill links: Phase 5 |
| **Match report "Mitä kehitetään" / "Seuraava askel"** | "Suunnittele harjoitus tästä" on a finished game creates a draft session for the team with the report's improve text as the theme. | Phase 5 |
| **Games and the planner** | The Pelit week strip shows the next game and the next training. Sessions the day before a game can be marked "ottelua edeltävä" (lighter). The playtime planner is not changed. | Strip: MVP. Rest: Phase 4 |
| **Taso (club layer)** | Fixtures from `club_fixtures` show in the week view next to sessions. **Taso obstacle dates are shown too** (decided 2026-12-04, Q7): date + short description only, once Taso is connected; added to the club layer's read allow-list (club-layer-plan §6.2) and named in the club's data list and DPA. | After club layer Phase 3 |
| **Club layer** | Team-shared sessions (section 4.3); club drill bank (below); club theming applies to training views automatically. | Phases 3 and 6 |
| **Seasons** | A session may belong to a season (attendance per season in Phase 4). | MVP field, Phase 4 use |
| **Kirjuri voice notes** | A voice note can fill the session's "Mitä seuraavaksi" note (same local-only rules). | Phase 5 |

**Club drill bank and club-owned material.** A club can publish a drill bank to its coaches, using the
**Pelikirja pattern**: content in the database, never in the public JS bundle; access per account
(`drill_bank_access`, later from `team_access`); read-only for coaches; offline cache. Rules:
- **Club material only with the club's written permission.** Pallo-Pantterit's terms say their
  coaching materials are the club's property (owner, 2026-12-03); the same goes for PEPO's material
  (Pelikirja launch checklist step 6). Nothing from a club is loaded, converted or shown to anyone
  before that permission is on file. Pallo-Pantterit is asked later, during the pilot (Q9, decided);
  until then no club material is used.
- A coach can use a club drill in a session (copied into the session) but cannot copy it into their
  own library unless the club allows it (`allow_copy`, default off). When the coach loses access, the
  bank disappears from their library. A team's sessions (with their copies) belong to the team after
  Phase 6 and stay with it (club-layer-plan Q1, decided); a coach's personal sessions keep their
  copies.

---

## 7. i18n and privacy

- **i18n:** all strings in `public/locales/{fi,en}/common.json` under `training.*`; Finnish first,
  English complete before merge; drill category names translated, user text not.
- **Attendance is personal data** about children. It is stored under the coach's account (controller
  = coach or club, as the privacy policy says), synced to the EU Supabase project, included in
  backups, exports and account deletion. No health reason, no free text per child, no
  statistics shown to anyone but the coach (and, after Phase 6, the team's coaches **and the club
  user**, who can see all team data). The privacy policy and the families' notice get one sentence
  each about attendance before launch.
- Excel export of attendance (one row per player, one column per session) only in Phase 4, behind
  the same export path as today's exports.

---

## 8. MVP (Phase 1) and acceptance criteria

**Scope:** own drill library with a simple diagram; **starter drills** (~15-25, by age group, owner
approved); sessions with time blocks and stations; the **warm-up block**; the Practice Card;
**attendance** (four statuses, groups adapt); the **fifth Home tab Harjoitukset** and the week strip
on Pelit; the light version in the basic layout. Per-coach data (own accounts), cloud-synced,
offline-first. **Behind an account flag** (`training`, like `pelitapa`): first the owner and chosen
pilot coaches, then everyone (Q3).

| # | Acceptance criterion |
|---|---|
| A1 | A coach creates a drill (name, category, minutes, description, coaching points, equipment) and draws a diagram with players A/B, cones, small goals, ball and pass/run/dribble arrows by **select-and-place only**; a 6-player, 4-cone, 2-arrow diagram takes under 60 seconds for the owner on a phone. |
| A2 | A coach creates a session for a team and date from library drills and free blocks; adds, reorders (up/down buttons) and removes blocks; total minutes update. Adding a drill block takes at most 3 taps (recent + favourites first). |
| A3 | A stations block with 2-4 stations, the coaches of each station (none, one or more; owner 2026-12-04) and rotation minutes shows the rotation order of groups and computes its duration (stations × rotation minutes). Groups are formed from the players present (or late); marking a player absent updates the group sizes. |
| A4 | The Practice Card shows a session of 6 blocks incl. a 3-station block readably on an iPhone SE-size screen (scrolling allowed, owner 2026-12-04; opens scrolled to the block on now, timer bar fixed); tap opens the drill; works in airplane mode. |
| A5 | Attendance: the team's players listed, default Paikalla, one tap toggles Paikalla / Poissa (two states, owner 2026-12-04); saved offline and synced. |
| A6 | The Pelit tab shows the next training and the next game; the fifth tab Harjoitukset (order Pelit · Harjoitukset · Seura · Kilpailut · Tilastot) lists this week's and upcoming sessions for the selected team; all five labels readable on the iPhone SE profile. The basic layout shows the next training on Home and opens its Practice Card; it has no session builder or drill library. |
| A6b | The warm-up plan can be added to any session as a block, and it still opens before a game from the match view; editing it in one place changes both entry points (sessions keep their snapshot). |
| A6c | Starter drills: ~15-25 own drills, filterable by age group, each approved by the owner; read-only, "Kopioi omaksi" creates an editable own drill; no club or Palloliitto material. |
| A6d | Flag: with `training` off the coach sees no training UI; the owner can switch it on for chosen pilot coaches' accounts. |
| A7 | Sync: a session edited offline on the phone appears on a second device after reconnect; a session deleted on one device stays deleted. |
| A8 | Backup/restore, cloud ↔ local migration, "delete all cloud data" and account deletion cover drills and sessions (tests + staging smoke script extended). Deleting a player or personnel member cascades as in section 4.2. |
| A9 | Migration applied to staging from scratch; RLS proves user A cannot read user B's drills or sessions by direct PostgREST query. |
| A10 | fi + en complete; no console errors; tests for transforms, cascades, card layout and the diagram editor; full test suite green. |

**Not in MVP:** sharing image/PDF, templates, month calendar, attendance statistics, club drill bank,
team sharing, Taso fixtures and obstacle dates, Pelikirja/report links, warm-up section ↔ drill links,
text labels and multi-point arrows in diagrams.

---

## 9. Phases and effort

Effort = the owner working with Claude, in focused working days, including tests and review.
Rough; the diagram editor is the least certain.

| Phase | Content | Effort | Depends on |
|---|---|---|---|
| **1 - MVP** (starts now) | Section 8 | **24-36 days** (data layer + sync + migration 5; drill library + diagram editor 7-10; session editor + stations + warm-up block 6-8; Practice Card + attendance + groups + tab/strip + basic-layout light version 5-6; starter drills written and approved 2-3; i18n, privacy text, flag, staging 2-3) | Nothing (does not wait for the club layer) |
| **2 - Diagram editor depth** | Text labels, multi-point arrows, zones (ellipse), goal rotation, area sizes incl. futsal, undo; age tags, variations, progressions on drills | 8-12 | Phase 1 in use |
| **3 - Sharing + club drill bank** | Practice Card as image and PDF via the share sheet; club drill bank (tables, access, read path, offline cache, `allow_copy`) | 8-12 | Club's written permission for any club content; club layer Phase 1 for access by team |
| **4 - Season planning** | Templates, copy last week, month view, attendance statistics per player and season, Excel export, "ottelua edeltävä" marking | 10-15 | Phase 1 |
| **5 - Links** | Report "Mitä kehitetään" → draft session; Pelikirja concept ↔ drill links; warm-up sections → drills; Kirjuri note; `linkedGameId` | 5-8 | Pelikirja live for the coach; Phase 1 |
| **6 - Team-shared sessions** | `club_team_id` on sessions, existing club-team sessions moved to the team automatically, RLS via `team_access` (coaches read + write) and club user read, "last edited by", fixtures and obstacle dates (date + short description) in the week view | 6-10 | Club layer Phases 1-3 |

---

## 10. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| The diagram editor eats the schedule | MVP slips | Reuse the Pelikirja pitch; MVP tools fixed by A1; everything else to Phase 2 |
| A fifth tab crowds the tab bar | Unreadable labels on small phones | Check on iPhone SE before merge; adjust label/icon size (five tabs decided, Q1) |
| Scope creep into club admin (Jopox/myClub territory: attendance reports to the club, invitations to families) | Product loses its focus | Attendance stays the coach's working record; club reporting is a separate decision |
| Children's data grows (attendance) | Privacy exposure | Four statuses, no health, no free text per child; covered by backup/deletion; privacy text updated |
| Club material used without permission | Legal and trust damage | Permission on file before any content is loaded (section 6) |
| Team sharing wanted before the club layer exists | Pressure to invent a second sharing model | MVP shares by image/PDF; one sharing model only (`team_access`) |
| Solo maintainer, more surface | Slower bug fixing | Own folder `src/training/`, own store interface, behind a flag until stable |

---

## 11. Open questions for the owner (all decided 2026-12-04)

| # | Question | Decision |
|---|---|---|
| Q1 | Fifth Home tab "Harjoitukset", or fold Kilpailut into Tilastot to keep four? | **Decided 2026-12-04:** a fifth bottom tab "Harjoitukset": Pelit · Harjoitukset · Seura · Kilpailut · Tilastot. No folding. |
| Q2 | Does the basic layout (Kevennetty näkymä) get training? | **Decided 2026-12-04:** a light version: the next training on Home + the Practice Card. Building sessions and the drill library only in the full view. |
| Q3 | Launch behind an account flag first (like Pelikirja), or straight to everyone? | **Decided 2026-12-04:** behind an account flag first (the owner + chosen pilot coaches), then everyone. |
| Q4 | Warm-up plan: keep as the match-day routine, or move it under Harjoitukset? | **Decided 2026-12-04:** it becomes part of training: a reusable block addable to any session, still openable before a game (section 6). **Revised 2026-12-06 (section 13 #7, #11):** inside a practice the warm-up is an ordinary harjoite with a diagram and explanation; no separate block type. |
| Q5 | Do we ship our own starter drills, or only the coach's own + club banks? | **Decided 2026-12-04:** yes, in the MVP: a small set (~15-25) of our own basic drills by age group, owner-approved; no club or Palloliitto material. |
| Q6 | Is attendance wanted at all in MVP, given it is children's personal data? | **Decided 2026-12-04:** yes, in the MVP: present / absent / late / excused only; groups adapt to who is present. Later the same day (PR #1152): the UI shows only Paikalla / Poissa (late kept in the data model but hidden; excused read as Poissa). **Revised 2026-12-06 (section 13 #3):** attendance lives in MyClub; a practice gets an expected count for group sizing, name-by-name attendance becomes optional and off by default. |
| Q7 | Taso obstacle dates in the training calendar? | **Decided 2026-12-04:** yes, shown in the training calendar with the fixtures (date + short description only) once Taso is connected. |
| Q8 | Team-shared sessions: wait for the club layer, or start without it? | **Decided 2026-12-04:** start the MVP now on coaches' own accounts; club-team sessions move to the team automatically when the club layer arrives (Phase 6), and the club can then see them (club-layer-plan §2.1). |
| Q9 | Pallo-Pantterit: do we ask for permission to use their coaching material, and when? | **Decided 2026-12-04:** ask later, during the pilot; no club material until permission is on file. |
| Q10 | Does training count toward a club licence? | **Decided 2026-12-04:** training is included in the club licence. Individual coaches keep using MatchOps (training included) free; only club features are paid. |

---

## 12. Scenario tests

Owner decision 2026-12-05: written scenarios, automated multi-user tests on staging and a pre-move
backup before training is used for anything real; the rules, actor letters and the automation plan
(Playwright contexts per device, throwaway accounts, seed / cleanup, when to run) are in
[`club-layer-plan.md`](./club-layer-plan.md) section 13. Actors here: **A** = coach (training flag
on), **A2** = A's second device, **N** = a coach without the flag, **O** = another user, **U** = a
club user (Phase 6). *Covered by*: DB smoke = `scripts/supabase-staging-smoke.sh` section 11; unit =
`src/training/__tests__/`; E2E = the staging Playwright suite (`npm run e2e:scenarios:staging`,
`tests/e2e/scenarios/training.scenario.ts`; built 2026-12-05 for T1-T10, T12's current part runs in
club C5 / C13; T11 stays manual until part 6 exists. T2b checks that a session deleted on another
device leaves a device that already had it (hydration's deletion pass, training added in PR #1157);
the pass keeps a row stamped within 10 s of the launch, so the suite seeds sessions an hour back);
manual = the owner on a phone. The tab is **Treenit** in Finnish from PR #1154 (Harjoitukset before it).

### T1. Treenit tab only with the flag
- **Actors / devices:** A and N, phones (iPhone SE profile too).
- **Expected:** A sees five tabs Pelit · Treenit · Seura · Kilpailut · Tilastot, all labels
  readable on the SE profile; N sees today's four tabs and no training UI anywhere (no strip, no
  Lämmittely row in Treenit, no basic-Home training row); the warm-up plan still opens from the
  match view for both. Switching the flag on for N's account shows the tab on next load.
- **Covered by:** unit (tab / flag tests); E2E (two accounts); manual (SE size).
- **Status:** built.

### T2. Build a session offline; it reaches the second device
- **Actors / devices:** A phone in airplane mode, A2 desktop online.
- **Steps:** offline, A creates a session for the team (date, time, place, theme), adds a library
  drill, a free block and a 3-station block, reorders with up / down, saves; reconnects. Later A
  deletes a different session on A2 while the phone is offline, then the phone reconnects.
- **Expected:** the session is saved locally at once and listed; after reconnect it appears on A2
  identical (blocks, stations, groups); the session deleted on A2 stays deleted on the phone (no
  resurrection, 059); newer edit wins when both devices edited the same session.
- **Covered by:** unit `localTrainingStore`, `sessionBuilder`, `transforms`; DB smoke 11
  (`sync_write_check` for both tables); E2E (two contexts, offline toggle); manual.
- **Status:** built.

### T3. Practice Card offline with the timer
- **Actors / devices:** A phone, airplane mode, at the field.
- **Steps:** open Treenit (online earlier that day), go offline, open the session's Practice Card,
  start the block timer, let a station rotation and a block end pass, reload the page.
- **Expected:** the card opens offline, scrolled to the block on now, timer bar fixed at the bottom;
  the station grid highlights the current turn; a short vibration at each station change and block
  end when the toggle is on, none when off (remembered on the device); the timer survives a reload
  (sessionStorage); the screen stays awake; tapping a drill opens its picture and coaching points.
- **Covered by:** unit `practiceCardLogic`, `practiceCardUi`; E2E (offline, timer with a mocked clock);
  manual (vibration and keep-awake on a real phone).
- **Status:** built.

### T4. Attendance with two states
- **Actors / devices:** A phone offline, A2 desktop.
- **Steps:** open attendance from the card; everyone starts Paikalla; tap three players to Poissa,
  one back; reconnect. Seed a session with a stored `late` and `excused`.
- **Expected:** one tap toggles Paikalla ↔ Poissa, saved at once (the whole roster recorded); the
  list row shows e.g. 11/14; a stored `late` shows and counts as Paikalla, `excused` as Poissa; the
  card never writes `late` or `excused`; synced to A2; no free text, no health field; tap targets
  at least 44 px.
- **Covered by:** unit `practiceCardLogic`, `attendancePrivacy`; E2E; manual.
- **Status:** built.

### T5. Regroup by who is present
- **Actors / devices:** A phone.
- **Steps:** a 3-station block with 14 players split into groups; mark 3 Poissa; "Jaa uudelleen
  paikalla olevista".
- **Expected:** groups are re-split evenly from the 11 present players only; absent players are in no
  group; the rotation schedule and the card's grid show the new groups; the change is saved and
  synced.
- **Covered by:** unit `sessionBuilder`, `practiceCardUi`; E2E; manual.
- **Status:** built.

### T6. Warm-up block
- **Actors / devices:** A phone.
- **Steps:** Treenit → Lämmittely: edit the warm-up plan; add "Lämmittely" to a session (default 15
  min); edit the plan again; open the warm-up from the match view before a game.
- **Expected:** the session holds a snapshot of the plan as it was when added (later plan edits do
  not change it); Treenit → Lämmittely, Seura > Valmennus and the match menu open the same plan;
  N's plan and entry points are unchanged.
- **Covered by:** unit (PR #1154: `sessionEditorUi`, warm-up snapshot); E2E; manual.
- **Status:** built on PR #1154.

### T7. Starter drills: filter and copy
- **Actors / devices:** A phone, offline too.
- **Steps:** Harjoitteet → Perusharjoitteet → filter 9-11 → open one (read-only) → Kopioi omaksi →
  edit the copy; add a starter drill to a session from the picker.
- **Expected:** 22 drills, filterable by age group, each with a diagram, available offline (shipped
  with the app, not stored per user); the original cannot be edited; the copy is an own drill
  (`source: own`), synced to A2; the session keeps its own snapshot of the drill.
- **Covered by:** unit `starterDrills`, `drillLibraryUi`; E2E; manual.
- **Status:** built on PR #1154.

### T8. Simplified view (Kevennetty näkymä)
- **Actors / devices:** A phone in the simplified view.
- **Expected:** Home shows the next training as one row; a tap opens its Practice Card with
  attendance and the timer and **no Edit**; no session builder, no drill library; with no planned
  session the row is not shown; N's simplified view is unchanged.
- **Covered by:** unit (PR #1154: `nextTraining`, `StartScreen`); E2E; manual.
- **Status:** built on PR #1154.

### T9. The training row on Pelit (was the "Tällä viikolla" / "Seuraavaksi" strip)
- **Expected (revised 2026-12-07, section 13.10):** the training is always one slim row ("ti 18:00
  · <teema>", a slot reminder, or "Suunnittele harjoitus"), one line, never wrapping; under it a
  slim game row only for an upcoming game that the big next-match card does not show; no headings,
  no tiles, never an empty "Ei tulevaa peliä". A tap opens the Practice Card (with Edit), a new
  practice or the game. *(Before: two tiles under "Tällä viikolla" / "Seuraavaksi".)*
- **Covered by:** unit `nextTraining`; E2E (seeded dates); manual.
- **Status:** built on PR #1154.

### T10. Delete-all, account deletion and isolation cover training
- **Actors / devices:** A, O; direct PostgREST queries.
- **Expected:** O reads and changes none of A's drills or sessions (anon refused); A's "delete all
  cloud data" deletes A's drills and sessions (and the attendance inside them) on the server and,
  after sync, on every device; account deletion removes them by FK cascade; with a club-linked team
  (C13 / C12 in the club plan) sessions owned by the club team are skipped / kept for the team.
- **Covered by:** DB smoke 8, 11; unit `clubLinkMigration` (skip); E2E (delete-all through the UI);
  manual.
- **Status:** built (club skip on PR #1155).

### T11. Backup / restore and migrations cover training (part 6)
- **Actors / devices:** A phone; a fresh test account.
- **Steps:** full backup export with drills, sessions (stations, groups, warm-up block, attendance);
  import into the fresh account; local → cloud and cloud → local migration; delete a player and a
  personnel member who appear in sessions.
- **Expected:** the restored account has identical drills and sessions; migrations carry both
  tables; deleting a player removes them from attendance and groups; deleting a personnel member
  removes their id from `coachIds` and station `coachIds`; deleting a team keeps its sessions as
  "no team".
- **Covered by:** unit `fullBackup` (export, restore, schema 1 compatibility), `migrationService`,
  `reverseMigrationService` (switch to local, delete-cloud guard, deletion pass), `SyncedDataStore`
  (cascades queued, restore bulk push), `localTrainingStore` (cascades); E2E (export → import into a
  second account); manual.
- **Status:** built (part 6).

### T12. Sessions of a club-linked team
- **Actors / devices:** A phone (club coach, links an own team with history, club plan C5), B
  co-coach, U club user.
- **Expected:** today: the linked team's sessions (also "vain tästä eteenpäin" for upcoming ones)
  get the club team as owner in the same move and are in the pre-move backup; A keeps using them as
  before. Phase 6: B reads and edits them (newer edit wins, "last edited by"), U reads them with
  attendance, a removed coach loses them, they stay with the team; coaches without a club see no
  change.
- **Covered by:** unit `clubLinkMigration` (`training_sessions` in the move); E2E (Phase 6); manual.
- **Status:** owner column built on PR #1155; sharing not built (Phase 6).

---

## 13. Iteration 1 - owner observations 2026-12-06

The owner (P11 age group, ~45 players, always trains the **whole age group** at once) used the
planner in production for the first time and gave 17 observations. They are recorded here with the
decisions; where they **revise an earlier decision** it says so (and the earlier text in this plan
carries a pointer here). Iteration 2 (section 13.7) hides the groups again: **#20 revises #7 (the
"Ryhmissä" models), #10 (coach names), #12 (named groups) and #13 (levels)**. Words: a session is a **harjoitus**; one unit inside it is a
**harjoite** (this replaces "osio" / block in the UI).

### 13.1 The observations and decisions

| # | Observation | Decision |
|---|---|---|
| 1 | The Home "Seuraavaksi" strip took too much height and repeated the next game, which the big next-match card already shows. | **Option A.** When the big card shows the next game, the strip has **no game tile**; training is **one slim row**: none planned → "📋 Suunnittele harjoitus ›" (en "Plan a training ›"), planned → "📋 ti 18:00 · <teema> ›", cut with an ellipsis, never wraps. ~~On days with no next-game card the two-tile strip may show as before.~~ **Withdrawn 2026-12-07 (section 13.10):** the training part is always the slim row; a game row shows only for an upcoming game the big card does not show; never an empty "no game" tile. |
| 2 | A practice is for the whole age group, not one team. | **Drop team selection**: a session uses the whole roster. **Revises** the "team required" rule (section 4.1, `teamId` required). |
| 3 | Attendance is kept in MyClub (no list there to copy). | A session gets an **expected count** (how many are coming), used for group sizing. Name-by-name attendance becomes **optional, off by default** (a setting). **Revises Q6** (attendance in the MVP, groups from who is marked present). Roadmap: check whether MyClub has a club interface (an agreement like the Taso club key). |
| 4 | Typing the place every time is slow. | Place from **chips**: saved places and game venues already in the app, the previous practice's place as the default, "+ Uusi" for a new one. |
| 5 | Typing the theme every time is slow. | Theme from **chips**: a starter set = the drill focus tags, plus themes used before (most used first); free typing still possible. Themes match the drill focus tags (used later to suggest drills, #14 / #15). |
| 6 | Every new practice starts empty. | **Defaults copied from the previous practice**: length, start time, place. Date = the next practice day by the coach's rhythm (e.g. Tue / Thu), otherwise the next free day. |
| 7 | "Osio" is the wrong word; the warm-up is not a special thing; real practices run in groups. | **"Osio" → harjoite** (one unit = one harjoite). The **warm-up is an ordinary harjoite** - **revises Q4 / section 6** (the warm-up plan copied as its own block type). "**Ryhmissä**" with three models: **A** each coach runs the SAME harjoitteet with their own group, nobody moves (no per-group lists); **B** each harjoite is a piste, the coach stays, the groups rotate (today's stations); **C** the coach moves with their group. The Practice Card shows each coach their own view. |
| 8 | Sharing the plan with the other coaches. | **PDF (print) + phone-portrait image(s)** - glanceable during practice without a PDF reader; a link later with the club layer; **no public links with children's names**. Not a copy of the owner's own PDF: its intent done better (own diagrams, a timeline, who leads where, the groups). |
| 9 | A harjoite needs more than a title. | Content: **name + minutes, diagram, instruction text (several paragraphs), a goals list with a selectable heading** (Tavoitteet / Tekninen sisältö / Taktinen sisältö). |
| 10 | Who leads where. | The **coach's name on their piste / group**. |
| 11 | Pictures matter, also for the warm-up. | **Diagram + explanation is always the goal**, the warm-up included; ready-made warm-up layouts in the editor; starter drills include warm-up / ball routines with diagrams. |
| 12 | Groups have names. | Groups can be **named in advance** (optional). |
| 13 | Levels depend on the context. | An optional **player level tag**; groups by level / mixed (spread evenly) / by hand per practice; optional **level variants inside a harjoite**; level tags are **hidden** on the shared PDF / image. |
| 14 | Finding a harjoite to add. | "**Lisää harjoite**" by category (Lämmittely & pallorutiinit, Tekniikka, Pienpelit & rondot, Maalinteko, Pelit, Maalivahti, Omat), ordered: theme matches, recently used, then search / filters (player count included). |
| 15 | The library should fill itself. | **Guiding principle: every harjoite designed (also inside a practice) goes to the library.** "Uusi harjoitus teemasta" suggests a full set that sums to the planned length; the library learns from use. **Revised 2026-12-07 by #28 (section 13.11): a tick list of the theme's drills, no roles, no fixed structure.** |
| 16 | Designing happens while planning the practice. | Design and edit harjoitteet **inside a practice**; editing one asks "**Päivitä kirjastoon / Tallenna uutena versiona / Vain tähän harjoitukseen**". |
| 17 | The diagram editor is too limited. | **Dragging** (owner decision: an exception to select-and-place, which stays as an option), rotation (goals, mannequins, ladders, zones), multi-select + copy, ready-made formations (jono, 2 teams, rondo, keilarata, tikapuut), snapping, more objects (full goal, coloured tötsä / keila / high cone, mannequin, pole, ladder, hurdle, ring, ball stack, coach), curved / dashed / wavy numbered arrows, text labels, zones with shading / colour / circle, player numbers, goalkeeper, team colours. **Later:** phases / frames, real size in metres, full-screen landscape. |

### 13.2 Delivery plan

| PR | Content | Notes |
|---|---|---|
| **PR 1 - quick wins** | #1, #4, #5, #6 | No migration: places and themes are derived from existing sessions and the venue book; the defaults from the latest session. |
| **PR 2 - structure** | #2, #3, #7, #10, #12, #13, #16 | Data conversion of existing sessions **without loss** (team, attendance, stations and warm-up blocks map onto the new shape). |
| **PR 3 - editor** | #17 (A + B lists), #9, #11 | Diagram v2 (versioned, section 4.1). |
| **PR 4 - library + sharing** | #14, #15, #8 | Migration 081 (two drill categories). Built: section 13.6. |

### 13.3 Built in PR 1 (branch `feat/treenit-iteration1-quick-wins`, behind `training`, no migration)

- **#1** `TrainingWeekStrip` gets `gameOnCard`: when the dashboard's next-match card shows the next
  game, the strip is one slim row (`week-training-row`): with a session, "ti 18:00 · <teema>"
  (Today / Tomorrow / a weekday within the next six days, else weekday + date), a tap opens its
  Practice Card; with none, "Suunnittele harjoitus", a tap opens the session editor with the #6
  defaults. Without the card the two-tile strip is unchanged (**withdrawn 2026-12-07**, section 13.10:
  the two-tile strip is gone).
- **#4** The editor's place is a row of chips: the places of earlier sessions (most recent first)
  and the venue book (game venues), the selected one highlighted; "+ Uusi" opens the text field.
- **#5** The theme is a row of chips: themes used before (most used first), then the focus tags in
  the coach's language not yet in that list; a tap sets (or clears) the theme; the text field stays.
  Owner 2026-12-06: only the **8 first** show, "Näytä kaikki" expands the rest ("Näytä vähemmän"
  collapses); a selected theme further down stays visible.
- **#6** "Uusi harjoitus" (Treenit tab and the Home row) starts from `nextSessionDefaults`: length,
  start time and place from the latest earlier session (the latest on the same weekday when there
  is one); the date is the next day on the rhythm (weekdays of the sessions of the last six weeks
  and later, those used at least twice, else all of them) that has no session yet, otherwise the
  first free day from today. The team is the Home team choice, else the previous session's team
  (PR 2 dropped the team choice: see 13.4).

### 13.4 Built in PR 2 (branch `feat/treenit-iteration1-structure`, behind `training`, migration 079)

**Migration 079** (`079_training_whole_group.sql`, additive): `training_sessions.team_id` becomes
nullable, `training_sessions.expected_count` (0-200), `user_settings.training_settings` (JSONB
object). Applied to **staging only**; **production needs it before this PR merges** (PostgREST
refuses unknown columns, and a team-less session needs the NULL).

- **#2 Whole age group.** No team choice anywhere in the editor, the Treenit list, the Home strip
  or the Practice Card: the roster is the **master roster** (`useTrainingRoster`), every session
  is listed. `teamId` is optional in the type, the transforms and validation; existing sessions
  keep theirs. *Deviation:* "Uusi harjoitus" carries the previous session's team over silently
  (not shown), so an owner whose team is later linked to the club still has its new practices
  moved by the 077 / 078 club functions (they select by `team_id`); a first session ever has none.
  A team-less session is not moved by the club link - an owner decision if that matters later.
- **#3 Expected count + optional attendance.** "Odotettu määrä" stepper in the editor, shown on the
  card ("≈30 pelaajaa") and used for the group sizing ("30 pelaajaa, 4 ryhmää → 7–8 / ryhmä").
  Name-by-name attendance is a training setting, **off by default**: when off, the card has no
  attendance step and no "Jaa uudelleen", the Treenit list no attendance chip, and the groups are
  made from everyone; attendance already stored is kept and shows again when switched on.
- **#7 Harjoitteet, no "osio".** A session is an ordered list of harjoitteet: `activity` (a library
  copy, a new one, or the warm-up) and `groups` parts ("Ryhmissä") with `model` `same` (A) /
  `rotate` (B) / `coachMoves` (C), each with its `drills` (A: in turn, own minutes; B / C: one
  piste per group, rotation minutes) and named `groups` ({id, name?, playerIds, coachIds,
  levelId?}). The warm-up plan becomes an ordinary harjoite whose `description` holds the
  sections' text. The card gives each coach their view ("Näytä: <coach>", remembered on the
  device): A "Ryhmäsi: Leijonat - 1. … → 2. …", B "Pisteesi 2: …, Ryhmät tulevat: 17:30 Karhut →
  …", C "Reitti: 17:30 2. … → 17:40 3. …".
- **Conversion on read, no data rewrite** (`normalizeBlock`, used by local reads, cloud reads,
  backup restore and sync alike): a `warmup` block → an `activity` (phase warm-up, no drill) whose
  description is the sections as "title\ncontent" separated by blank lines; a `stations` block →
  a `groups` part, model B, the stations as pistes (titles, drills, diagrams, coaches - an old
  single `coachId` included) and its groups as group objects with deterministic ids
  (`<blockId>-g1…`), players kept; a block's minutes are recomputed. The converted shape is
  written back on the next save of that session only. Tested in `types.test.ts` and
  `localTrainingStore.test.ts` (fixture `legacySessionRaw`).
- **#10 Coach names.** B: coaches per piste (editor chips, card column header). A / C: coaches per
  group (groups editor, card group list). The coach's own view as above.
- **#12 Groups in advance.** The groups editor names groups, sets their coaches (A / C) and level,
  fills them "Sekaryhmät" (levels spread evenly; an even split without levels), "Tasoittain" or by
  hand (select-and-place). A new Ryhmissä part reuses the previous part's groups (names, coaches,
  players), so the groups are made once per practice.
- **#13 Levels.** Training settings sheet (Treenit → "Treenien asetukset"): up to 6 coach-named
  levels and each player's level, stored in `training_settings` (training-local, never on
  `players`, coach-internal). Level groups (`levelGroups`: groups shared by each level's size,
  unlevelled players last), mixed groups (`mixedGroups`), a level per group, and optional **level
  variants** per harjoite (one text per level), shown on the card only when the part has level
  groups.
- **#16 Design and edit in the practice.** "Lisää harjoite" picker has "Uusi harjoite": the drill
  editor opens in place; saving puts the drill in the library and the practice. "Muokkaa" on a
  harjoite opens the drill editor with the practice copy; saving asks "Päivitä kirjastoon"
  (only for the coach's own library drill) / "Tallenna uutena versiona" ("Tallenna kirjastoon" for
  a free harjoite or a starter) / "Vain tähän harjoitukseen"; cancel returns to the editor.
- **Other deviations:** pistes are numbered 1, 2, 3 (not A / B / C, which now name the models);
  a new Ryhmissä part starts as model A (the owner's usual practice); B / C allow up to 6 pistes
  (was 4) and are offered only while both the harjoitteet and the groups fit in 6, so switching
  never cuts any; the "Vapaa osio" and "Pisteet" add buttons are replaced by "Harjoite" (library
  or new), "Ryhmissä" and "Lämmittely".
- **Tests:** unit (conversion, builders, levels, save choices, coach views), UI (editor, card
  models A / B / C, settings), staging scenarios T3-T6, T8 updated, T9 rewritten for the PR 1 slim row (its two-tile expectation no longer holds when the big card shows the game), and T11 (whole age group,
  expected count, named groups with coaches) / T12 (model B coach view on two devices) added.


### 13.5 Built in PR 3 (branch `feat/treenit-iteration1-editor`, behind `training`, migration 080)

**Migration 080** (`080_drill_points_heading.sql`, additive): `drills.points_heading` (text, NULL =
Tavoitteet, else `technical` / `tactical`). Applied to **staging only**; **production needs it
before this PR merges** (PostgREST refuses unknown columns). The diagram needed no DB change
(`drills.diagram` is any JSONB object).
**Superseded by migration 085 (r29 O10, owner 2026-12-17):** Painopisteet / Tekninen sisältö /
Taktinen sisältö are three different lists, not heading choices. `coaching_points` is always
Painopisteet; `drills.technical_points` / `tactical_points` are optional lists of their own;
`points_heading` is no longer read or written.

- **Diagram v2** (`DRILL_DIAGRAM_VERSION = 2`, `src/training/types.ts`). Every new field is
  optional except `texts` (an empty list): players `gk`, objects `rot` / `label` (coach name tag)
  and 11 new types (`goal`, `marker` (tötsä), `pin` (keila), `cone_tall`, `mannequin`, `pole`,
  `ladder`, `hurdle`, `ring`, `balls`, `coach`), arrows `bend` (-1..1) / `n` (order 1-20), zones
  `rect` / `circle` with `rot` / `shade` (light / dark) / `color` and a dividing `line`, `texts`,
  per-drill team colours `teams`. Colours are a fixed palette of 8 names. **v1 → v2 on read,
  lossless** (`normalizeDrillDiagram`: the same fields, plus `texts: []`); a v1 picture draws
  exactly as before (tested by rendering both). The same normalizer runs on local reads, cloud
  reads, backup restore and sync, so no other path changed. An unknown version reads as no picture.
- **#17 A (agility).** Dragging with pointer events on a `touch-action: none` board (6 px threshold
  between a tap and a drag; a drag is one undo step); select-and-tap stays, so does the keyboard
  (Enter / Space place or select at the centre, arrows nudge, R turns, Delete, Escape). Rotation:
  a rotate handle (15° steps) and "Käännä 90°" for goals, mannequins, ladders, hurdles, zones and
  texts. Multi-select: "Valitse useita" (tap to add / remove) or a lasso drag on empty grass with
  the select tool; the selection moves together, is duplicated ("Monista") or deleted. Ready-made
  layouts ("Valmiit"): Jono 3-5, 2 v 2 ... 5 v 5, Rondo 4v1 / 5v2, Keilarata, Tikapuut, 2 jonoa
  vastakkain, Alue + vapaa kuljetus - a layout lands in the middle, selected, one undo step.
  Snap to a light grid (toggle) and "Asettele" (riviin / jonoon / tasavälein). The last tool used
  from the palette sits in the toolbar ("Viimeksi käytetty").
- **#17 B (expressiveness).** Objects as listed; arrows curve by dragging their middle handle,
  ends move by their handles, an order number badge (①②③), "Suorista"; text labels on the field;
  zones free size by dragging, light / dark shading and colour, circle, dividing line; player
  number / letter (up to 3 characters), "Numeroi 1, 2, 3" for a selection, goalkeeper (own colour,
  ringed in the team colour) and team colours per drill.
- **Layout on a 360 px phone:** a 2 x 5 toolbar (select, A, B, last used, More / pass, run,
  dribble, Ready-made, Undo), every button at least 40 px; the rest in a palette sheet grouped
  "Pelaajat ja valmentaja / Välineet / Maalit ja pallot / Alueet ja teksti"; a selection panel
  above the toolbar with what fits the selection.
- **#9.** The drill form: instructions (several paragraphs, "Jätä tyhjä rivi kappaleiden väliin")
  and the goals list under a heading chosen with chips (Tavoitteet default / Tekninen sisältö /
  Taktinen sisältö). The heading is stored on the drill and its practice copy (`pointsHeading`,
  only when not the default) and goes with the list it names. Instructions render as paragraphs
  (`TextParagraphs`) in the starter drill view and the Practice Card's full drill view; the card
  rows keep a 4-line clamp with line breaks. The card's full drill view now also shows the
  instructions, and every card points list has its heading.
- **#11.** An empty board shows "Aloita valmiista asettelusta" with seven quick layouts (warm-up ones included) and the
  sheet with all; text only is still allowed. Three warm-up / ball-routine starter drills with
  pictures (25 starters): Pallorutiinit pareittain, Kuljetusrutiinit alueella, Liikerata (FI + EN,
  no club material). **Owner to review their content.**
- **Deviations / open questions:**
  - Arrow line styles keep the existing (Pelikirja) convention - **pass solid white, run dashed,
    dribble wavy** - not the brief's "pass dashed, run solid": flipping it would change every
    existing picture (v1 must draw identically). Owner decision; flipping later is a small change.
  - Player numbers / letters now also show on large read-only pictures (the card's full view);
    v1 hid them on every read-only picture.
  - An app version from before this PR reads a v2 picture as "no picture". Only the owner has the
    flag and the app updates itself, so this is accepted; a v1 picture is untouched until edited.
- **Tests:** unit (v1 → v2 conversion and cleaning, every item kind, rotation, curve and ends,
  zones resize / shade, multi-select, lasso, drag of a group with the edge cut, duplicate, align,
  numbering, layouts on every area, undo of every operation, the points heading through
  transforms / normalizer / practice copy), UI (pointer-event drag and draw, lasso, palette and
  last used, layouts, selection panel, keyboard, board render of every kind, v1 render parity,
  Practice Card paragraphs + heading + v2 picture), staging scenario T7 (25 starters) and T13
  (the editor at 360 px with screenshots, the save in the database, a warm-up starter, the card).

### 13.6 Built in PR 4 (branch `feat/treenit-iteration1-library-share`, behind `training`, migration 081) - Iteration 1 complete

**Migration 081** (`081_drill_categories_finishing_game.sql`, additive): the `drills.category`
CHECK gets two more values, `finishing` and `game` (a superset of the old list; no row changes).
Applied to **staging only**; **production needs it before this PR merges** (a drill saved in one of
the new categories would otherwise be refused by the cloud and stay unsynced).

- **#14 "Lisää harjoite" and the library by category** (`src/training/drillBrowse.ts`). Seven
  shelves, derived from the stored category (lossless, nothing renamed in the data):
  Lämmittely & pallorutiinit (warmup, physical, cooldown), Tekniikka (technical), Pienpelit &
  rondot (small_sided_game, rondo), Maalinteko (finishing, set_piece), Pelit (game, tactical),
  Maalivahti (goalkeeping) and **Omat** (a source filter: the coach's own drills). The picker
  lists **Teemaan sopivat** (the practice theme matched to the focus tags, Finnish and English
  word stems; the drill used last time with this theme first), then **Viimeksi käytetyt** (up to
  6), then the rest by shelf; each row says "Viime kerralla tällä teemalla" / "Käytetty n kertaa" /
  "Ei vielä käytetty" (own drills only). Filters: shelf chips, focus tag chips (a second filter),
  player count, and a search over name and tags (tag names in both languages). The library's
  "Kirjasto" and starter lists use the same shelves and search. The drill form groups the
  category choice by shelf. Six starters moved to the new categories (three to Maalinteko,
  three to Pelit).
- **#15 "Uusi harjoitus teemasta"** (Home Treenit panel; also in an empty practice editor):
  choose a theme (chips, or type) and the length; the sheet suggests a warm-up, 2 theme harjoitteet
  (3 when the practice is 75 min or longer) and a final game, with minutes in steps of 5 that sum
  exactly to the length. Each has "Vaihda" (the next fitting drill not already in the set). "Käytä
  näitä" opens the practice editor with the theme, the length and the harjoitteet (copied as usual,
  so their pictures and texts come along). The ranking learns from the existing sessions (theme
  match, used last time with this theme, how often used, player count, own / favourite, has a
  picture); **nothing new is stored**. The guiding principle "every harjoite goes to the library"
  holds as built in PR 2: a harjoite designed inside a practice is saved to the library, editing one
  asks Päivitä kirjastoon / Tallenna uutena versiona / Vain tähän harjoitukseen.
- **#8 "Jaa"** (Practice Card header): **PDF-tiedosto** or **Kuvat puhelimeen**, both in the
  "Ottelulehti" style the owner chose on 2026-12-10 (a matchday programme: a navy band with a
  slanted cut, big italic Barlow Condensed titles, amber numbers and times, Inter body text, white
  paper; mock-ups ottelulehti-a..d). The images are 1080 px wide with body text at 34 px (about
  13 px on a phone screen). The PDF has A4 portrait pages at the mock-ups' sizes (owner
  2026-12-10, after a 1:2 phone-page try left page 1 half empty): **page 1 is the whole practice**
  - the band (team and age group, theme, weekday, big date, time range, place, coaches), the
  running order as a horizontal strip of tiles (clock time, name, the harjoite's number; widths by
  minutes; a bare block such as a drinks break is a pale tile without a number), a 2-column grid of
  every harjoite's picture (number tab, "N vaihetta", name, time, minutes) sized so that all fit,
  and **"Mukaan kentälle"** in the free grid cell. With more than 6 harjoitteet the grid goes on
  to page 2 (8 a page) before the details. The phone overview ("01-yleiskuva.png") has the same
  parts stacked. "Mukaan kentälle" lists every harjoite's equipment together, one tick box per
  thing. The equipment comes from the library drill each harjoite was copied from (`drillId`: own
  and starter drills; a harjoite without one adds nothing). The same thing is one row: singular /
  plural and case merge (maali / maalia), colours in brackets merge, and the LARGEST quantity
  wins since the drills are run one after another; a per-player / per-pair / per-triangle amount
  is counted with the practice's player count when known ("14 palloa (1 / pelaaja)"), a per-square
  / per-group amount with the drill's own group size from its name ("Rondo 4v1": 5 a square). One
  that cannot be counted is a note on the same row ("10 palloa (+2 / ruutu)"), never a second row.
  Balls first, then cones, goals, bibs, the rest. The band's team is the practice's team, else the
  coach's only team. The share loads its own fonts before drawing (public/fonts/share: Inter and
  Barlow Condensed, same-origin for the CSP, precached for offline; at most 5 s), and every text is
  measured in the font actually drawn, so a fallback font never overlaps (owner's bug report
  2026-12-10: the real app had drawn in the system font).
  Then ONE image / PDF page per harjoite ("02-<name>.png" ...): a strip with the practice and
  "n / N" (in the PDF: the practice, the weekday and date, the team), the big outlined number, its type, name, time range, minutes and player count, the big
  picture, for a phased drill its frames as numbered steps, the instructions, Tavoitteet,
  Helpota / Vaikeuta and Välineet. A harjoite is never split: one too long gets a smaller picture
  (to half), then smaller text (to 80 %), and only then its longest texts end with "…". A phased
  drill's tile shows its key frame (the most arrows) with an "n vaihetta" badge. Content: a title band (theme, date, time range, age group, place, coaches,
  expected count, length), the timeline with clock times and the end, each harjoite with its
  picture (drawn by the app's own v2 board), paragraphs and goals list under its heading, for a
  part in groups who leads where (A: group - coach; B: pistes with their coach and the rotation by
  time; C: each group with its coach and its route), then the groups with their players. A running
  header and "Tehty MatchOpsilla · Sivu n / N" on every page; MatchOps branding only. **Level tags
  and level variants are never included** (tested on the share model). Everything is made on the
  device, offline, in a module loaded only on tap; nothing is uploaded and there is no link. Once
  made, "Jaa" opens the phone's share sheet with the files (Web Share API) where the device can,
  "Tallenna" saves them.
- **Deviations / open questions:**
  - A DB change was needed after all (081): Maalinteko and Pelit had no category of their own.
    `tactical` is shown under Pelit and `set_piece` under Maalinteko; `other` shows as "Muut" at
    the end (Omat is the source filter the owner listed, not a category).
  - The PDF pages are images (JPEG inside a small PDF written by the app): the text cannot be
    selected or searched. Reason: one renderer for both formats, no new dependency, and the CSP
    (`img-src 'self'`) rules out drawing SVG through an image. A text PDF would need a PDF library
    (~100-300 kB); owner decision if wanted.
  - Sharing is two taps (make, then "Jaa"): the browser allows the share sheet only straight from
    a tap, and making the files takes a moment.
  - The outputs use a light print style, not the app's dark theme (ink and paper friendly).
  - "Uusi harjoitus teemasta" suggests single harjoitteet, not parts in groups; the coach turns
    them into a part in the editor if wanted.
- **Tests:** unit (shelves, theme reading, usage learning, picker sections and order, search,
  suggestion and minute fitting, swap; the share model: header, timeline, paragraphs, goals
  heading, who leads where in A / B / C, groups, levels never included, the PDF structure and
  cross-reference table), UI (picker sections and filters, the theme sheet, "Jaa" on the card),
  staging smoke (081 categories) and staging scenario T14 (the picker, the theme suggestion saved
  to the database, the PDF and the phone images at 360 px, with screenshots).

### 13.7 Iteration 2 - #18-#21 (owner observations 2026-12-06, branch `feat/treenit-iteration2`, behind `training`, no migration)

The owner used the Iteration 1 build and gave four more observations. **#20 revises #7, #10, #12
and #13** (section 13.1): the groups ("Ryhmissä") and everything that only serves them are hidden
from the UI for now.

| # | Observation | Decision |
|---|---|---|
| 18 | The "Lämmittely" add button copied the match warm-up plan as a text-only harjoite - against "a diagram and an explanation, always" (#11). | **Removed.** The warm-up is an ordinary harjoite: when the practice has no harjoitteet yet, "Lisää harjoite" opens the picker straight on the **Lämmittely & pallorutiinit** shelf (the chips change it). The match-side warm-up plan stays as it is in the match tools. |
| 19 | The theme suggestion is the quickest start. | **"Ehdota harjoitteet teemasta" first**, as the primary button at the top of the harjoitteet (shown while the practice is empty, as before - it fills the whole set). The empty state is one line: FI "Aloita teemasta tai lisää harjoitteet yksi kerrallaan." / EN "Start from the theme or add drills one at a time." |
| 20 | "Remove ryhmissä for now - an unnecessary complication and an edge case." | **Hidden, not deleted.** Hidden: the "Ryhmissä" add button, the models A / B / C, the groups editor, named groups, the player level tags, level groups and level variants (Tasoversiot) with their training settings, coach names per piste / group, the coach filter ("Näytä") and per-coach views and the rotation table on the Practice Card, the re-split button, and the "Odotettu määrä" field (it only sized the groups; also left out of the card and the shared header). The add button "Harjoite" becomes **"Lisää harjoite"**; the add row is [Ehdota harjoitteet teemasta] (primary) and [Lisää harjoite]. |
| 21 | Drawing the picture on a phone needs more room. | **Full screen following the phone's orientation** (never locked): "Koko näyttö" under the picture opens the editor over the whole screen; turning the phone keeps the drawing. Tapping a picture in the Practice Card's drill view shows it on the full screen, read-only. |

**Built:**

- **#18 / #19** `SessionEditor`: no "Lämmittely" button (`warmupBlockFromPlan` stays in
  `sessionBuilder` for reference, unused by the UI); `DrillPicker` takes `initialShelf`, given
  `warmup` for the first harjoite of an empty practice. "Ehdota harjoitteet teemasta" is the first,
  primary button of an empty practice, then "Lisää harjoite".
- **#20** One constant, `TRAINING_GROUPS_ENABLED = false` in `src/training/feature.ts`, documented
  there; set it to `true` to bring the groups back - every hidden piece reads it. The types, the
  stored data, the conversion of old stations (`normalizeBlock`), migrations 079-081 and
  `user_settings.training_settings` are untouched; the settings sheet saves the stored levels
  back unchanged. **An existing groups part** (the owner has one, converted from old stations)
  still shows: in the editor its harjoitteet (title, library pick, "Muokkaa", minutes, order,
  remove) with a one-line note, its groups and players read-only, and the part's remove button;
  on the Practice Card its harjoitteet as a list (A: clock times; B / C: pistes 1, 2, 3 with the
  rotation minutes) and its groups with their players. The shared PDF / phone images still draw
  such a part as before (who leads where included); a practice without groups is unchanged.
- **#21** `src/training/DiagramFullscreen.tsx`: an overlay of its own over the whole screen
  (rendered into `<body>`, inside the safe-area insets) whose layout follows
  `matchMedia('(orientation: landscape)')` and resizes - portrait: the pitch across the width,
  "Kumoa" and "Valmis" at the top, a compact row of six at the bottom (Valitse, Joukkue A,
  Joukkue B, Syöttö, Lisää, Valmiit); landscape: the pitch over the height, the tools in a column
  at the side (Kumoa among them). The rest (run, dribble, the palette, "Valitse useita",
  "Tyhjennä") is under Lisää; the layouts under Valmiit. It is the **same editor state** (nothing
  copied), so rotating or closing keeps every edit. "Valmis", Escape and the phone's back close it
  (one `useModalHardwareBack` entry: back closes only the full screen, never the drill editor;
  the drill editor's Escape stands down meanwhile). The Fullscreen API is asked for on open where
  it exists and left on close; when the browser leaves its full screen by itself (Android back)
  the overlay closes with it. Without the API (iOS Safari, a TWA that refuses) the overlay works
  the same. The read-only viewer uses the same shell.
- **Tests:** UI - the add row with the constant off (order, primary, no groups / warm-up /
  expected count), the picker on the warm-up shelf for an empty practice and on all shelves after,
  an old groups part shown, edited as harjoitteet and removed without losing the rest, the
  settings sheet without levels (levels saved back), the card with an old part (no viewers,
  rotation, coaches, levels, expected count); the full-screen editor: open, draw, rotate (layout
  switches, drawing kept), the phone's back and Escape / "Valmis" close only the full screen,
  the drawing saved, the Fullscreen API asked for and left, closing with the browser; the viewer
  (open, orientation, Escape back to the drill view); share model with the constant off. The
  existing groups tests run with the constant mocked on, so the kept code stays covered.
  Staging scenarios: T5 (old stations part shown and converted on an edit), T11 (the add row,
  warm-up shelf, no expected count), T12 (old model B part on two devices without coach views)
  rewritten; T15 added (screenshots `treenit-r2-*`: the add row, the full-screen editor in
  360 x 740 and 740 x 360 with the back closing only it, the viewer, an old groups part on the card).
- **Open:** the shared files still show who leads where for an old groups part (only the expected
  count is left out); owner decision whether to hide that too while the groups are off.

### 13.8 Iteration 3 - #22-#23 (owner observations 2026-12-06, branch `feat/treenit-iteration3`, behind `training`, no migration)

The owner used the Iteration 2 build and gave two observations about the diagram editor.

| # | Observation | Decision |
|---|---|---|
| 22 | The pitch settings are scattered: the area selector (Koko kenttä / Puolikas / Ruutu) as its own row above, another row for the grid / snap, "Valitse useita" and "Tyhjennä", and "Koko näyttö" at the bottom. | **One slim bar attached right above the pitch, the same in both modes.** Normal: `[ <area> v ]  ...  [ ... ] [ full screen ]`. Full screen: `[ Undo ] [ <area> v ] [ ... ]  ...  [ Valmis ]`. The area chip opens the area choices with small pitch pictograms (a menu under the chip: 48 px rows, arrow keys / Home / End, Escape back to the chip); the area also changes on the full screen. "..." holds snapping on / off, "Valitse useita", "Joukkueiden värit" and "Tyhjennä" (still one undo step). Undo stays one tap away: in the tool grid in the normal mode, top-left on the full screen. The long hint row goes: the hint is a short tip over the top of the pitch that fades after about 2 s or at the first touch of the board (a new hint shows again); screen readers hear every hint from a live region that never fades. |
| 23 | On the full screen the pitch does not fill the space: in portrait 360 x 740 the half pitch used about a third of the height. | **The largest board between the bar and the tool row**, in both orientations, inside the safe areas. Where the area's long side runs across the screen's long side - a half pitch (wider than long) on a portrait phone, a full pitch (longer than wide) on a landscape one - the board's **display** turns 90 degrees clockwise (the goal end to the right). The stored coordinates never change; turning the phone never changes the drawing. A square board (Ruutu) never turns. |

**Built:**

- **#22** `DrillDiagramEditor`: the bar (`diagram-bar`) sits directly on the pitch and is at least
  as wide as the board (wider when the board is narrow, so its buttons fit). The area menu offers
  half / full / grid; a stored `quarter` diagram (never offered since PR 3, it draws as plain
  grass) shows as "Neljännes" in the chip and stays in the menu while it is the current area.
  The menus close on a tap outside, Tab, Escape (which never reaches the drill editor or the full
  screen underneath) and the phone's back (one `useModalHardwareBack` entry: back closes only the
  menu). The team colours moved from their own button into "..." (a sheet, as the palette); the
  full screen palette no longer carries "Valitse useita" / "Tyhjennä". The tip (`diagram-tip`,
  `TIP_MS` = 2000) is drawn over the board and ignores the pointer.
- **#23** `DiagramFullscreen.tsx`: `fitBoard(slot, aspect, fallback, { landscape })` returns the
  board's own size and whether its display is turned; the turn follows the orientation only (never
  the slot's momentary size), so the selection panel opening cannot flip the picture. The board is
  drawn at its own size and turned with CSS (`translate(H) rotate(90deg)`); `boxToBoard` maps a
  point on the screen box back to the board (bx = y, by = H - x), so taps, drags, the handles
  (turn, bend, ends, resize), drawn arrows, zones and the lasso land under the finger, and
  `turnedNudge` makes the arrow keys move what the user sees. Player numbers, order badges and
  coach name tags turn back upright; free texts keep their own stored turn (and hit area) and turn
  with the drawing. The read-only full screen picture (Practice Card) sizes and turns the same way.
  On the full screen the selection panel waits until the finger lifts (in portrait it takes room
  from the board, which must not change size under a drag). 360 x 740 portrait, half pitch:
  348 x 473 (was 348 x 256).
- **Tests:** pure - `fitBoard` for portrait / landscape and half / full / grid (turn or not, the
  fit inside the slot), `boxToBoard` (corners and the inverse of the CSS turn), `turnedNudge`. UI -
  the bar in both modes (buttons in order, on the pitch, no separate rows), the area menu
  (pictograms, checked, keyboard, Escape not reaching the drill editor, a tap outside), a stored
  quarter, the area changed on the full screen and undone from its bar, "..." (snap on / off,
  select several, team colours, clear and undo, clear disabled on an empty board), Escape and the
  phone's back closing only a menu on the full screen, the tip (fades at 2 s, at the first touch,
  back for a new hint, the live region kept), a turned half pitch in portrait (taps, a drag and the
  arrow keys onto the stored coordinates; numbers upright), a full pitch upright in portrait and
  turned in landscape with the drawing unchanged. Staging scenario T16 (screenshots `treenit-r3-*`:
  the bar at 360 px, the area menu, the "..." menu, the full screen portrait with a half and a full
  pitch, landscape; taps and a drag land under the finger on a turned board; the drill saved with
  its area); T15's landscape height check follows the bar.
- **Open:** "Neljännes" is not offered (it would need its own pitch markings); the owner's list
  named it - offer it only if wanted, with a quarter-pitch drawing.
- **Done 2026-12-12 (PR #1215, owner-approved mockup option A "Oikea neljännes", `r8-quarter`):**
  "Neljännes" / "Quarter" is offered (menu: Koko kenttä · Puolikas · Neljännes · Ruutu; pictogram =
  the pitch outline with one quarter filled). It draws a TRUE quarter of a full pitch, goal end at
  the top, never display-turned (`drawQuarterPitch` in `trainingPitch.ts`): the match drawing of the
  whole pitch clipped to its top-left quarter - touchline left, half the goal line with the corner
  arc, half the goal and its net on the top-right cut corner, half the penalty area / goal area /
  penalty arc, the penalty spot, the halfway line at the bottom, a quarter of the centre circle. The
  right edge (the pitch's long centre line, where the quarter was cut) is a faint dashed line. Old
  stored quarter diagrams are not rewritten; they get the new markings.
- **Later: C** (owner 2026-12-12: "it's cool", do later; mockups `r8-quarter/quarter-C-sijaintikartta`
  and `quarter-C-picker`): the coach picks WHICH quarter (left / right side) and a small location
  map shows it. Prepared: `drawQuarterPitch` takes `mirror` (default false = the left-hand quarter);
  C adds a stored `quarterSide: 'left' | 'right'` on the diagram, passes it to that flag through
  `paintTrainingPitch`, plus the location label / picker UI. The board's coordinates stay the same
  (a mirrored quarter is the same 34 x 52.5 m rectangle). No stored field or UI exists yet.
- **Done 2026-12-12 (PR #1215, goals on a line; owner screenshot of an "Iso maali" cut off on the
  quarter's top line):** a goal or small goal put down, dragged or added near one of the area's lines
  snaps so its POSTS sit on the line and its net faces OUT (`snapGoalToLine` in `diagram.ts`). The
  lines: the area's four edges (goal line, touchlines, a half's / quarter's halfway line, the
  quarter's dashed cut edge, the Ruutu square's edges) and the full pitch's halfway line (the net
  toward the side it was put on). Turn: 0 top, 180 bottom, 270 left, 90 right. Snap distance:
  the goal's depth x 1.25 from its point (`GOAL_SNAP_DEPTHS`; ~4 px past the depth on the editor,
  grows with the size); no snap further in. Stored as before: a goal ON a line is the edge coordinate
  with the outward turn (`goalOnLine`), so stored points stay on the board and an old goal at y 0 /
  rot 0 is drawn correctly too; the board draws it half its depth out (posts on the drawn line, 5 px
  in from the board edge). Snap-to-grid runs first, the line snap after; a drag stays one undo step;
  arrow-key nudges never snap. "Käännä" turns it freely (it leaves the line's facing); moved along a
  line again it faces out again. In a moved / turned / mirrored group only a goal that already sat on
  a line is snapped (it keeps to its line). No clipping: the editor's board lets items reach into its
  grass band, and (fixed 2026-12-13, owner bug report: the board jumped when a goal reached a
  line) the editor's run-off at both ends is FIXED per area and screen, room for a goal's whole net
  at 100 % (`editorMargins`: `GOAL_SHAPE_R` depth, 17-24 px; the pitch up to 4 % smaller for it, the
  sheet rows of the mockups kept except the quarter at 360 x 780, which shows one row instead of
  two); the sides keep their margins, so a net on a side line and a larger goal's net draw on over
  the margin (hidden only under the bar, the sheet or past the screen's edge), and the pitch never
  moves for a goal. A selected goal's turn handle sits on the side with room on the screen (a goal
  on a line: the field side, `DiagramHandle.offset` 180), never under the sheet or the bar, zoomed
  too; the read view, cards, fullscreen, run hero and the share picture / PDF
  get a run-off frame that holds the net (`goalLineBleed`, at most 15 % of the picture's width).
- **Done 2026-12-13 (PR #1215, owner-approved mockups `r9-menu`):** the editor's "..." menu is KENTTÄ
  (one row of four pictograms: Koko · Puolikas · Neljännes · Ruutu, the chosen one ringed amber),
  Ruudukkoon kiinnitys, Joukkueiden värit, Valitse useita ("tai paina merkkiä pitkään"), Näin piirrät
  and a separate red Tyhjennä; Merkkien koko and Valmiit asettelut are the sheet's chips only, the
  phase rows moved to the phase menu. Tapping the ACTIVE phase number (a small chevron in its pill,
  dots mode too) opens "VAIHE n / N": Monista vaihe (a copy WITH its arrows right after it -
  `duplicateFrame`; "+" still adds one without arrows; off at the six-phase cap with the reason),
  Aiemmaksi / Myöhemmäksi, Poista vaihe; with one phase only Monista and a note. Back, Escape and a tap
  outside close it; each action is one undo step. The sheet's hint line is fuller per tool and has a
  "?" that, like Näin piirrät, opens the guide ("Näin se toimii") at its new "Piirrä harjoite"
  section (badge "Uusi", 11 lines incl. goals on a line and the phase menu) over the editor; back
  returns to the editor.
- **Done 2026-12-13 (PR #1215, smart guides, owner-approved):** "Ruudukkoon kiinnitys" in "..." is
  now ONE row "Kiinnitys" with three choices: Apuviivat (default) · Ruudukko · Pois. Apuviivat: while
  an item or a group (its box centre) is dragged, a thin dashed amber line shows when its centre is
  level with another player's, thing's, text's or area's centre, or with a landmark of the area (its
  own centre lines; on a pitch the long centre line, the penalty spots, the middles of the penalty and
  goal areas, the halfway line on the full pitch; `pitchLandmarks`), and the item is pulled onto it
  within 6 screen px (`GUIDE_SNAP_PX`, turned into board units for the board's size and zoom at each
  drag, so it feels the same everywhere); moving on past it lets go (worked out from the finger's whole
  move, nothing kept). Arrow ends are not candidates (they sit on players already; their many points
  would make the guides jump). Candidates are sorted once at the drag's start (`alignTargets`), a move
  is two binary searches. Ruudukko = the grid snap as before (no guides); Pois = neither. The goal
  line snap applies in every mode. The guides live only in the editor's state (never in the drill, a
  picture or the PDF). The choice is kept per device (`localStorage` `matchops.training.diagramSnap`,
  like the other training view choices); the old grid switch was never stored (it reset each time the
  editor opened), so there was nothing to migrate. The guide's "Piirrä harjoite" gained an Apuviivat
  line.
- **Done 2026-12-13 (PR #1215, "Kentän viivat", owner-approved mockups `r10-viivat`):** a drill-wide
  `DrillDiagram.lines?: 'all' | 'bounds' | 'faint'` (absent = all, `linesOf`; `withLines` drops the key
  at all; an unknown value reads as all in `normalizeDrillDiagram`; no DB migration, the diagram is
  JSONB). Reducer `{ type: 'lines', value }`, one undo step, the whole drill (every phase). Drawn by
  the one painter (`paintTrainingPitch` `linesStyle`), so the editor, its grass band, the read view,
  fullscreen, run hero, cards / thumbnails, the share picture and the PDF all follow it. Vain rajat =
  only the boundary and the halfway line (`drawFieldBounds`; the quarter: touchline, goal line,
  halfway line and its dashed cut edge), the goals and nets kept. Himmeät = every marking at 0.27
  white (small pictures up to 0.50, its own ceiling), the light 0.12 / blur 1 shadow
  (`FieldStyleConfig.lineShadow`), nets mesh 0.14 / frame 0.36 / bar 0.48, the quarter's cut edge
  0.22 (0.40 small). The Ruutu square draws the same in every style (its 0.38 edge). UI: the sheet's
  "Koko: Normaali" chip became ONE chip "Koko ja viivat" opening one popover: MERKKIEN KOKO (the four
  sizes) and KENTÄN VIIVAT (three tiles with tiny previews drawn by the board) and the note; on Ruutu
  the tiles are greyed with the reason (the drill keeps its choice). The popover stays open while
  choosing; back, Escape and an outside tap close it. AI drafts and starter drills have no style
  (all); copies, duplicates and session copies keep it.
- **Done 2026-12-13 (PR #1215, owner round-3 test, r11):**
  - Riviin / Jonoon / Tasavälein no longer stack the items: a row followed by a column used to set
    both coordinates to the mean, so everything landed on one point. Now a row / column keeps the
    items at least ~1.5 disc widths apart along the line (kept as they are when already apart,
    else fanned out evenly round their middle, inside the board); every press is idempotent (the
    same press again changes nothing and adds no undo step). Riviin / Jonoon now follow the
    screen: on a turned display (the half pitch) Riviin used to line the items up down the screen.
  - A saved drill shows in Harjoitteet at once: `useDrills` cancels a read in flight before its
    optimistic write (a refetch that began before the save used to land after it and put the list
    back without the drill), and the library lets go of the search / filters that would hide a
    new, edited, copied or AI-drafted drill (a star tap leaves the view as it is).
  - Välineet: long names wrap (own items in a growing one-row text area, fixed types as text under
    an invisible select); the steppers stay in their column.
  - A text has its own size (- / + as for players and things; `DrillDiagramText.scale`).
  - "Alue" rectangles have sharp corners (board, pictures, tool icons); the circle is unchanged.
  - "Toistuu joka viikko" -> "Treeniaika toistuu viikoittain"; the start card's hint is gone and
    its blank start reads "Aloita tyhjällä kentällä".
  - Nuoli pelaajasta: with Syöttö / Kuljetus / Juoksu on, a drag that starts on a player or the
    ball draws the arrow from its centre; a tap still selects; such an item moves with Valitse, or
    held still first (the long press adds it to "select several", then the drag moves the
    selection). Not while "select several" is on. Other equipment still moves under any tool.
- **Done 2026-12-13 (PR #1215, owner-approved batch r13):** library row A2 (a magnifier that opens
  the search over the row, toggle chips Omat · Suosikit · Valmiit - none = all, Suosikit only once
  there is a favourite, a star alone under 380 px - and the filter button ringed with a count; a
  "Suodattimet: ..." line with x; the old "Näytä" section left the sheet and an old `source` reads
  as the matching chip); the filter sheet in the BarMenu style (grouped cards, age and minutes as
  segments, a centred player stepper, type as a text grid, sticky Tyhjennä / Näytä N); labels never
  break mid-word (soft hyphens added at render time by `softHyphenate`, CSS `hyphens: manual`); the
  editor's hint line wraps to two lines; arrow shafts stop at the head's base (`arrowShaft`, one
  shadow layer, also in the shared PNG / PDF); "Alue" boxes resize from 8 handles with the
  opposite side fixed, the dragged edge snapping to other areas' edges and the pitch's lines
  (`pitchEdgeLines`; Kiinnitys respected), a moved area's edges snapping flush or in line, and the
  size in metres while resizing (`metresPerPx`; Ruutu assumed 20 x 20 m).
- **Done 2026-12-14 (PR #1215, owner-approved batch r14):** equal spacing while dragging one
  player, thing or text (`spacingSnap`: the row is the items within a disc of the dragged one's
  centre; it clicks beside the row at a gap already in it, or halfway between two neighbours;
  orange bars on every equal gap; only with Apuviivat; a centre line nearer than the gap wins; one
  undo step). Lukitse in the selection's lock / order row: `locked?: true` on any item (players,
  things, arrows, areas, texts, pen lines); a locked item is never moved, resized, turned, mirrored,
  aligned or nudged, shows no handles and a navy padlock badge in the editor only (never in
  pictures); with Valitse a tap selects it, under any other tool it is background (taps place or
  draw on it, drags reach the tool), a long press selects it under any tool; delete still works; a
  copy starts free; with several selected the chip locks or frees them all. An arrow's length in
  metres beside its middle, away from the finger, while it is drawn or shaped (`pathMetres` along
  the drawn path, curves and waypoints included; the area's metre model). Tuo eteen / Vie taakse
  (`reorderItems`): the layers stay fixed (areas, pen, arrows, things, players, texts - bottom to
  top) and the chips move the selection to the top or bottom of its own layer; the array order is
  the draw order and is saved; one undo step. New things: Portti (two cones as one, turns, a
  stretch handle on its cone sets `w` - the width in even units - shown in metres while dragged;
  Välineet counts it as 2 kartiota, since the kit list says what to carry), Palautusseinä
  (rebounder, turns; "Palautus-seinä" breaks with a soft hyphen) and Kulmalippu (corner flag,
  upright); new equipment kinds `rebounder` and `corner_flag`. Ruutu's size (item 6): in the "..."
  menu while the area is Ruutu, ready sizes 10 x 10, 15 x 15, 20 x 20, 30 x 20 m and "Oma koko"
  (whole metres, 5..60, set on Enter or leaving the field); stored as optional `gridSize: {w, h}`
  (w across the drawing's x axis, absent = 20 x 20, the default never stored), for the whole
  drill; the board's aspect is w : h (`diagramAspect` / `evenK` / `metresPerPx` take an
  `AreaSpec` - the diagram - so every surface, the share picture and the PDF follow), a wide size is
  shown turned like the half pitch, items keep their positions, and the area and arrow metres use
  it. The size shows in the menu only, never in pictures.
  Metres while drawing too: a new area dragged out with Alue shows its "w × h m" at its middle, a
  new line its length, and an arrow's end or bend dragged its length (all gone on lift).
- **Done 2026-12-14 (PR #1215, owner-approved layout pass r15, spec `matchops-design/r15-panels/spec.md`):**
  one model for every bottom panel. A 12 px grip zone, then a 44 px title row (glyph, name, and
  the hint on its own line under the name, at most 2 lines - the row grows, never overlaps), the
  rows, 12 px under them; 16 px side margins and 44 x 44 targets everywhere; the tool panel at most
  60 % of the screen and the selection panel 50 %, scrolling inside beyond that. The ⌃ / ⌄ chevron
  stays beside "?" as the grip's accessible twin. The selection: Lukitse in the title row beside
  ×; Tuo eteen / Vie taakse in the selection's "…" menu (disabled when there is nothing to pass,
  closed after a choice); the duplicate turn icon gone ("90°" is the one turn chip; text can turn,
  so it gets the chip too); the size stepper on the action row's left when the item cannot turn,
  else a row of its own. Select several: the "{n} valittu" chip in the same title row and the
  amber "napauta lisää" under it (one item reads as its name plus "1 valittu · napauta lisää");
  × is the only close and also ends select several (Lopeta and the second bar are gone; Escape /
  back still end select several first, keeping the selection). Colours: 6 swatches in one evenly
  spaced row (`PICKER_COLORS`: valkoinen, sininen, punainen, vihreä, oranssi, violetti; the team
  colours too); `yellow` and `black` are only dropped from the picker - stored values and
  `COLOR_HEX` are unchanged, an old yellow shows as valkoinen chosen and black as sininen. The
  board slides up (`selectionLift`) so the selection and its handles keep 12 px from the panel's
  top, never its top under the bar; 180 ms only under `prefers-reduced-motion: no-preference`.
  Once the coach pinches or pans while it is slid up, the slide is theirs (held, no glide under
  the fingers); on × it glides back, or stays while still zoomed and comes back with "Sovita".
  Menus open from the body (never clipped by a scrolling panel), 16 px from the screen's sides
  and 8 px from their button (`menuPlace`), the opening button ringed. The collapsed rows are
  still chosen on the r6d edge (`SHEET_EDGE_BUDGET_PX`); the taller title comes off the pitch.
- **Done 2026-12-14 (PR #1215, owner-approved batch r16, inputs `matchops-design/r16-batch/`):**
  player discs without a shadow: a contrast edge of 0.165 r (navy on a light disc, white on a dark
  one), the keeper's team ring inside it, the number 1.0 r (0.82 r with 3 characters). Smaller
  default sizes (`DRAW_FACTOR` per kind in `diagram.ts`, e.g. players 0.8, cones 1, gate span 2.4)
  for drawings that carry `sizes: 2` (every new drawing, the AI's and the 45 starter drills);
  without the marker a drawing draws as before. Hit reach is unchanged (Valitse still at least
  44 px). The panels lose the hint line: a 32 px title row with 44 px targets; a refused turn and
  "the board is full" are a short toast above the panel; "?" keeps the hints. Colours: `gold`
  (Keltainen, #facc15) and `sky` (Sininen, #3b82f6) added, the navy `blue` is Tummansininen, a
  stored `yellow` draws white (Valkoinen); team A defaults to white; the picker is one row of 8
  equal cells (white, gold, sky, navy, red, green, orange, purple - at 360 px each cell is about
  41 px and the 44 px targets overlap by 1-2 px rather than scroll); the neutral side takes the
  first of gold, orange, green, purple that neither team wears; the pen offers white, gold, red.
  The 45 starter drills are redrawn from `drill-plan.json` (texts, minutes, areas, Ruutu sizes,
  coach, ball piles, team colours; ids kept); the shorthand gains `pile`, `extra` (players added
  last to phased drills), `gridSize` and `pitchLines`. The AI sketch answer carries `gridSize`.
  An arrow's shaft no longer cuts a U-turn route short (a slalom dribble drew straight through
  its cones). The style guide keeps "lautaskartio" (owner 13.12.2026).
- **Done 2026-12-14 (PR #1215, owner-approved batch r17, inputs `matchops-design/r17-batch/`):**
  a fifth area, Kahdeksannes / Eighth (`eighth`): the halfway-line eighth of the pitch, 26.25 x 34 m,
  upright - the touchline on top, the halfway line on the left, a quarter of the centre circle, the
  two cut edges faint and dashed (`drawEighthPitch`: the whole pitch turned a quarter, metres each
  way between the lines). No goal and no penalty area; every lines style; metres, edge snapping,
  cards, read view, share picture, PDF and the AI sketch (area enum, its sketch picture) know it.
  Order in the start card and the "..." menu: Koko kenttä, Puolikas, Neljännes, Kahdeksannes, Ruutu
  ("Kahdek-/sannes" breaks at its soft hyphen). An older app reads `eighth` as `full`, and a re-save
  from it stores `full` and drops `goalSize` (the coordinates stay). The goal (`goal`) has an
  optional `goalSize`: `8v8` (5 x 2 m, drawn 3.5 r wide), `small` (3 x 2 m, 2.7 r) and `full`
  (7.32 x 2.44 m, 4.6 r, also what a goal without a size draws, so old drawings are unchanged); the
  depth is the same for each. A new goal is the 8v8 goal; the selection panel shows the three sizes
  (the FI tool name is now "Maali"); the kit list counts `goal_8v8` / `goal_3x2` apart (the mini
  goal `goal_small` stays, EN "Mini goal"). Starter drills: no drill on the half any more - the four
  half drills on a quarter with an 8v8 goal and keeper on its end line, games of 5v5 and up on a
  whole quarter (4v4 with keepers and with wingers: 3 x 2 m goals, wingers played across),
  smaller games and the tag / dribbling drills on an eighth (an Alue only when it is clearly
  smaller, always centred), juniors' portable goals only, faint lines; three Ruutu sizes trimmed
  (16 x 16, 15 x 15, 15 x 20 m); "alue" -> "kenttä" in four drills' texts.
- **Done 2026-12-14 (PR #1215, owner-approved batch r18, inputs `matchops-design/r16-batch/havainnot.md`
  "r18 FUTSAL" and `matchops-design/r17-batch/futsal-ehdotus.md`):** futsal in Treenit, no migration.
  A drawing carries its sport as an optional `court: 'futsal'` in `drills.diagram` (JSONB); the drill's
  `gameType` (existing `drills.game_type`) is the authority and `normalizeDrill` puts the drawing on
  its court on every read, so sync and both transforms need nothing new. Every picture (card, read
  view, run mode, history, share picture, PDF, library, picker) follows the drawing's own court, not a
  team. Futsal surfaces: the court 20 x 40 m (r20: settable, default 25 x 38 m), the half court 20 x 20 m (a square, goal at the top,
  never turned) and Ruutu with indoor sizes 10 x 10, 15 x 15, 20 x 20, 10 x 20 m; no quarter or
  eighth on futsal (a stored one reads as the half court); metres, arrow lengths, edge snapping and
  Ruutu bounds in futsal metres. Goals on futsal are the 3 x 2 m goal drawn to scale (the size row is
  hidden), the corner flag is not offered, the ball keeps its icon and the kit list says
  "futsalpallo". "Laji: Jalkapallo | Futsal" on the drill (editor) and on the practice (Aika ja paikka
  sheet) shows only to a coach with a futsal team (or an own futsal drill); the practice's sport is
  not stored (`training_sessions` has no column): its team's, else most of its drawings', else the
  coach's main sport (most teams), so a coach with one futsal team gets futsal practices; the
  editing-time pick sets new drills, the picker's filter and the AI. A "Laji" filter in the library's
  filter sheet and as chips in the picker (starting on the practice's sport). Futsal starter drills:
  the 38 indoor ones (`StarterDrillDef.indoor`), drawn on Ruutu on the futsal floor (an eighth as
  20 x 26 m, a quarter as 20 x 31 m), 3 x 2 m goals, "futsalpallo" in the kit; left out: the two
  throw-in drills (Heitä ja ota haltuun, Heitot ja haltuunotot liikkeessä) and the five built round a big goal (Kuljetus ja
  laukaus, 2v1 maalille, Seinäsyöttö ja laukaus, 3v2-aallot, 4v4 + vastahyökkäysmaalit). New item
  Penkki / Bench: rotatable, stretched by its end like the gate (metres while dragging, a new one
  about 3 m), on every surface, in the kit list and the AI schema. The shared match-field drawing:
  the futsal centre circle 3 m (was drawn 1.5 m) and the substitution zones on one touchline only.
  r17 leftovers: the "Kiinnitys" label is never cut at 360 px (the choice wraps under it); an AI goal
  is the 8v8 goal (futsal: 3 x 2 m), and a futsal sketch tells the model the court. Older app
  versions (accepted degrade, as with r17's `eighth` / `goalSize`; Treenit is behind the `training`
  flag): a re-save from an older app drops the drawing's `court` and any bench, but the drill keeps its
  `game_type`, so the next read puts the drawing back on the futsal court; only the benches are lost.
  Futsal is switched on by a futsal team (Joukkueet, game type Futsal): there is no separate setting.
  A "Laji" flip by mistake in the editor loses nothing - flipping straight back gives the drawing back
  whole (its quarter or eighth and goal sizes); after drawing on the new court it stays as it is.
- **Done 2026-12-14 (PR #1215, owner-approved batch r19, inputs `matchops-design/r16-batch/havainnot.md`
  "r19" items 1-4):** any piece of the pitch, futsal for everyone, no migration.
  - **Pieces:** a drawing on the quarter or the eighth stores which piece it is as an optional
    `areaPart` in `drills.diagram` (JSONB), numbered row by row on a full pitch with a goal at the top
    (quarters 0-3; eighths 0-7 in rows of two from the top goal line). Every piece is drawn GOAL END UP
    (a far-half piece turned round), so the quarters differ only by a left-right mirror and the eighths
    are two kinds (the goal end: goal line, corner arc, the edge of the penalty area, the spot and half
    the goal with its net, as on the quarter; the halfway-line end: a quarter of the centre circle),
    each in two mirrors (`areaPartView`). The board keeps its shape and every item its place when the
    piece changes (one undo step); switching between the quarter and the eighth keeps the same corner
    of the pitch. The editor's "..." Kenttä section and the start card (after Neljännes or
    Kahdeksannes) show a small full pitch split into 4 or 8 to tap. Edge snapping, guides and the run-off
    for the net follow the piece; metres, share picture, PDF and library follow it too. The AI is told
    only the default piece (an AI eighth is stored on it); the coach moves it in the editor.
  - **The eighth's orientation:** the owner did not recognise r17's upright eighth (the halfway line
    down the left). It is now drawn as the upper or lower half of the quarter's picture: LANDSCAPE,
    34 m across x 26.25 m along, the touchline at the side. (r19 showed it unturned, fitted to the width;
    since r21 it is shown turned, portrait - see the r21 bullet below; the stored form is unchanged.) An
    eighth always stores its piece; one without it was drawn by r17 / r18 (upright) and is read as
    piece 2 (the same piece) with everything turned a quarter counter-clockwise onto the new board, so
    nothing moves on the pitch (`eighthFromUpright`; facings turn, texts stay upright, a gate's or a
    bench's length keeps its metres). The 24 eighth starter drills were turned the same way in the
    source (each drill's idea and spot on the pitch kept; they store piece 2); on futsal an eighth
    starter is a 20 x 15 m Ruutu (was 20 x 26).
  - **Futsal for everyone (owner 2026-12-14, "unnecessary limitation"):** "Laji: Jalkapallo | Futsal"
    on the drill form and the practice settings, and the sport filter, show for every coach, as the
    app's segmented control (the new game's sport toggle). The filter is in view on the library (Kaikki
    | Jalkapallo | Futsal under the row; also in the filter sheet, not on the Suodata count, and kept by
    "Tyhjennä") and in the picker. The default sport is still the team's (or the drawings', else
    football); the futsal starters show when the filter or the drill is futsal. `coachSports` now gives
    only the main sport. The team form's sport is the same segmented control ("Mikä tahansa" first,
    empty = any) instead of a dropdown.
  - **Older app versions** (Treenit is behind the `training` flag; only r17 / r18 preview builds know
    the eighth): an older build ignores `areaPart`. It shows a quarter's items in place on the default
    quarter's markings; it shows an r19 eighth's items on its upright board (misplaced) and, if it
    re-saves that drill, the piece is dropped, so r19 then reads the drawing as an old upright eighth and
    turns it a second time (positions near the edge are clamped, so this is not undone by turning
    back). This also holds across devices on one cloud account. No marker can prevent it: an older build
    rebuilds the drawing from the fields it knows and drops any new one (a version stamp too), so an
    r19 eighth and an r17 / r18 eighth look the same after such a save. Accepted (reviewed 2026-12-14):
    only r17 / r18 preview builds know the eighth (production reads it as the full pitch), those builds
    update themselves on the next start, and drills on staging are test data.
- **Done 2026-12-14 (PR #1215, owner-approved batch r20, input `matchops-design/r16-batch/havainnot.md`
  "r20"):** a settable futsal court size, no migration. A futsal drawing stores its court as an optional
  `courtSize {w, h}` in `drills.diagram` (JSONB; `w` across, `h` along, metres); absent = the NEW
  default 25 x 38 m (owner: the long 2:1 court "looks odd"; 38 x 25 is the widest the international
  rules allow). The "..." Kenttä section shows "Kentän koko" on a futsal drawing's full or half court:
  38 x 25 (default), 40 x 20, 40 x 25, 30 x 15 ("pieni sali") and "Oma koko" within the rules' limits
  (length 25-42 m, width 16-25 m, whole metres, set on Enter or leaving the field; the small hall is the
  one stored width under 16 m). One undo step; the items keep their places on the board; "Tyhjennä"
  keeps the size (the hall). The line markings keep their real sizes (6 m arcs from the posts, spots at
  6 m and 10 m, the 3 m centre circle, the 3 x 2 m goal, the substitution zones; `futsalCourtConfig`),
  only the court round them changes. The half court follows (25 x 19 m by default: wider than long, so
  it is now shown turned like the half pitch; a square half, e.g. of 40 x 20, is not). Metres, arrow
  lengths, edge snapping, landmarks, the net, share picture, PDF and library cards read the size. The
  futsal starters stay on their 20 m wide Ruutu; the AI is told the default 25 x 38 m and its sketch
  picture draws it (no schema change). A futsal drawing saved before r20 (20 x 40 m) now reads on the
  default court, its items in the same places on the board. Older builds ignore `courtSize` and a
  re-save there drops it (the drawing reads on the default again); accepted, nothing else moves. The
  match view's futsal court is a separate drawing (`SoccerField`, `FUTSAL_FIELD_CONFIG`) and stays as
  it is: its canvas takes the screen's shape, so a size would change nothing there.

- **Done 2026-12-14 (PR #1215, owner-approved batch r21, input `matchops-design/r16-batch/havainnot.md`
  "r21"):** the eighth is SHOWN in portrait, 26.25 m across x 34 m tall, to fit the phone better. It
  turns the same way as the half pitch (`displayTurned`, the one display transform): its goal end on
  the RIGHT - a halfway-line eighth has the halfway line and the centre circle's quarter on the left, a
  goal-end eighth the goal line, half goal, corner arc and penalty-area edge on the right; the
  touchline is at the top (a mirrored piece: at the bottom). The mini-pitch piece picker still shows
  the whole pitch goal-up. Only the display turns: the STORED form is the r19 landscape one (34 x
  26.25, goal end up), so no drawing is converted, no marker is needed and none can be turned twice.
  The forms, each tested (diagram.test.ts "the eighth shown portrait"): r17 / r18 upright (no
  `areaPart`) is turned once on read (`eighthFromUpright`, as since r19) and the display's turn then
  shows it exactly as r17 / r18 did (every item on the same screen spot, facing the same way); r19 /
  r20 (with `areaPart`) and r21 are the same stored form, read as stored and shown turned. The 24
  eighth starters needed no change in the source: they keep their spot on the pitch and are shown
  turned with it (they look as in r18 again). Metres, edge snapping, guides, landmarks, the share
  picture, PDF, library cards, the full screen and the AI sketch pad follow the display transform; the
  AI is still told and sent the stored orientation (as for the half pitch). The editor keeps 17 px on
  the right of a goal-end eighth for its net (as the turned half pitch). Older builds: r19 / r20 read
  an r21 eighth exactly as their own (the same data) and show it landscape; r17 / r18 behave as
  recorded under r19 (the same accepted risk); production reads it as the full pitch.

### 13.9 Design review 2026-12-06 (branch `fix/treenit-design-review`, behind `training`, no migration)

A design and usability review of every Treenit screen against the house screens (Home, Seura,
Kilpailut, the settings and the Lämmittely modal) at 360 x 740, 320 x 640 and 740 x 360. The
finding: the tokens, fonts and amber primary were right, but Treenit had built its own copies of
the field, label, chip, sheet and list. Owner decisions: fix every high and medium finding and the
easy low ones in one PR; attendance in neutral colours (green and red stay for match results); the
words stay "Harjoitus" (a session) and "harjoite" (a drill), the tab "Treenit".

**Fixed:**

- **The house primitives and shell (X1, X2, X9).** Every Treenit form and sheet uses the shared
  styles of `src/styles/modalStyles.tsx` (fields, labels, chips, segments, buttons, grouped lists,
  the sticky bar); the local FIELD / LABEL / CHIP / ICON_BTN copies are gone. The full-screen
  surfaces sit in the house modal shell (`src/training/TrainingModal.tsx`: the carbon container,
  `CollapsibleModalHeader` with the centred title and the X only where there is no back gesture,
  and one `ModalStickyPrimary`; owner decision 2026-07-17). Deleting a session is a danger button
  in the form. The diagram editor keeps its own surfaces (no house equivalent) but uses the house
  chips and field.
- **Amber only for the one primary (X3).** Upcoming / Past and Own / Starter are the house segmented
  control; the Home week row, notes, tags, "Add equipment", "Suggest from the theme" and the
  picker's "New drill" are neutral.
- **Lists (X4, H1, H2).** Session rows, drills of a session and the attendance list are grouped
  lists with hairline rows. A session row shows its theme on two lines and the attendance chip
  under the date; "1 drill", and "No drills yet" instead of "0 drills · 0 min".
- **Attendance (X5, A2).** Present = normal with a tick, absent = dimmed and struck through; the
  state is said once (no `aria-pressed` on top of the name).
- **Settings (X6, A1, H3).** Name-by-name attendance is a switch that saves at once (no Save
  button while the levels are hidden; a failed save puts it back with an error). The X says
  "Sulje". Copy that mentions levels or groups shows only with `TRAINING_GROUPS_ENABLED`.
- **The Home tab bar (H4).** With five tabs under 360 px the labels get the whole cell, so
  "Kilpailut" and "Tilastot" are whole at 320 px. The panel's "Treenit" heading is for screen
  readers only (X8, the trivial part).
- **Practice Card (C1-C5).** Each part: the time on its own line, the name whole under it, and the
  whole head opens the drill. Share and Edit sit in a row under the title (they scroll away on a
  phone on its side), and "60 min" never breaks. The timer bar: what is on and the time on one row,
  the controls on their own row with a short "Seuraava" (its full name for screen readers). Only a
  real picture shows a thumbnail. The drill view has the points first, then the instructions, as
  on the card.
- **Sharing (S1, S3).** The PDF and the images never break inside a drill that fits in a column
  (`paginateAtoms` in `shareRender.ts`, unit-tested): its picture, instructions and points stay
  together. The share sheet is the house bottom sheet.
- **Session editor (E1-E4, E7).** Place and theme chips are one scrolling row each (the 8 most
  used + "Show all" kept); the length card comes after the drills and is called "Harjoituksen
  kesto" with "Harjoitteet yhteensä x / y min". Every drill row has the same layout (name as text,
  rename through Muokkaa). The trash removes at once with an "Undo" toast that puts the drill back
  where it was. Saving a session with no drills asks first.
- **Drill editor (D1-D3).** The equipment name takes the row and the count a fixed 80 px (the
  name field was squeezed to nothing). "Valmennuspisteet" is the list's own label, the heading is
  a segmented choice. The text fields grow with the text.
- **Diagram editor (G1, G2).** A picture with content opens on Select (a first tap no longer adds
  a stray player); an empty one still opens on the player tool. On the full screen the area chip
  gives way, so "Valmis" is whole at 320 px.
- **Picker and library (P1-P3, X7, L1, L2).** "tunnisteella" for "tagilla"; the row meta does not
  repeat the category under its own heading and wraps to two lines; the search has the house clear
  button, the player-count chip the house chevron; starter cards keep the picture's height; "6-8
  v" never breaks.
- **Home (H5).** A load error has "Yritä uudelleen".

**Skipped (with the reason):**

- **X8 hero card:** a Home redesign, out of scope by the owner's decision (only the duplicate
  heading went).
- **G3 / G4** (landscape "Valmis" mid-screen, empty bands round the pitch in portrait): a layout
  change of the #1166 full-screen bar, which the owner just approved; for its own round.
- **C6** (the neutral player's large white disc reads as a ball): the colour is part of the drawing
  language shared with the PDFs and images; a change needs an owner decision.
- **L3** (a toast over the header's primary button): the toast position is app-wide, not Treenit.
- **S2** (a phone image ends mid-description): only a drill taller than a whole image breaks now;
  splitting such a drill well needs its own layout.
- **E5 / E6** (tall drill cards, the date icon at 320 px): smaller after the shared layout; the
  native date and time pickers are the browser's.

**Tests:** unit - `paginateAtoms` (a drill moves whole to the next column or page, a drill taller
than a column still breaks, spacers, keep-with-next), the editor's first tool (G1), the equipment
row widths (D1), the card's block head and Share / Edit placement (C1, C3), the timer row (C2), the
Undo toast restoring the drill at its place (E3), the empty-save question (E7), the attendance
switch saving at once and rolling back (X6), "No drills yet" (H2); updated selectors and the
key-count snapshot. Staging scenarios close the house modals with Escape (the X is hidden on a
touch phone) and confirm the empty save.

### 13.10 Iteration 4 - #25-#26 (owner observations 2026-12-07, branch `feat/treenit-calendar`, behind `training`, no migration)

| # | Observation | Decision |
|---|---|---|
| 25 | The week's load (practices and games) is not visible anywhere; the list only says what comes next. | **A calendar in the Treenit tab**: a **month view** with a **week view** toggle (the last choice remembered on the device). Practices as marks (time + theme on the week view), **games as a distinct mark** (the app's saved games: date, time, opponent), a day with both shows both. Tapping a day opens its practice (a small list if several), or "Suunnittele harjoitus" for that date (a new practice with that date). Today highlighted; previous / next month or week; Monday first; FI / EN day and month names. The Tulevat / Menneet list stays reachable (Kalenteri / Lista). 360 px first; 320 px and landscape work. |
| 26 | The coach trains on fixed weekdays; nothing says which of them are not planned yet, and nothing reminds. | **Regular practice slots ("Harjoitusvuorot")** in Treenit's own settings sheet (not the main Settings): slots {weekday, start, end, place} (add / edit / remove), an optional period (from-to, e.g. the season) and days off (single dates or ranges, e.g. holidays). **Shortcut** in the practice form: "**Toistuu joka viikko**" saves that practice's weekday, time, length and place as a slot, and shows on when the practice is on a slot. **Calendar**: slot days with no practice show a dashed "**Suunnittelematta**" mark; tapping it opens a new practice with the slot's date, time and place (+ the #6 defaults). Empty-calendar tip "Lisää harjoitusvuorot, niin näet suunnittelemattomat päivät" opens the slots. **In-app reminder only (no push)**: the Home training row says "Huomenna ti 17:00 harjoitus – ei vielä suunniteltu · Suunnittele ›" the day before, and on the day "Tänään 17:00 – suunnittele tai käytä viime kerran pohjaa ›" ("käytä viime kerran pohjaa" copies the previous practice's harjoitteet into a new practice for that slot). `nextPracticeDate` prefers the slots over the inferred rhythm. |
| (addition) | With no upcoming game Home still showed the old two-tile "SEURAAVAKSI" strip, the training text wrapping onto two lines next to an empty "Ei tulevaa peliä" tile. | **The training part is always the slim one-line row** (the reminders go in it too); a game row shows **only** for an upcoming game that the big next-match card does not already show; never an empty game tile. Withdraws the #1 fallback (section 13.1). |

**Built:**

- **Data (no migration).** `TrainingSettings` gets three additive keys in the same
  `user_settings.training_settings` JSONB (079) and the same local settings record: `slots`
  (`{id, weekday 1-7 (ISO, Monday = 1), start, end (HH:MM, after start), location?}`, at most 14),
  `slotPeriod` (`{from?, to?}`) and `daysOff` (`{from, to?}[]`, at most 100). `normalizeTrainingSettings`
  checks each entry and drops only the malformed one (a bad weekday or time, an end before the start,
  a duplicate id, a reversed period or range), so a damaged value never hides the rest. Local, cloud,
  sync and backup / restore already carry the whole settings record (`training` in `AppSettings`,
  `training_settings` in the cloud transform, the settings entry of the backup), so no other path
  changed; the cloud column only checks that the value is a JSON object.
- **#25** `src/training/calendar.ts` (pure): Monday-first month grids (4-6 whole weeks) and weeks,
  ISO week numbers, dates stepped at local noon (a daylight-saving change never skips or repeats a
  day), the marks of each day in time order (a practice before a game at the same time, no time
  last) and what a tap on a day does. `TrainingCalendar.tsx`: the month grid (a dot = practice, a
  flag = game, a dashed ring = not planned; a legend under it; each day a button whose name lists
  its marks), the week view (a row per day, each mark its own button with the time and the theme /
  opponent; "+" on an empty day), previous / next, "Takaisin tähän päivään" and the day list (the
  house bottom sheet). The games come from the shared saved-games query (`useCalendarGames`, the
  same key and loader as the rest of the app). `TrainingHomePanel`: "Kalenteri / Lista" (the house
  segmented control, remembered on the device), the calendar by default; a game opens through
  Home's own `onOpenGameById`.
- **#26** `PracticeSlotsSection.tsx` in `TrainingSettingsSheet`: the slot list (grouped list; tap or
  the pencil edits, the bin removes), the slot form (weekday chips, start / end, place with the
  practice places and venues as suggestions; an end before the start cannot be saved), the period
  and the days off - every change saves at once and is put back with an error when the save fails
  (as the attendance switch). The calendar's tip opens the sheet at the slots, with the form open
  when there are none. `SessionEditor`: "Toistuu joka viikko" (the house switch; needs a time): on
  when the practice is on a slot (same weekday and start); turned on, saving the practice also
  saves its weekday, time, length and place as a slot (replacing the slot on the same weekday and
  start); turned off, the slot it was on goes; untouched, saving never changes a slot (a one-off
  place or length does not rewrite the slot). Unplanned slot dates: on each day a practice first
  takes the slot at its own start time, then the remaining practices take the remaining slots in
  order (a practice moved from 17:00 to 17:30 still covers the slot); cancelled practices plan
  nothing; past days are never marked. `sessionForSlot` (the slot's date, time, length, place + the
  #6 defaults), `sessionFromPrevious` / `copyBlocks` (the previous practice with harjoitteet: its
  harjoite copies and theme, each block / piste / group with new ids, the library untouched).
  `nextPracticeDate` / `nextSessionDefaults` take the schedule: the first unplanned slot date (and
  its time, length and place) when there are slots, else the rhythm as before.
- **Home row (#26 + addition)** `TrainingWeekStrip`: always one slim row (one line, ellipsis, never
  wrapping) - an unplanned slot before the next planned practice gives the reminder (tomorrow: one
  tap plans the slot; today: with an earlier practice with harjoitteet a small sheet "Käytä viime
  kerran pohjaa / Suunnittele harjoitus", without one a tap plans the slot), else the next practice,
  else "Suunnittele harjoitus"; under it a slim game row only when `nextGame` exists and the big
  card does not show it. The headings and the tiles are gone (`stripHeading` and its two words removed;
  the owner decision of 2026-12-05 on "Tällä viikolla" / "Seuraavaksi" no longer applies). The basic layout's `NextTrainingCard` is unchanged (no editing there).
- **Deviations / open questions:**
  - The owner's texts are longer than a 360 px row ("Huomenna ti 17:00 harjoitus – ei vielä
    suunniteltu · Suunnittele" ≈ 60 characters): the row keeps the #1 rule and cuts the end with an
    ellipsis; the full text is the button's accessible name.
  - The today reminder has two actions in one line; the row opens a two-choice sheet rather than
    two tap targets squeezed into one line (an extra tap, only on the day, only when there is an
    earlier practice to copy).
  - "Käytä viime kerran pohjaa" also copies the previous practice's theme (the harjoitteet were
    chosen for it); the time, length and place come from the slot.
  - Slots are by weekday only (no every-other-week); a slot never runs past midnight.
- **Tests:** unit (`calendar.test.ts`, run in Europe/Helsinki): month / week grids (Monday start,
  month edges, 4 / 5 / 6 rows, year change, DST in March and October), ISO weeks, slot expansion
  with the period and days off, the slot-practice matching, the marks merge (practice / game /
  unplanned, ordering, no past unplanned), the day tap, the saved games read, the reminder (tomorrow
  / today / none / already planned / ended / day off / before the next practice), nextPracticeDate
  and the defaults with slots, the copy from the previous practice, "Toistuu joka viikko" (match,
  slot from a practice, upsert) and the settings round-trip with malformed JSONB tolerated. UI
  (`trainingCalendarUi.test.tsx`): month and week views, taps, the day list, navigation, the view
  remembered, the tip, Kalenteri / Lista, planning from an unplanned mark, the slots section (add,
  validation, remove with roll-back, period, days off), the switch (create, match, remove, needs a
  time), the Home row texts and the today / tomorrow flows; the Home row with no game / a game on
  the big card / a game not on it (`sessionEditorUi.test.tsx`, `StartScreen.test.tsx`); EN + FI
  keys and the key-count snapshot. Staging scenario **T17** (screenshots `treenit-r4-*`: Home with
  no game, the tomorrow and today reminders, the month view at 360 / 320 px and landscape, the week
  view, a day with a game and a practice, unplanned marks, planning from one (saved with the slot's
  date, time and place), the switch, the slots settings); the other training scenarios open
  "Lista" first (`openTraining`).

### 13.11 Iteration 5 - #27-#29 (owner observations 2026-12-07, branch `feat/treenit-theme-list`, behind `training`, no migration)

| # | Observation | Decision |
|---|---|---|
| 27 | The "Uusi harjoitus teemasta" sheet (#15): the "Vaihda" button was not understood (the owner read the list as suitable drills, not as one suggested whole practice); the button took a third of the row, so names and minutes wrapped ("15 / min"); a suggestion could not be dropped; the meta line said the same thing twice ("Teeman harjoite · ✓ Sopii teemaan"). | **Superseded by #28.** Each problem came from the suggested-whole model itself (a fixed set with a place per drill, swapped one by one): fixing the button or the wording would keep the model the owner did not want (#28). |
| 28 | No forced structure: "what if a coach wants a warm-up kind of exercise at the end and start with a game?" | **A tick list "Teemaan sopivat harjoitteet"**: every drill of the coach's library and the starter drills that suits the theme, **no roles** (no Lämmittely / Teeman harjoite / Loppupeli labels; the warm-up -> theme -> final-game template is gone from the logic). Some are ticked to fill the practice's length; any row ticks or unticks. A sticky footer "4 harjoitetta · 60 / 75 min" + the primary **"Lisää harjoitukseen"** adds the ticked drills, in the list's order, after any harjoitteet already in the practice; the coach orders them in the practice. With fewer than 3 theme matches a "Muut harjoitteet" section follows. |
| 29 | A practice's time is split variably; nothing is forced to 15 min. | (a) **"Harjoitteita: 3 · 4 · 5 · 6"** chips in the theme list tick that many and split the length evenly; (b) **"Jaa aika tasan"** in the theme list and in the practice's harjoitteet section (rule below), this practice only (the library's lengths stay), with an Undo toast; (c) the harjoitteet heading shows **"70 / 80 min"**, amber while the two differ, neutral when equal. |

**Built:**

- **Pure helpers (`drillBrowse.ts`, `sessionBuilder.ts`).** `themeDrillList` - the matches, ordered
  own first, then the drills of the last practice with the same theme, the most used, favourites,
  A-Z; `others` (the rest of the library, same order) only when there are fewer than `FEW_MATCHES`
  = 3. `preTick` - in list order, each drill whose own length (15 min when it has none) still fits
  in the practice, at most `PRETICK_MAX` = 6, a drill that would overshoot skipped (a shorter one
  after it may still fit); nothing fits -> the first; a goalkeeper drill is never pre-ticked unless
  the theme is goalkeeping (and comes last for the count chips). `tickFirst` (the count chips),
  `tickedBlocks` (library copies in list order). `splitEvenly(total, n, current)` - **the rule:**
  everyone gets the same whole 5-minute share (rounded down); the leftover goes out 5 minutes at a
  time to the longest harjoitteet before the split, on a tie the later one; a leftover under 5 (a
  length not in fives) goes to the first of those. The sum is always the length: 80 / 4 -> 20 x 4;
  80 / 5 -> 15, 15, 15, 15, 20; 80 / 6 -> 10, 10, 15, 15, 15, 15; 77 / 4 -> 15, 20, 20, 22; n = 1 ->
  the whole length. Under 5 minutes per harjoite it splits in whole minutes (12 / 4 -> 3 x 4; 3 / 4
  -> 0, 1, 1, 1). `splitBlocksEvenly` does it for a practice: only the single harjoitteet change (an
  old groups part keeps its minutes, taken off the length first). Removed: `suggestPractice`,
  `swapSuggestion`, `slotCandidates`, `fitMinutes`, `mainCount`, `suggestionBlocks` and the slot types.
- **`ThemePracticeSheet`** (the house modal shell, grouped list, chips, `checkboxStyle` and
  `ModalStickyPrimary`): theme field + chips, the length stepper, one sideways row "Harjoitteita 3 4
  5 6 | Jaa aika tasan", then the sections. A row is a `<label>` with the house checkbox (the whole
  row, at least 56 px, toggles), a 56 px thumbnail when the drill has a picture, the name (two lines
  at most) and "15 min · käytetty kerran" (the minutes never wrap). Until the coach touches the list
  the pre-tick follows the theme and the length; a new theme starts again from the pre-tick. The
  footer counts the ticked ones and their minutes against the length.
- **Entry label: "Valitse teemaan sopivat" / "Pick drills for the theme"** (was "Ehdota harjoitteet
  teemasta"): the sheet no longer proposes a practice, the coach picks; the label fits one line at
  320 px. The sheet carries the same title when opened from the practice; from Home it stays
  "Uusi harjoitus teemasta" (it starts a new practice there).
- **`SessionEditor`**: the heading row "HARJOITTEET ... 70 / 80 min" (`session-blocks-total`,
  amber when off), "Jaa aika tasan" under the list when the practice has a length and at least two
  single harjoitteet (Undo puts only the minutes back), the theme list's drills appended (capped at
  `BLOCKS_MAX`). **"Valitse teemaan sopivat" shows always** (owner 2026-12-07, on PR #1170), first in
  the add row above "Lisää harjoite": with harjoitteet already in the practice the list marks the
  library drills already there "Jo harjoituksessa" (greyed, the box disabled, never ticked or added
  twice), the pre-tick fills only the minutes left (length - the practice's total; nothing is
  ticked when nothing fits), the count chips and "Jaa aika tasan" split what is left, the footer
  shows the practice's resulting total "x / L min", and "Lisää harjoitukseen" appends to the end.
- **i18n:** +9 (`training.suggest.matching / noMatches / others / count / tickedCount_one / _other / inPractice`,
  `training.session.splitEven / splitDone`), -7 (`training.suggest.slot.*`, `suitsTheme`, `swap`,
  `swapOf`, `listLabel`); `fromTheme`, `pickTheme` and `apply` reworded. 4702 keys.
- **Tests:** unit - the list order (own, last time with the theme, most used), no roles in the output,
  "Muut harjoitteet" under 3 matches, the pre-tick (fills without overshooting, list order, the cap,
  goalkeeper rule, nothing fits), the count chips, the blocks in list order; `splitEvenly` (the
  owner's examples, the longest first, n = 1, a length not in fives, under 5 per harjoite, a sweep
  of every length 0-180 for n = 1-12 keeping the sum) and `splitBlocksEvenly`. UI - the tick list
  (no roles or "Vaihda", the meta, toggling by the row, the footer, apply in list order), the count
  chips and the split with Undo, the pre-tick following the length until touched, "Muut
  harjoitteet"; in the practice the heading total (tone), the split and its Undo, saved minutes, the
  ticked drills appended in list order; a practice with harjoitteet (the one already there shown and
  disabled, the minutes left filled, appended at the end, nothing twice). Staging: T14's theme part rewritten (the list, 4 chips, saved
  4 harjoitteet = 75 min) and **T18** (screenshots `treenit-r5-*`: the tick list with its footer and
  the count chips at 360 x 740, the heading "65 / 80 min", after "Jaa aika tasan" with Undo, the
  list at 320 px; saved minutes 20 x 4).
- **Open:** (1) the owner wrote "leftover to the first / longest" and the example 80 / 5 -> 15, 15,
  15, 15, 20; the rule gives the leftover to the longest and on a tie to the later one, which matches
  the example - confirm. (2) In the practice each harjoite still shows its
  phase label from the drill's category (e.g. "Lämmittely" for a warm-up drill), as for a drill
  added one at a time; that is the drill's own kind, not a place in a template - hide it too if it
  reads as a role.

### 13.12 Iteration 6 — catalogue, ages, animation (#31–#33) (owner decisions 2026-12-07)

| # | Decision | When |
|---|---|---|
| 31 | **Age adaptations.** One drill with **"Helpota" / "Vaikeuta"** (easier / harder) notes rather than a separate drill per age; an **age range on every drill** (own and starter) as a library filter, the lists sorted by the practice's age group. Only clearly age-specific drills are drills of their own. | This PR (branch `feat/treenit-age-adaptations`, behind `training`, migration 083) |
| 32 | **A bigger starter catalogue**: ~60-80 drills, added in batches of ~20, the owner reviews each batch. Categories: warm-up, technique, small-sided games & rondos, finishing, games, goalkeeping. The first batch: warm-ups + small-sided games. Our own material only (no Palloliitto or club material without permission). | Batch 1: branch `feat/treenit-drills-batch1` (no migration: starters are code); later batches follow |
| 33 | **Phases + animation**: 2-4 frames per drill; the players tween between the frames (the coach only repositions, the motion is automatic); play / step on the Practice Card and in the editor; own and starter drills alike; the PDF shows the frames side by side. GIF / video later. | Branch `feat/treenit-phases`, behind `training`, no migration |
| 35 | **"Luonnostele (AI)"** (owner 2026-12-08): sketch a drill with the pen and type / dictate the idea; the coach's own AI provider returns a polished, EDITABLE drill in the app's own format, opened unsaved in the drill editor. Only with Treenit AND the Kirjuri labs / consent / own key. | Branch `feat/treenit-ai-sketch`, behind `training` + labs, no migration (section 13.14) |

**Built (#31):**

- **Data (migration 083, additive).** `Drill.easier?` / `Drill.harder?` (short multi-line text, at
  most 1000 characters) and `Drill.ageMin?` / `Drill.ageMax?` (whole years 3-25, min <= max, either
  end open) - columns `drills.easier`, `drills.harder`, `drills.age_min`, `drills.age_max` with
  CHECKs. The numeric range replaces the starter-only `ageGroups` ("6-8") everywhere: the app no
  longer writes `drills.age_groups` (kept for a later CONTRACT migration), and a row or a local
  record that still carries age groups (an own copy of a starter made before this) is read as the
  range they cover (`ageRangeOfGroups`, in `normalizeDrill`, so local, cloud, sync and backup /
  restore all read it the same). A practice's harjoite copies the notes (`DrillCopy.easier` /
  `harder`, inside `training_sessions.blocks` JSONB: no column); "Vain tähän harjoitukseen" and
  "Päivitä kirjastoon" carry them as the other copied fields. Applied to **staging only**;
  **production needs 083 before this PR merges** (PostgREST refuses the unknown columns, so a drill
  saved with them would stay unsynced).
- **Starter drills.** All 25 have an age range (the union of their old groups: 6-8, 6-11, 6-14,
  9-14, 12-14 ...) and one short Helpota and Vaikeuta line each, Finnish and English, our own
  wording (`starterDrills.ts`; the review list follows the file).
- **Drill editor.** In the first card, under Pelaajat: **"Ikätaso"** - chips "Kaikki iät", "6-9 v",
  "10-12 v", "13-15 v" and "Muu" (two selects, youngest / oldest, either open; selects, not number
  inputs, so nothing clashes with the shared numeric input work in flight). After the
  Valmennuspisteet card: **"+ Helpota"** and **"+ Vaikeuta"** buttons; each opens its field
  (auto-growing textarea, the house primitives); a drill that has a note opens with its field shown.
  An emptied note or "Kaikki iät" removes the value on save.
- **Shown where the drill is read.** The Practice Card (compact "Helpota: ..." / "Vaikeuta: ..." under
  the instructions, also for a harjoite of an old groups part), the card's drill view and the starter
  view (under their own small headings), and the shared PDF / phone images (a small heading kept with
  its text, after the points). The age range shows in the picker rows, the library cards and the
  theme list rows ("6-9 v").
- **The age filter** - "Lisää harjoite", "Valitse teemaan sopivat" / "Uusi harjoitus teemasta" and
  the library (own drills: a select chip when any own drill has ages; starter drills: the chips
  Kaikki / 6-9 / 10-12 / 13-15 instead of the old 6-8 / 9-11 / 12-14). A drill whose range meets
  the filter's stays and comes first; a drill **without** an age range is never hidden (after the
  matches); a drill for other ages is left out. Own drills stay first where they were first (the
  owner's #28 order), the age match is the next key. **The filter never empties a list**: when
  nothing would be left, every drill shows with the note "Ei harjoitteita ikätasolle X - näytetään
  kaikki". In the theme list a new age, like a new theme, starts the pre-tick again.
- **The practice's age group (the choice): derived, not stored.** The practice's team's age group
  (`teams.ageGroup`, "U10"), else the one age group all the coach's teams share; the same rule the
  shared header already used (`practiceAgeGroup`). "U10" (and "P10" / "T10" / "10") is read as the
  9 and 10 year olds; free text ("Edustus") gives no default. The picker and the theme list start on
  it ("U10 (9-10 v)" is the first choice of the select); without one they start on all ages. The
  library has no practice, so it starts on all ages. **No Treenit setting "Ikäryhmä"** was added:
  every coach with a team already has the age group there, and a setting would be a second place to
  keep it.
- **i18n:** +15 (`training.drills.easier / harder / easierPlaceholder / harderPlaceholder / age /
  ageAny / ageCustom / ageMinLabel / ageMaxLabel / ageOpen / ageYears`, `training.picker.ageFilter /
  ageAll / agePractice / ageNone`). 4717 keys.
- **Tests:** unit - the range normalizer, the old age groups read as a range (a stored range wins),
  the notes trimmed / capped / dropped, age keys and text, the team age group ("U10" -> 9-10, free
  text none), the practice's age group, the overlap, the rank and the filter (matches first, no
  range kept, others out, never empty), the search over the notes, the picker sections and the theme
  list with an age (own first, then the age; the fall-back flag), the copies (`drillCopy`,
  `drillForEditing`, "only this practice"), the transforms round-trip (range, notes, NULLs, legacy
  `age_groups`), the share model's notes, every starter valid with a range and both notes in both
  languages and every quick range with drills of several kinds. UI - the editor (chips, "Muu" with
  reversed ends put in order, the notes collapsed until asked for, an emptied note and "Kaikki iät"
  removing the values, a stored range opening on "Muu"), the library's age filter and its note, the
  starter chips and the starter view's notes, the picker starting on the practice's age group, its
  rows' ages and the note when nothing fits, the theme list on the practice's age group and back to
  all, the Practice Card's compact notes and the drill view; the key-count snapshot. Staging: 083
  applied, `scripts/supabase-staging-smoke.sh` (083 checks: stored, a reversed / too young range and
  an over-long note refused), screenshots `treenit-r6-*` (the editor's Ikätaso and Helpota /
  Vaikeuta, the Practice Card with them, the picker with the age filter) at 360 px.
- **Open:** (1) "U10" is read as the 9-10 year olds (the year the players turn 10 and the one
  before); confirm, or say if the app should read it as 10 only. (2) A drill without an age range
  is never hidden by the age filter (it shows after the matches); say if such drills should be
  hidden too once most drills have ages.

**Built (#32, batch 1 - waits for the owner's review before merge):**

- **20 new starter drills** in `starterDrills.ts` (45 in all), appended after the first 25 so no
  existing id or order changes. Each has Finnish + English name, description in paragraphs, 2-4
  coaching points, players / minutes / equipment, an age range (6-14), one Helpota and one
  Vaikeuta line, focus tags and a v2 diagram (players, equipment, numbered pass / run / dribble
  arrows). Our own wording.
  - **Warm-ups with a ball (8):** Syötä ja seuraa: risti; Pallovarkaat; Hännänryöstö pallon
    kanssa; Heitot ja haltuunotot liikkeessä; Väriportit; Numerosyöttely; Pallohippa;
    Varjokuljetus.
  - **Small-sided games (9):** 1v1 neljään porttiin; 2v1 ja vastahyökkäys; 2v2 + reunapelaajat;
    3v2 aallot; 4v4 + laitapelaajat; Pallonhallinta kohdepelaajiin 4v4+2; 4v4 +
    vastahyökkäysmaalit; 3v3 + jokeri pikkumaaleihin; Numeropeli.
  - **Rondos (3):** Rondo 3v1 kolmiossa; Rondo 4v2 kahdessa ruudussa; Kolmen joukkueen
    pallonhallinta 4+4v4.
- The diagram shorthand gained coloured cones, full-size goals, dividing lines and player numbers
  (all existing v2 features; no model change).
- **Tests:** all 20 present after the first 25, 8 warm-ups (each with a ball) and 12 games /
  rondos, ages 6-14 with a span, players / minutes / points / paragraphs, names unique in both
  languages, every picture with players, equipment and arrows inside the board, each copies into a
  saveable own drill; the earlier checks (normalizer round-trip, both notes, age presets) cover them
  too. Rendered at 360 px on staging (throwaway account, deleted).
- **Open (#32):** the owner reviews the 20 drills (texts and pictures) before merge; say which to change or drop.

**Built (#33, branch `feat/treenit-phases`, behind `training`, no migration):**

- **Data.** `DrillDiagram.phases?` = frames 2-4 (`DrillDiagramFrame`: `at` = positions keyed by player
  id / thing id, a thing may also be turned; `arrows` = the frame's own arrows). Frame 1 is the
  diagram itself, so a diagram without `phases` is a one-frame drill and draws exactly as before. A
  thing (`DrillDiagramObject`) gets an `id` only once the drill has phases. Still diagram version 2
  (optional fields, no version bump): an app from before this reads a phased drill as its first
  frame (and would drop the frames if it saved the drill - only the owner has the flag and the app
  updates itself). `drills.diagram` is a JSONB object and a practice's copy lives in
  `training_sessions.blocks` JSONB, so **no migration**; the one normalizer (local reads, cloud
  reads, backup restore, sync) caps the frames at four, keeps an entry only for an id the drill has,
  clamps positions to the board, drops a player's turn and keeps a thing's id unique (never a
  player's).
- **Rule for adding / removing items: an item exists in every frame.** Added in any frame, it is
  added to all of them (on the same spot in the frames before; the frames after carry it on); deleted
  in any frame, it is deleted from all. A frame lists only positions; an item a frame does not list
  stands where it stood in the frame before. What is not a position is shared: kind, colour, number,
  name tag, zones, texts, area, team colours. No per-frame visibility (open question below).
- **Editor.** Under the pitch (in the landscape full screen: at the top of the side column) a strip
  "Vaihe 1 2 3 +" and play: a number shows that frame for editing; "+" adds a copy of the frame shown
  right after it (positions copied, no arrows: the old arrows would show the move just made), up to
  four; play previews the movement on the board (a touch stops it). Moving a frame earlier / later
  and deleting it are in the pitch bar's "..." menu. In frame 2+ the coach just moves players and the
  ball; the arrows drawn there belong to that frame. Every frame operation is one undo step; Clear
  empties every frame. Buttons are 40 px; four frames fit a 320 px phone.
- **Playback** (the Practice Card's drill view, its full screen picture, the starter drill view,
  the editor preview): play / pause, step back / forward, a dot per frame. Play holds each frame
  0.7 s, then every player and thing (ball included) moves to the next frame in 1.2 s with the
  Pelikirja's easing, a thing turning the short way; the old frame's arrows fade out, the new ones in
  (`tweenFrames` in `diagram.ts`, pure; `requestAnimationFrame`, stopped on unmount). Play stops on
  the last frame (play again starts over). Under prefers-reduced-motion there is no play and the
  steps jump. Small pictures (library, picker, card rows) show frame 1 with a small "play 3" mark.
- **Share.** The PDF and the phone images draw a phased drill's frames side by side as small
  numbered pictures with "→" between them; a drill without phases is unchanged. GIF / video later.
- **Starter drills.** Phases (3-4 frames, frame 1 = the reviewed picture unchanged) on 8 starters
  where the movement matters most: Rondo 4v1, Rondo 3v1 kolmiossa, Seinäsyöttö ja laukaus,
  2v1 maalille, Syöttökolmio, Syötä ja seuraa: risti, Kuljetus ja laukaus, 1v1 päätyrajan yli. Ids
  unchanged. **Owner to review the movement in them.**
- **i18n:** +13 (`training.phases.*`). 4753 keys.
- **Tests:** unit - frames drawn (positions carried forward), ids (unique, a deleted thing's id
  never reused), add / delete / move frame (frame 1 included, down to one frame = no phases), fold of
  an edited frame (moves to that frame, added / deleted / recoloured items to all), the
  interpolation (ends, on the line, eased, monotonic, short-way turn, arrow fades, backwards), the
  editor reducer with frames (undo, drag, place / delete in a later frame, clear), the normalizer
  (round trip, JSON, caps, unknown ids, a player's turn, duplicate ids), the row transforms round
  trip, the starters (which have phases, every frame valid, the ball moves, copies keep them), the
  shared pages (one picture per frame in a row, numbered, arrows; one picture without phases). UI -
  the editor's strip (add, drag in frame 2 only, frame switch, move / delete / undo, at most four,
  preview and stop), the Practice Card's drill view (badge, controls, a step's tween, play to the end,
  dots, stop on close, reduced motion, the full screen), the starter view.
- **Open (#33):** (1) Items cannot yet appear or disappear in a frame (a per-frame "hidden" flag);
  say if a drill needs it. (2) Play stops on the last frame; say if it should loop. (3) Frames carry
  no caption ("notes") of their own; the drill's instructions explain them.

### 13.13 Route arrows and the pen (owner 2026-12-08, branch `feat/treenit-route-arrow-pen`, behind `training`, no migration)

The owner: an arrow has only one bend, so a slalom (pujottelu) between cones looks wrong; and Treenit
has no free drawing (the match view's tactics board has).

**Built:**

- **Route arrows.** `DrillDiagramArrow.via?` = waypoints (at most 8, on the board): the arrow runs
  as one smooth curve from its start through every point to its end (uniform Catmull-Rom as cubic
  Béziers, so it is the same curve in diagram units and on screen), the head along the curve at the
  end. Run stays dashed, a pass a plain line; a dribble along a route is a smooth wave (a zigzag
  tangles on tight turns), a straight or once-bent dribble keeps its zigzag. An arrow is one or the
  other: a `bend` (drawn exactly as before) or waypoints (the normalizer drops the bend when both
  come). **Editing:** a selected arrow is a route - a tap on its line adds a waypoint there, a drag
  on its line adds one that follows the finger; the round handles move them; a tap on one shows a
  small "x" that removes it, a double-tap removes it at once; "Suorista" takes them all away. The
  first waypoint added to a bent arrow turns the bend into a waypoint on the middle of its curve. A
  drag on an arrow that is not selected still moves the whole arrow. A tap off a thing's own body
  and nearer an arrow's line picks the arrow (a slalom weaves close past its cones). A group move,
  the lasso (the whole route inside), copy and the formations carry the waypoints.
- **Phases (#33).** Arrows belong to their frame (as before), so a frame's routes keep their own
  waypoints; playback fades them out and in like other arrows (no tween of a waypoint between two
  frames: the arrows of two frames are different arrows).
- **The pen ("Kynä", under More > "Piirrä ja kirjoita").** The finger draws a line; when it lifts
  the path is smoothed, simplified (Ramer-Douglas-Peucker, at most 80 points) and drawn as a smooth
  curve. Colour white / yellow / red and width thin / thick are picked under the board while the
  pen is on (they stay for the next stroke) and for a selected stroke. A stroke is selected, moved,
  copied, recoloured and deleted like any item; a tap with the pen leaves nothing. Stored as
  `DrillDiagram.drawings?` (at most 30 strokes); shared by every frame, like texts and zones (moved
  in any frame, it moves in all). The PDF / phone images and the small pictures draw the strokes
  (the same board renderer).
- **Data.** Both are optional fields inside `drills.diagram` / a practice's copy in
  `training_sessions.blocks` (JSONB): **no migration**, still diagram version 2. The one normalizer
  (local reads, cloud reads, backup restore, sync) caps them, keeps points on the board and drops
  unknown fields. An app from before this reads a route as a straight arrow and ignores strokes
  (only the owner has the flag and the app updates itself).
- **Starter drills redrawn with routes** (ids unchanged): Pujottelu ja käännös (the dribble weaves
  through all five cones, turns and comes back outside them; the second lane weaves too),
  Ketteryysrata (the slalom between the pins) and Kuljetus ja laukaus (each lane's dribble goes
  round its two cones, in frames 1 and 3). The "Slalom" ready-made layout weaves too, its pins a
  little further apart. **Owner to review the three pictures.**
- **i18n:** +7 (`training.diagram.tool.pen`, `section.draw`, `penWidth`, `penThin`, `penThick`,
  `hintPen`, `hintRoute`); "Alueet ja teksti" became "Alueet" (text moved to the new section). 4760
  keys.
- **Tests:** unit - the curve through the points, the head along it, the bend -> waypoint
  conversion, insert / move / remove (cap 8), the editor reducer (tap / drag on the line, the
  handles, undo, "select several"), the handles and the "x", hit test / group move / lasso / copy,
  the slalom layout, the frames, RDP and the stroke from a finger's path, the pen in the reducer,
  the normalizer (round trip, caps, a route wins over a bend, unknown fields), the row transforms,
  the redrawn starters (routes on the board, the slalom alternating sides), the shared pictures of
  every frame carrying the strokes. UI - add / drag / double-tap / "x" a waypoint, Straighten, a
  pen stroke drawn, recoloured and deleted, the pen in the full screen palette. Staging (throwaway
  account, deleted): screenshots `route-*` at 360 / 320 px - editing the slalom with its handles, a
  pen stroke, the three starters before / after, the toolbar at 320 px, the full screen; a saved
  drill with a route and a stroke read back from `drills.diagram`.
- **Open:** (1) A dribble along a route is drawn as a wave, the others as a zigzag - say if all
  dribbles should look the same. (2) Strokes are shared by all frames; say if a stroke should belong
  to one frame (like arrows).

### 13.14 Luonnostele (AI) (#35, owner 2026-12-08, branch `feat/treenit-ai-sketch`, behind `training` + labs, no migration)

**Built:**

- **Gate.** The "Luonnostele (AI)" button sits under "Uusi harjoite" in the drill library (and in its
  empty state) only while the Kirjuri AI is connected: labs on, consent for the current text and a
  key on this device (`aiProvider` `connected`); the library itself exists only with `training`.
  Hidden otherwise. The consent text was not changed (no re-consent): a drill sketch holds no player
  data. The AI settings card says that a drill sketch goes the same own-provider path.
- **Sketch screen.** The diagram board in pen-only mode (white / yellow / red, thin / thick, undo,
  clear; half / full / grid), a "Kerro idea" text field (dictation via the keyboard's microphone),
  optional players / minutes / age, then "Luo harjoite". Before sending it shows the model and a cost
  estimate; while sending a progress line with Cancel (aborts the request); after a failure a short,
  sanitized reason (no key, quota / rate limit, network, timeout, refused, unreadable answer) and one
  "Yritä uudelleen". The last sketch stays while the library is open, so a discarded draft can be
  sketched again.
- **Request** (`src/training/aiSketch.ts`, on the Kirjuri BYOK spine: `postChatCompletion` gained
  image content parts, a per-call output budget capped at 8000 tokens and a per-call timeout, 90 s
  here). The user message carries the sketch as a picture made for the model (owner 2026-12-09,
  `sketchImage.ts`): a plain flat dark-green background with only the area's lines and the strokes
  in high-contrast colours, at most 768 px, the shorter of PNG and JPEG (~30 KB for a typical
  sketch; the on-screen board is unchanged), `detail: low`, the strokes as coordinates in the pitch's system (x 0..68, y 0..100) and the idea
  text with the hints. Nothing else: no roster, no names. Structured output (`json_schema`, strict):
  name, description, coaching points + heading, minutes, players and ages min / max, easier / harder,
  equipment, category, and the diagram (area, team colours, players, things, pass / run / dribble
  arrows with optional waypoints, zones, texts, 2-4 frames). The system prompt is in English, the
  drill's texts in the coach's language, with the coordinate system and one starter drill (Rondo 4v1,
  three frames) as the example, generated from the starter itself so it cannot drift.
- **Model.** The coach's drafting model when it reads images (the GPT-4o / 4.1 / 5 families; the
  settings picker only offers those), else `gpt-5-mini`, and the screen then says so - no silent
  fallback. The model is named before sending and in the draft.
- **Answer.** Mapped through the app's own normalizer (`normalizeDrill` / `normalizeDrillDiagram`):
  points far off the board, duplicate or unknown ids, unknown kinds, frames past 4, waypoints past 8
  and items past the caps are dropped and counted; a partly bad answer opens what is valid and the
  draft says how many items were left out; an answer with nothing usable is an "unreadable" error,
  never a throw. The draft opens in the normal drill editor titled "AI-luonnos – tarkista", unsaved
  (leaving asks first); the coach's strokes show as a faint dashed overlay with a "Näytä oma
  luonnos" switch (never saved). Nothing is saved until "Tallenna harjoite".
- **Cost.** Counted on the device's AI usage as its own line ("Harjoiteluonnoksia"), from the
  provider's token counts, a failed-but-billed answer included.
- **i18n:** +27 `training.ai.*`, +2 `aiSettings.*` (drillSketchNote, usageSketches). 4789 keys.
- **Tests** (fetch mocked; nothing calls a real provider): the sketch picture (flat background,
  lines per area, stroke colours / widths, the shorter encoding, the size cap), the mapping (valid, a starter round trip,
  partial, garbage, off the board, too many frames / waypoints / items, text caps), the request (image
  part, key only in the header and never in the body or URL, abort, the strict schema, the model
  choice, every failure kind), the gate (labs / consent / key), the sketch screen, the draft opening
  unsaved with the overlay, the error states with retry, cancel. Staging (throwaway account with the
  flag, deleted; the provider answered by a mocked route): screenshots `ai35-*` at 360 px.
- **Open:** (1) Live quality with a real key is untested (only the owner has one): try a few
  sketches and say what the model gets wrong.
- **"Piirrä | Kuva"** (owner 2026-12-10, branch `feat/treenit-ai-photo`, no migration): a photo (camera `capture=environment` or gallery; HEIC where the browser decodes it, else a clear message) of a whiteboard / paper / page / screenshot instead of the pen, cropped (a plain draggable rectangle, no dependency) and turned 90° on the device, upright by EXIF, sent as ONE re-encoded JPEG of the cropped area only (≤1600 px, ~0.8, ≤400 KB, no EXIF; `photoImage.ts`, `PhotoCropPicker.tsx`) at `detail: high`; nothing stored. The prompt reads handwritten / printed text, maps common symbols (conventions vary), ignores the rest, builds the most central drill and names others in a new optional `note` shown in the draft. +20 `training.ai.*` (4829 keys).
- **"Harjoitus kuvasta (AI)"** (owner 2026-12-10, branch `feat/treenit-ai-plan-photo`, no migration): beside "Uusi harjoitus teemasta", labs-only, the same photo / crop / dictation UI (`PracticePhotoSheet.tsx`, `aiPlan.ts`). The cropped photo of a written plan + a compact drill catalogue (every starter, then own drills, favourites first, as short aliases `s1` / `o1` with name, category, minutes and fixed focus tags only; ≤6000 tokens, ~1.2k for the 45 starters) go to the coach's provider; strict schema: title, date / start time if visible, ordered blocks each a catalogue match or a new drill draft (diagram only when drawn). Unknown aliases never become ids; minutes as written, else to the next block's start. Opens in SessionEditor prefilled and unsaved (matches as library / starter references like the theme flow, new drills practice-only - the existing save choice puts one in the library), with the AI note and counts. 12k output cap, `finish_reason: length` -> "cut off". +15 `training.aiPlan.*` (4844 keys).
- **Dictating the idea** (owner 2026-12-09, branch `feat/treenit-ai-sketch-dictation`, no migration).
  A "Sanele" mic button (44 px) under "Kerro idea", on the Kirjuri transcription engine
  (`src/utils/transcription.ts`, BYOK `/v1/audio/transcriptions`, model `gpt-4o-mini-transcribe`,
  the coach's language fi / en). Push to talk: recording shows the seconds / 120 s, a pulsing dot
  and a level bar, Stop and Cancel; it stops by itself at `SKETCH_DICTATION_MAX_MS` (2 min). Stop
  sends the take from the device to the coach's own provider ("Litteroidaan…" with Cancel) and the
  words are APPENDED to the idea on their own line (within the 2000-char cap), editable; "Luo
  harjoite" waits while recording / transcribing and is never pressed for the coach ("Tarkista teksti
  ja paina Luo harjoite."). The transcription hint (`prompt`, a new optional option that leaves match
  dictation's prompt unchanged) carries Finnish / English coaching terms only (rondo, kartio, tötsä,
  jalkapohja, laituri, keskitys, seinäsyöttö, pujottelu, pienpeli, ...): a drill has no players, so
  no roster or names go. Audio is held in memory only (`useInMemoryRecorder` in
  `useDictationCapture.ts`, sharing the match recorder's MIME candidates and permission handling):
  never written to IndexedDB, never synced, dropped after the request whatever the outcome; the mic
  is released when the take ends. Cost: "Enintään 2 min · noin $0.01 · gpt-4o-mini-transcribe" beside
  the button, and each take on the device's usage as a transcription. Errors are short and
  sanitized (mic denied / missing, no key, key rejected, rate limit, network, timeout, provider
  refused, nothing heard / an accidental tap). Hidden where MediaRecorder is missing (the
  keyboard-mic hint instead). Gate unchanged (the sheet's own). The consent text is unchanged; the
  sheet's privacy line and the AI settings note mention the coach's own voice. i18n +11
  `training.ai.dictate*` (4807 keys). Tests mock MediaRecorder / getUserMedia / fetch.


### 13.15 Phase 1 E: the drawing editor on the full screen (owner 2026-12-10, branch `feat/treenit-editor-fullscreen`, no migration)

- **The full screen is the editing mode.** In the drill form (own drills, AI drafts) the picture is a still preview; a tap
  opens the full-screen editor, "Valmis" / Escape / the phone's back return with the drawing kept. The AI sketch
  ("Luonnostele") draws on a full-screen canvas too: pen colours and width, undo, an eraser (a touched stroke goes), clear.
- **Layout.** Top: Undo, "Koko" (Hyvin pieni / Pieni / Normaali / Suuri, one tap away), "..." (area, ready-made layouts,
  snapping, select several, team colours, moving / deleting a phase, clear) and Valmis; the phases (1·2·3·+, play) under
  them in portrait, in the same row in landscape. Bottom: the tool row (portrait: select, A, B, pass, last used, More;
  landscape adds run and dribble). An empty board shows the area and a small "Valmis asettelu ▾" chip on the pitch;
  both go with the first item (the area and the layouts stay under "...").
- **Selection popover.** Selecting opens a small popover over the full screen, on the side away from the selection
  (portrait: top / bottom; landscape: left / right): own size −/+, duplicate, turn, delete, done, then what the item
  needs (team, goalkeeper, number, colour, coach's name tag, text, arrow type and order, shading, alignment).
- **Orientation** (superseded by 13.16: portrait only, one transform). The display follows the phone (`(orientation)` media query, `screen.orientation` change events):
  the board turns 90° where the pitch's long side then lies along the screen's. The stored drawing keeps ONE orientation
  (PDF, images, thumbnails and playback unchanged). What is read stays upright on the screen: player numbers, order
  badges, the coach and other things the coach cannot turn (cones, poles, balls...) and free texts (a text's turn is
  counted from the screen's up). Goals, ladders, hurdles and mannequins belong to the pitch's lines and turn with it.
  Fixes the coach drawn sideways on a turned half pitch.
- **Straight corners** on the pitch (editor, preview, still pictures, share images).
- **Phases: up to six** (`DIAGRAM_FRAMES_MAX` 6, was 4). Normalisation drops frames past the sixth from the end; older
  drills read unchanged. Share images lay five and six frames out in rows of three.
- "Piirrä | Kuva" uses the app's segmented control. i18n: +13 / −4 keys (4897).

### 13.16 Phase 1 round 2: one orientation, AI progress, closing, sharing, Välineet (owner 2026-12-10, branch `feat/treenit-round2`, no migration)

- **One orientation, portrait only** (replaces the "follows the phone" rule of 13.15). Every surface shows a drawing
  through ONE display transform (`diagram.ts` `displayTurn`): a half pitch is always turned 90° with its goal on the
  RIGHT; the full pitch, the quarter and the grid stay upright. The same in the form preview, the full-screen editor
  and viewer, after leaving the full screen, the sketch, the cards and picker thumbnails (`DisplayBoard`), the share
  images and the PDF (`sharePractice.drawDiagram`). Turning the phone changes nothing. The stored drawing keeps its one
  orientation; what is read stays upright (unchanged from 13.15). Tests: every surface agrees with `displayTurn`, and
  a point maps board → screen → board exactly.
- **The field stays free.** The empty board's area (Puolikas / Koko kenttä) and "Valmis asettelu" chips sit in a row
  under the top bar, not on the pitch; they still go with the first item (the area and layouts stay under "...").
  "Koko" shows its value with a small size picture (the word "Koko" cut the value on a 360 px phone).
- **AI progress over the screen** (`AiProgressOverlay`): the sketch, the photo of a plan and the funnel's "Luo kaikki"
  show a centred card above everything (sparkle, what is happening, seconds or "Harjoite 2 / 3" with a bar, Cancel).
  Cancel, Escape and the phone's back cancel the request; the backdrop does not.
- **Harjoitekortti lightbox:** an X top right (the header's left X gives way), the phone's back and a tap on the empty
  space close it; the ⤢ mark moved to the picture's bottom-right corner (card thumbnails and the drill view).
- **Share as images:** the first image is the PDF's page 1 at the phone width (band, running-order strip, every
  harjoite's picture in the grid, "Mukaan kentälle"); with more harjoitteet than page 1 holds it grows taller with all
  of them. Then one image per harjoite (unchanged).
- **Words:** "Ota kuva suunnitelmastasi ja tekoäly luo harjoitustapahtuman"; "Piirrä ja/tai sanele, niin tekoäly tekee
  harjoitteen"; the sketch's button "Luo tekoälyllä" with the sparkle.
- **Välineet designed:** each row has its type's diagram picture (a vest for bibs, a tag for an own item), a −/+
  count stepper (the number can still be typed), the unit, and "Piirroksesta" when it follows the drawing. No "käsin"
  label: a row of a drawn type that differs from the drawing shows only a small reset button. "× ryhmää" is one
  clear stepper block; "+ Lisää väline" is a dashed add row; the types to add show their pictures. Data unchanged.
- **Drag handle:** a 48 px raised grip with the ⋮⋮ texture; "Raahaa tästä järjestystä" shows once (this device) by
  the first row's handle and goes for good after the first drag or a tap (`matchops.training.dragHintSeen`).
- Editor: the tool row is the portrait one everywhere (select, A, B, pass, last used, More); a selected tool has an
  amber ring. i18n +7 / −5 keys (4981).
