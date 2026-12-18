# Club layer plan (route A: clubs, club users, coaches, Taso read sync)

**Status (2026-12-04):** owner decisions of 2026-12-04 recorded (data ownership, section 2.1;
open questions closed in section 11). **Phase 1 starts now** with fictional/mock data on staging; it
does not wait for Jopox. Nothing is built yet except Phase 0 (the structure probe) and the
single-coach read trial it replaces (PR #1134, staging only, not merged). **Live use of Taso data is
blocked** until a data processing agreement (DPA) is signed with each club (section 9).
**Palloliitto answered the processor question on 2026-12-08: informally yes** (section 9, item 1);
a short written confirmation is still being sought before the first club goes live.

**Phase 1 progress (staging only, behind the `club_layer` flag):** part 1, the foundation (070:
clubs, club users, club teams, team access; PR #1145). Part 2, the club user's **Seuran hallinta**
view, read-only (club name, Taso connection placeholder, teams with their coaches by name and
email, empty pending area; 072 `get_club_coaches()` for the coaches' names and emails; the Seura
tab also in the simplified view for club users; fictional test club
`scripts/seed-club-layer-staging.sh`). Part 3 (074): the club user invites a coach to a team
by email (+ name), sees and cancels open invitations, approves / rejects coaches' requests under
"Odottavat" and removes a coach; the invited coach sees the invitation on Home after signing in
with that (verified) email and accepts / declines; a coach finds an active club by name (3.3) and
asks to join one of its teams in use. All writes are definer RPCs; a paused club refuses them.
Not yet: the emailed link and notification emails (need a Resend key as a function secret), Home
notices (`club_notices`), enabling teams, a coach leaving a team, and the Seurani
card.
Part 4 (075, Edge Function `club-sync`, **mock data only**: staging runs it with `TASO_MOCK=1`, real
Taso is never called): the club user saves the club's Taso key in Seuran hallinta (checked against
Taso's `getClub` club id, stored in Vault per club, never returned), sees who saved it and the last
sync, and presses "Hae nyt" (one run per club per 10 minutes). The daily run (6.1) is scheduled on
staging only; the app still tells the club user it is coming, because production has no schedule yet. One run per club reads only the section 6.2 allow-list for the teams in use
and upserts `club_fixtures`, `club_team_players` (first + last name, shirt number) and
`club_team_obstacles`. The invite sheet suggests Taso's officials of the team by name and role (read
on demand, never stored). Coaches see "Seuran ottelut" on the Pelit tab (7.3: 14 days back, 60
ahead, tournament games grouped with "Luo kaikki pelit"); opening a fixture finds or creates the
game, prefilled and linked by `games.taso_match_id`, in the coach's MatchOps team for the club team
(`teams.club_team_id`, created on first use). Not yet (part 5): matching the Taso roster to the
team's players (7.8) and adding the players to the game, deterministic shared game ids for
co-coaches (4.1), the planner prefill from a tournament (7.5 beyond creating the games), the audit
log and Home notices on a rejected key, "Poista Taso-tiedot", the daily schedule, and an offline
copy of the fixture list.
Part 5 (077): **"Liitä oma joukkue seuran joukkueeseen"** (2.2 / 7.8) in the Seura tab for coaches
of a club team: pick the own team, choose "vain tästä eteenpäin" (the team, its roster and its
upcoming games and practices move) or "myös historia" (also every old game with its child rows,
the team's playing-time plans and day reports, practices and stat adjustments), confirm the player
matches (name + shirt number; same name with another number is suggested, never preselected; ties
are left to the coach) and the game links (same date + opponent; the game keeps its lineups,
events and report), then a summary from the server's dry run with "Seura näkee siirretyt tiedot.
Siirtoa ei voi perua." The move is one definer RPC (`club_link_own_team`): one transaction,
idempotent, only ever sets a NULL owner, logged as `team_linked` (counts only). Owner column
`club_team_id` on the team-owned tables plus `players.taso_player_id`; new records of a linked team
get the owner by trigger, and no client can set, change or clear it. Deleting the account copies
the coach's team-owned rows into `club_team_kept_rows` ("made by a former coach", no creator id)
before the cascade; `clear_all_user_data` skips them.
**A second coach (owner decision 2026-12-05, in 077):** another coach of the same club team may link
their own team too; their data merges into the same club team without duplicates. Rule: a player
is the same person as one already in the club team when they share the Taso player, or else when
name and shirt number are both equal (a missing number never matches; exactly one person must
match, otherwise the player is new). Both rows stay (each coach's games point at their own row) and
share `players.club_player_ref`, so the club team counts one player. A game that is the same match
as one already in the club team (same Taso match, or same date + opponent) is a **conflict: the club
team keeps its existing game, the second coach's version does not move and stays only theirs**
(nothing is overwritten or deleted; the summary lists it). The summary shows which players join an
existing one and which are new. One coach still cannot link two own teams to one club team
(`other_team_linked`, e.g. after "open a fixture" created that team first).
**Deferred:** the planner prefill from a tournament's fixtures (7.5) beyond the existing "Luo kaikki
pelit"; a view of the kept rows.
**Next part (team-owned shared data, 4.1 / 4.3): read access to moved team data.** RLS SELECT
policies on the team-owned tables (players, team_players, games and their child rows, playtime
plans / links / subs, training_sessions, player_adjustments, and `teams` with `club_team_id`) for
rows whose `club_team_id` the reader can see: co-coaches through `club_team_has_access` and the
club user through `club_team_is_admin`; the club team's views count players by `club_player_ref`.
Reads first; co-coach writes, a removed coach losing their own team-owned rows, the per-team sync
scope and deterministic shared game ids follow after it. Until then each coach sees only their
own rows.

**Sources this plan builds on (read them for detail; they are not repeated here):**
- [`taso-torneopal-api.md`](../10-analysis/taso-torneopal-api.md): §2 the REST API, §9 access
  control in Taso, §11 Palloliitto's answer (no writing, now or expected), §12 the data map, §13 the
  club key's terms, §14 the real response structure and what the club sync stores (moved
  there from the read trial branch in part 4).
- [`UNIFIED-ROADMAP.md`](./UNIFIED-ROADMAP.md), "After the PePo demo" items 3, 5, 6 and "Owner's
  position and direction".
- [`supabase-schema.md`](../02-technical/database/supabase-schema.md): today's per-user tables and
  RLS pattern; §20 (playbooks) is the precedent for read-only shared content.
- Branch `feat/taso-read-trial` (migration 069, `supabase/functions/taso-sync`, `TASO_ALLOWED_FIELDS`,
  mock mode) and branch `club/pallopantterit-preview` (club theming, never merged).

**Where this plan and an older document disagree, this plan wins** for the club layer. The
2026-12-01 roadmap note "do not build the club layer before the answers" (and the "wait for the
Jopox talks" gate) is replaced by the phases below: Phase 1 starts now and builds with mock data
only; nothing touches real club data before Phase 3.

---

## 1. Goals and non-goals

**Goals**
1. A club joins MatchOps team by team. One verified **club user** per club manages the club in the
   app: teams, the Taso key, which coach coaches which team.
2. A coach sees **only** the teams they are assigned to, enforced by the database (RLS), not only by
   the UI. A coach with two teams sees both.
3. The coach types nothing that Taso already knows: roster (names, shirt numbers), the season's
   fixtures, tournament programmes, venue with map pin, game format.
4. One server sync per club (daily + on demand), reading only an explicit allow-list of fields.
5. The club's look in the app: crest and colours, named "MatchOps · <club>".
6. After the referee confirms the result in Taso, the app shows the official result and flags a
   difference with the coach's own record.
7. A product clubs pay for (club licence); MatchOps' core keeps working without Taso.
8. Data coaches create for a club team belongs to the **team** (the club): shared by all coaches of
   the team, visible to the club user, and it stays with the team when a coach leaves (section 2.1).

**Non-goals**
- **Writing to Taso** of any kind. Impossible (Palloliitto, 2026-12-02). The match sheet stays a
  manual copy from the Pöytäkirja view; this plan only makes that step faster.
- Reading anything outside the allow-list (section 6.2): no lineups, events, scorers, player
  statistics, contact details (no officials' emails or phones), birth years, other clubs' players.
  Officials' names and roles are read only as an invite suggestion (section 3.2), never stored.
- Other clubs' data (the media-style agreement, §11) and PalloID sign-in (route B, closed).
- Club-wide summary reports and dashboards, a parents' view, payments. Later apps on the same data
  core (roadmap, "A family of apps"), not this plan. (The club user can still open every team's
  data in full, section 2.1; what is later is aggregated reporting.) Training attendance belongs to
  the training planner plan.
- Private coach notes inside a club team. Everything in a club team is visible to the club; truly
  personal notes stay outside the app (section 2.1).
- Matching coaches to Taso officials by email (later, maybe).
- Changing local mode. The club layer is cloud-only, like everything else that needs a server.

---

## 2. Roles and visibility

| Role | Who | Can do | Can see | Cannot |
|---|---|---|---|---|
| **Palloliitto / Taso** | Source system (Torneopal runs it) | Issue and revoke the club's REST key; stop or limit API use at any time (§13) | Which requests the club key makes (they may monitor usage). Receives nothing from MatchOps. | Be written to by MatchOps (no write API exists) |
| **Club user** (seurakäyttäjä) | One verified person per club (e.g. Pallopantterit: Joni), created only by invitation from the MatchOps operator after the club confirms (board or Taso main user) | Enter / replace / remove the Taso key; choose which club teams are in MatchOps; invite coaches to teams; approve / reject coaches' requests; remove access; trigger a sync; set club theme | **Everything of every team of the club** (section 2.1): fixtures, rosters, games, lineups, events, plans, match reports, notes, training sessions; plus the coaches per team, pending invitations and requests, connection and sync status, the club's audit log. **Not** the key after it is saved. | Read the key back; see other clubs; see a coach's personal data outside club teams |
| **Coach** | Any MatchOps cloud account, given access to one or more club teams | Use the fixtures and roster of their teams; create and edit the team's games, plans, lineups, events, match reports and notes (shared with the team's other coaches); request access to a team; leave a team | **All data of their own assigned teams only** (Taso data and everything the team's coaches created), the names of their teams' co-coaches; their personal data outside club teams as today | See other teams of the club, the key, the club's member list beyond their own teams' coaches |
| **MatchOps operator** | The owner (later the company), acting as the clubs' **processor** | Create clubs and club users (after verification); support; incident response; run migrations | **Technically everything in the database**: the service role bypasses RLS, and Vault secrets can be decrypted by the service role. This is a fact of operating the system, not a permission granted by the plan. | Use club data for anything except running the service and support the club asked for. Bound by the DPA: access logged where possible, no reading of the key or player data without a support or incident reason. |

The honest line for the DPA and the club: RLS separates clubs and coaches from each other; it does
not separate the operator from the data. The operator's limits are contractual (DPA), organisational
(service-role key only on the owner's machine and in Supabase secrets) and technical where possible
(key in Vault, never logged, never returned to any client).

A person can hold two roles (the club user is often also a coach): two rows, same account.

### 2.1 Data ownership (decided 2026-12-04)
- **Data a coach creates for a club team belongs to the team, i.e. to the club**: games, lineups,
  events, plans (incl. tournament-day plans and training sessions), match reports and notes, and the
  team's roster in MatchOps. It is not the coach's personal data.
- **Co-coaches of a team share all of it**: every coach with access to the team sees and edits the
  same records.
- **The club user can see everything of every team of the club**, in full, not only summaries.
- **No private coach notes inside a club team.** Everything in a club team is visible to the club.
  Truly personal notes stay outside the app.
- **A removed or leaving coach loses access** to the team's data at once; the data stays with the
  team (and its other coaches and the club user). Nothing is copied to the leaving coach.
- A coach's data **outside club teams** (own teams that are not club teams, settings) stays personal
  and per-user exactly as today; the club cannot see it.
- **Privacy text consequence:** coaches must be told clearly, **in the app** (on the invitation
  accept screen and in the Seura tab, section 7.2) and **in the club's DPA** (section 8.2), that the
  club can see all data of the team, and that nothing they write in a club team is private.

### 2.2 Existing users and moving own history (decided 2026-12-04)
**Users who never join a club: nothing changes.**
- Personal accounts keep working exactly as now. Own teams, players, games and plans stay in the
  coach's own account, private.
- Schema changes are **additive only**: new tables, and nullable fields such as a team's club link
  (`club_team_id`). For personal users these stay empty. No existing data is moved or rewritten.
- Club features stay hidden until the user is invited to a club team or asks to join one.
- The training tab is a separate feature and works on personal accounts too.

**A coach with lots of own data joins a club: nothing moves automatically.** Joining only gives
access to the club team. The app then offers **Liitä oma joukkue seuran joukkueeseen** (section 7.8):
1. **Which team:** the coach picks which own team matches which club team. Teams not linked stay
   private.
2. **What moves:** the coach chooses **only from now on**, or **also history** (old games, plans,
   match reports). The app warns clearly: **"Seura näkee siirretyt tiedot"**. Moved data belongs to
   the club (section 2.1).
3. **Players:** own players are matched to Taso players by name and shirt number. The app suggests,
   the coach confirms. No duplicate players.
4. **Games:** an own game with the same date and opponent as a Taso fixture is linked to that
   fixture (`taso_match_id`) instead of creating a duplicate. The coach's own lineups, events and
   match report are kept.
5. **Statistics** stay correct; they now sit under the club team.
6. **Several teams over the years:** the coach links each team separately, or keeps it private.

**Moving is explicit, never automatic, and one-way.** Moving history transfers ownership to the club;
it cannot be undone by the coach (a coach who later leaves keeps nothing of it, section 3.6). The
warning says so. Before the coach confirms, the app shows a summary of what moves (teams, number of
players, games, plans, reports, and which games get linked to Taso fixtures).

**Migration and sync:** a move is one server RPC that re-owns the selected rows to the team scope
(sets `club_team_id` on the team, its players, games and children, plans and reports) in **one
transaction**: all or nothing. It is idempotent: running it again (retry after a dropped connection)
changes nothing more. The coach's and co-coaches' local copies pick up the change on the next sync.
A "from now on" link moves no old rows; only new records get the club team.

---

## 3. User flows

All club-management screens live in the **Seura** tab → **Seuran hallinta**, shown only to club
users, and work in a desktop browser (app.match-ops.com) as well as on the phone.

### 3.1 Club onboarding
1. Club and MatchOps agree (pilot or licence) and sign the DPA (section 9). Blocked until Phase 3.
2. The club names its club user; the operator verifies with the club (an email from the board
   or the Taso main user, kept on file).
3. The operator creates the club (name, Taso `club_id` once known) and sends the club user an
   invitation email (Resend). The club user signs in or creates a cloud account with that email and
   accepts. Audit log: `club_created`, `club_user_added`.
4. The club user opens Seuran hallinta → **Taso-yhteys** → pastes the key. The server validates it
   with `getClub` **before** storing: the response's `club_id` must equal the club's `taso_club_id`
   (a key of another club is refused). Stored in Vault; the field clears; from now on the screen
   shows only "Avain tallennettu <date>, <who>". Audit log: `key_set`.
5. The first sync lists the club's Taso teams. The club user switches on the teams that use
   MatchOps (team by team). Only switched-on teams are ever synced beyond the team list.
6. The club user sets or confirms the theme (crest and colour come from Taso's kit colour and
   crest as a suggestion).

### 3.2 Coach invite (club user → coach)
1. Club user picks a team → **Kutsu valmentaja** → enters an email. Taso's officials list for the team
   (**names and roles only**, no emails or phones) is shown **only as a suggestion of who to
   invite**; the club user always confirms and types or confirms the email. The names are read for
   this screen only and not stored beyond the suggestion (decided 2026-12-04, Q8). Available once
   Taso is connected; with mock data in Phase 1.
2. Server stores an invitation (single-use token, stored hashed, expires in 14 days) and emails a
   link.
3. Coach opens the link, signs in or signs up **with the invited email** (verified email must match),
   accepts. Access row created; Home shows the team's fixtures after the next fetch. Club user gets a
   Home notice "X hyväksyi kutsun".
4. Expired or revoked links show a plain "Kutsu ei ole enää voimassa" with no detail.

**Email timing (decided 2026-12-04):** real invitation and request emails come **later, before the
Pallo-Pantterit pilot** (Phase 3). Until then (built in part 3, migration 074) the invitation is
delivered **in the app only**: the coach sees it on Home after signing in or signing up with the
invited (verified) email, and the invite sheet tells the club user "Sähköpostia ei vielä lähetetä:
kerro kutsusta valmentajalle". The emailed link (steps 2-4) and the request / decision emails are
added then; the TODOs in 074 mark where.

**Pre-pilot checklist (emails):**
- [ ] Owner creates a Resend API key.
- [ ] Owner sets the `RESEND_API_KEY` Edge Function secret on **staging** first, then on **production**.
- [ ] Verify the sender domain `auth.match-ops.com` in Resend (SPF/DKIM) before the first email to a real coach.

### 3.3 Coach request (coach → club user)
1. Coach: Seura tab → **Liity seuran joukkueeseen** → chooses the club (only clubs active in
   MatchOps, searched by name) → chooses a team (names only) → sends.
2. Club user gets an email + Home notice; approves or rejects in Seuran hallinta.
3. Coach gets a Home notice with the outcome. Rejection reason is not required. A coach can have one
   pending request per team; a rejected coach can ask again after 7 days (spam guard).

### 3.4 Removal (club user removes a coach from a team)
- The access row is deleted at once: RLS stops every read and write of that team's data (Taso data
  and the team-owned games, plans, notes, ...) on the next request. The coach's app, on its next
  fetch, gets "no access" for that team and deletes all its cached data of that team from the
  device, including queued unsynced writes for it (after the next successful push where possible;
  the warning text tells the coach to stay online until the sync completes).
- The games, players, plans and notes created for the team **stay with the team** (section 2.1);
  the removed coach keeps nothing of them (decided 2026-12-04, Q1).
- Coach gets a Home notice "Pääsy joukkueeseen X päättyi". Audit log: `access_removed`.

### 3.5 Key change and revoke
- **Replace:** club user pastes a new key; same validation as 3.1 step 4; Vault secret updated in
  place; audit `key_replaced`. Needed when the club regenerates the key in Taso.
- **Remove in MatchOps:** deletes the Vault secret; all syncing stops; audit `key_removed`. The
  already-synced data stays read-only and marked "Yhteys poistettu" until the club user also chooses
  **Poista Taso-tiedot** (deletes all club fixtures and rosters) or the retention period ends.
- **Revoked in Taso:** the next sync gets a rejection → the connection is marked `key_rejected`,
  scheduled syncs stop for that club, the club user gets an email + Home notice. Coaches see
  "Taso-tiedot eivät päivity" on the fixture list; they keep working with what they have.

### 3.6 Coach leaves
- Coach: Seura tab → team → **Poistu joukkueesta** → confirm. Same effect as 3.4. The club user gets a
  notice.
- Account deletion (existing delete-account function) cascades all the coach's access rows,
  requests and invitations addressed to them; nothing of the club is deleted, including the
  team-owned data the coach created (the creator reference is cleared, section 4.4).
  **Decided 2026-12-04:** data the coach created for a club team stays with the team and is
  shown as made by a former coach ("entinen valmentaja"); the coach's personal data (own
  teams that are not club teams, settings) is deleted as today.

### 3.7 Club leaves
- Key deleted from Vault immediately; scheduled sync off; all coaches' access to the club's data
  ends immediately; club tables and the team-owned data deleted within 30 days (section 8.4), after
  an export to the club on request. Coaches' accounts stay as ordinary individual accounts with
  their personal data; the club theme is removed from their app.

### 3.8 Club suspended (decided 2026-12-04)
- Operator sets `clubs.status = 'suspended'`. The club stays
  visible to its **club user(s) read-only**: they see the club, its teams and access rows with a
  "club paused" notice, and no club-user action is offered (every club-user
  write RPC requires `pilot`/`active`). Its **coaches keep read-only access** to their club
  teams' data (games, plans, players): nothing can be added or changed in a club team until the
  club is active again; their personal teams work normally (Q12). 070 implements this with read
  helpers that allow `suspended` and a write check `club_team_can_write` (`pilot`/`active` only).
- Setting the status back to `active` restores everything; nothing is deleted while suspended.

---

## 4. Data model

### 4.1 Principle
- **Three kinds of data.** (1) **Taso data** (fixtures, Taso roster): server-written club tables,
  read-only to coaches. (2) **Team-owned data** (section 2.1): everything coaches create for a club
  team - games, lineups, events, plans, match reports, notes, the team's MatchOps roster - owned by
  the club team, read and written by all its coaches, read by the club user. (3) **Personal data**:
  a coach's data outside club teams, per-user exactly as today.
- A game is created **from** a fixture and links to it by Taso `match_id`; it is not the fixture.
- **Read path for Taso data = the playbook pattern** (schema §20): server-written tables, SELECT-only
  RLS through an access table, fetched by the app and cached in IndexedDB for offline use. No
  SyncQueue writes, because coaches never write Taso data.
- **Team-owned data uses the existing tables** (`teams`, `players`, `games` and children, plans,
  notes) with a nullable owner column `club_team_id`: NULL = personal row (today's per-user RLS
  unchanged); set = the row belongs to that club team, and RLS grants access through `team_access`
  (coaches: read + write) and `club_members` (club user: read) instead of `user_id`. `user_id`
  keeps recording the creator. SyncedDataStore keeps working local-first; what changes is that
  several coaches write the same records, so games keep the version check (migration 030) and
  other records keep newer-edit-wins (059), now across coaches. Phase 1 designs this in detail
  (which tables, the sync scope per team, conflict copy for co-coaches) and proves it with RLS
  tests.
- **All migrations are additive** (new tables, nullable columns). Numbering: 069 is the read trial;
  the club layer starts at **070**. `taso_connections` (069, per-user key) is superseded by
  `club_taso_keys`; it stays on staging for the trial and is dropped on staging when Phase 1 is
  accepted; it never goes to production. `games.taso_match_id` (069) is kept: the club migration
  adds it with `IF NOT EXISTS`, so production gets it without 069.

### 4.2 Tables

| Table | Key columns | Purpose | Who writes |
|---|---|---|---|
| `clubs` | `id uuid`, `name`, `taso_club_id text NULL`, `status` (`pilot`/`active`/`suspended`/`left`), `theme jsonb` (display name, crest path, primary + accent colour), `dpa_signed_at`, `dpa_version`, `created_at` | One row per club | Operator (service role); club user may update `theme` via RPC |
| `club_members` | `club_id`, `user_id`, `role` (`club_admin`), `verified_by`, `verified_note`, `created_at`; PK (club_id, user_id, role) | Club users. Coaches are **not** listed here; a coach's link to the club is through `team_access`. | Operator |
| `club_teams` | `id uuid`, `club_id`, `taso_team_id text`, `name`, `category_name`, `kit_color`, `crest_path`, `enabled bool`, `last_synced_at`; UNIQUE (club_id, taso_team_id) | Taso team ↔ MatchOps club team mapping | Sync job (Taso fields); club user via RPC (`enabled`) |
| `team_access` | `club_team_id`, `user_id`, `source` (`invite`/`request`/`operator`), `granted_by`, `granted_at`; PK (club_team_id, user_id) | **The** permission: which coach sees which team | RPCs only (accept invite, approve request, remove, leave) |
| `club_invitations` | `id`, `club_id`, `club_team_id NULL` (NULL = club-user invite), `email` (lower-case), `token_hash`, `expires_at`, `status` (`pending`/`accepted`/`revoked`/`expired`), `created_by`, `accepted_by`, `accepted_at` | Invitations (club user and coach) | RPC / Edge Function |
| `team_access_requests` | `id`, `club_team_id`, `user_id`, `status` (`pending`/`approved`/`rejected`/`withdrawn`), `decided_by`, `decided_at`, `created_at`; one pending per (team, user) | Coaches' "Liity seuran joukkueeseen" | Coach creates / withdraws; club user decides (RPCs) |
| `club_fixtures` | `club_team_id`, `taso_match_id`; PK of both. `date`, `time`, `status`, `is_home`, `opponent_name`, `venue_name`, `venue_lat`, `venue_lon`, `venue_city`, `competition_type` (`league`/`tournament`), `taso_competition_id`, `competition_name`, `category_name`, `group_name`, `period_count`, `period_min`, `fs_own`, `fs_opp`, `hts_own`, `hts_opp`, `content_hash`, `updated_at`, `removed_at` | The light fixture list (section 7.3) | Sync job only |
| `club_team_players` | `club_team_id`, `taso_player_id`; PK of both. `first_name`, `last_name`, `shirt_number`, `content_hash`, `updated_at`, `removed_at` | The team's Taso roster | Sync job only |
| `club_taso_keys` | `club_id` PK, `secret_id` (Vault), `set_by`, `set_at`, `state` (`ok`/`key_rejected`/`unavailable`), `last_ok_at` | Where the key is (never the key itself) | Service role only; no client privileges at all (like 069's table) |
| `club_sync_runs` | `id`, `club_id`, `trigger` (`schedule`/`club_user`/`coach`), `started_at`, `finished_at`, `outcome`, counts (teams, fixtures changed, players changed, Taso calls), `error_kind` | Sync status and history | Sync job |
| `club_notices` | `id`, `user_id`, `club_id`, `kind`, `params jsonb`, `created_at`, `read_at` | Home notices (7.1) | Server; the user marks their own read |
| `club_audit_log` | `id`, `club_id`, `actor_user_id NULL` (NULL = system), `action`, `target` (e.g. team id, invited email masked), `created_at` | Who did what: key set / replaced / removed / rejected, club user added, invites, approvals, removals, leaves, team enabled/disabled, data deleted | Server (RPCs, sync job); append-only, no UPDATE/DELETE privilege for anyone but the service role |

**Coach-owned columns (additive, nullable):**
- `games.taso_match_id` (exists from 069 design): the fixture a game was created from.
- `teams.club_team_id uuid NULL`: the MatchOps team of a club team (created once, by the first
  coach who opens that club team; then shared by all its coaches). Season/tournament binding stays
  as today.
- `club_team_id uuid NULL` on the other team-owned tables (`games`, `players`, plans, notes and the
  game child tables as needed): the owner column of section 4.1. Set from the team when a record is
  created inside a club team.
- `players.taso_player_id text NULL`: the coach's roster player linked to a Taso player, so later
  roster changes match by id instead of name + number (the trial's import matches by name).

### 4.3 RLS in words (all new tables: RLS on; anon gets nothing)
- **`club_fixtures`, `club_team_players`:** SELECT only, when a `team_access` row exists for
  (this `club_team_id`, the caller). No client INSERT/UPDATE/DELETE.
- **`club_teams`:** SELECT when the caller has `team_access` to that team, or is a `club_admin` of
  its club. Updates only through a club-admin RPC (`enabled` flag).
- **`clubs`:** SELECT when the caller is a club admin of it or has access to any of its teams.
  Club search for requests goes through an RPC that returns only `id` + `name` of `active`/`pilot`
  clubs, and team names of enabled teams.
- **`team_access`:** a coach SELECTs their own rows; a club admin SELECTs all rows of their club's
  teams. All writes through SECURITY DEFINER RPCs that check the caller's role.
- **`club_invitations`, `team_access_requests`:** club admin SELECTs their club's rows; a coach
  SELECTs their own requests. Writes through RPCs. Tokens are never selectable.
- **`club_members`:** a club admin SELECTs their own club's admins; nobody writes except the
  operator.
- **`club_taso_keys`:** no client privileges (REVOKE ALL), like 069. Status is exposed through an
  RPC returning `state`, `set_at`, `set_by` name only.
- **`club_notices`:** a user SELECTs and marks read their own rows only.
- **Team-owned rows in existing tables** (`club_team_id` set): SELECT / INSERT / UPDATE / DELETE
  when the caller has `team_access` to that team; SELECT when the caller is a `club_admin` of its
  club. Rows with `club_team_id` NULL keep today's `user_id = auth.uid()` policies unchanged.
- **`club_sync_runs`, `club_audit_log`:** club admin SELECT for their club; no client writes.
- **RLS tests are part of the acceptance:** a SQL test suite (and the staging smoke script) signs in
  as coach A (team 1), coach B (team 2), coach C (both), club user, outsider, and proves each sees
  exactly what the table above says - including that coach A gets zero rows of team 2 by direct
  PostgREST query, not only through the app.

### 4.4 Lifetime rules
- Coach account deleted → `team_access`, requests, accepted-invitation references cascade; club data
  and the team-owned data the coach created stay (creator reference set NULL or to a placeholder,
  never cascaded). **Decided 2026-12-04:** the team keeps it, shown as made by a former coach;
  personal data is deleted. **Done in 077 (staging):** a `BEFORE DELETE` trigger on `auth.users`
  copies every row of the account with `club_team_id` set into `club_team_kept_rows` (the row as
  JSON without `user_id`; readable by the team's coaches and the club user; deleted with the club
  team) before the `ON DELETE CASCADE` removes the originals, and `clear_all_user_data` skips rows
  with `club_team_id` set. The rows keep their `(user_id, id)` keys until the team-owned
  shared-data part, which may re-home kept rows into the team's live data.
- `clear_all_user_data` (coach's "delete all cloud data") does **not** touch `team_access` (access is
  given by the club, like `account_features` and `playbook_access`) and does **not** delete
  team-owned rows: it deletes the coach's personal data only.
- Club team disabled by the club user → its fixtures and players are deleted after 30 days unless
  re-enabled; access rows stay (so re-enabling restores coaches).

---

## 5. Relation to the read trial (PR #1134)

| Trial (now) | Club layer (this plan) |
|---|---|
| One key per **coach account** (`taso_connections`) | One key per **club** (`club_taso_keys`) |
| Coach picks a Taso team | Club user enables teams and assigns coaches |
| Coach's request triggers live Taso calls | Server job per club writes club tables; the app reads the tables, never Taso |
| Import creates full games for all upcoming fixtures | Fixtures stay a light list; a game is created when the coach opens or plans one |
| Flag `taso_trial` (`account_features`) | Membership rows; a flag `club_layer` only while staging-only |

Kept from the trial: `TASO_ALLOWED_FIELDS` and the normalisers (with the property-access test),
mock mode (`TASO_MOCK=1`), the response cache, the error vocabulary (`taso_rejected_key`,
`taso_unavailable`), the import rules in `src/taso/importPlan.ts` (never delete or rename a player;
update a game only while it is untouched), the Vault functions' shape.

**Done in part 4 (2026-12-04): ported, not merged.** The trial's normalisers, allow-list and mock
were copied (and extended: the key's club id, obstacles, officials' names and roles) into
`supabase/functions/club-sync`. PR #1134 is neither merged nor depended on and can be closed; its
migration 069 (`taso_connections`, `games.taso_match_id`) stays staging-only. Migration 075 adds
`games.taso_match_id` itself (`IF NOT EXISTS`), so production never needs 069.

**#1134 is closed (owner, 2026-12-04): folded into the club import.** Follow-up, to do **after #1153
merges** and not before: remove the old trial's staging pieces. These are the `taso-sync` Edge
Function, the 069 objects (`taso_connections`, its Vault secrets and RPCs; keep
`games.taso_match_id`, which 075 now owns), and the `taso_trial` row in `account_features` of the
taso-mock account. Staging only; production never had any of them.

---

## 6. Sync design

### 6.1 Job
- **Edge Function `club-sync`** (evolves `taso-sync`), service role, one run per club. Triggers:
  - **Schedule:** Supabase Cron (pg_cron + pg_net, new to this project) once a day. **Staging: done
    (owner decision 2026-12-04, migration 076, mock mode).** The job `club-sync-daily` runs at
    `30 2 * * *` UTC, which is 04:30 Europe/Helsinki in winter and 05:30 in summer (pg_cron runs in
    UTC). It calls `club-sync` through `net.http_post`, with the header `X-Club-Sync-Cron` read from
    Vault (`club_sync_cron_secret`). The function compares that header in constant time with its
    secret `CLUB_SYNC_CRON_SECRET`, then syncs every club with a key one at a time
    (`club_sync_scheduled_clubs()`: pilot/active, linked) with trigger `schedule`. A club synced in
    the last 6 hours is skipped, so a re-fired job does not run twice, and one club failing does not
    stop the others. The answer carries counts only. Staggering clubs by minute can wait until there
    are many clubs.
  - **Production step (later, with the legal gate in section 9; not done):**
    1. Enable `pg_cron` and `pg_net` on production.
    2. Generate a new secret. Set it as the `CLUB_SYNC_CRON_SECRET` function secret and store it in
       Vault as `club_sync_cron_secret`.
    3. Deploy `club-sync` with `TASO_LIVE=1` and without `TASO_MOCK` (the mode is fail-closed: with
       neither secret set to `1`, every Taso call is refused and nothing reaches Taso).
    4. Schedule `club-sync-daily` with the same `cron.schedule` call as on staging, using the
       production function URL.
    5. Re-run the `cron.schedule('club-events-retention', ...)` block from the end of 076, because
       076 creates that job only where pg_cron already exists.
  - **Club user:** "Päivitä nyt" in Seuran hallinta: at most once per 10 minutes per club.
  - **Coach:** pull-to-refresh on the fixture list triggers a sync of **that coach's teams only**, at
    most once per 15 minutes per team; otherwise the app just re-reads the tables.
- A run holds a per-club lock (a row lock or advisory lock) so two runs never overlap.

### 6.2 What one run reads (allow-list, `taso-torneopal-api.md` §14 names)
| Call | Used for | Fields read (nothing else) |
|---|---|---|
| `getClub` | the club's teams; key validation | `club_id` (validation only), `teams[]`: `team_id`, `team_name`, `primary_category.category_name` |
| `getTeam(team_id)` per enabled team | roster + theme suggestion | `players[]`: `player_id`, `first_name`, `last_name`, `shirt_number`; team `kit_1_primary_color`, `crest` |
| Team obstacle dates (call and field names to confirm from the structure probe) | training calendar (training-planner-plan, Q7 decided 2026-12-04), once Taso is connected | date + short description only |
| Team officials (call and field names to confirm from the structure probe) | invite suggestion only (3.2), fetched when the club user opens Kutsu valmentaja | name and role only; **no email, no phone**; held in memory for the response, never stored |
| `getMatches(team, start_date, end_date)` per enabled team | league fixtures | `match_id`, `date`, `time`, `status`, `team_A_id/name`, `team_B_id/name`, `venue_name`, `venue_lat`, `venue_lon`, `venue_city_name`, `competition_name`, `category_name`, `group_name`, `period_count`, `period_min`, `fs_A/B`, `hts_A/B` |
| `getCompetitions(current=1, competition_type=tournament)` | current tournaments | `competition_id`, `competition_name`, `competition_type`, start/end dates |
| `getCategories(competition_id, extra_fields=teams)` | does the own team play in it | `category_id`, `teams[].team_id` |
| `getMatches(competition_id, category_id)` | tournament programme | same fields as above; rows kept only where `team_A_id` or `team_B_id` is an enabled own team |

Never called: `getMatch` (lineups, goals, events of both teams), `getGroup` (all clubs'
`player_statistics`), `getPlayer`. The allow-list test (every property read recorded against noisy
fixtures) stays mandatory in CI. Raw responses are processed in memory and never stored or logged.

`club_id` and the officials list are not in today's `TASO_ALLOWED_FIELDS`; both are added:
`club_id` for key validation, officials' name + role for the invite suggestion (decided 2026-12-04,
Q8). The allow-list test proves no official's contact field is read.

**Window:** server keeps fixtures from 60 days back to 240 days ahead (the trial's window);
tournaments while `current=1`.

### 6.3 Upsert and change detection
- Each normalised row gets a `content_hash` (hash of its allow-listed fields). Upsert by
  (`club_team_id`, `taso_match_id`) or (`club_team_id`, `taso_player_id`); a row is written **only
  when the hash differs**, which sets `updated_at`. Unchanged rows are not touched, so a coach's
  delta fetch ("rows with `updated_at` > my last fetch") stays small.
- A fixture missing from Taso's answer inside the window gets `removed_at` (not deleted at once); a
  player missing from `players[]` gets `removed_at`. Cancelled games keep their row with
  `status = Canceled`.
- A failed call never deletes or marks anything: a run marks `removed_at` only from a complete,
  successful answer for that team.

### 6.4 Rate limits and volume
- Calls per run ≈ 1 + 2 × enabled teams + tournament calls (bounded: at most 30 tournaments, 4
  categories each, as in the trial). A 10-team club ≈ 25-60 calls per day.
- Sequential, at most 1 request per second per club, 10 s timeout each, the 1-minute response cache
  shared within a run.
- §13: the club must follow "separately given instructions on usage volume". Ask Palloliitto for
  the number with the processor question's follow-up; until then the limits above.

### 6.5 Failure handling
| Failure | Effect |
|---|---|
| Key rejected (401/403-like) | `club_taso_keys.state = key_rejected`; scheduled runs stop for the club; club user emailed + Home notice; audit `key_rejected`; data kept |
| Taso unavailable / timeout | Run ends `unavailable`; next scheduled run retries; after 3 failed days the club user gets one notice; data kept |
| One team fails, others succeed | Per-team result in `club_sync_runs`; the failed team keeps its previous data |
| Malformed record | Skipped (normaliser returns null), counted, never stored half |
| Our own error | Logged without request data (no key, no URL, no Taso body); Sentry gets the error kind only |

Coaches see "Päivitetty <time>" on the fixture list and "Taso-tiedot eivät päivity" when the
club's state is not `ok`.

### 6.6 Key storage
- Supabase Vault (encrypted at rest), one secret per club, referenced by `club_taso_keys.secret_id`;
  set / get / remove through service-role-only SECURITY DEFINER functions, exactly the 069 shape but
  keyed by `club_id`. A delete trigger removes the Vault secret with the row.
- The key arrives once, from the club user's browser to an Edge Function over HTTPS, is validated
  against Taso, and is written as a bound parameter (never inside SQL text, never logged). No
  client can ever read it, including the club user who entered it.
- Every key event is in `club_audit_log`: `key_set`, `key_replaced`, `key_removed`, `key_rejected`,
  with actor and time; never any part of the key.

---

## 7. App changes

### 7.1 Seura tab: club section
- **Seuran hallinta** (club users only; the Seura tab is always there for a club user, also in
  the simplified view, Q14; coaches shown by name with the email under it, Q13): Teams (enable/disable, coaches per team, invite, remove),
  Pyynnöt (pending requests with approve/reject), Taso-yhteys (state, last sync, Päivitä nyt, replace
  / remove key, Poista Taso-tiedot), Ulkoasu (crest, colours, preview), Tapahtumat (the club event
  log, below).
- **Tapahtumat: the club event log (owner decision 2026-12-04; migration 076; done).** One row per
  event: Taso key added/changed/removed; coach invited, invitation accepted/declined/cancelled/
  expired; coach added by the operator, removed, or left; request made/approved/rejected/withdrawn;
  each sync run with its outcome and error kind. Shown to the club user in Seuran hallinta, newest
  first (8 rows, then "Show all"; up to 50 loaded).
  - What a row holds: ids (actor, team, coach), the invited email on invitation rows, and for a
    sync run only counts and fixed codes. Names are resolved when the log is read. There is **no
    player data and no key material**.
  - Writes come only from SECURITY DEFINER trigger functions on `club_taso_keys`,
    `club_invitations`, `team_access`, `team_access_requests` and `club_sync_runs`, so the 074/075
    RPCs are not rewritten. Clients have no grant and no policy on the table. The read is
    `get_club_events(p_club_id, p_limit, p_before)`, for club users of the club only.
  - Kept **12 months**: `club_events_cleanup()` runs as pg_cron job `club-events-retention` at
    03:15 UTC daily (staging; production with the step in 6.1). A deleted club takes its log with
    it.
  Desktop-browser friendly (a wide layout, no phone-only gestures).
- **For coaches:** "Seurani" card (club name, own teams, Poistu joukkueesta), and
  **Liity seuran joukkueeseen**.
- **Notifications:** email via Resend from the Edge Functions (needs a Resend API key as a function
  secret; today Resend is used only through Supabase Auth SMTP) + a Home notice list stored server-side
  (`club_notices`: user, kind, text params, read_at) shown on Home until dismissed. Emails: invitation,
  request received (club user), request decided (coach), key rejected (club user).

### 7.2 Invitation acceptance
- A deep link `app.match-ops.com/invite/<token>`; works in the browser, the TWA and the future
  Capacitor shells. Not signed in → sign-in / sign-up with the email prefilled → accept screen
  ("<club> kutsuu sinut joukkueen <team> valmentajaksi") → done. Email mismatch → a plain
  explanation, no detail about the invitation.
- **The accept screen (and the coach's request screen, 3.3) states plainly before accepting**: the
  team's data belongs to the club; the club user and the team's other coaches see everything you
  record for the team; you lose access if you leave or are removed; keep personal notes outside the
  app. The same text is reachable later from the Seurani card. Wording reviewed with the DPA.

### 7.3 Fixture list (light, not games)
- Imported Taso fixtures are **not** games. The Games tab shows a **Tulevat ottelut** list per own
  club team: date, time, opponent, venue, competition, status (moved / cancelled marked), and for
  played ones the official score.
- The phone fetches only its own teams' fixtures from **14 days back to ~60 days ahead** (Q4), delta
  by `updated_at`, on app start, resume and pull-to-refresh; cached in IndexedDB so the list works
  offline on game day. Roster rows of own teams fetched the same way.
- Saved games and statistics stay clean: a fixture that is never opened never becomes a game.

### 7.4 Opening a fixture creates the game
- Tapping a fixture (or "Suunnittele" on it) creates a normal MatchOps game prefilled from the
  fixture (opponent, date, time, venue + map pin, home/away, competition → season/tournament found by
  name or created, period count and length) for the coach's team linked to that club team, with
  `taso_match_id`. If the coach's team does not exist yet, it is created on first use and linked
  (`teams.club_team_id`), and the Taso roster is offered for import into it (trial's import rules,
  linking by `players.taso_player_id`).
- **No duplicates:** the game id is deterministic from the fixture and team (e.g.
  `game_taso_<match_id>`), so two devices, or two co-coaches of the team, create the same
  team-owned game; if it exists, it opens.
- **Later changes in Taso:** if the game is untouched (not started, nothing recorded), date / time /
  venue / opponent update silently; otherwise the game shows "Taso: aika muuttunut 18:00 → 18:30"
  with **Päivitä** / **Pidä**. A cancelled fixture marks its game, never deletes it.
- **Official result:** when the fixture is `Played` with `fs_own/fs_opp`, the game shows the official
  score; if it differs from the coach's record, a flag "Virallinen tulos 3-2, sinun kirjauksesi 3-1".
- **Roster changes:** new or renamed Taso players show as "2 muutosta Tasossa" in the team roster;
  the coach accepts. Nothing is deleted or renamed automatically.

### 7.5 Planner from tournament fixtures
- A tournament's own-team games appear grouped under the tournament in the fixture list. **Suunnittele
  turnauspäivä** pre-fills the existing planner with those games (times, opponents, format), and
  **Luo kaikki pelit** creates them all at once with no typing (each with its `taso_match_id`,
  linked to a MatchOps tournament found by name or created).

### 7.6 Pöytäkirja copy step (stays manual)
- Keep Taso's field order; add the Taso match number / id to the view so the coach finds the game in
  Taso faster; one-tap copy per field. A direct "Avaa ottelu Tasossa" link only if Taso has a stable
  per-match URL (to verify). No automation that types into Taso.

### 7.7 Club theming
- Runtime theming from `clubs.theme` (CSS variables), not a build per club like the preview branch:
  canvas / surface / accent colours, crest on Home and in exports, the name **"MatchOps · <club>"**
  (never "<club> Ops"). Suggested from Taso (`kit_1_primary_color`, `crest`), editable by the club
  user. Contrast checked on save (the preview showed white on #ff00a8 fails AA; the theme editor
  picks text colours that pass).
- The crest is copied into MatchOps storage when the club user confirms it, not hot-linked from Taso
  (no third-party image request from every coach's phone).
- A coach with teams in two clubs: the theme of the team currently selected; no club → standard
  MatchOps look.
- The app's install name and icon (manifest) stay "MatchOps"; per-club store listings are out of
  scope.

### 7.8 Linking an own team to a club team (section 2.2)
- Offered in the Seurani card after joining, never started automatically: **Liitä oma joukkue
  seuran joukkueeseen** → pick own team ↔ club team → choose "vain tästä eteenpäin" or "myös
  historia" → confirm player matches (name + number suggestions) → confirm game links (same date +
  opponent) → summary of what moves, with the warning "Seura näkee siirretyt tiedot. Siirtoa ei voi
  perua." → confirm.
- Calls the move RPC (section 2.2); on failure nothing has moved and the coach can retry.

---

## 8. Privacy and security

### 8.1 Minimisation
- Only the allow-listed fields (6.2), only for teams the club enabled, only inside the windows. The
  club sees the field list before handing over the key ([§12](../10-analysis/taso-torneopal-api.md#12-data-map-what-matchops-would-read-from-taso-2026-12-02)
  plus this plan's additions: venue lat/lon/city, scores, kit colour, crest).
- Players are children: names and shirt numbers only. No birth years, positions, statistics.
- A coach's phone holds only their own teams' data.
- Officials' names and roles (invite suggestion): read on demand, shown to the club user, never
  stored or logged.

### 8.2 Agreements
- **DPA per club** before any real data of that club is processed: the club is the controller,
  MatchOps (the company) the processor; purposes, data categories (8.1), retention (8.3),
  sub-processors from [`infrastructure-map.md`](../07-business/infrastructure-map.md) - Supabase (EU,
  Stockholm: database, Edge Functions, Vault), Cloudflare R2 (EU: encrypted nightly backup, 30-day
  copies), Resend (EU, Ireland: email), Sentry (EU, Germany: error reports without user data),
  Vercel (serves the app) - and the breach duty (8.5).
- **The DPA states the data ownership of section 2.1**: data created for a club team is the club's
  data; the club user can see all of it; the club tells its coaches so (and the app says it too,
  7.2); a coach who leaves loses access.
- **The DPA template's retention list must include the pre-move snapshot** (8.3): kept 90 days on
  the server, readable only by MatchOps support, used only to undo a mistaken history move, then
  deleted automatically.
- **A company is needed before signing** (roadmap, native plan step 1). No DPA, licence or
  Palloliitto agreement in the owner's private name.
- **Palloliitto's permission** (section 9): the club's Taso terms apply on top; MatchOps never makes
  the club break them.

### 8.3 Retention (proposals for the DPA; Q7)
| Data | Kept |
|---|---|
| Fixtures | Until 12 months after the match date, then deleted by the sync job |
| Taso roster rows | While on Taso's roster; 30 days after `removed_at`, deleted |
| Disabled team's data | 30 days, then deleted |
| Sync runs | 90 days |
| Club event log (Tapahtumat, 076) | 12 months (owner decision 2026-12-04), deleted daily by pg_cron |
| Invitations / requests | 90 days after they close |
| Pre-move snapshot (history move, 2.2; section 13 requirement 3) | 90 days (owner decision 2026-12-05), then deleted automatically by pg_cron; readable only by MatchOps support (service role), used only to undo a mistaken move; deleted at once if the coach deletes their account (owner decision 2026-12-05) |
| Backups | Existing 30-day rotation of encrypted R2 copies; deletions reach backups within 30 days |

### 8.4 Deletion
- **Coach removed or leaves:** access ends immediately (RLS); device caches of that team purged on
  next fetch; the team-owned data stays with the team (section 2.1).
- **Coach deletes the account:** their pre-move snapshots (8.3) are deleted with the account at
  once; the moved data stays with the club team (owner decision 2026-12-05).
- **Club leaves / DPA ends:** key deleted immediately; club tables, audit log after its retention,
  notices and theme deleted within 30 days; written confirmation to the club.
- **Club user asks "Poista Taso-tiedot":** all fixtures and roster rows of the club deleted at once
  (key and memberships stay).

### 8.5 Security
- Key: Vault, server-only, validated against the club's own `club_id`, never logged or returned.
- Every write is an RPC that checks the caller's role; RLS covers every read; RLS tests in CI and in
  the staging smoke script.
- Invitation tokens: random, stored hashed, single use, 14 days, bound to the invited email.
- Rate limits on all club RPCs and functions (existing `check_rate_limit`).
- Error messages sanitised (CLAUDE.md quality bar): no key state detail, no Taso bodies.
- **Breach:** MatchOps notifies the affected club without undue delay (DPA target: within 48 hours of
  becoming aware) with what is known; the club, as controller, decides on notifying the authority
  (72 h) and the families. A suspected key leak: the club user regenerates the key in Taso and
  replaces it in MatchOps; MatchOps removes the old one at once.

---

## 9. Legal gate (what blocks live use)

1. **Palloliitto's answer to the processor question** (sent to Jan Lodenius 2026-12-03, §13): the
   standard key terms forbid transferring usage rights to a third party and require club-server ↔
   Palloliitto use, with a EUR 10,000 penalty on the club.
   **Answered 2026-12-08 (Jan Lodenius, Head of IT; "not a lawyer"): informally YES - the first row
   below.** His points: the question is whether data is handed over to an outsider; in the systems
   clubs use, ownership stays with the club and the provider has no right of its own to the personal
   data even though it is processed in the provider's system; the key's protection requirement is
   mainly that it must not be made public - a club main user adding it to the provider's system,
   used in the background to fetch data, is fine if outsiders cannot reach it; the physical server
   and its location matter less than who controls it (keep services in the EU); and an agreement
   with the club is advisable. **Status: green light in principle; not a formal amendment of the key
   terms.** Before the first live club: ask for a one-line written confirmation that a processor
   acting for the club under a DPA is not a "3. osapuoli" under the key terms, and for the usage
   volume instruction (§13 / 6.4). Items 2 and 3 below remain the real gate.
   | Answer | Consequence |
   |---|---|
   | **Yes** - a processor under a DPA is not a third party / may act as the club's server | This plan, club by club, from Phase 3 |
   | **Yes, with a separate (probably paid) agreement** | Sign it (company needed); price it into the club licence; then Phase 3 |
   | **No** | No Taso import. **The club layer is still released** (decided 2026-12-04, Q6): club user, invites, team access, team-owned shared data, theming, Pelikirja codes; typing is reduced instead with schedule paste and roster import (file), or later the Jopox route (route C) |
2. **DPA with the club** (8.2), signed by a MatchOps company.
3. **A company** exists (Oy; accountant's opinion pending - roadmap native plan).

Until all three are in place for a club, no real key of that club is stored in MatchOps and no real
data of that club is synced. The owner's structure-only probe (§13, values never printed or saved)
is the only contact with the real API.

---

## 10. Phases

| Phase | Content | Acceptance criteria | Blocked by |
|---|---|---|---|
| **0 - Structure probe** ✓ | Real response structure with the club key, structure only (§14); trial normalisers and allow-list follow it | Done 2026-12-03 | - |
| **1 - Mock end-to-end** (staging) - **starts now** (decided 2026-12-04) | Migrations 070+ (tables 4.2, team-owned owner columns, RLS 4.3); `club-sync` with `TASO_MOCK=1` and a fictional club (several teams, league + tournament, mock officials); Seuran hallinta (teams, key, invites with officials suggestion, requests, removal, status, audit, theme); team-owned shared data between co-coaches and read access for the club user; coach fixture list, open-fixture-creates-game, tournament → planner → Luo kaikki pelit; privacy text on accept (7.2); linking an own team with optional history move (2.2, 7.8); notices + emails; behind flag `club_layer` | Personal accounts unchanged (existing tests green, no rows rewritten by the migrations); history move moves everything or nothing and a rerun changes nothing; RLS test suite green (coach A sees 0 rows of team 2 via direct PostgREST; co-coaches of team 1 both read and write its games; club user reads every team's data and writes none of it; a removed coach gets 0 rows); allow-list test green (no officials' contact fields read); staging smoke script covers club tables; all flows in section 3 walked through on a phone and in a desktop browser with mock data; migrations apply from scratch on staging; no real Taso call possible in mock mode; owner review | Nothing: mock data only, does not wait for Jopox or Palloliitto. |
| **2 - Palloliitto permission** | Get the answer; settle volume limits; if needed, a separate agreement | Written answer on file in `taso-torneopal-api.md`; route chosen per the table in section 9 (a "no" means phases 3-5 run without Taso, not a stop) | Palloliitto's reply; a company for any agreement |
| **3 - Pallopantterit pilot, one team** | (If Palloliitto said no: the same pilot without the Taso key, fixtures by schedule paste and roster import.) Production migrations; Pallopantterit as club (`pilot`), Joni (or whom the club names) as verified club user; key entered by the club user; one team enabled; 1-2 coaches | DPA signed (company ↔ club); Palloliitto permission (phase 2 = yes); the team's fixtures and roster correct against Taso for 4 weeks; zero fields outside the allow-list stored (DB check); coach creates games from fixtures and a tournament day without typing; official-result flag seen once; removal tested on the real team; club user confirms the data list | Phase 1 accepted, phase 2 = yes, company, DPA |
| **4 - Club user + several teams** | Pallopantterit enables more teams; self-service invites and requests; daily schedule for real; notices by email | ≥3 teams, ≥5 coaches; each coach sees only their teams (spot-checked in prod by RLS test accounts); a key replace done by the club user; sync failure path seen and recovered; club user runs it without the operator for a month | Phase 3 stable |
| **5 - More clubs + licence** | Second and further clubs; club licence (rough 500-800 EUR/club/yr); billing by invoice; onboarding material (data list, DPA template) | ≥2 clubs isolated from each other (RLS tests with two clubs); licence terms and DPA template reviewed by a lawyer; hosting on commercial plans (Vercel Hobby is "personal or non-commercial use"; Supabase Pro for backups/limits when revenue covers it) | Phase 4; company; pricing decision |

---

## 11. Open questions (owner decisions)

| # | Question | Proposal / decision |
|---|---|---|
| Q1 | When a coach loses access (removed, leaves, club leaves): what happens to the games and players they created for the team? | **Decided 2026-12-04:** data created for a club team belongs to the team (the club), not the coach. A removed or leaving coach loses access to it; it stays with the team, its other coaches and the club user (section 2.1). |
| Q2 | Does the club user see fixtures and other coaches' names across the club? Do coaches see co-coaches of their team? | **Decided 2026-12-04:** the club user can see **everything** of every team (all Taso data and all team-owned data, not only summaries). Coaches see all data of their own teams and the names of their co-coaches. No private coach notes inside club teams. |
| Q3 | Should co-coaches of one team share game records? | **Decided 2026-12-04:** yes. Co-coaches of a team share all its data (games, plans, lineups, events, match reports, notes). |
| Q4 | Phone window for fixtures | 14 days back, 60 days ahead (owner: "~2 months + recent past"); tournaments while current. |
| Q5 | Does the 2026-12-01 gate "wait for the Jopox talks" still hold for Phase 1? | **Decided 2026-12-04:** no. Phase 1 (club user, invitations, team rights, Taso import with fictional/mock data on staging) starts now and does not wait for Jopox. |
| Q6 | If Palloliitto says no: ship the club layer without Taso? | **Decided 2026-12-04:** yes, the club layer is still released without Taso; typing is reduced with schedule paste and roster import. |
| Q7 | Retention values (8.3) | As proposed; confirmed in the DPA template. |
| Q8 | Taso officials list as an invite suggestion: read names + roles (outside today's allow-list, adults' personal data) or not? | **Decided 2026-12-04:** yes. Read names and roles only (no emails, no phones) to suggest coaches to invite; the club user always confirms; nothing stored beyond the suggestion. Mock officials in Phase 1; real ones once Taso is connected. |
| Q9 | Who may see the club's audit log: only the club user, or the club's board on request? | Club user in the app; anything more by request to the operator. |
| Q10 | One club user per club, or a deputy? | One, plus an optional deputy (same role) so the club is not locked out when one person leaves. |
| Q11 | What happens to existing users, and to a joining coach's own history? | **Decided 2026-12-04:** personal users see no change (additive schema only). A joining coach's data moves only when the coach links an own team and chooses to; moving history is a one-way transfer to the club, warned and summarised before confirming (section 2.2). |
| Q12 | Suspended club (3.8): do its coaches keep access to their teams' data, or lose it until the club is active again? | **Decided 2026-12-04:** coaches keep **read-only** access to their club teams' data (games, plans, players); no adding or changing club-team data until the club is active again; personal teams work normally. |
| Q13 | How does Seuran hallinta show a coach, and may the club user see coaches' emails? | **Decided 2026-12-04:** by **name**, with the email underneath in small text. The name comes from the coach's profile, or from the name given in the invitation; when there is no name, the email is shown alone. Club users may see their coaches' emails (covered by the DPA). Migration 072 `get_club_coaches()` returns both (staging only for now); 074 adds the invitation name as the fallback. |
| Q14 | A club user whose Home is in the simplified view (Kevennetty näkymä), which has no tabs: how do they reach Seuran hallinta? | **Decided 2026-12-04:** club users **always** get the Seura tab, also in the simplified view (a Pelit · Seura tab bar there). Ordinary coaches' simplified view stays unchanged. |
| Q15 | Could Taso, instead of MatchOps, be where the club assigns coaches to teams? | **Open (owner idea 2026-12-08):** see section 14 - a hybrid is recommended; nothing is built before Palloliitto's permission and the DPA. |

---

## 12. Risks

| Risk | Effect | Mitigation |
|---|---|---|
| Palloliitto says no, or charges | No Taso import, or a cost per club | Core does not depend on Taso; the club layer ships without it (Q6, decided); price the agreement into the licence |
| Coaches surprised that the club sees everything | Trust, complaints | Said plainly on the accept screen and in the Seura tab (7.2) and in the DPA (8.2); no private notes inside club teams |
| Co-coaches edit the same record | Lost edits | Version check on games (030), newer-edit-wins elsewhere (059); conflict copy designed in Phase 1 |
| Palloliitto stops or limits the API (allowed by §13) | Fixtures stop updating | Last data kept and marked stale; coaches can still create games by hand; volume kept low |
| Taso changes field names or envelope | Sync breaks or silently empties | Normalisers return null on bad shape; a run that reads zero rows where there were many is flagged, not applied (no mass `removed_at`); mock fixtures updated from a new structure probe |
| Key leak | Children's data exposed; EUR 10,000 penalty risk for the club | Vault, no logs, no client path; audit log; breach procedure 8.5; key replace in one step |
| RLS mistake exposes another team | Data breach | RLS through one access table; RPC-only writes; RLS tests in CI and on staging; two-club tests before Phase 5 |
| Operator access (service role sees all) | Trust | Said openly in the DPA (section 2); service key only server-side and on the owner's machine; support access only on request |
| Club user leaves the club | Club locked out | Deputy (Q10); operator re-verifies a new club user with the board |
| Coaches never adopt; club pays for nothing | Licence churn | Pilot one team first; measure typing saved; club look as visible value |
| Solo maintainer | Slow incident response | Small surface (one job, one function), failure states visible to the club user, documented runbook in Phase 3 |
| Hosting on free/hobby plans during paid use | Terms breach, no backups | Commercial plans before licence revenue (Phase 5) |
| Coach moves history without understanding the club then owns it | Regret, complaint | Moving never automatic; warning "Seura näkee siirretyt tiedot. Siirtoa ei voi perua."; summary before confirm (2.2, 7.8) |
| Fixture vs game confusion for coaches | Duplicate or missing games | Deterministic game id from `match_id`; clear "not yet a game" styling in the list |

---

## 13. Scenario tests

**Owner decision (2026-12-05):** before the club layer or training is used for anything real (any
real club, coach or child's data), three things must exist: (1) this written scenario list, (2)
automated multi-user scenario tests on **staging** that walk these scenarios, and (3) an automatic
backup of a coach's data just before a one-way history move (acceptance criteria below). Training
scenarios are in [`training-planner-plan.md`](./training-planner-plan.md) section 12.

**How to read a scenario.** *Actors*: **U** = the club user (Esimerkkiseura FC), **A** = coach A
(head coach of P2015), **B** = assistant coach B (P2015), **R** = a coach who is removed or leaves,
**X** = a coach of another club (club X), **P** = a personal-account user with no club. *Devices*:
phone (Pixel / iPhone profile), desktop (browser at app.match-ops.com), "offline" = no network on
that device. *Covered by*: **DB smoke** = `scripts/supabase-staging-smoke.sh` (section number),
**unit** = Jest suites in `src/club/__tests__/`, **E2E** = the Playwright multi-user suite of the
automation plan (`npm run e2e:scenarios:staging`, `tests/e2e/scenarios/club.scenario.ts`; built
2026-12-05 for C1-C6, C8-C10, C12-C17, C19, C20 - C7, C11 and C18 stay manual, see the automation
plan), **manual** = walked by the owner on a phone and a desktop.
*Status* says how much of the expected result is built today (master + PR #1155), so a failing
scenario is not mistaken for a regression where the feature simply does not exist yet.

**What is not built yet and blocks some scenarios** (sections 4.1 / 4.3): RLS on the existing tables
for team-owned rows (co-coaches and the club user reading each other's games, plans, sessions),
deterministic shared game ids, the per-team sync scope, the device cache purge on removal,
"Poistu joukkueesta", Home notices and emails, "Poista Taso-tiedot". Scenarios that depend on these
say so; they are the acceptance list for those parts.

### C1. A personal-account user sees no change
- **Actors / devices:** P on a phone, local-first cloud account with teams, games, plans.
- **Steps:** apply migrations 070-077 on staging; P signs in, opens every tab, records a game, edits
  a plan, uses "delete all cloud data" on a throwaway copy.
- **Expected:** P sees no Seura club section, no Seuran ottelut, no link offer; no row of P was
  rewritten by any migration (`club_team_id` NULL everywhere); sync, backup and delete work as
  before. P cannot see any club, team, fixture or club user by direct PostgREST query.
- **Covered by:** DB smoke 10 (outsider 0 rows), unit `clubLayerMigration` / `clubLinkMigration`
  (additive only); E2E (the full app with flags off); manual once per release.
- **Status:** built.

### C2. Invite → accept
- **Actors / devices:** U on desktop, A on a phone (new account with the invited email).
- **Steps:** U: Seuran hallinta → P2015 → Kutsu valmentaja → picks a mock official as a suggestion,
  types A's email (any case) and name → sends. A signs up with that email, opens Home, sees the
  invitation with the privacy text (7.2: the club sees everything you record for the team) →
  accepts.
- **Expected:** U sees the invitation under open invitations until accepted, then A under P2015 by
  name with the email under it (Q13); the event log shows "coach invited" and "invitation
  accepted". A sees P2015's fixtures (Pelit → Seuran ottelut) and nothing of T2014. B (not invited)
  sees no invitation. A duplicate invite to the same email and team is refused.
- **Covered by:** DB smoke 12, 14; unit `ClubCoachFlows`, `useClubInvitations`; E2E (two contexts);
  manual (desktop + phone). Emailed link (3.2 steps 2-4): manual, after the Resend key (Phase 3).
- **Status:** built in-app; email not built.

### C3. Expired, cancelled and wrong-email invitations
- **Actors / devices:** U desktop, A phone, R phone (a different email).
- **Steps:** (a) U invites A, then cancels before A accepts; A opens Home. (b) An invitation whose
  `expires_at` is past (set by the test seed); A opens Home. (c) R signs in and tries to accept A's
  invitation by id through the RPC.
- **Expected:** (a), (b): A sees no invitation (later via the emailed link: "Kutsu ei ole enää
  voimassa", no detail); the event log shows "cancelled" / "expired". (c) refused, R gets no access
  row and no detail about the invitation. Accepting twice gives one access row.
- **Covered by:** DB smoke 12 (cancel, foreign invite); expiry: DB smoke to add; E2E (a).
- **Status:** built.

### C4. Request by club name → approve / reject / withdraw
- **Actors / devices:** A phone, U desktop.
- **Steps:** A: Seura → Liity seuran joukkueeseen → searches "esimerkki" → sees only active / pilot
  clubs and their teams in use (names only) → asks to join T2014. U approves under Odottavat. Repeat
  with a second coach: U rejects; the coach asks again at once, then after 7 days (seeded date). A
  third coach withdraws a pending request.
- **Expected:** one pending request per (team, coach); after approval A sees T2014 fixtures; the
  rejected coach is refused for 7 days, then allowed; a withdrawn request leaves U's list; a paused
  or left club is not found by search; club X's teams never appear for A unless searched by name.
- **Covered by:** DB smoke 12, 14; unit `ClubCoachFlows`; E2E; manual.
- **Status:** built (notices / emails not built).

### C5. Link an own team to the club team, with history
- **Actors / devices:** A on a phone with a personal team "Pantterit 2015" (20 players, 30 old
  games with events and reports, playing-time plans, 6 practices), already coach of P2015.
- **Steps:** Seura → Liitä oma joukkue seuran joukkueeseen → own team ↔ P2015 → "myös historia" →
  confirm player matches (same name + number preselected; same name, other number only suggested)
  → confirm game links (same date + opponent as a Taso fixture) → summary from the dry run with
  "Seura näkee siirretyt tiedot. Siirtoa ei voi perua." → confirm. Then drop the connection during
  a second attempt and retry.
- **Expected:** the coach is offered **"Lataa kopio"** before confirming; the **server-side
  pre-move snapshot (requirement 3) is written in the same transaction as the move**; the move is all
  or nothing; a retry changes nothing more; counts in the event log only (`team_linked`), no
  names. Linked games keep their lineups, events and report and get `taso_match_id`. Statistics
  give the same totals before and after. The coach's other own teams stay personal. "Vain tästä
  eteenpäin" moves only the team, roster and upcoming games / practices. U can then see the moved
  data (once team-owned RLS exists); X and P never can.
- **Covered by:** unit `linkTeam`, `clubLinkMigration`, `ClubLinkTeamView`; DB smoke (077: to add -
  dry run = no change, real run, rerun = 0 changed, foreign team refused); E2E (UI + backup);
  manual on a phone with a realistic data volume.
- **Status:** built on PR #1155 (staging); pre-move backup (migration 078, "Lataa kopio") built, staging only.

### C6. Assistant links an own team too (merge conflict)
- **Actors / devices:** A phone (C5 done: P2015 has A's linked team), B desktop with an own team
  "P2015 apuvalmentaja" (overlapping players and two games on the same dates as A's).
- **Steps:** B is invited to P2015 and accepts; B tries Liitä oma joukkue → P2015.
- **Expected (today):** refused with `other_team_linked` and a plain message; nothing of B's moves;
  B's own team stays personal. The same refusal when "open a fixture" (C16) created the club team's
  team first. **Expected (with the merge, being built in PR #1155; its rule is not repeated
  here):** B's players are matched to the team's players (no duplicates); for B's games with the
  same date + opponent, **the club team's existing game wins** and B's version is shown as a
  conflict that B merges or skips; nothing is silently merged or lost.
- **Covered by:** unit `linkTeam` (`other_team_linked`, then the merge tests of PR #1155); E2E
  (refusal now, merge / skip once PR #1155 has it); manual.
- **Status:** refusal built (PR #1155); merge in progress in PR #1155.

### C7. Co-coaches edit the same game (conflict)
- **Actors / devices:** A phone offline at the field, B desktop online.
- **Steps:** both open the same team-owned game; B changes the lineup and saves; A records two goals
  offline, then reconnects.
- **Expected:** the game's version check (030) detects the conflict; nothing is lost silently (the
  conflict copy designed in Phase 1); other records (players, plans) follow newer-edit-wins (059);
  a record deleted by one coach stays deleted for the other. U sees the final state, read-only.
- **Covered by:** DB smoke 3 (`sync_write_check` per user); E2E (two contexts, one offline); manual.
- **Status:** not built (needs team-owned RLS, the per-team sync scope and the conflict copy).

### C8. What each actor can and cannot see (isolation)
- **Actors / devices:** U, A (P2015), C (Mikko, P2015 + T2014), X (club X, its own team), P; each by
  direct PostgREST query, not only through the app.
- **Expected:** A reads P2015 rows only (fixtures, roster, team-owned data), 0 rows of T2014 and of
  club X; C reads both own teams; U reads every team of the club and writes none of the coaches'
  data (club user writes only through club RPCs); X and P read nothing of the club; nobody reads
  `club_taso_keys`, tokens or another club's event log; no client can set, change or clear
  `club_team_id`.
- **Covered by:** DB smoke 10, 12, 13, 14; unit `clubLinkMigration` (owner pinned); E2E (the same
  through the UI: A's Seura tab and fixture list show only P2015).
- **Status:** built for club tables; team-owned rows of existing tables not built.

### C9. Club suspended (read-only for both roles), then active again
- **Actors / devices:** operator (seed `paused`), U desktop, A phone, A's personal team.
- **Steps:** set the club `suspended`; U opens Seuran hallinta; A opens P2015's fixtures and a
  team-owned game and tries to edit it, then edits a personal game; set `active` again.
- **Expected:** U sees the club, teams, coaches and pending list with a "club paused" notice and no
  action offered; every club RPC (invite, approve, remove, key, Hae nyt, link) is refused. A reads
  P2015's data, cannot add or change anything in it (refused by `club_team_can_write`, a clear
  message, no queued write that retries forever); A's personal team works normally. Back to
  `active`: everything works again, nothing was deleted.
- **Covered by:** DB smoke 10, 12, 13 (paused refuses writes, stays readable); unit
  `ClubAdminView`; E2E; manual.
- **Status:** built for club tables and RPCs; team-owned writes not built.

### C10. Coach removed: the data stays with the team
- **Actors / devices:** U desktop, R phone (coach of P2015, has created games and a plan in the team,
  has one unsynced edit queued offline).
- **Steps:** R goes online briefly then offline; U removes R from P2015; R comes back online.
- **Expected:** R's access ends at once: 0 rows of P2015 by direct query, Seuran ottelut gone; R's
  device deletes its cached P2015 data and the queued write for it (pushed first where possible);
  the games and plan R created stay with the team for A, B and U; new records R creates afterwards
  stay personal (no team owner derived without access). Event log: "coach removed". R gets a Home
  notice (not built).
- **Covered by:** DB smoke 12, 13 (0 rows after removal), unit `clubLinkMigration` (owner needs
  access); E2E; manual.
- **Status:** access removal built; cache purge, notice and team-owned visibility not built.

### C11. Coach leaves (Poistu joukkueesta)
- **Actors / devices:** R phone, U desktop.
- **Expected:** the same as C10 started by R; U sees an event "coach left" and a notice.
- **Covered by:** E2E; DB smoke to add.
- **Status:** not built.

### C12. Coach deletes the account: the data stays
- **Actors / devices:** R phone (coach of P2015 with a linked team, games, plans, a personal team),
  A phone, U desktop.
- **Steps:** R: Settings → delete account.
- **Expected:** R's personal data (own teams that are not club teams, settings) is deleted as today;
  every row R created with `club_team_id` is kept for the team in `club_team_kept_rows` without the
  creator id, shown as "entinen valmentaja"; R's access rows, requests and invitations to R are
  gone; U's list no longer shows R; the club and its fixtures are untouched. If R moved history
  within the last 90 days (C5), R's pre-move snapshot is deleted with the account, while the moved
  data stays with the team.
- **Covered by:** unit `clubLinkMigration` (trigger); DB smoke (077: to add - delete a test user
  with team rows, check kept rows); E2E (delete-account through the UI on staging); manual.
- **Status:** kept rows built on PR #1155; showing them not built.

### C13. Coach uses "delete all cloud data"
- **Actors / devices:** A phone (personal team + linked P2015 team).
- **Expected:** A's personal data is deleted; rows with `club_team_id` set are skipped (they belong
  to the team); `team_access`, `account_features` and `playbook_access` stay; after the next sync A
  still sees P2015 and its data, and the personal team is gone on every device.
- **Covered by:** DB smoke 8, 10 (keeps team access); unit `clubLinkMigration` (skip); E2E; manual.
- **Status:** built (077 skip on PR #1155).

### C14. Taso key: set, wrong club, replace, remove, revoked
- **Actors / devices:** U desktop, A phone; `club-sync` in mock mode.
- **Steps:** U pastes a malformed key; a key of another club; the right (mock) key; replaces it;
  removes it. Then the mock answers "rejected" on the next run.
- **Expected:** malformed and other-club keys refused with a plain message; a valid key is stored
  (Vault), the field clears and only "Avain tallennettu <date>, <who>" shows; the key is never
  readable by anyone, not even U; replace and remove each leave one event with who did it; remove
  stops syncing and keeps the data (read-only, "Yhteys poistettu"). Rejected: `key_rejected`,
  scheduled runs stop for the club, A sees "Taso-tiedot eivät päivity" and keeps working. Only U may
  set a key; A, X and P are refused.
- **Covered by:** DB smoke 13, 14; unit `clubTaso`, `useClubTaso`, `ClubTasoSection`,
  `clubSyncFunction`; E2E (UI path); manual.
- **Status:** set / wrong club / remove built; replace and rejected state partly built (notice and
  email not built).

### C15. Taso mock sync adds, changes and cancels fixtures
- **Actors / devices:** U desktop (Hae nyt), A phone (fixture list), mock data in three versions.
- **Steps:** run 1: base mock. Run 2 (mock version 2): one new fixture, one moved 18:00 → 18:30, one
  `Canceled`, one missing, one new player. Run 3: a failed team call. Run 4: same as run 2.
- **Expected:** run 2 writes only changed rows (content hash); the new fixture appears for A; the
  moved one shows the new time (its game, if untouched, updates; touched: "Taso: aika muuttunut"
  with Päivitä / Pidä); cancelled stays listed and marked, its game is never deleted; the missing
  fixture gets `removed_at`; the new player shows as a roster change to accept. Run 3 marks nothing
  removed for the failed team. Run 4 changes nothing. "Hae nyt" twice within 10 minutes is
  refused. Only teams in use are synced; new Taso teams arrive switched off.
- **Covered by:** DB smoke 13 (single mock version, rerun, 10-minute limit); unit `clubSyncFunction`
  (normalisers, allow-list); E2E needs a **versioned mock** (see automation plan); manual.
- **Status:** sync built; Päivitä / Pidä and roster-change acceptance not built.

### C16. Opening a fixture creates the game once (two devices, no duplicate)
- **Actors / devices:** A on a phone and on a desktop; then A and B.
- **Steps:** A opens the same fixture on both devices, first one online then the other; repeat with
  both offline, then both reconnect; then A and B open the same fixture.
- **Expected:** one game per fixture and team: the second open finds the existing game
  (`taso_match_id` + team) and opens it; the club team's MatchOps team is created once and reused.
  Offline on two devices (and for two co-coaches) only a **deterministic game id** (4.1) prevents two
  games; until it exists this is a known gap and the E2E test is expected to fail. "Luo kaikki
  pelit" twice gives "existing" for every game the second time.
- **Covered by:** unit `fixtureGame`, `ClubFixturesCard`; E2E (two contexts, offline toggle); manual.
- **Status:** online, one device: built. Offline / two coaches: not built.

### C17. Linked game vs fixture duplicate
- **Actors / devices:** A phone.
- **Steps:** (a) A links history (C5): an own game on 2026-05-10 vs "FC Esimerkki" matches a Taso
  fixture; A then opens that fixture. (b) An own game with the same date but another opponent
  spelling ("FC Esimerkki P15"). (c) A opened the fixture first (game created), then links an own
  team.
- **Expected:** (a) the fixture opens the linked own game (with its events and report); no second
  game. (b) not linked automatically; shown as a suggestion only, the coach decides; no silent
  duplicate. (c) the link is refused (`other_team_linked`) with a message that explains the choice.
  Statistics count each match once.
- **Covered by:** unit `linkTeam`, `fixtureGame`; E2E; manual.
- **Status:** (a) and (c) built on PR #1155; (b) suggestion behaviour to confirm.

### C18. Offline game day, then sync
- **Actors / devices:** A phone, airplane mode from the morning; B desktop online.
- **Steps:** A opened Seuran ottelut the evening before; at the field (offline) A opens the
  fixture, records the game, writes the report; reconnects in the evening.
- **Expected:** the fixture list and roster open offline from the IndexedDB cache with "Päivitetty
  <time>"; the game is created and recorded offline; after reconnect it syncs as a team-owned game
  and B and U see it; nothing is queued twice; if the club was suspended in between, the write is
  refused with a clear message and the data stays on A's device.
- **Covered by:** E2E (offline context); manual (real phone, airplane mode).
- **Status:** offline fixture cache not built; game recording offline built.

### C19. Club user in the simplified view and on desktop
- **Actors / devices:** U on a phone in Kevennetty näkymä, U on desktop; a normal coach in the
  simplified view.
- **Expected:** U always has the Seura tab (Pelit · Seura bar, Q14) and reaches Seuran hallinta;
  every club-user screen works in a desktop browser (wide layout, no phone-only gestures); the
  ordinary coach's simplified view is unchanged.
- **Covered by:** unit `ClubAdminEntry`; E2E (mobile + desktop profiles); manual.
- **Status:** built.

### C20. Two clubs, one coach
- **Actors / devices:** A coach of P2015 (Esimerkkiseura) and of a team of club X; X coach of club X
  only.
- **Expected:** A sees both teams, each with its own club's fixtures and (later) theme; removing A in
  one club leaves the other untouched; X sees nothing of Esimerkkiseura; U sees A only under P2015
  and nothing of club X.
- **Covered by:** DB smoke 10 (another club invisible); E2E; required before Phase 5.
- **Status:** built for club tables.

### Automation plan

**What becomes Playwright multi-user E2E on staging:** C2, C3a, C4, C5 (with the backup), C6
(refusal, then merge / skip), C9, C10, C12, C13, C14, C15, C16, C17, C18, C19 now; C7 and C11 when their parts are
built. C1, C8 and C20 stay mainly in the DB smoke script (direct PostgREST is the stronger proof),
with one UI pass in E2E. Every scenario also stays on the manual list for a real phone before the
pilot.

- **Reuse:** `playwright.config.ts` already starts `npm run dev`, which points at staging
  (`.env.development`). A new project (e.g. `staging-multiuser`, `tests/e2e/club/`) runs only
  when asked, serially (one worker). One **browser context per actor and device** (its own
  IndexedDB = its own device): Pixel 5 / iPhone 12 for phones, Desktop Chrome for the club user;
  `context.setOffline(true)` for offline steps. Sign-in through the real UI.
- **Accounts and seed:** throwaway accounts per run, signed up through the auth API (staging
  auto-confirm), named with a run prefix, as in the smoke script; the club, its teams, access
  rows, flags (`club_layer`, `training`), seeded dates (expired invitation, 7-day wait) and the
  pause / active switch through the Management API, extending `scripts/seed-club-layer-staging.sh`
  with a run-prefix mode. Staging only, refusing any other project (same allowlist as the smoke
  script).
- **Taso mock:** `club-sync` stays in `TASO_MOCK=1`; the **versioned mock** is selected by the
  club's key: `mock:<taso club id>` = base, `mock:<id>:changed` (P2015: one fixture moved to 18:30,
  one cancelled, one gone from the listing, one new; a new player), `mock:<id>:failing` (T2014's
  calls answer 500), accepted only in mock mode (`supabase/functions/club-sync/mock.ts`; in mock
  mode the response cache is scoped per variant).
- **Cleanup:** a Playwright global teardown deletes the run's users and club by prefix (Management
  API, like the smoke script), and a sweep removes leftovers of earlier runs older than a day.
- **Built (2026-12-05):** `playwright.staging.config.ts` + `tests/e2e/scenarios/` (`support/` =
  staging guard, seed, devices; `club.scenario.ts`, `training.scenario.ts`). It refuses to start
  unless `.env.development`, every override and the base URL point at staging (local dev on port
  3007, inside the Edge Functions' CORS allowlist, or a `*.vercel.app` preview via `E2E_BASE_URL`).
  One browser context per actor / device (phone, iPhone, iPhone SE, desktop profiles; offline via
  the context), accounts `e2e-<run>-<actor>@example.com` signed up per run, clubs `e2e-<run> ...`
  seeded through the Management API (Supabase CLI token). Teardown removes the run; leftovers:
  `npm run e2e:scenarios:cleanup [prefix]`. Automated: C1-C6, C8-C10, C12-C17 (C17 a and c),
  C19, C20 (with C8's UI pass) and the backup criteria 1-5, 7, 8 (C5, C12, smoke section 16).
  **Manual, and why:** C7 and C11 (co-coach shared editing and "Poistu joukkueesta" are not built
  yet - the scenarios become the acceptance tests then); C18 (the offline fixture cache is not
  built; real airplane mode on a phone at the field); backup criterion 6 (importing the "Lataa
  kopio" file into an empty account - the download itself is automated in C5); the offline
  two-device part of C16 (the online two-device part is automated).
- **When it runs:** on demand, `npm run e2e:scenarios:staging`, by the owner or Claude when asked,
  **before merging any PR that touches club / training migrations, RPCs, RLS or sync**, after the
  migration is on staging and the smoke script is green. Not in normal CI: it needs the
  Management API token and writes to staging. There is no E2E job in CI (the old `[e2e]`
  job in test-guards.yml never fired and was removed 2026-12-18); Playwright suites run on demand.

**Requirement (3): automatic backup before a one-way history move (owner decision 2026-12-05).**
- **Where and how long:** a **server-side snapshot** of exactly the rows the move re-owns, kept for
  **90 days** and then deleted automatically by a pg_cron job. Readable **only by MatchOps support**
  (service role): no client grant and no RLS policy, so neither the coach, the co-coaches nor the
  club user can read it. Used **only to undo a mistaken move** (support restores the rows as the
  coach's personal data). Named in the DPA and its retention list (8.2, 8.3).
- **Download for the coach:** before confirming, the summary offers **"Lataa kopio"**, a download
  of the same data to the coach's device in the existing full-backup format (optional; the
  server snapshot is taken either way).
- **When:** with "myös historia" (and any later one-way move, e.g. the Phase 6 move of a linked
  team's training sessions), in the **same transaction** as `club_link_own_team`: the snapshot is
  written first, then the rows are re-owned. A dry run writes no snapshot; a rerun that changes
  nothing writes none.
- **What:** every row the move re-owns: the team, its players and roster, games with all child rows,
  playing-time plans and day reports, training sessions, stat adjustments, each as it was before
  the move.
- **Acceptance criteria:**
  1. No move without a snapshot: if writing the snapshot fails, the transaction rolls back and
     nothing has moved; the coach sees a plain error.
  2. Snapshot counts equal the summary the coach confirmed (and the event log's `team_linked`
     counts).
  3. Undo works: support restores a test move from the snapshot on staging and gets the same
     teams, players, games (events, lineups, reports), plans and sessions as before, as personal
     data (`club_team_id` NULL), with matching statistics totals.
  4. Closed to clients: the snapshot table has no grant for anon / authenticated and is checked by
     the staging smoke script (coach, co-coach, club user and outsider all get nothing).
  5. Retention: the pg_cron job deletes snapshots older than 90 days (tested with a back-dated row
     on staging); the job is added to the production step list of 6.1.
  6. "Lataa kopio" downloads a file that imports into an empty test account with the same data.
  7. Covered by unit tests (migration: snapshot in the RPC before any UPDATE, no client grants;
     UI: the download offer), the smoke script and scenario C5 in E2E.
  8. Account deletion (owner decision 2026-12-05): if the coach deletes their account within the
     90 days, their pre-move snapshots are **deleted with the account**; the moved data itself
     stays with the club team (scenario C12).

---

## 14. Vaihtoehto: Taso tiedon lähteenä valmentajarooleille (owner idea 2026-12-08)

**Status: idea, not built, not scheduled.** Blocked like every live Taso use (section 9): nothing
of this is built before Palloliitto's permission and a DPA with the club. The club layer as built
(sections 2-7: invitations, requests, removal, own team rights) stays the base and the fallback;
this would layer on top of it, never replace it.

**The idea.** Taso's read-only API reflects whatever the club's Taso main user changes in Taso's
own UI: which officials are attached to which team, with what role (`getTeam` -> `officials`,
`taso-torneopal-api.md` §9.4). The club user already keeps that up to date in Taso. If MatchOps
followed it, the club user would keep assigning coaches and teams in Taso only, and MatchOps would
not need its own team-rights and team-roster management for Taso teams: one place to maintain
instead of two.

**The open problem: identity.** Taso gives each official a first name, a last name, a role and an
`official_id`, but **no email and no PalloID** (`taso-torneopal-api.md` §2 and §9.4). A MatchOps
account is an email. A name match alone never proves that the signed-in user is that Taso
official (`taso-torneopal-api.md` §9.6 point 3), so the link between the two has to be made once by
someone who knows: the club user.

### 14.1 Suositus (recommendation): a hybrid

1. **One-time pairing at invitation.** The club user invites a coach by email, as today (7.1). The
   app suggests the matching Taso official by name and team ("Miika Virtanen, P11, Valmentaja");
   the club user confirms it with one tap. MatchOps stores the link *email <-> Taso person*
   (`official_id`) for that club. From then on that person's team rights follow Taso.
2. **Grants are added automatically, removals need confirmation.** At each sync, a paired person
   whom Taso now shows on another team of the club gets access to that team automatically. A paired
   person whom Taso no longer shows on a team does **not** lose access at once: the club user gets
   a confirmation ("Miika ei ole enää P11:n valmentaja Tasossa - poistetaanko pääsy?") with
   **Poista pääsy** / **Pidä pääsy**. This protects against a typo or a temporary edit in Taso
   cutting a coach off on a game day. (Adding is safe to automate because it only follows what the
   club user did in Taso; removing a coach's access to children's data is the step that deserves a
   human check.)
3. **Teams come from Taso; own teams stay possible.** The club's Taso teams are the club teams.
   Teams that are not in Taso (training groups, a tournament-only team, a futsal group) can still
   be created in the app by the club user, with the current simple own management (invite, remove)
   for them.
4. **Sync cadence: nightly + "Päivitä nyt".** The existing daily run (6.1) also reads the
   officials of the teams in use; the club user's "Päivitä nyt" (today "Hae nyt", one run per 10
   minutes) applies a change made in Taso straight away, e.g. right after attaching a new coach.
5. **Nothing before permission.** No code is built before Palloliitto's written permission and the
   DPA (section 9). Reading the officials is already decided (Q8: names and roles only, no emails
   or phones); this would add **storing** the `official_id` and the pairing, which the DPA's data
   list and retention (8.2, 8.3) must name.
6. **To verify once there is access:** whether `official_id` is a **stable person id** in Taso
   (the same person keeps the same id across teams and seasons, and after a name change). If it
   is not, the pairing falls back to name + team, and a name change in Taso asks the club user to
   confirm the pairing again instead of moving rights silently.

### 14.2 Open questions

- **Auto-revoke or confirm-before-revoke?** Recommended: confirm (14.1 point 2). Open: should a
  removal that the club user has not answered in, say, 14 days go through by itself, or stay
  waiting with a reminder?
- **Teams not in Taso:** confirm that the simple own management (14.1 point 3) is enough for them.
- **Sync cadence:** nightly + "Päivitä nyt" (14.1 point 4) - confirm, or should officials sync more
  often than fixtures?
- **Unpaired officials:** a Taso official whom nobody has invited gets nothing in MatchOps (no
  email to invite); the club user sees them as "Ei kutsuttu" with an invite button. Confirm.
- **Dependency:** all of it waits for Palloliitto's permission and the DPA; until then the current
  club layer is the only way (Q6).
