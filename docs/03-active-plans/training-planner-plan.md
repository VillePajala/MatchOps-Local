# Training planner plan (Harjoitukset, inside MatchOps)

**Status (2026-12-03):** plan for owner review. Nothing is built.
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
| Attendance per session | **Take, narrowed** | Statuses **present / absent / late / excused** only. No `injured` status and no free-text note per child (roadmap "Do NOT build": no health data about children). |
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
| Pre-built exercise database ("out of scope") | **Change** | A **club drill bank**, shared like Pelikirja collections, with the club's permission (section 6). Our own starter drills are an open question (Q5). |

---

## 2. Words (fi / en)

| fi | en | Code |
|---|---|---|
| Harjoitukset | Training | `training.*` i18n keys, `src/training/` |
| harjoitus | training session | `TrainingSession` |
| harjoite | drill | `Drill` |
| osio | block | `TrainingBlock` |
| pisteet / piste | stations / station | `Station` |
| Harjoituskortti | Practice Card | `PracticeCard` component |
| harjoitepankki | drill bank (club) | `drill_banks` |
| läsnäolo | attendance | `attendance` |

---

## 3. Where it lives in the app

| Place | What | Phase |
|---|---|---|
| **New Home tab "Harjoitukset"** (after Pelit; order Pelit / Harjoitukset / Seura / Kilpailut / Tilastot) | This week's and upcoming sessions for the selected team, "Uusi harjoitus", "Harjoitteet" (own drill library), past sessions | MVP |
| **Pelit tab, top: "Tällä viikolla" strip** | Next training and next game side by side, each one tap to open (the session's Practice Card / the game) | MVP |
| **Seura tab > Valmennus** | A "Harjoitteet" row next to Lämmittely, Pelikirja, Säännöt | MVP (row), Phase 3 (club drill bank shown here too) |
| **Basic layout (Kevennetty näkymä)** | No tab bar there: add a "Harjoitukset" entry row; the owner decides whether basic users see it (Q2) | MVP |
| **Game** | Optional link "valmistaa ottelua X" on a session; the game's report "Mitä kehitetään" can start the next session (section 6) | Phase 5 |

Five tabs fit a phone only with short Finnish labels; the tab bar is checked on the iPhone SE profile
before merge. If it does not fit, the fallback is to fold Kilpailut into Tilastot (Q1).

---

## 4. Data model on the existing core

### 4.1 Entities (app side)

- **`Drill`**: `id`, `name`, `category` (warm-up / technical / tactical / physical / small-sided
  game / rondo / set piece / goalkeeping / cool-down / other), `durationMinutes`, `description`,
  `coachingPoints: string[]`, `equipment: {type, quantity, color?}[]`, `diagram: DrillDiagram | null`,
  `gameType` (soccer/futsal), `isFavorite`, `source` (`own` / `club:<bankId>`), `createdAt`,
  `updatedAt`.
- **`DrillDiagram`**: the Pelikirja coordinate system and arrow kinds, one frame: `area`
  (full / half / quarter / grid), `players: {id, x, y, side: 'A'|'B'|'N', label?}[]`,
  `objects: {type: 'cone'|'goal_small'|'ball', x, y, color?}[]`, `arrows` (Pelikirja `ConceptArrow`
  subset), `zones` (rect only in MVP). Versioned (`v: 1`) so Phase 2 can add fields.
- **`TrainingSession`**: `id`, `teamId` (required), `seasonId?`, `date`, `startTime`,
  `durationMinutes` (computed, overridable), `location?`, `theme?`, `coachIds: string[]` (personnel),
  `status` (`planned` / `done` / `cancelled`), `blocks: TrainingBlock[]`, `attendance:
  {playerId, status}[]`, `nextNote?`, `linkedGameId?` (reserved, Phase 5), `createdAt`, `updatedAt`.
- **`TrainingBlock`**: `id`, `phase` (warm-up / main / cool-down / break), `type` (`activity` /
  `stations`), activity: `drillId | null`, `title?` (free block), `minutes`, `focus?`, `diagram?`
  (override); stations: `stations: {id, label, drillId | null, title?, coachIds, focus?}[]`,
  `rotationMinutes`, `groupCount` (= stations by default).
- A session stores **copies** of the drill name and diagram it uses (a snapshot at the time it was
  added), so an edited or deleted drill, or a lost club bank, never breaks a past session.

### 4.2 Storage and sync

| Layer | Plan |
|---|---|
| IndexedDB (LocalDataStore) | Two new stores: drills, training sessions. Blocks and attendance live inside the session document (one record = one atomic save). |
| `TrainingStore` interface | `getDrills/saveDrill/deleteDrill`, `getTrainingSessions(range?)/saveTrainingSession/deleteTrainingSession`. Implemented by LocalDataStore, SupabaseDataStore and SyncedDataStore; `DataStore` extends it. |
| SyncedDataStore / SyncQueue | Two new entity types. Conflict rule = the existing **newer-edit-wins with deleted-stays-deleted** for non-game records (migration 059). Sessions are small documents; no version-check RPC needed in MVP. |
| Supabase tables | `drills` and `training_sessions`, both with `user_id` + RLS `auth.uid() = user_id` exactly like today's per-user tables. `blocks`, `attendance`, `diagram`, `equipment`, `coaching_points` as JSONB (no child tables: nothing queries them server-side, and one row keeps sync atomic). Empty string ↔ NULL and `??` defaults per the CLAUDE.md transform rules. |
| Migrations | Additive only (two new tables). Number = the next free one at build time (069 is the Taso trial on staging; the club layer plan claims 070+). |
| Existing server functions | `clear_all_user_data` and the `delete-account` Edge Function must delete the new tables. `clear_all_user_data` is recreated in a separate migration, after diffing prod's `pg_get_functiondef` against the migration base (CLAUDE.md rule). |
| Backup / restore, cloud ↔ local migration | `fullBackup.ts` export + import and the migration service include drills and sessions. |
| Cascades | Deleting a player removes them from sessions' `attendance` (like personnel Rule 7); deleting a team keeps its sessions but shows them as "no team"; deleting a personnel member removes their id from `coachIds` and station `coachIds`. |

### 4.3 Team-shared sessions (after the club layer)

Today every row belongs to one user. The owner's model is that a team's sessions are **team data**
that all the team's coaches see. That needs the club layer's `team_access` (club-layer-plan §4), which
does not exist yet, and the club layer plan explicitly does not share **game** records between
co-coaches (its Q3). So:

- **MVP:** sessions are the coach's own (per-user RLS). Co-coaches get the plan as a shared image or
  PDF (Phase 3) - which is what the blueprint planned for v1 anyway.
- **Phase 6 (team sharing):** `training_sessions` gets a nullable `club_team_id`. RLS becomes "own row,
  **or** the caller has a `team_access` row for this `club_team_id`". Writes by co-coaches go through
  the same newer-edit-wins rule; the session shows "last edited by". Drills stay personal unless put
  in a club drill bank. Additive migration; no change for coaches without a club.

---

## 5. The field: the Practice Card on the phone

- **One screen, no scrolling, no paging** for a normal session (up to ~6 blocks, 4 stations): header
  (team, date, theme, total minutes, coaches), then the blocks; stations side by side with mini
  diagrams, minutes and the coach at each station. Tap a cell for the full drill (diagram, coaching
  points). Large type, high contrast, works in sunlight; portrait (the app is portrait-locked).
- **Offline-first:** the session and the drills it uses are already in IndexedDB (local-first), so
  the card opens with no connection. Club drill bank content used in a session is copied into it
  (section 4.1), so it works offline too.
- **Attendance on the field:** a roster sheet from the card; everyone starts "present", one tap cycles
  present → absent → late → excused. Big tap targets (at least 44 px; the roadmap notes ~36 px today).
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
| **Warm-up plan** (pre-match routine, `TrainingResourcesModal`) | Stays a match-day feature; not merged in MVP. Later a warm-up section can point to drills. Whether the "Harjoitusresurssit" name moves is Q4. | Phase 5 |
| **Match report "Mitä kehitetään" / "Seuraava askel"** | "Suunnittele harjoitus tästä" on a finished game creates a draft session for the team with the report's improve text as the theme. | Phase 5 |
| **Games and the planner** | The Pelit week strip shows the next game and the next training. Sessions the day before a game can be marked "ottelua edeltävä" (lighter). The playtime planner is not changed. | Strip: MVP. Rest: Phase 4 |
| **Taso (club layer)** | Fixtures from `club_fixtures` show in the week view next to sessions. Taso has team-level obstacle dates; they are **not** in the club layer's read allow-list today, so showing them needs an allow-list change and the club's consent (Q7). | After club layer Phase 3 |
| **Club layer** | Team-shared sessions (section 4.3); club drill bank (below); club theming applies to training views automatically. | Phases 3 and 6 |
| **Seasons** | A session may belong to a season (attendance per season in Phase 4). | MVP field, Phase 4 use |
| **Kirjuri voice notes** | A voice note can fill the session's "Mitä seuraavaksi" note (same local-only rules). | Phase 5 |

**Club drill bank and club-owned material.** A club can publish a drill bank to its coaches, using the
**Pelikirja pattern**: content in the database, never in the public JS bundle; access per account
(`drill_bank_access`, later from `team_access`); read-only for coaches; offline cache. Rules:
- **Club material only with the club's written permission.** Pallo-Pantterit's terms say their
  coaching materials are the club's property (owner, 2026-12-03); the same goes for PEPO's material
  (Pelikirja launch checklist step 6). Nothing from a club is loaded, converted or shown to anyone
  before that permission is on file.
- A coach can use a club drill in a session (copied into the session) but cannot copy it into their
  own library unless the club allows it (`allow_copy`, default off). When the coach loses access, the
  bank disappears from their library; past sessions keep their copies unless the club's agreement
  requires deletion (same question as the club layer's Q1).

---

## 7. i18n and privacy

- **i18n:** all strings in `public/locales/{fi,en}/common.json` under `training.*`; Finnish first,
  English complete before merge; drill category names translated, user text not.
- **Attendance is personal data** about children. It is stored under the coach's account (controller
  = coach or club, as the privacy policy says), synced to the EU Supabase project, included in
  backups, exports and account deletion. No health reason, no free text per child, no
  statistics shown to anyone but the coach (and, after Phase 6, the team's coaches). The privacy
  policy and the families' notice get one sentence each about attendance before launch.
- Excel export of attendance (one row per player, one column per session) only in Phase 4, behind
  the same export path as today's exports.

---

## 8. MVP (Phase 1) and acceptance criteria

**Scope:** own drill library with a simple diagram; sessions with time blocks and stations; the
Practice Card; attendance; the Harjoitukset tab and the week strip on Pelit. Per-coach data,
cloud-synced, offline-first. Behind an account flag (`training`, like `pelitapa`) until the owner
opens it to everyone.

| # | Acceptance criterion |
|---|---|
| A1 | A coach creates a drill (name, category, minutes, description, coaching points, equipment) and draws a diagram with players A/B, cones, small goals, ball and pass/run/dribble arrows by **select-and-place only**; a 6-player, 4-cone, 2-arrow diagram takes under 60 seconds for the owner on a phone. |
| A2 | A coach creates a session for a team and date from library drills and free blocks; adds, reorders (up/down buttons) and removes blocks; total minutes update. Adding a drill block takes at most 3 taps (recent + favourites first). |
| A3 | A stations block with 2-4 stations, a coach per station and rotation minutes shows the rotation order of groups and computes its duration (stations × rotation minutes). |
| A4 | The Practice Card shows a session of 6 blocks incl. a 3-station block on an iPhone SE-size screen without scrolling; tap opens the drill; works in airplane mode. |
| A5 | Attendance: the team's players listed, default present, one tap cycles the four statuses; saved offline and synced. |
| A6 | The Pelit tab shows the next training and the next game; the Harjoitukset tab lists this week's and upcoming sessions for the selected team. |
| A7 | Sync: a session edited offline on the phone appears on a second device after reconnect; a session deleted on one device stays deleted. |
| A8 | Backup/restore, cloud ↔ local migration, "delete all cloud data" and account deletion cover drills and sessions (tests + staging smoke script extended). Deleting a player or personnel member cascades as in section 4.2. |
| A9 | Migration applied to staging from scratch; RLS proves user A cannot read user B's drills or sessions by direct PostgREST query. |
| A10 | fi + en complete; no console errors; tests for transforms, cascades, card layout and the diagram editor; full test suite green. |

**Not in MVP:** sharing image/PDF, templates, month calendar, attendance statistics, club drill bank,
team sharing, Pelikirja/report links, text labels and multi-point arrows in diagrams.

---

## 9. Phases and effort

Effort = the owner working with Claude, in focused working days, including tests and review.
Rough; the diagram editor is the least certain.

| Phase | Content | Effort | Depends on |
|---|---|---|---|
| **1 - MVP** | Section 8 | **20-30 days** (data layer + sync + migration 5; drill library + diagram editor 7-10; session editor + stations 5-7; Practice Card + attendance + tab/strip 4-5; i18n, privacy text, staging 2-3) | Nothing |
| **2 - Diagram editor depth** | Text labels, multi-point arrows, zones (ellipse), goal rotation, area sizes incl. futsal, undo; age tags, variations, progressions on drills | 8-12 | Phase 1 in use |
| **3 - Sharing + club drill bank** | Practice Card as image and PDF via the share sheet; club drill bank (tables, access, read path, offline cache, `allow_copy`) | 8-12 | Club's written permission for any club content; club layer Phase 1 for access by team |
| **4 - Season planning** | Templates, copy last week, month view, attendance statistics per player and season, Excel export, "ottelua edeltävä" marking | 10-15 | Phase 1 |
| **5 - Links** | Report "Mitä kehitetään" → draft session; Pelikirja concept ↔ drill links; warm-up sections → drills; Kirjuri note; `linkedGameId` | 5-8 | Pelikirja live for the coach; Phase 1 |
| **6 - Team-shared sessions** | `club_team_id` on sessions, RLS via `team_access`, "last edited by", fixtures and (if allowed) obstacle dates in the week view | 6-10 | Club layer Phases 1-3 |

---

## 10. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| The diagram editor eats the schedule | MVP slips | Reuse the Pelikirja pitch; MVP tools fixed by A1; everything else to Phase 2 |
| A fifth tab crowds the tab bar | Unreadable labels on small phones | Check on iPhone SE before merge; fallback in Q1 |
| Scope creep into club admin (Jopox/myClub territory: attendance reports to the club, invitations to families) | Product loses its focus | Attendance stays the coach's working record; club reporting is a separate decision |
| Children's data grows (attendance) | Privacy exposure | Four statuses, no health, no free text per child; covered by backup/deletion; privacy text updated |
| Club material used without permission | Legal and trust damage | Permission on file before any content is loaded (section 6) |
| Team sharing wanted before the club layer exists | Pressure to invent a second sharing model | MVP shares by image/PDF; one sharing model only (`team_access`) |
| Solo maintainer, more surface | Slower bug fixing | Own folder `src/training/`, own store interface, behind a flag until stable |

---

## 11. Open questions for the owner

| # | Question | Proposal |
|---|---|---|
| Q1 | Fifth Home tab "Harjoitukset", or fold Kilpailut into Tilastot to keep four? | Fifth tab; fold only if the SE check fails |
| Q2 | Does the basic layout (Kevennetty näkymä) get training? | Yes, one entry row |
| Q3 | Launch behind an account flag first (like Pelikirja), or straight to everyone? | Flag first; open to all after a month of own use |
| Q4 | Warm-up plan: keep as the match-day routine, or move it under Harjoitukset? | Keep where it is; link sections to drills in Phase 5 |
| Q5 | Do we ship our own starter drills (like the "8v8 perusteet" Pelikirja collection), or only the coach's own + club banks? | A small own starter set (10-15 drills) in Phase 3, written by us, linked to our 5v5/8v8 Pelikirja concepts |
| Q6 | Is attendance wanted at all in MVP, given it is children's personal data? | Yes, four statuses only (section 7) |
| Q7 | Taso obstacle dates in the training calendar: add them to the club layer's read allow-list? | Later, only with the club's consent and a DPA mention |
| Q8 | Team-shared sessions: wait for the club layer (Phase 6), or is image/PDF sharing enough for pilots? | Wait; image/PDF meanwhile |
| Q9 | Pallo-Pantterit: do we ask for permission to use their coaching material in a club drill bank, and in what form (written email enough, or part of the DPA)? | Ask in the pilot talks; written email for the pilot, the DPA later |
| Q10 | Does training count toward a future club licence (club drill bank as a paid club feature)? | Yes: the club bank and team sharing are club features; the coach's own planner stays free |
