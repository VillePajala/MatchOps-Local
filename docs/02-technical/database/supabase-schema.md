# Supabase PostgreSQL Schema

**Status**: ✅ Implemented (Revised v17; checked against migrations 000-063 on 2026-11-20)
**Last Updated**: 2026-11-20 (columns and tables added by migrations 030-063)
**Target**: Cloud Backend (cloud mode)
**Related**: [Current Storage Schema](./current-storage-schema.md) | [Dual-Backend Architecture](../architecture/dual-backend-architecture.md) | [Migration Strategy](../../08-archived/completed-active-plans/backend-evolution/migration-strategy.md)

## Overview

This document defines the **target PostgreSQL schema** for MatchOps-Local's cloud backend using Supabase. This schema transforms the current key-value storage model into a normalized relational database optimized for multi-user access, data integrity, and query performance.

**Design Principles**:
- **User Isolation**: Every table has `user_id` for Row Level Security (RLS)
- **ID Preservation**: Application IDs are `text` (not `uuid`) to preserve `{prefix}_{timestamp}_{random}` format used for chronological sorting
- **Referential Integrity**: Foreign keys with appropriate `ON DELETE` behaviors
- **Backward Compatibility**: Data migrations must preserve all current functionality
- **Normalization**: Avoid data duplication while maintaining query performance
- **Soft Deletes**: `archived` flags instead of hard deletes for seasons/tournaments
- **Timestamps**: Track creation and modification times

## Scale Limits & Capacity

### Supabase Plan Limits

| Resource | Free Plan | Pro Plan ($25/mo) |
|----------|-----------|-------------------|
| Database size | 500 MB | 8 GB (auto-scales to 60 TB) |
| Bandwidth | 10 GB/mo | 250 GB/mo |
| File storage | 1 GB | 100 GB |

### Estimated Data Sizes (Single User)

| Entity | Size Each | Typical Count | Total |
|--------|-----------|---------------|-------|
| Game (with events, players, assessments) | ~10 KB | 100/season | ~1 MB |
| Player | ~0.5 KB | 50 | ~25 KB |
| Team | ~1 KB | 10 | ~10 KB |
| Season | ~1 KB | 5 | ~5 KB |
| Tournament | ~2 KB | 10 | ~20 KB |

**Realistic maximum for power user**: 500 games × 10 KB = **~5-10 MB**

### Practical Limits

| Resource | Limit | Bottleneck |
|----------|-------|------------|
| Games per user | **50,000+** | Free tier (500 MB) can store this easily |
| Players | **1,000+** | No practical limit |
| Events per game | **500+** | UI list rendering, not database |
| Concurrent tabs | **1 recommended** | App doesn't support multi-tab sync |

### Implications

1. **Free tier is sufficient** for any individual coach - database will never exceed 500 MB
2. **UI is the bottleneck**, not Supabase - loading 500+ games in a list is a rendering issue
3. **Multi-user/team accounts** would require Pro Plan and pagination strategies
4. **Bandwidth is generous** - 10 GB/mo covers thousands of sync operations

## Critical: ID Strategy

**App uses prefixed string IDs**, not UUIDs:
```typescript
// src/utils/idGenerator.ts
function generateId(prefix: string): string {
  const timestamp = Date.now();
  const randomPart = generateRandomPart();
  return `${prefix}_${timestamp}_${randomPart}`;  // e.g., "player_1703123456789_a1b2c"
}

// Timestamp extraction for chronological sorting
function extractTimestampFromId(id: string): number {
  const parts = id.split('_');
  return parts.length >= 2 ? parseInt(parts[1], 10) || 0 : 0;
}
```

**Schema uses `text PRIMARY KEY`** for all entity IDs to:
1. Preserve existing IDs during migration (no data transformation needed)
2. Support `extractTimestampFromId()` for chronological sorting
3. Enable offline ID generation (no server round-trip)

**Exception**: `user_id` remains `uuid` as it comes from Supabase Auth.

**Legacy ID Preservation**: Test data and production installations contain IDs that predate the `{prefix}_{timestamp}_{random}` format (e.g., `p1`, `p2`, `player-1745687645300-6fq88`). These legacy IDs MUST be preserved as-is during migration. The new ID format only applies to entities created after the cloud backend is enabled. Schema `text` type accommodates any string ID format.

## Schema Overview

```
users (Supabase Auth)
 ├── teams
 │    └── team_players
 ├── seasons
 ├── tournaments
 │    └── series (jsonb column, not separate table)
 ├── players (master roster)
 ├── personnel
 ├── games
 │    ├── game_players
 │    ├── game_events
 │    ├── player_assessments
 │    └── game_tactical_data
 ├── player_adjustments
 ├── warmup_plans
 ├── user_settings
 ├── user_consents (GDPR compliance)
 ├── subscriptions (Play Store billing; enforcement off, app is free)
 ├── playtime_plans, playtime_plan_links, playtime_game_subs (migration 036)
 ├── account_features (migration 064; per-account feature flags, client read-only)
 ├── playbook_access (migration 065; which playbooks the account may read, client read-only)
 ├── game_themes (migration 066; Pelikirja (Playbook) concepts picked for a game, own rows CRUD)
 ├── drills, training_sessions (migration 071; training planner, own rows CRUD)
 ├── active_time_records (migration 086; Aktiivinen aika measurements, own rows CRUD)
 ├── own_concepts (migration 089; Pelikirja own concepts "Omat", own rows CRUD)
 └── sync_tombstones (migration 059; no client access)
rate_limits (migration 024; Edge Functions only, not user-owned)
playbooks ─── playbook_concepts (migration 065; shared content, not user-owned, read via playbook_access)
          └── playbook_codes (migration 067; club codes, hashes only, no client access)
playbook_code_attempts (migration 067; failed code attempts per user, no client access)
clubs ─┬─ club_members (migration 070; club users, client read-only)
       └─ club_teams ─── team_access (migration 070; coach <-> club team, client read-only)
                    ├─── teams.club_team_id (migration 070; NULL = personal team)
                    ├─── club_invitations (migration 074; club user invites a coach by email, client read-only)
                    ├─── team_access_requests (migration 074; coach asks to join, client read-only)
                    ├─── club_fixtures / club_team_players / club_team_obstacles (migration 075; written by club-sync, client read-only)
clubs ─┬─ club_taso_keys (migration 075; Vault id of the club's Taso key, no client access)
       ├─ club_sync_runs (migration 075; one row per sync run, club users read)
       └─ club_events (migration 076; the club event log, no client access, read via get_club_events)
club_teams ─┬─ club_team_id on players, team_players, games + child rows, playtime plans / links / subs,
            │  training_sessions, player_adjustments (migration 077; NULL = personal; server-set only)
            ├─ club_team_kept_rows (migration 077; a deleted coach account's team rows, read-only)
            └─ club_move_snapshots (migration 078; pre-move backup per coach, service role only, 90 days)
```

## Core Tables

**How to read the blocks below** (the authoritative definitions are the files in `supabase/migrations/`, 000-063):
- **Primary keys**: since migration 013, every user-content table (players, teams, team_players, seasons, tournaments, personnel, games, game_players, game_events, game_tactical_data, player_assessments, player_adjustments, warmup_plans) has `PRIMARY KEY (user_id, id)`, not the `id text PRIMARY KEY` the blocks show. `user_settings` keeps `user_id` as its key; `user_consents` and `subscriptions` keep their own `id`.
- **RLS policies**: since migration 016 the policies use `(select auth.uid()) = user_id` (evaluated once per query), not `auth.uid() = user_id`.
- **`edited_at timestamptz`** (migration 059, newer-edit-wins sync): on players, teams, seasons, tournaments, personnel, user_settings, player_adjustments and warmup_plans. Not shown in each block.
- Other columns added by later migrations are shown in the blocks with their migration number.

### 1. `users` (Managed by Supabase Auth)

Supabase Auth handles user management. We reference `auth.users.id` in our tables.

**Not Created by Us**: Managed by Supabase Auth system
**Referenced by**: All user-owned data via `user_id` column

```sql
-- Reference only, managed by Supabase
auth.users
  id uuid PRIMARY KEY
  email text UNIQUE
  created_at timestamptz
  ...
```

### 2. `teams`

User's teams (multi-team support).

```sql
CREATE TABLE teams (
  id text PRIMARY KEY,  -- Format: team_{timestamp}_{random}
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  color text,
  notes text,
  age_group text,
  game_type text CHECK (game_type IN ('soccer', 'futsal')),
  archived boolean DEFAULT false,

  -- Context binding (optional, for filtering)
  bound_season_id text,           -- References seasons.id (no FK for flexibility)
  bound_tournament_id text,       -- References tournaments.id (no FK)
  bound_tournament_series_id text, -- References tournament_series.id (no FK)

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()

  -- NOTE: LocalDataStore uses composite uniqueness (name + context bindings + gameType)
  -- Database: no uniqueness constraint. 003 dropped teams_name_user_unique; 058 dropped
  -- 011's idx_teams_composite_unique - two devices creating the same team offline give it
  -- different ids, and the index failed the second one's sync forever (review 3.21b).
);

CREATE INDEX idx_teams_user_id ON teams(user_id);
CREATE INDEX idx_teams_archived ON teams(user_id, archived);

-- RLS Policy
ALTER TABLE teams ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own teams"
  ON teams FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `TEAMS_INDEX_KEY` stored as `Record<teamId, Team>` (NOT a JSON array)
- Migration: `Object.values(teamsIndex)` → `teams` table rows
- ID format preserved: `team_1234567890_abcde`
- Client-side ID generation maintained for offline support

### 3. `team_players`

Players within a team (normalized from `TEAM_ROSTERS_KEY`).

**CRITICAL DESIGN NOTE**: The app reuses master roster player IDs across teams. A single player (e.g., `player_123`) can appear on multiple teams. Therefore:
- `player_id` stores the master roster ID (the original player's ID)
- `id` is a generated composite key `{team_id}_{player_id}` ensuring uniqueness
- The same player on different teams = different rows with different `id` values

```sql
CREATE TABLE team_players (
  id text PRIMARY KEY,  -- Format: {team_id}_{player_id} (composite key)
  team_id text NOT NULL REFERENCES teams(id) ON DELETE CASCADE,
  player_id text NOT NULL,  -- Master roster player ID (no FK - graceful degradation)
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  nickname text,
  jersey_number text,
  is_goalie boolean DEFAULT false,
  color text,
  notes text,
  received_fair_play_card boolean DEFAULT false,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),
  -- NOTE: No name uniqueness constraint - app allows duplicate player names within team
  -- Ensure same player can't be added twice to same team
  CONSTRAINT team_players_team_player_unique UNIQUE (team_id, player_id)
);

CREATE INDEX idx_team_players_team_id ON team_players(team_id);
CREATE INDEX idx_team_players_player_id ON team_players(player_id);
CREATE INDEX idx_team_players_user_id ON team_players(user_id);

-- RLS Policy
ALTER TABLE team_players ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own team players"
  ON team_players FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `TEAM_ROSTERS_KEY` object → `team_players` table
- `{ [teamId]: TeamPlayer[] }` → rows with `team_id` foreign key
- **ID Transform**: Original `player.id` becomes `player_id`; new `id` = `{team_id}_{player_id}`
- Same player on multiple teams creates separate rows (different `id`, same `player_id`)
- Denormalize `user_id` for efficient RLS filtering

### 4. `players` (Master Roster)

Global player roster (single-team mode or shared across teams).

```sql
CREATE TABLE players (
  id text PRIMARY KEY,  -- Format: player_{timestamp}_{random}
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  nickname text,
  jersey_number text,
  is_goalie boolean DEFAULT false,
  color text,
  notes text,
  received_fair_play_card boolean DEFAULT false,
  archived boolean NOT NULL DEFAULT false,  -- migration 054
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
  -- NOTE: No name uniqueness constraint - app allows duplicate player names
);

CREATE INDEX idx_players_user_id ON players(user_id);

-- RLS Policy
ALTER TABLE players ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own players"
  ON players FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `MASTER_ROSTER_KEY` JSON array → `players` table rows
- Used when user doesn't have multi-team setup
- `relX`/`relY` fields NOT stored here (ephemeral per-game data)

### 5. `seasons`

Season definitions with full field coverage.

```sql
CREATE TABLE seasons (
  id text PRIMARY KEY,  -- Format: season_{timestamp}_{random}
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  location text,
  location_address text,                  -- venue street address, NULL = name only (migration 082)
  location_lat double precision,           -- venue pin, both-or-neither + range CHECK (migration 082)
  location_lng double precision,           -- 082
  period_count integer CHECK (period_count IN (1, 2)),
  period_duration integer, -- minutes
  start_date date,
  end_date date,
  game_dates date[],
  archived boolean DEFAULT false,
  notes text,
  color text,
  badge text,
  age_group text,

  -- Game type and gender filtering
  game_type text CHECK (game_type IN ('soccer', 'futsal')),
  gender text CHECK (gender IN ('boys', 'girls')),

  -- League configuration
  league_id text,           -- e.g., 'sm-sarja', 'harrastesarja', 'muu'
  custom_league_name text,  -- Only used when league_id = 'muu'

  -- Club season label (calculated from start_date)
  club_season text,         -- e.g., '24/25'

  -- Team placements (jsonb for flexibility)
  team_placements jsonb DEFAULT '{}'::jsonb,  -- { [teamId]: { placement: 1, award?: "Champion", note?: "..." } }

  opponents text[] NOT NULL DEFAULT '{}',  -- Season opponent list (migration 046)
  report_text text,  -- Coach's league report (Sarjaraportti), NULL = none (migration 068)

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()

  -- NOTE: LocalDataStore uses composite uniqueness (name + clubSeason + gameType + gender + ageGroup + leagueId)
  -- Database: no uniqueness constraint. 003 dropped seasons_name_user_unique; 058 dropped
  -- 011's idx_seasons_composite_unique (review 3.21b, as for teams).
);

CREATE INDEX idx_seasons_user_id ON seasons(user_id);
CREATE INDEX idx_seasons_archived ON seasons(user_id, archived);
CREATE INDEX idx_seasons_dates ON seasons(user_id, start_date, end_date);
CREATE INDEX idx_seasons_game_type ON seasons(user_id, game_type);
CREATE INDEX idx_seasons_gender ON seasons(user_id, gender);

-- RLS Policy
ALTER TABLE seasons ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own seasons"
  ON seasons FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `SEASONS_LIST_KEY` JSON array → `seasons` table rows
- `gameDates` string array → PostgreSQL `date[]` array
- `teamPlacements` object → `jsonb` column

### 6. `tournaments`

Tournament definitions with series support.

```sql
CREATE TABLE tournaments (
  id text PRIMARY KEY,  -- Format: tournament_{timestamp}_{random}
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  location text,
  location_address text,                  -- venue street address, NULL = name only (migration 082)
  location_lat double precision,           -- venue pin, both-or-neither + range CHECK (migration 082)
  location_lng double precision,           -- 082
  period_count integer CHECK (period_count IN (1, 2)),
  period_duration integer, -- minutes
  start_date date,
  end_date date,
  game_dates date[],
  archived boolean DEFAULT false,
  notes text,
  color text,
  badge text,
  level text,  -- Legacy single-level field
  age_group text,
  awarded_player_id text, -- No FK constraint (graceful degradation)

  -- Game type and gender filtering
  game_type text CHECK (game_type IN ('soccer', 'futsal')),
  gender text CHECK (gender IN ('boys', 'girls')),

  -- Club season label (calculated from start_date)
  club_season text,         -- e.g., '24/25'

  -- Team placements (jsonb for flexibility)
  team_placements jsonb DEFAULT '{}'::jsonb,  -- { [teamId]: { placement: 1, award?: "Champion", note?: "..." } }

  -- Tournament series (multiple competition levels)
  series jsonb DEFAULT '[]'::jsonb,  -- [{ id: "series_...", level: "Elite", opponents?: ["IPS", ...] }, ...]
                                     -- opponents: the level's team list (like seasons.opponents), no migration

  report_text text,  -- Coach's tournament report (Turnauksen raportti), NULL = none (migration 068)

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()

  -- NOTE: LocalDataStore uses composite uniqueness (name + clubSeason + gameType + gender + ageGroup)
  -- Database: no uniqueness constraint. 003 dropped tournaments_name_user_unique; 058
  -- dropped 011's idx_tournaments_composite_unique (review 3.21b, as for teams).
);

CREATE INDEX idx_tournaments_user_id ON tournaments(user_id);
CREATE INDEX idx_tournaments_archived ON tournaments(user_id, archived);
CREATE INDEX idx_tournaments_dates ON tournaments(user_id, start_date, end_date);
CREATE INDEX idx_tournaments_awarded_player ON tournaments(awarded_player_id);
CREATE INDEX idx_tournaments_game_type ON tournaments(user_id, game_type);
CREATE INDEX idx_tournaments_gender ON tournaments(user_id, gender);

-- RLS Policy
ALTER TABLE tournaments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own tournaments"
  ON tournaments FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `TOURNAMENTS_LIST_KEY` JSON array → `tournaments` table rows
- `awardedPlayerId` → `awarded_player_id` (intentionally no FK for graceful degradation)
- `series[]` array stored as jsonb (rarely queried individually)

### 7. `personnel`

Coaches, trainers, and other team staff.

```sql
CREATE TABLE personnel (
  id text PRIMARY KEY,  -- Format: personnel_{timestamp}_{random}
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  name text NOT NULL,
  role text NOT NULL DEFAULT 'other',  -- PersonnelRole enum: 'head_coach', 'assistant_coach', 'goalkeeper_coach',
                                       -- 'fitness_coach', 'physio', 'team_manager', 'support_staff', 'other'
  email text,
  phone text,
  certifications text[] DEFAULT '{}',  -- e.g., ['UEFA A License', 'First Aid']
  notes text,
  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
  -- No database name constraint (migration 056 dropped personnel_name_user_unique):
  -- the app prevents duplicate names per device; two devices adding the same person
  -- offline both sync.
);

CREATE INDEX idx_personnel_user_id ON personnel(user_id);

-- RLS Policy
ALTER TABLE personnel ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own personnel"
  ON personnel FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `PERSONNEL_KEY` stored as `Record<personnelId, Personnel>` (NOT a JSON array)
- Migration: `Object.values(personnelIndex)` → `personnel` table rows
- Personnel referenced by `gamePersonnel` array in games
- `certifications` stored as PostgreSQL text array

### 8. `games`

Core game records with metadata and scores.

```sql
CREATE TABLE games (
  id text PRIMARY KEY,  -- Format: game_{timestamp}_{random}
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  team_id text REFERENCES teams(id) ON DELETE SET NULL,

  -- Season/Tournament associations (nullable - games can be unassigned)
  season_id text REFERENCES seasons(id) ON DELETE SET NULL,  -- NULLABLE: games can exist without season
  tournament_id text REFERENCES tournaments(id) ON DELETE SET NULL,
  tournament_series_id text,  -- References series within tournament (no FK, stored in tournament.series jsonb)
  tournament_level text,      -- Legacy field, use tournament_series_id for new games

  -- Game metadata
  team_name text NOT NULL,
  opponent_name text NOT NULL,
  game_date date NOT NULL,
  game_time time,
  game_location text,
  home_or_away text NOT NULL DEFAULT 'home' CHECK (home_or_away IN ('home', 'away')),  -- Required; 'home' is common default
  age_group text,

  -- Configuration
  number_of_periods integer NOT NULL DEFAULT 2 CHECK (number_of_periods IN (1, 2)),  -- Required; 2 periods is standard
  period_duration_minutes integer NOT NULL,
  sub_interval_minutes integer,
  demand_factor numeric(4,2) CHECK (demand_factor BETWEEN 0.1 AND 10),  -- App allows 0.1-10 range

  -- Game state
  game_status text NOT NULL DEFAULT 'notStarted' CHECK (game_status IN ('notStarted', 'inProgress', 'periodEnd', 'gameEnd')),
  current_period integer NOT NULL DEFAULT 1,  -- Starts at period 1
  is_played boolean NOT NULL DEFAULT true,  -- LocalDataStore defaults to true for new games
  time_elapsed_in_seconds numeric(10,3),  -- Timer state; 3 decimals matches app precision (123.456)

  -- Score
  home_score integer NOT NULL DEFAULT 0,
  away_score integer NOT NULL DEFAULT 0,

  -- Settings
  show_player_names boolean NOT NULL DEFAULT true,
  game_notes text NOT NULL DEFAULT '',  -- Required in TypeScript, empty string is valid

  -- Game type and gender
  game_type text CHECK (game_type IN ('soccer', 'futsal')),
  gender text CHECK (gender IN ('boys', 'girls')),

  -- League (can override season's league)
  league_id text,
  custom_league_name text,

  -- Personnel assigned to this game (array of personnel IDs)
  game_personnel text[] DEFAULT '{}',

  -- Formation snap points for positioning assistance
  formation_snap_points jsonb,  -- [{ relX: 0.5, relY: 0.3 }, ...]

  -- Overtime/penalty flags (added in migration 021)
  went_to_overtime boolean NOT NULL DEFAULT false,
  went_to_penalties boolean NOT NULL DEFAULT false,

  -- Per-game position label toggle (added in migration 022)
  show_position_labels boolean NOT NULL DEFAULT true,

  -- Optimistic locking version (added in migration 012)
  version integer NOT NULL DEFAULT 1,

  -- Added by later migrations (all written by save_game_with_relations)
  shootout_kicks jsonb,                    -- 032
  player_positions jsonb,                  -- 035: positions played per player
  is_friendly boolean NOT NULL DEFAULT false,  -- 039
  game_notes_ai_meta jsonb,                -- 043: AI provenance of game notes
  captain_id text,                         -- 045: per-game captain (NULL = none)
  field_number text,                       -- 047
  location_lat double precision,           -- 048
  location_lng double precision,           -- 048
  location_address text,                   -- 049
  arrival_buffer_minutes integer,          -- 050: per-game travel overrides
  travel_minutes integer,                  -- 050
  last_write_id text,                      -- 055: sync write identity
  extra_time_periods smallint NOT NULL DEFAULT 0 CHECK (extra_time_periods BETWEEN 0 AND 2),  -- 060
  extra_time_minutes smallint CHECK (extra_time_minutes IS NULL OR extra_time_minutes BETWEEN 1 AND 60),  -- 060

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX idx_games_user_id ON games(user_id);
CREATE INDEX idx_games_team_id ON games(team_id);
CREATE INDEX idx_games_season_id ON games(season_id);
CREATE INDEX idx_games_tournament_id ON games(tournament_id);
CREATE INDEX idx_games_date ON games(user_id, game_date DESC);
CREATE INDEX idx_games_status ON games(user_id, game_status);
CREATE INDEX idx_games_game_type ON games(user_id, game_type);
CREATE INDEX idx_games_gender ON games(user_id, gender);

-- RLS Policy
ALTER TABLE games ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own games"
  ON games FOR ALL
  USING (auth.uid() = user_id);
```

**Foreign Key Behaviors**:
- `season_id`: `SET NULL` - games survive season deletion (can be reassigned)
- `tournament_id`: `SET NULL` - games survive tournament deletion
- `team_id`: `SET NULL` - games survive team deletion (graceful degradation)

**Migration Notes**:
- `SAVED_GAMES_KEY` object keys → `games.id`
- Nested objects (`playersOnField`, `opponents`, `drawings`, etc.) → separate tables
- Empty strings → NULL for all nullable fields (see [Empty String Normalization](#empty-string-normalization) for complete list: `seasonId`, `tournamentId`, `tournamentSeriesId`, `tournamentLevel`, `teamId`, `gameTime`, `gameLocation`, `ageGroup`, `leagueId`, `customLeagueName`; plus `captainId` since migration 045, which reads back as `undefined`)

### 9. `game_players`

Players selected for a game with field positions and bench status.

```sql
CREATE TABLE game_players (
  id text PRIMARY KEY,  -- Can use format: {game_id}_{player_id} for uniqueness
  game_id text NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id text NOT NULL, -- Always the master roster ID (player_{ts}_{random}), NOT composite team_players.id
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Player snapshot (for deleted players and historical accuracy)
  player_name text NOT NULL,
  nickname text,
  jersey_number text,
  is_goalie boolean DEFAULT false,
  color text,
  notes text,                                    -- Player notes at time of game
  received_fair_play_card boolean DEFAULT false, -- Fair play card status

  -- Selection and field status
  is_selected boolean DEFAULT false, -- True if player was selected for this game (part of selectedPlayerIds)
  on_field boolean DEFAULT false,    -- True if player is currently positioned on field
  rel_x double precision, -- Field position (0.0 to 1.0, arbitrary precision)
  rel_y double precision,

  created_at timestamptz DEFAULT now(),

  CONSTRAINT game_players_game_player_unique UNIQUE (game_id, player_id)
  -- NOTE: No on_field→is_selected constraint. Real data has players on field
  -- who were not explicitly in selectedPlayerIds (likely added during game).
  -- Transform layer normalizes: is_selected = true when on_field = true.
);

CREATE INDEX idx_game_players_game_id ON game_players(game_id);
CREATE INDEX idx_game_players_player_id ON game_players(player_id);
CREATE INDEX idx_game_players_on_field ON game_players(game_id, on_field);
CREATE INDEX idx_game_players_is_selected ON game_players(game_id, is_selected);
CREATE INDEX idx_game_players_user_id ON game_players(user_id);  -- RLS performance

-- RLS Policy
ALTER TABLE game_players ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own game players"
  ON game_players FOR ALL
  USING (auth.uid() = user_id);
```

**Design Decision**: No FK constraint on `player_id` allows:
- Players deleted from roster still appear in historical games
- Player names snapshotted for cross-device imports
- Graceful degradation (UI shows snapshot name if player deleted)

**Migration Notes**:
- `AppState.playersOnField` → `game_players` (on_field=true, is_selected=true)
- `AppState.availablePlayers` → `game_players` (one row per player)
- `AppState.selectedPlayerIds` → **Stored via `is_selected` column**: Players in selectedPlayerIds have `is_selected=true`. Players on field are also marked `is_selected=true` (normalized). Reconstruct by filtering `game_players WHERE is_selected = true`.

### 10. `game_events`

Events during a game (goals, substitutions, cards) with **order preservation**.

```sql
CREATE TABLE game_events (
  id text PRIMARY KEY,  -- Format: event_{timestamp}_{random}
  game_id text NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  event_type text NOT NULL CHECK (event_type IN (
    'goal', 'opponentGoal', 'substitution', 'periodEnd', 'gameEnd', 'fairPlayCard', 'note'  -- 'note' since 041
  )),
  time_seconds numeric(10,2) NOT NULL, -- Seconds elapsed (supports 2 decimal precision)

  -- Order index for preserving insertion order (critical for index-based operations)
  order_index integer NOT NULL,  -- 0, 1, 2, ... within game

  scorer_id text,     -- No FK (player may be deleted)
  assister_id text,   -- No FK
  entity_id text,     -- Generic reference (e.g., player who received card)

  -- Match notes (041-043)
  note_text text,     -- 041: required when event_type = 'note'
  period integer,     -- 041
  source text,        -- 041
  tag text,           -- 042: notes only
  ai_meta jsonb,      -- 043: AI provenance, notes only

  created_at timestamptz DEFAULT now(),

  CONSTRAINT game_events_order_unique UNIQUE (game_id, order_index)
);

CREATE INDEX idx_game_events_game_id ON game_events(game_id);
CREATE INDEX idx_game_events_order ON game_events(game_id, order_index);
CREATE INDEX idx_game_events_time ON game_events(game_id, time_seconds);
CREATE INDEX idx_game_events_type ON game_events(game_id, event_type);
CREATE INDEX idx_game_events_user_id ON game_events(user_id);  -- RLS performance

-- RLS Policy
ALTER TABLE game_events ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own game events"
  ON game_events FOR ALL
  USING (auth.uid() = user_id);
```

**Critical: Order Index**
The `order_index` column preserves insertion order for index-based DataStore operations:
- `updateGameEvent(gameId, eventIndex, event)` uses `order_index` to find event
- `removeGameEvent(gameId, eventIndex)` uses `order_index` to identify event
- Events at same `time_seconds` are distinguished by `order_index`

**Migration Notes**:
- `AppState.gameEvents[]` → `game_events` table rows
- Array index becomes `order_index`
- No foreign keys on player references (graceful degradation)

### 11. `player_assessments`

Player performance assessments per game.

```sql
CREATE TABLE player_assessments (
  id text PRIMARY KEY,  -- Format: assessment_{game_id}_{player_id}
  game_id text NOT NULL REFERENCES games(id) ON DELETE CASCADE,
  player_id text NOT NULL, -- No FK (graceful degradation)
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  overall_rating numeric(3,1) CHECK (overall_rating BETWEEN 1 AND 10),

  -- Slider ratings (1-10, step 0.5 in UI)
  intensity numeric(3,1) CHECK (intensity BETWEEN 1 AND 10),
  courage numeric(3,1) CHECK (courage BETWEEN 1 AND 10),
  duels numeric(3,1) CHECK (duels BETWEEN 1 AND 10),
  technique numeric(3,1) CHECK (technique BETWEEN 1 AND 10),
  creativity numeric(3,1) CHECK (creativity BETWEEN 1 AND 10),
  decisions numeric(3,1) CHECK (decisions BETWEEN 1 AND 10),
  awareness numeric(3,1) CHECK (awareness BETWEEN 1 AND 10),
  teamwork numeric(3,1) CHECK (teamwork BETWEEN 1 AND 10),
  fair_play numeric(3,1) CHECK (fair_play BETWEEN 1 AND 10),
  impact numeric(3,1) CHECK (impact BETWEEN 1 AND 10),

  -- Current storage (CLAUDE.md Rule 5): the flat slider columns above are no longer written
  slider_values jsonb,             -- 033: id-keyed map, canonical 1-10 scale
  slider_scale_version smallint,   -- 034: NULL/1 = original 1-10, 2 = interim 1-5, 3 = current

  notes text,
  minutes_played integer,
  created_by text DEFAULT 'coach',
  created_at bigint NOT NULL,  -- Unix timestamp milliseconds (matches TypeScript number)

  CONSTRAINT player_assessments_game_player_unique UNIQUE (game_id, player_id)
);

CREATE INDEX idx_player_assessments_game_id ON player_assessments(game_id);
CREATE INDEX idx_player_assessments_player_id ON player_assessments(player_id);
CREATE INDEX idx_player_assessments_user_id ON player_assessments(user_id);  -- RLS performance

-- RLS Policy
ALTER TABLE player_assessments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own player assessments"
  ON player_assessments FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `AppState.assessments[playerId]` → `player_assessments` rows
- `assessments[id].sliders` → `slider_values` jsonb (migration 033). The flattened columns (`intensity`, ...) are only read as a fallback for older rows

### 12. `game_tactical_data`

Tactical board data (opponents, drawings, ball position).

```sql
CREATE TABLE game_tactical_data (
  id text PRIMARY KEY,  -- Can use game_id as id (1:1 relationship)
  game_id text NOT NULL REFERENCES games(id) ON DELETE CASCADE UNIQUE,
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Opponents
  opponents jsonb DEFAULT '[]'::jsonb, -- [{ id, relX, relY }]

  -- Field drawings
  drawings jsonb DEFAULT '[]'::jsonb, -- [[ { relX, relY }, ... ]]

  -- Tactical board
  tactical_discs jsonb DEFAULT '[]'::jsonb, -- [{ id, relX, relY, type }]
  tactical_drawings jsonb DEFAULT '[]'::jsonb, -- [[ { relX, relY }, ... ]]
  tactical_ball_position jsonb, -- { relX, relY } | null

  -- Interval logs
  completed_interval_durations jsonb DEFAULT '[]'::jsonb, -- [{ period, duration, timestamp }]
  last_sub_confirmation_time_seconds numeric(10,3),  -- Derived from timer; 3 decimals matches app precision

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

CREATE INDEX idx_game_tactical_data_game_id ON game_tactical_data(game_id);
CREATE INDEX idx_game_tactical_data_user_id ON game_tactical_data(user_id);  -- RLS performance

-- RLS Policy
ALTER TABLE game_tactical_data ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own game tactical data"
  ON game_tactical_data FOR ALL
  USING (auth.uid() = user_id);
```

**Design Decision**: Store complex arrays as `jsonb` rather than normalized tables:
- **Why**: These are tightly coupled to a single game
- **Benefit**: Simpler queries, atomic updates, less join overhead
- **Trade-off**: Can't query individual points (not needed)

**Migration Notes**:
- All array fields from `AppState` (opponents, drawings, tactical data) → jsonb columns
- Single row per game for efficient retrieval

### 13. `player_adjustments`

Manual stat adjustments for external games.

```sql
CREATE TABLE player_adjustments (
  id text PRIMARY KEY,  -- Format: adj_{timestamp}_{random} (matches generateId('adj'))
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  player_id text NOT NULL, -- No FK (graceful degradation)
  season_id text REFERENCES seasons(id) ON DELETE SET NULL,
  team_id text,  -- No FK: can be "External" or other non-team values
  tournament_id text REFERENCES tournaments(id) ON DELETE SET NULL,

  external_team_name text,
  opponent_name text,
  score_for integer,
  score_against integer,
  game_date date,
  home_or_away text CHECK (home_or_away IN ('home', 'away', 'neutral')),  -- Allows 'neutral' (unlike games) for external/practice games
  include_in_season_tournament boolean DEFAULT false,  -- Match UI default (false)

  games_played_delta integer DEFAULT 0,
  goals_delta integer DEFAULT 0,
  assists_delta integer DEFAULT 0,
  fair_play_cards_delta integer DEFAULT 0,

  -- 053: positions played (the app's position ids) and the row's own scope.
  -- NULL on rows recorded before 053 = "not recorded"; such rows stay out of
  -- any sport / gender filtered view, as they always did. age_group is kept
  -- for display and export only.
  positions text[],
  game_type text CHECK (game_type IN ('soccer', 'futsal')),
  gender text CHECK (gender IN ('boys', 'girls')),
  age_group text CHECK (age_group IS NULL OR char_length(age_group) <= 16),

  note text,
  created_by text,
  applied_at timestamptz DEFAULT now(),

  created_at timestamptz DEFAULT now()
);

CREATE INDEX idx_player_adjustments_user_id ON player_adjustments(user_id);
CREATE INDEX idx_player_adjustments_player_id ON player_adjustments(player_id);
CREATE INDEX idx_player_adjustments_season_id ON player_adjustments(season_id);
CREATE INDEX idx_player_adjustments_tournament_id ON player_adjustments(tournament_id);

-- RLS Policy
ALTER TABLE player_adjustments ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own player adjustments"
  ON player_adjustments FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `PLAYER_ADJUSTMENTS_KEY` stored as `Record<playerId, PlayerStatAdjustment[]>` (NOT a flat array)
- Migration must flatten: `Object.values(record).flat()` → `player_adjustments` table rows
- Each adjustment already contains `playerId`, so no data loss

### 14. `warmup_plans`

User-customizable warmup plans with section-based content.

```sql
CREATE TABLE warmup_plans (
  id text PRIMARY KEY,  -- Typically 'user_warmup_plan' (single plan per user)
  user_id uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,

  -- Schema version for future migrations
  version integer NOT NULL DEFAULT 1,

  -- Last modification timestamp
  last_modified timestamptz DEFAULT now(),

  -- True if this is the unmodified default template
  is_default boolean DEFAULT false,

  -- Ordered list of sections: [{ id: string, title: string, content: string }]
  sections jsonb DEFAULT '[]'::jsonb,

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now(),

  -- One warmup plan per user
  CONSTRAINT warmup_plans_user_unique UNIQUE (user_id)
);

CREATE INDEX idx_warmup_plans_user_id ON warmup_plans(user_id);

-- RLS Policy
ALTER TABLE warmup_plans ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own warmup plans"
  ON warmup_plans FOR ALL
  USING (auth.uid() = user_id);
```

**TypeScript Interface** (for reference):
```typescript
interface WarmupPlan {
  id: string;
  version: number;
  lastModified: string;  // ISO timestamp
  isDefault: boolean;
  sections: WarmupPlanSection[];
}

interface WarmupPlanSection {
  id: string;
  title: string;
  content: string;  // Free-form text content
}
```

**Migration Notes**:
- `WARMUP_PLAN_KEY` JSON → `warmup_plans` table (single row per user)
- `sections` array stored as jsonb with structure: `[{ id, title, content }]`
- `lastModified` string → `last_modified` timestamptz

### 15. `user_settings`

Application settings per user.

```sql
CREATE TABLE user_settings (
  user_id uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,

  current_game_id text, -- No FK (may reference archived game)
  last_home_team_name text,
  language text DEFAULT 'fi',
  has_seen_app_guide boolean DEFAULT false,
  use_demand_correction boolean DEFAULT false,
  is_drawing_mode_enabled boolean DEFAULT false,

  -- Club season dates (ISO format YYYY-MM-DD, stored as text to match app)
  club_season_start_date text DEFAULT '2000-11-15',  -- Default: November 15th (matches clubSeasonDefaults.ts)
  club_season_end_date text DEFAULT '2000-10-20',    -- Default: October 20th (matches clubSeasonDefaults.ts)
  has_configured_season_dates boolean DEFAULT false,

  -- Added by later migrations
  home_view text CHECK (home_view IS NULL OR home_view IN ('simple', 'dashboard')),  -- 040
  starting_point_name text,              -- 051
  starting_point_address text,           -- 051
  starting_point_lat double precision,   -- 051
  starting_point_lng double precision,   -- 051
  arrival_buffer_minutes integer,        -- 051
  assessments_enabled boolean,           -- 051
  assessment_rating_style text,          -- 051
  assessment_template text,              -- 051
  known_venues jsonb,                    -- 052
  app_layout text CHECK (app_layout IS NULL OR app_layout IN ('basic', 'full')),  -- 062: NULL = never chosen = full
  onboarding_milestones jsonb,           -- 062: {milestone: ISO timestamp}, measurement only
  diagnostics_enabled boolean,           -- 063: NULL = never chosen = on; false = off
  training_settings jsonb CHECK (training_settings IS NULL OR jsonb_typeof(training_settings) = 'object'),
                                         -- 079: {attendanceEnabled, levels: [{id, name}], playerLevels: {playerId: levelId}}
                                         --      also runs: {sessionId: {startedAt, endedAt, done, rating?, savedAt?}} (practice results),
                                         --      merged per run by merge_settings_runs() (088); an update never drops a
                                         --      stored run (trigger user_settings_keep_runs, 088)
  stats_name_style text CHECK (stats_name_style IS NULL OR stats_name_style IN ('full', 'nickname')),
                                         -- 084: player names in statistics; NULL = never chosen = full name

  created_at timestamptz DEFAULT now(),
  updated_at timestamptz DEFAULT now()
);

-- RLS Policy
ALTER TABLE user_settings ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can only access their own settings"
  ON user_settings FOR ALL
  USING (auth.uid() = user_id);
```

**Migration Notes**:
- `APP_SETTINGS_KEY` JSON object → `user_settings` single row per user
- One row per user (upsert pattern)
- Date strings preserved as-is (not converted to integers)
- **Deprecated fields (silently dropped during migration)**:
  - `autoBackupEnabled`, `autoBackupIntervalHours`, `lastBackupTime`, `backupEmail`
  - `encryptionEnabled`, `encryptionPassphrase`, `backupIntervalDays`, `lastBackupAt`
  - These were experimental/unused features in older app versions. Cloud mode has server-side backups.

### 16. `user_consents`

Tracks user consent for Terms of Service and Privacy Policy (GDPR compliance).

```sql
CREATE TABLE user_consents (
  id text PRIMARY KEY,  -- Format: consent_{timestamp}_{random}
  user_id uuid REFERENCES auth.users(id) ON DELETE CASCADE,  -- Nullable since 009; CASCADE since 063 (rows with NULL user_id deleted)
  consent_type text NOT NULL CHECK (consent_type IN ('terms_and_privacy', 'marketing')),
  status text NOT NULL DEFAULT 'granted' CHECK (status IN ('granted', 'withdrawn')),  -- 026
  policy_version text NOT NULL,  -- e.g., '2025-01' for January 2025 policy
  consented_at timestamptz NOT NULL DEFAULT now(),
  ip_address text,  -- Optional: for audit trail
  user_agent text,  -- Optional: browser/device info
  created_at timestamptz DEFAULT now()
);

CREATE INDEX idx_user_consents_user_id ON user_consents(user_id);

-- Unique constraint prevents duplicate consent records for same user/type/version/status
-- (026 replaced the earlier (user_id, consent_type, policy_version) index so a withdrawal
-- can follow a grant). Defense-in-depth: the RPC also uses ON CONFLICT DO NOTHING
ALTER TABLE user_consents
  ADD CONSTRAINT user_consents_user_consent_status_unique
  UNIQUE (user_id, consent_type, policy_version, status);

-- RLS Policy: read-only for users since 031; writes go through record_user_consent() RPC
ALTER TABLE user_consents ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can read their own consents"
  ON user_consents FOR SELECT
  USING (((select auth.uid()) = user_id) AND (user_id IS NOT NULL));
```

**GDPR Compliance Notes**:
- **Consent is demonstrable**: Server-side record with timestamp proves when user agreed
- **Policy versioning**: `policy_version` tracks which version of Terms/Privacy was accepted
- **Re-consent required**: When policies change, check if user has consented to new version
- **Audit trail**: Optional IP/user agent for legal compliance
- **Data retention**: Consent records are deleted WITH the account (owner decision 2026-11-19, privacy policy 2026-11): the FK is `ON DELETE CASCADE` since migration 063 (009 had made it `SET NULL`). "Delete all cloud data" (`clear_all_user_data`) still keeps them, because the account remains. They are included in the data export (`fullBackup.ts`, `account.consentRecords`).

**Usage Pattern**:
- Record consent during sign-up via `record_user_consent()` RPC
- Check consent version on login to detect outdated consent
- Query latest consent for a user: `SELECT * FROM user_consents WHERE user_id = ? AND consent_type = 'terms_and_privacy' ORDER BY consented_at DESC LIMIT 1`

### 17. `subscriptions`

Tracks user subscription status for Play Store billing.

```sql
-- Subscription status enum
CREATE TYPE subscription_status AS ENUM (
  'none',       -- Never subscribed
  'active',     -- Paid and valid
  'cancelled',  -- User cancelled, but period not ended
  'grace',      -- Payment failed, in grace period (7 days)
  'expired'     -- Grace ended, no access
);

CREATE TABLE subscriptions (
  id UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id UUID NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  status subscription_status NOT NULL DEFAULT 'none',

  -- Google Play fields
  google_purchase_token TEXT,
  google_order_id TEXT,
  product_id TEXT,

  -- Period tracking
  period_start TIMESTAMPTZ,
  period_end TIMESTAMPTZ,
  grace_end TIMESTAMPTZ,

  -- Audit
  created_at TIMESTAMPTZ DEFAULT NOW(),
  updated_at TIMESTAMPTZ DEFAULT NOW(),
  last_verified_at TIMESTAMPTZ,

  -- Ensure one subscription per user
  CONSTRAINT unique_user_subscription UNIQUE (user_id)
);

CREATE INDEX idx_subscriptions_user_id ON subscriptions(user_id);
CREATE INDEX idx_subscriptions_status ON subscriptions(status);

-- RLS Policy: Users can only READ their own subscription
-- No INSERT/UPDATE policy - only Edge Functions (service role) can write
ALTER TABLE subscriptions ENABLE ROW LEVEL SECURITY;
CREATE POLICY "Users can read own subscription"
  ON subscriptions FOR SELECT
  USING (auth.uid() = user_id);
```

**RPC Functions**:

```sql
-- Get subscription status (used by app)
CREATE OR REPLACE FUNCTION get_subscription_status()
RETURNS TABLE (
  status subscription_status,
  period_end TIMESTAMPTZ,
  grace_end TIMESTAMPTZ,
  is_active BOOLEAN
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$
BEGIN
  RETURN QUERY
  SELECT
    s.status,
    s.period_end,
    s.grace_end,
    (s.status IN ('active', 'cancelled', 'grace')) AS is_active
  FROM subscriptions s
  WHERE s.user_id = auth.uid();

  IF NOT FOUND THEN
    RETURN QUERY SELECT
      'none'::subscription_status AS status,
      NULL::TIMESTAMPTZ AS period_end,
      NULL::TIMESTAMPTZ AS grace_end,
      FALSE AS is_active;
  END IF;
END;
$$;

GRANT EXECUTE ON FUNCTION get_subscription_status() TO authenticated;

-- Upsert subscription (called by Edge Function with service role)
-- NOT exposed to regular users
CREATE OR REPLACE FUNCTION upsert_subscription(
  p_user_id UUID,
  p_status subscription_status,
  p_google_purchase_token TEXT DEFAULT NULL,
  p_google_order_id TEXT DEFAULT NULL,
  p_product_id TEXT DEFAULT NULL,
  p_period_start TIMESTAMPTZ DEFAULT NULL,
  p_period_end TIMESTAMPTZ DEFAULT NULL,
  p_grace_end TIMESTAMPTZ DEFAULT NULL
)
RETURNS subscriptions
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public
AS $$ ... $$;

REVOKE EXECUTE ON FUNCTION upsert_subscription FROM PUBLIC;
REVOKE EXECUTE ON FUNCTION upsert_subscription FROM authenticated;
```

**Security Model**:
- Users can only **read** their own subscription (RLS)
- Users **cannot** insert/update subscriptions directly
- Only Edge Functions with service role can modify subscriptions
- This prevents subscription tampering from client side

**Usage Pattern**:
- App calls `get_subscription_status()` to check if user has active subscription
- Edge Function (verify-purchase) calls `upsert_subscription()` to update status
- Edge Function (RTDN webhook) calls `upsert_subscription()` for status changes

### 18. Playtime planner tables (migration 036)

Playing-Time Planner plans, plan-to-game links and per-game planned substitutions. Last-write-wins via `save_playtime_plan()` (migration 038).

```sql
CREATE TABLE playtime_plans (
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id         text NOT NULL,
  name       text NOT NULL DEFAULT '',
  archived   boolean NOT NULL DEFAULT false,
  data       jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, id)
);

CREATE TABLE playtime_plan_links (
  user_id      uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  game_id      text NOT NULL,
  plan_id      text NOT NULL,
  plan_game_id text NOT NULL,
  updated_at   timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);

CREATE TABLE playtime_game_subs (
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  game_id    text NOT NULL,
  subs       jsonb NOT NULL DEFAULT '[]'::jsonb,
  updated_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id)
);
-- playtime_plan_links (user_id, plan_id) references playtime_plans (user_id, id) since 038.
-- RLS on all three: (select auth.uid()) = user_id. clear_all_user_data() clears them (037).
```

### 19. `account_features` (migration 064)

Per-account feature flags controlled by the server. The first flag is `pelitapa`
(the hidden Playbook / Pelikirja library; the feature was first called "Pelitapa" and the
stored value stays `pelitapa` for compatibility - the app refers to it as `PLAYBOOK_FEATURE`,
`src/playbook/feature.ts`). Clients can only **read their own rows**; a feature
is granted with SQL / the service role.

```sql
CREATE TABLE account_features (
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  feature    text NOT NULL CHECK (feature ~ '^[a-z][a-z0-9_]{0,63}$'),
  enabled    boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, feature)
);
ALTER TABLE account_features ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON account_features FROM PUBLIC, anon, authenticated;
GRANT SELECT ON account_features TO authenticated;
CREATE POLICY "Users can read their own account features"
  ON account_features FOR SELECT TO authenticated
  USING ((select auth.uid()) = user_id);
-- No INSERT/UPDATE/DELETE policy: only the service role writes.
```

- **Account deletion** removes the rows (FK cascade).
- **`clear_all_user_data()` keeps them**: a granted feature belongs to the account,
  not to the coach's data, and the coach could not re-grant it.
- **Granting a feature** (SQL editor or Management API):
  ```sql
  INSERT INTO account_features (user_id, feature)
  SELECT id, 'pelitapa' FROM auth.users WHERE email = '<coach email>'
  ON CONFLICT (user_id, feature) DO UPDATE SET enabled = true;
  ```
  Revoke with `UPDATE ... SET enabled = false` or `DELETE`. The app re-reads the flags
  after sign-in and when it resumes, and keeps the last answer per user for offline use.
- The client reads them in `src/hooks/useAccountFeatures.ts`.

### 20. Pelikirja (Playbook) collections (migration 065)

Read-only **content** shared with chosen accounts: a playbook is a club's (or our own)
set of Pelikirja (Playbook) concepts, one JSON document per concept in the format of
`src/playbook/types.ts`. Not anyone's data: written only by the service role, read by
accounts that have a `playbook_access` row.

```sql
CREATE TABLE playbooks (
  id         text PRIMARY KEY CHECK (id ~ '^[a-z0-9][a-z0-9_-]{0,63}$'),
  name       text NOT NULL,
  owner_note text,                -- internal (source, permission); not shown in the app
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE playbook_concepts (
  id          text NOT NULL,
  playbook_id text NOT NULL REFERENCES playbooks(id) ON DELETE CASCADE,
  format      text NOT NULL CHECK (format IN ('5v5', '8v8', '11v11')),
  phase       text NOT NULL,
  sort        int  NOT NULL DEFAULT 0,
  data        jsonb NOT NULL CHECK (jsonb_typeof(data) = 'object'),  -- the concept
  version     int  NOT NULL DEFAULT 1,   -- content revision, bumped by the seed script
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (playbook_id, id)
);
CREATE TABLE playbook_access (
  playbook_id text NOT NULL REFERENCES playbooks(id) ON DELETE CASCADE,
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  granted_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (playbook_id, user_id)
);
-- RLS on all three, SELECT policies only; SELECT granted to authenticated, nothing to anon:
--   playbook_access:   (select auth.uid()) = user_id
--   playbooks:         EXISTS (access row for this playbook and auth.uid())
--   playbook_concepts: EXISTS (access row for this playbook_id and auth.uid())
```

- **Content source**: `content/playbook/<playbook>.json` in the repo (validated by
  `src/playbook/__tests__/playbookContent.test.ts`). The app never bundles these files;
  it reads the database.
- **Loading / granting** (staging): `node scripts/playbook/seed-playbook.mjs
  content/playbook/pepo-8v8.json --grant <coach email> --apply` upserts the playbook and
  its concepts (version bumps only on change), deletes concepts removed from the file and
  grants access. Revoke with `DELETE FROM playbook_access WHERE ...`. Coaches can also
  unlock a playbook themselves with a club code (`playbook_codes`, section 22).
- **Account deletion** removes the account's `playbook_access` rows (FK cascade);
  playbooks stay. Deleting a playbook removes its concepts and grants.
- **`clear_all_user_data()` keeps `playbook_access`**: access is granted to the account,
  not part of the coach's data, and the coach could not re-grant it.
- The client reads them in `src/playbook/usePlaybooks.ts` (accounts with the playbook flag `pelitapa`
  flag only), validates every concept and keeps the last answer per user for offline use.

### 21. `game_themes` (migration 066)

The Pelikirja (Playbook) concepts a coach picked for a game ("themes" to go through with the kids),
in pick order. The coach's **own data**, stored **outside the game model** like the
planner's per-game stores (never on `games`, never in the game transforms or
`save_game_with_relations`). Locally: the IndexedDB collection `pelitapaGameThemes` (stored key keeps the original name)
(`GAME_THEMES_KEY`, map gameId -> `[{ playbookId, conceptId }]`); in cloud mode
SyncedDataStore writes it first and queues the push as sync entity `gameThemes`.

```sql
CREATE TABLE game_themes (
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  game_id     text NOT NULL CHECK (length(game_id) BETWEEN 1 AND 200),
  playbook_id text NOT NULL CHECK (length(playbook_id) BETWEEN 1 AND 128),
  concept_id  text NOT NULL CHECK (length(concept_id) BETWEEN 1 AND 128),
  sort        int  NOT NULL DEFAULT 0 CHECK (sort >= 0),   -- pick order, 0-based
  updated_at  timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, game_id, playbook_id, concept_id)
);
-- RLS: FOR ALL TO authenticated USING / WITH CHECK ((select auth.uid()) = user_id).
-- anon: no privileges.

-- Replaces one game's whole selection in one transaction (delete + insert, [] clears).
-- SECURITY INVOKER: RLS applies as for direct writes. At most 12 themes; a repeated
-- concept keeps its first position.
set_game_themes(p_game_id text, p_themes jsonb)  -- [{ "playbookId", "conceptId" }, ...]
```

- **No FK to `games`** (a theme row may reach the cloud before its game, as with the
  planner tables): `SupabaseDataStore.deleteGame` deletes the game's theme rows itself,
  and the app's delete flow (`services/deleteGame.ts`) removes the local entry.
- **No FK to `playbooks`**: a withdrawn `playbook_access` grant must not delete the
  coach's selection; the app shows such a theme as unavailable. The built-in example
  playbook is not in the database.
- **Conflicts**: the whole selection of a game is the unit, last write wins (no edit
  timestamp, the same scope decision as `playtime_game_subs`).
- **Hydration** pulls `game_themes` only for accounts whose playbook flag (`pelitapa`) is known on
  the device; nobody else makes the request. A failed theme read never fails hydration. The
  read is paged (all rows, or an error). The cloud's list wins for every game with no change on
  its way from this device (final review D3, no migration): it replaces the local list, and a
  local list the cloud no longer has is removed when the cloud's game listing has that game.
  Kept: a game whose themes are in the sync queue, a game with a queued own concept, a game
  changed on this device since shortly before the pull. An unreadable queue only fills in
  missing games. Known limit: a queued (offline) theme change still overwrites a newer cloud
  list when it is sent (the queued list wins, as above).
- **An own concept kept as a new copy** (this device's offline edit of a concept deleted on
  another device, 089) takes the old one's place in the upcoming matches' themes, in the cloud
  and on the device (final review D4); played matches keep the old id. A queued theme push
  sends the game's list as stored on the device at push time.
- **`clear_all_user_data()` deletes them** (redefined in 066 = 037 + one DELETE);
  account deletion cascades.

### 22. `playbook_codes` (migration 067)

Club codes that unlock a playbook. The club gives the code to its coaches; a coach types
it in the library ("Enter a club code") and `redeem_playbook_code()` adds the
`playbook_access` row. **Only a hash is stored**: hex sha256 of the normalised code
(upper-case, spaces and dashes removed; the same normalisation in the app, the script and
the function).

```sql
CREATE TABLE playbook_codes (
  code_hash   text PRIMARY KEY CHECK (code_hash ~ '^[0-9a-f]{64}$'),
  playbook_id text NOT NULL REFERENCES playbooks(id) ON DELETE CASCADE,
  label       text,                      -- who / what it was made for; not shown in the app
  expires_at  timestamptz,               -- NULL = no expiry
  max_uses    int CHECK (max_uses IS NULL OR max_uses > 0),   -- NULL = unlimited
  uses        int NOT NULL DEFAULT 0,
  revoked     boolean NOT NULL DEFAULT false,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE playbook_code_attempts (    -- failed redeems per user, current 1 h window
  user_id      uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  failures     int NOT NULL DEFAULT 0,
  window_start timestamptz NOT NULL DEFAULT now()
);
-- Both: RLS on, NO policies, ALL revoked from anon/authenticated (service role only).

-- SECURITY DEFINER, search_path pinned; EXECUTE for authenticated only.
redeem_playbook_code(p_code text) RETURNS json
--   { ok: true, playbook_id, playbook_name }                  granted, one use consumed
--   { ok: true, playbook_id, playbook_name, already: true }   had access; no use consumed
--   { ok: false, error: 'invalid' | 'expired' | 'used_up' | 'revoked' | 'rate_limited' }
```

- **Order of checks**: rate limit (10 failed attempts per user per rolling hour ->
  `rate_limited`), unknown code -> `invalid`, already has access -> `already`, then
  `revoked`, `expired`, `used_up`. Every failure counts towards the limit; a success or
  `already` does not. Its own attempts table, not `rate_limits`: `check_rate_limit()`
  deletes rows older than the caller's window, which would reset a one-hour counter.
- **Concurrency**: the code row is locked (`FOR UPDATE`) while checking and incrementing
  `uses`, so the last use cannot be taken twice.
- **Revoking / expiring** a code stops new redemptions only; access already granted stays
  (delete the `playbook_access` rows to withdraw it).
- **Lifetime**: a playbook's codes go with it; attempts go with the account;
  `clear_all_user_data()` touches neither (not the coach's data, and clearing must not
  reset the attempt limit).
- **Creating a code**: `node scripts/playbook/create-code.mjs --playbook pepo-8v8
  [--label "PEPO P2014 coaches"] [--prefix PEPO] [--max-uses 30] [--expires-days 90]
  [--apply] [--project staging|production]`. It generates a readable code
  (`PEPO-7KQ2-M9XD-4HNA`: optional prefix + 3 groups of 4 from an alphabet without
  0/O/1/I/L), **prints it once** and writes only its hash. Without `--apply` it is a dry
  run (prints the code and the SQL); `--apply` writes to staging unless
  `--project production` is spelled out. A lost code cannot be recovered: revoke it and
  make a new one.
- **Managing** (SQL): `SELECT label, uses, max_uses, expires_at, revoked FROM
  playbook_codes;` / `UPDATE playbook_codes SET revoked = true WHERE label = '...';`
- The client: `src/playbook/playbookCodes.ts` (normalise, call, map the answer to a
  reason; offline / unexpected errors never show server text) and
  `src/playbook/PlaybookCodeSheet.tsx` (the sheet), wired through `usePlaybooks().redeemCode`,
  which fetches the playbooks again after a success.

### 23. Club layer foundation (migrations 070, 072, 074, 075, 076, 077)

Phase 1, first slice of [`club-layer-plan.md`](../../03-active-plans/club-layer-plan.md)
(sections 2, 4.2, 4.3). **Applied to staging only** (not production). Server-owned
and read-only for clients: the operator creates clubs, club users and team access with
SQL; the write RPCs (invitations, requests, removal, leave, enable team) come with the
flows that need them. Additive only.

```sql
CREATE TABLE clubs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  name text NOT NULL,
  taso_club_id text,                    -- UNIQUE when set; NULL = no Taso link
  status text NOT NULL DEFAULT 'pilot', -- pilot | active | suspended | left
  theme jsonb,                          -- { displayName, crestPath, primaryColor, accentColor }
  dpa_signed_at timestamptz, dpa_version text,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE TABLE club_members (             -- the club users; coaches are NOT here
  club_id uuid REFERENCES clubs ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE,
  role text NOT NULL DEFAULT 'club_admin',   -- only 'club_admin'
  verified_by uuid REFERENCES auth.users ON DELETE SET NULL, verified_note text,
  created_at timestamptz, PRIMARY KEY (club_id, user_id, role)
);
CREATE TABLE club_teams (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  club_id uuid REFERENCES clubs ON DELETE CASCADE,
  taso_team_id text,                    -- UNIQUE (club_id, taso_team_id) when set
  name text NOT NULL, category_name text, kit_color text, crest_path text,
  enabled boolean NOT NULL DEFAULT false, last_synced_at timestamptz, created_at timestamptz
);
CREATE TABLE team_access (              -- THE permission: coach <-> club team
  club_team_id uuid REFERENCES club_teams ON DELETE CASCADE,
  user_id uuid REFERENCES auth.users ON DELETE CASCADE,
  source text NOT NULL,                 -- invite | request | operator
  granted_by uuid REFERENCES auth.users ON DELETE SET NULL, granted_at timestamptz,
  PRIMARY KEY (club_team_id, user_id)
);
ALTER TABLE teams ADD COLUMN club_team_id uuid REFERENCES club_teams ON DELETE RESTRICT;
```

- **Read rules** (SELECT policies only; all four tables `REVOKE ALL` from anon/authenticated,
  `GRANT SELECT` to authenticated):
  - `clubs`: a club user of the club, or a coach with access to any of its teams;
  - `club_members`: the club's own club users;
  - `club_teams`: a coach with access to the team, or a club user of its club;
  - `team_access`: a coach's own rows; a club user reads every row of the club's teams.
- **Helpers** `club_is_admin(club_id)`, `club_has_access(club_id)`,
  `club_team_is_admin(club_team_id)`, `club_team_has_access(club_team_id)` (reads),
  `club_team_can_write(club_team_id)` (writes): SECURITY DEFINER,
  `search_path = ''`, answer only for the caller (`auth.uid()`), EXECUTE for authenticated
  (not anon). They read the access tables without RLS (no policy recursion).
- **Club status**: `pilot` / `active` clubs give their club users and coaches access. A
  `suspended` club stays readable to its club users **and coaches**, read-only (the app
  shows a "club paused" notice, `isClubPaused`). The read helpers answer for a suspended
  club; every write path uses `club_team_can_write(club_team_id)` (access + `pilot`/`active`),
  so far the `teams.club_team_id` guard; the team-owned RLS must use it too. A `left` club
  is invisible to everyone.
- **Account deletion vs team-owned data** (owner decision 2026-12-04): data a coach created
  for a club team stays with the team (shown as a former coach); only personal data is
  deleted. **Not yet enforced:** `teams.user_id` still cascades from `auth.users`, so a
  club-linked team row goes with its creator's account today; the team-owned owner columns
  and the delete-account change come in a later migration (plan 4.4).
- **`teams.club_team_id` guard** (trigger `teams_guard_club_link`): a client may set it only
  from NULL to a club team it may write (`club_team_can_write`); changing or clearing it is service-role only.
  The FK is `RESTRICT` so deleting a club team cannot turn team-owned rows into personal
  ones. Personal teams (NULL) are untouched; their RLS is unchanged. The team-owned RLS on
  `teams`, `players`, `games` and the rest (plan 4.3, last bullet) is **not** in 070.
- **Lifetime**: `club_members` / `team_access` go with the account; `clear_all_user_data()`
  keeps them (access is given by the club).
- **App**: `DataStore.getClubAccess()` (Supabase: four reads, RLS-filtered; local: empty;
  Synced: from the cloud store, never queued), reached only through
  `src/club/clubAccess.ts` `loadClubAccess()`, which answers empty without a network call
  unless the account has the `club_layer` flag (`account_features`, `src/club/feature.ts`).
- **Coaches' names and emails (migration 072, staging only):** `get_club_coaches(p_club_id)`
  returns `user_id`, sign-in `email` and profile `name` (user metadata `name`, else
  `full_name`; NULL when unset) of every account with a `team_access` row in the club, and
  only to a club user of that club (`club_is_admin`, so also while suspended; nothing for
  a club that left). Everyone else gets zero rows; anon has no EXECUTE. SECURITY DEFINER
  (it reads `auth.users`), `search_path = ''`, read-only. App: `DataStore.getClubCoaches()`
  for the club user's "Seuran hallinta" view (`src/club/ClubAdminView.tsx`).
- **Invitations, requests, removal (migration 074, staging only):** tables
  `club_invitations` (club, team, lower-case `email`, optional `name`, `status`
  pending/accepted/declined/revoked, `expires_at` = 14 days; one pending per team + email)
  and `team_access_requests` (team, coach, `status` pending/approved/rejected/withdrawn;
  one pending per team + coach). Clients: SELECT only (club users their club's rows, a
  coach their own requests). Every write is a SECURITY DEFINER RPC answering
  `{ok}` / `{ok:false, error}`: club user (pilot/active club only, else `paused`):
  `club_invite_coach`, `club_cancel_invitation`, `club_decide_request` (approve inserts
  `team_access` source `request`), `club_remove_coach` (deletes the access row only;
  team-owned data stays); read `get_club_pending` (also while suspended). Coach:
  `get_my_club_invitations` / `respond_club_invitation` (matched to the caller's
  **verified** sign-in email; accept inserts `team_access` source `invite`),
  `search_join_clubs` (pilot/active clubs, >= 3 characters, max 10, id + name),
  `get_join_club_teams` (enabled teams, names only), `request_team_access` (7-day wait
  after a rejection), `withdraw_team_access_request`, `get_my_team_access_requests`.
  Rate limits via `check_rate_limit`. `get_club_coaches` falls back to the accepted
  invitation's `name`. No email is sent yet (TODOs in 074: Resend from an Edge Function
  needs the owner's `RESEND_API_KEY`). App: `src/club/clubActions.ts`,
  `useClubInvitations.ts`, `ClubAdminView.tsx`, `ClubInvitationsCard.tsx`, `ClubJoinView.tsx`.
- **Taso key and sync (migration 075, staging only):** `club_taso_keys` (one per club: the
  Vault `secret_id`, `set_by`, `set_at`, `state` ok/key_rejected/unavailable, `last_ok_at`;
  no client grant; deleting a row deletes the Vault secret), `club_fixtures` (PK club team +
  `taso_match_id`: date, time, status, home/away, opponent, venue name/city/lat/lon,
  league/tournament + competition id/name, category, group, period count/length, full- and
  half-time score, `content_hash`, `removed_at`), `club_team_players` (first name, last name,
  shirt number only), `club_team_obstacles` (date range + description) and `club_sync_runs`
  (trigger, outcome, counts, `mock`; one unfinished run per club). Clients: SELECT only -
  fixtures/players/obstacles for a coach of the team or a club user of its club, runs for
  the club's club users. Every write is a service-role-only RPC used by the `club-sync` Edge
  Function: `club_taso_set_key` / `club_taso_get_key` / `club_taso_remove_key`,
  `club_sync_begin` (lock + per-trigger interval), `club_sync_finish`,
  `club_sync_upsert_teams` (new Taso teams arrive disabled), `club_sync_apply_team`
  (change-only upsert; a row is marked removed only when the answer was complete and
  non-empty; fixtures older than 365 days and players removed 30+ days ago are deleted).
  Client read `get_club_taso_status(p_club_id)`: the club user gets connected, state, who
  saved the key (name or email), the last run and counts; a coach of the club gets the
  state only; never the key. Also `games.taso_match_id` (nullable; the fixture a game was
  created from; the save RPC writes it on insert only) and `teams.club_team_id` written by
  the app when a coach's team for a club team is created from a fixture. App:
  `src/club/clubTaso.ts`, `useClubTaso.ts`, `ClubTasoSection.tsx`, `ClubFixturesCard.tsx`,
  `fixtureGame.ts`.
- **Club event log (migration 076, staging only):** `club_events` (club, `at`, `kind`, actor /
  team / target user ids without FKs, the invited email on invitation rows, `detail` for sync
  runs: trigger, outcome, error kind, counts, mock). RLS on, no client grant or policy. It is
  written only by SECURITY DEFINER triggers on `club_taso_keys`, `club_invitations`, `team_access`,
  `team_access_requests` and `club_sync_runs`, through `club_event_log` (not callable by clients).
  Read: `get_club_events(p_club_id, p_limit = 50, p_before)`, for club users only, newest first,
  max 100, with names resolved. `club_events_cleanup()` deletes rows older than 12 months
  (pg_cron `club-events-retention`). Also `club_sync_scheduled_clubs()` (the daily job's club list)
  and `club_taso_remove_key(p_club_id, p_removed_by)`; both are service role only. App:
  `ClubEventsSection.tsx`.
- **Link an own team (migration 077, staging only):** nullable owner column `club_team_id`
  (FK `club_teams`, `ON DELETE RESTRICT`) on `players`, `team_players`, `games`, `game_players`,
  `game_events`, `player_assessments`, `game_tactical_data`, `playtime_plans`,
  `playtime_plan_links`, `playtime_game_subs`, `training_sessions`, `player_adjustments`, and
  `players.taso_player_id`. `BEFORE INSERT OR UPDATE` triggers `club_owner` derive the owner of a
  NEW record from its team (or game, or `data.teamId` for plans) while the creator still has
  access, and keep the old value on UPDATE: no client sets, changes or clears it. A roster row of
  a linked team hands its player to the team. `club_link_own_team(p_team_id, p_club_team_id,
  p_mode 'forward'|'history', p_player_links, p_game_links, p_dry_run = true)`: the move, one
  transaction, idempotent, only NULL -> the club team; validates every player / fixture match;
  logs `team_linked` (counts only). Account deletion: `BEFORE DELETE ON auth.users` copies the
  account's team-owned rows into `club_team_kept_rows` (JSON without `user_id`; SELECT for the
  team's coaches and the club user) before the cascade. `clear_all_user_data` skips rows with
  `club_team_id` set. A second coach may link into the same club team: `players.club_player_ref`
  marks the rows of one person (same Taso player, or same name + shirt number); a game that is
  the same match as one already in the club team (same Taso match, or same date + opponent) stays
  the coach's own (`conflict_game_ids` in the answer). No new policy on the existing tables yet (co-coach / club user access is the
  team-owned shared-data part). App: `src/club/linkTeam.ts`, `ClubLinkTeamView.tsx`.
- **Pre-move backup (migration 078, staging only):** `club_move_snapshots(id, user_id -> auth.users
  ON DELETE CASCADE, club_team_id, team_id, mode, counts, row_count, rows jsonb, created_at,
  restored_at)`. RLS on, no policy, no grant to anon / authenticated: readable by the service role
  only (MatchOps support). `club_link_own_team` (re-created: 077 body + one block) writes a snapshot
  of exactly the rows the move re-owns, as they were, after its checks and before any UPDATE, in
  the same transaction (no snapshot, no move); a dry run or a rerun that changes nothing writes
  none; the answer carries `snapshot` (its id). `club_move_snapshots_cleanup()` deletes snapshots
  older than 90 days (pg_cron `club-move-snapshots-retention`, 03:25 daily). The account's
  snapshots are deleted with the account (FK cascade). `club_move_snapshot_restore(p_snapshot_id)`
  (service role only) puts the re-owned rows back as personal data (`club_team_id` NULL, Taso links
  cleared) and stamps `restored_at`. The coach's own copy is the "Lataa kopio" download (full
  backup format) in the move summary (`ClubLinkTeamView.tsx`).
- **Smoke**: `scripts/supabase-staging-smoke.sh` section 10 (skipped until 070 is applied;
  the 072 checks until 072 is), section 12 (074), section 13 (075, the function in mock mode),
  section 14 (076), section 15 (077) and section 16 (078). Fictional test club:
  `scripts/seed-club-layer-staging.sh`.

### 24. `drills` and `training_sessions` (migrations 071, 073, 079, 080, 081)

The training planner (Harjoitukset; plan `docs/03-active-plans/training-planner-plan.md`).
The coach's **own** drills and dated sessions, one row per record. A session's blocks
(harjoitteet: `activity` and `groups` parts with models same / rotate / coachMoves, each a
snapshot copy of the drill it used; the pre-079 `stations` and `warmup` blocks are converted
on read by `normalizeBlock`, never rewritten server-side) and its
attendance, and a drill's diagram / equipment / coaching points, are **JSONB inside the
row** (nothing queries them server-side; one row keeps a save atomic). Locally: the
IndexedDB collections `trainingDrills` / `trainingSessions` (maps id -> record); in cloud
mode SyncedDataStore writes locally first and queues sync entities `drill` /
`trainingSession`. Transforms: `src/training/transforms.ts` (`''` <-> NULL, `??`
defaults), every read normalized by `src/training/types.ts`.

```sql
CREATE TABLE drills (
  user_id uuid REFERENCES auth.users ON DELETE CASCADE, id text,
  name text NOT NULL, category text NOT NULL DEFAULT 'other',      -- 12 fixed categories (081 adds finishing, game)
  duration_minutes int NOT NULL DEFAULT 0, description text,
  coaching_points jsonb NOT NULL DEFAULT '[]', equipment jsonb NOT NULL DEFAULT '[]',
  diagram jsonb,                                                    -- { v: 2, area, players, objects, arrows, zones, texts, teams? } (v 1 read as v 2)
  game_type text NOT NULL DEFAULT 'soccer', is_favorite boolean NOT NULL DEFAULT false,
  source text NOT NULL DEFAULT 'own',                               -- 'own' | 'club:<bankId>' (starter drills are never stored)
  age_groups text[], created_at, updated_at, edited_at timestamptz,
  player_count_min int, player_count_max int,                       -- migration 073: 1-99, min <= max, NULL = open end
  focus_tags text[] NOT NULL DEFAULT '{}',                          -- migration 073: fixed ids (passing, ...) + own tags, <= 20
  points_heading text,                                              -- migration 080; no longer read or written since 085
  technical_points jsonb, tactical_points jsonb,                    -- migration 085: "Tekninen sisältö" / "Taktinen sisältö" lists, NULL = none
  PRIMARY KEY (user_id, id)
);
CREATE TABLE training_sessions (
  user_id uuid REFERENCES auth.users ON DELETE CASCADE, id text,
  team_id text,                                                     -- 079: NULL = the whole age group (was NOT NULL)
  season_id text, session_date date NOT NULL,
  start_time text,                                                  -- 'HH:MM'
  duration_minutes int,                                             -- only when overridden
  location text, theme text, coach_ids text[] NOT NULL DEFAULT '{}',
  status text NOT NULL DEFAULT 'planned',                           -- planned | done | cancelled
  blocks jsonb NOT NULL DEFAULT '[]',
  attendance jsonb NOT NULL DEFAULT '[]',                           -- [{ playerId, status: present|absent|late|excused }]
  next_note text, linked_game_id text, created_at, updated_at, edited_at timestamptz,
  expected_count int CHECK (expected_count IS NULL OR expected_count BETWEEN 0 AND 200),  -- 079: group sizing
  PRIMARY KEY (user_id, id)
);
-- RLS: FOR ALL TO authenticated USING / WITH CHECK ((select auth.uid()) = user_id). anon: none.
```

- **No FKs** to teams / seasons / players / personnel / games (a record may reach the
  cloud before what it points at; a deleted team leaves its sessions as "no team").
- **085** (Treenit r29 O10): `drills.technical_points` / `drills.tactical_points`, two optional
  JSONB arrays beside the Painopisteet (`coaching_points`): different content, each under its own
  heading. `points_heading` (080) is no longer read or written (kept until a CONTRACT migration).
- **081** (iteration 1 PR 4): the `category` CHECK gets `finishing` and `game` (a superset; the
  app shows the categories on seven shelves, e.g. Maalinteko, Pelit).
- **080** (iteration 1 PR 3): `drills.points_heading`, the heading of the goals list
  (`coaching_points`). The diagram version 2 (more objects, rotation, curved / numbered arrows,
  circle / line zones, texts, team colours) needed no column: `diagram` is checked only as a
  JSON object.
- **079** (iteration 1 PR 2): `team_id` optional, `expected_count`, and the coach's training
  settings in `user_settings.training_settings` (levels are training-local: no column on
  `players`). A team-less session is not moved by the club-link functions (077 / 078 select
  by `team_id`).
- **Conflicts**: the non-game rule of migration 059 (newer edit wins, deleted stays
  deleted): both tables have `edited_at`, the 059 triggers, and are in
  `sync_write_check`'s allow-list (071 replaces that function).
- **Hydration** pulls them only for accounts whose `training` flag is known on the device.
- **`clear_all_user_data()` deletes them** (redefined in 071 = 066 + two DELETEs). Account
  deletion cascades.
- **Not yet** (later training PRs): the full backup / local <-> cloud migration and the
  cross-device deletion pass do not cover them; the `training` flag must stay off outside
  testing until they do.

### 24b. `active_time_records` (migration 086)

Aktiivinen aika (active time): the coach's own clock for how much of a practice the drills
were running. It never measures players. One row per measurement; the app model and its
rules are in `src/training/activeTime.ts`.

```sql
CREATE TABLE active_time_records (
  user_id          uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id               text NOT NULL,                     -- 1..200 chars, client-generated
  source           text NOT NULL DEFAULT 'clock',     -- 'clock' (stand-alone) | 'run' (a plan's run view)
  started_at       timestamptz NOT NULL,
  ended_at         timestamptz NOT NULL,              -- CHECK ended_at >= started_at
  pauses           jsonb NOT NULL DEFAULT '[]',       -- [{from, to, kind?}] epoch ms; at most 500 (edited times after an edit)
  blocks           jsonb NOT NULL DEFAULT '[]',       -- plan runs: [{blockIndex, at, name, kind}]; at most 120
  planned_minutes  int,                               -- stand-alone clock: the set length, 1..600
  session_id       text,                              -- the attached practice; NOT a foreign key
  team_id          text,
  age_group        text,                              -- snapshot for the 80 % target rule, <= 50 chars
  created_at       timestamptz NOT NULL DEFAULT now(),
  updated_at       timestamptz NOT NULL DEFAULT now(),
  edited_at        timestamptz,                       -- the sync clock (059), not the measurement edit
  original         jsonb,                             -- 087: the raw {startedAt, endedAt, pauses}, set on the first edit; NULL = not edited
  measure_edited_at timestamptz,                      -- 087: when the coach last saved an edit
  PRIMARY KEY (user_id, id)
);
-- idx_active_time_records_user_started (user_id, started_at)
```

- **"Muokkaa mittausta" (087)**: an edit writes the edited times into `pauses` / `ended_at` (every
  reader shows them) and keeps the raw measurement once in `original`; "Palauta alkuperäinen
  mittaus" writes it back and sets `original` NULL. Each pause may carry `kind` (`coach`,
  `rastiStart`, `rastiChange`, `break`, `added`). The app always sends both 087 columns; a pre-087
  client's upsert has no such keys, and PostgREST updates only the payload's columns, so its re-save
  keeps `original` (staging smoke test, section 11b).

- **Transforms**: `activeTimeRecordToDb` / `activeTimeRecordFromDb` (`src/training/transforms.ts`):
  epoch ms <-> timestamptz; empty optional text -> NULL (Rule 1); read ends in
  `normalizeActiveTimeRecord`.
- **`session_id` is not a FK** on purpose: deleting a practice keeps its measurement (the
  app detaches it), and a record may reach the cloud before its practice.
- **RLS** own rows only, anon no privileges. **Sync**: the 059 non-game rule (`edited_at`,
  both triggers, `sync_write_check` allow-list - 086 replaces it as 071 + the table).
- **Lifetime**: `clear_all_user_data()` deletes it (086 replaces it: the current body - 077's
  with the club layer, 071's without - plus one DELETE); account deletion cascades.
- **Covered by** the full backup (schema 3, written only when there are measurements), the
  local <-> cloud migrations, hydration and the cross-device deletion pass (the shared entity
  list, `src/datastore/syncedEntities.ts`).

### 24c. `own_concepts` (migration 089)

Pelikirja own concepts ("Omat", Issue #1270): the coach's own copies of a MatchOps or club
concept ("Kopioi omaksi konseptiksi"), later also concepts made from scratch. Never shared. The
app model and its rules are in `src/playbook/ownConcepts.ts`.

```sql
CREATE TABLE own_concepts (
  user_id     uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  id          text NOT NULL,          -- 1..200 chars, client-generated
  title       text NOT NULL,          -- 1..36 chars (trimmed)
  format      text NOT NULL,          -- '5v5' | '8v8' | '11v11'; fixed after creation
  sport       text,                   -- NULL = football, 'futsal' = the futsal court
  phase       text NOT NULL,          -- 1..100 chars
  body        jsonb NOT NULL,         -- {players, steps, question?, tags?}; object, <= 64 KB
  source      text,                   -- 'copy:<playbookId>/<conceptId>' for a copy; NULL from scratch
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  edited_at   timestamptz,            -- the sync clock (059)
  PRIMARY KEY (user_id, id)
);
```

- **Transforms**: `ownConceptToDb` / `ownConceptFromDb` (`src/playbook/ownConcepts.ts`): the
  concept's id / title / format / sport / phase are columns, the rest is `body`; absent sport ->
  NULL (Rule 1); read ends in `validateConcept` (an invalid row is skipped, never shown).
- **Match themes** point at an own concept as `game_themes (playbook_id 'own', concept_id)`; no
  change to 066. A deleted own concept leaves upcoming matches and shows as "(poistettu)" on
  played ones (app rule).
- **RLS** own rows only, anon no privileges. **Sync**: the 059 non-game rule (`edited_at`, both
  triggers, `sync_write_check` allow-list - 089 replaces it as 086 + the table).
- **Lifetime**: `clear_all_user_data()` deletes it (089 replaces it: 086's body - its 077 or 071
  variant - plus one DELETE); account deletion cascades.
- **Covered by** the full backup (schema 4, written only when there are own concepts), the
  local <-> cloud migrations, hydration and the cross-device deletion pass.

### 25. Service tables (no client access)

```sql
-- Deletion record for newer-edit-wins sync (migration 059). Only the SECURITY DEFINER
-- sync functions touch it; RLS enabled and ALL revoked from anon/authenticated.
CREATE TABLE sync_tombstones (
  user_id    uuid NOT NULL REFERENCES auth.users(id) ON DELETE CASCADE,
  table_name text NOT NULL,
  row_id     text NOT NULL,
  deleted_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, table_name, row_id)
);

-- Distributed rate limiting for Edge Functions via check_rate_limit() (migration 024).
-- RLS enabled with no policies: only the service role reaches it.
CREATE TABLE rate_limits (
  key text PRIMARY KEY,
  count int NOT NULL DEFAULT 1,
  window_start timestamptz NOT NULL DEFAULT now()
);
```

### Timer State: LOCAL ONLY

**Timer state is NOT stored in Supabase.** It remains in local storage because:
- **Ephemeral session data**: Only needed during active game
- **High update frequency**: Every second during play
- **Not critical to sync**: Timer restored from `time_elapsed_in_seconds` on games table
- **Cost considerations**: Frequent writes increase Supabase costs

The `games.time_elapsed_in_seconds` column stores the last known timer value for game restoration.

---

## Transaction Strategy: RPC Functions

Multi-table operations (especially game creation/updates) require atomic transactions.
Supabase doesn't support client-side multi-table transactions, so we use **RPC functions**.

### Game Save Transaction

```sql
-- Function to atomically save a game with all related data
-- SECURITY: Uses auth.uid() for all operations - ignores client-provided user_id
-- NOTE: SET search_path prevents privilege escalation attacks
CREATE OR REPLACE FUNCTION save_game_with_relations(
  p_game jsonb,
  p_players jsonb[],         -- Array of player records
  p_events jsonb[],          -- Array of event records
  p_assessments jsonb[],     -- Array of assessment records
  p_tactical_data jsonb
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp  -- REQUIRED: Prevents search_path injection
AS $$
DECLARE
  v_game_id text;
  v_user_id uuid;
BEGIN
  -- CRITICAL: Get authenticated user ID from Supabase Auth
  -- This ensures user cannot write to another user's data
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Extract game ID
  v_game_id := p_game->>'id';

  -- Verify ownership: if game exists, must belong to current user
  IF EXISTS (SELECT 1 FROM games WHERE id = v_game_id AND user_id != v_user_id) THEN
    RAISE EXCEPTION 'Access denied: game belongs to another user';
  END IF;

  -- Override user_id in payload with authenticated user
  -- This prevents client from injecting another user's ID
  p_game := jsonb_set(p_game, '{user_id}', to_jsonb(v_user_id::text));

  -- Upsert game (CRITICAL: List ALL updatable columns explicitly)
  INSERT INTO games SELECT * FROM jsonb_populate_record(null::games, p_game)
  ON CONFLICT (id) DO UPDATE SET
    team_id = EXCLUDED.team_id,
    season_id = EXCLUDED.season_id,
    tournament_id = EXCLUDED.tournament_id,
    tournament_series_id = EXCLUDED.tournament_series_id,
    tournament_level = EXCLUDED.tournament_level,
    team_name = EXCLUDED.team_name,
    opponent_name = EXCLUDED.opponent_name,
    game_date = EXCLUDED.game_date,
    game_time = EXCLUDED.game_time,
    game_location = EXCLUDED.game_location,
    home_or_away = EXCLUDED.home_or_away,
    age_group = EXCLUDED.age_group,
    number_of_periods = EXCLUDED.number_of_periods,
    period_duration_minutes = EXCLUDED.period_duration_minutes,
    sub_interval_minutes = EXCLUDED.sub_interval_minutes,
    demand_factor = EXCLUDED.demand_factor,
    game_status = EXCLUDED.game_status,
    current_period = EXCLUDED.current_period,
    is_played = EXCLUDED.is_played,
    time_elapsed_in_seconds = EXCLUDED.time_elapsed_in_seconds,
    home_score = EXCLUDED.home_score,
    away_score = EXCLUDED.away_score,
    show_player_names = EXCLUDED.show_player_names,
    game_notes = EXCLUDED.game_notes,
    game_type = EXCLUDED.game_type,
    gender = EXCLUDED.gender,
    league_id = EXCLUDED.league_id,
    custom_league_name = EXCLUDED.custom_league_name,
    game_personnel = EXCLUDED.game_personnel,
    formation_snap_points = EXCLUDED.formation_snap_points,
    updated_at = now();

  -- Delete and re-insert players (only for this user's game)
  DELETE FROM game_players WHERE game_id = v_game_id AND user_id = v_user_id;
  -- Inject user_id AND game_id into each player record (override client values)
  INSERT INTO game_players
  SELECT * FROM jsonb_populate_recordset(null::game_players,
    (SELECT jsonb_agg(
      jsonb_set(
        jsonb_set(elem, '{user_id}', to_jsonb(v_user_id::text)),
        '{game_id}', to_jsonb(v_game_id)  -- Force correct game_id
      )
    )
    FROM unnest(p_players) elem));

  -- Delete and re-insert events (inject user_id AND game_id)
  DELETE FROM game_events WHERE game_id = v_game_id AND user_id = v_user_id;
  INSERT INTO game_events
  SELECT * FROM jsonb_populate_recordset(null::game_events,
    (SELECT jsonb_agg(
      jsonb_set(
        jsonb_set(elem, '{user_id}', to_jsonb(v_user_id::text)),
        '{game_id}', to_jsonb(v_game_id)  -- Force correct game_id
      )
    )
    FROM unnest(p_events) elem));

  -- Upsert assessments (inject user_id AND game_id)
  DELETE FROM player_assessments WHERE game_id = v_game_id AND user_id = v_user_id;
  INSERT INTO player_assessments
  SELECT * FROM jsonb_populate_recordset(null::player_assessments,
    (SELECT jsonb_agg(
      jsonb_set(
        jsonb_set(elem, '{user_id}', to_jsonb(v_user_id::text)),
        '{game_id}', to_jsonb(v_game_id)  -- Force correct game_id
      )
    )
    FROM unnest(p_assessments) elem));

  -- Upsert tactical data (inject user_id AND game_id)
  p_tactical_data := jsonb_set(
    jsonb_set(p_tactical_data, '{user_id}', to_jsonb(v_user_id::text)),
    '{game_id}', to_jsonb(v_game_id)  -- Force correct game_id
  );
  -- Upsert tactical data (CRITICAL: List ALL updatable columns explicitly)
  INSERT INTO game_tactical_data SELECT * FROM jsonb_populate_record(null::game_tactical_data, p_tactical_data)
  ON CONFLICT (game_id) DO UPDATE SET
    opponents = EXCLUDED.opponents,
    drawings = EXCLUDED.drawings,
    tactical_discs = EXCLUDED.tactical_discs,
    tactical_drawings = EXCLUDED.tactical_drawings,
    tactical_ball_position = EXCLUDED.tactical_ball_position,
    completed_interval_durations = EXCLUDED.completed_interval_durations,
    last_sub_confirmation_time_seconds = EXCLUDED.last_sub_confirmation_time_seconds,
    updated_at = now();

END;
$$;

-- Restrict execute to authenticated users only
REVOKE ALL ON FUNCTION save_game_with_relations FROM PUBLIC;
GRANT EXECUTE ON FUNCTION save_game_with_relations TO authenticated;
```

**CRITICAL: Payload Field Requirements**

The RPC function uses `jsonb_populate_record` which requires each JSON object to include ALL required columns. The transform layer (client-side) MUST inject these fields before calling RPC:

| Table | Required Fields to Inject |
|-------|--------------------------|
| `games` | `id`, `user_id` (from auth.uid()) |
| `game_players` | `id` (format: `{game_id}_{player_id}`), `user_id`, `game_id` |
| `game_events` | `id`, `user_id`, `game_id`, `order_index` |
| `player_assessments` | `id` (format: `assessment_{game_id}_{player_id}`), `user_id`, `game_id` |
| `game_tactical_data` | `id` (can be same as `game_id`), `user_id`, `game_id` |

Example transform:
```typescript
// In transformGameToTables()
players: game.playersOnField.map((p) => ({
  id: `${gameId}_${p.id}`,           // Generated composite key
  game_id: gameId,                    // Injected
  user_id: userId,                    // Injected (from auth context)
  player_id: p.id,
  player_name: p.name,
  // ... other fields
})),
```

### Usage from Client

```typescript
// SupabaseDataStore.ts
async saveGame(gameId: string, game: AppState): Promise<AppState> {
  const tables = transformGameToTables(gameId, game, this.userId!);

  const { data, error } = await this.client!.rpc('save_game_with_relations', {
    p_game: tables.game,
    p_players: tables.players,
    p_events: tables.events,
    p_assessments: tables.assessments,
    p_tactical_data: tables.tacticalData,
  });

  if (error) throw new StorageError(`Failed to save game: ${error.message}`);
  return game;
}
```

### Personnel Cascade Delete

```sql
-- Function to delete personnel and remove from all games
-- SECURITY: Uses auth.uid() - ignores any client-provided user_id
-- NOTE: SET search_path prevents privilege escalation attacks
CREATE OR REPLACE FUNCTION delete_personnel_cascade(
  p_personnel_id text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp  -- REQUIRED: Prevents search_path injection
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  -- CRITICAL: Get authenticated user ID from Supabase Auth
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Verify ownership before delete
  IF NOT EXISTS (SELECT 1 FROM personnel WHERE id = p_personnel_id AND user_id = v_user_id) THEN
    RETURN FALSE;  -- Personnel doesn't exist or belongs to another user
  END IF;

  -- Remove from all games' game_personnel arrays (only user's own games)
  UPDATE games
  SET game_personnel = array_remove(game_personnel, p_personnel_id)
  WHERE user_id = v_user_id AND p_personnel_id = ANY(game_personnel);

  -- Delete the personnel record
  DELETE FROM personnel WHERE id = p_personnel_id AND user_id = v_user_id;

  RETURN FOUND;
END;
$$;

-- Restrict execute to authenticated users only
REVOKE ALL ON FUNCTION delete_personnel_cascade FROM PUBLIC;
GRANT EXECUTE ON FUNCTION delete_personnel_cascade TO authenticated;
```

**Note**: The `p_user_id` parameter was removed - the function now uses `auth.uid()` exclusively to prevent cross-user operations.

### Clear All User Data (Atomic)

```sql
-- Function to atomically delete ALL user data
-- SECURITY: Uses auth.uid() exclusively - no client-provided user_id
-- ATOMIC: All deletions in single transaction - all-or-nothing semantics
-- ORDER: Child tables first to respect FK constraints (CASCADE would handle it, but explicit is clearer)
CREATE OR REPLACE FUNCTION clear_all_user_data()
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp  -- REQUIRED: Prevents search_path injection
AS $$
DECLARE
  v_user_id uuid;
BEGIN
  -- CRITICAL: Get authenticated user ID from Supabase Auth
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Delete in order: child tables first, then parent tables
  -- This respects FK constraints even though CASCADE would handle most

  -- Game child tables (would CASCADE from games, but explicit is clearer)
  DELETE FROM game_events WHERE user_id = v_user_id;
  DELETE FROM game_players WHERE user_id = v_user_id;
  DELETE FROM game_tactical_data WHERE user_id = v_user_id;
  DELETE FROM player_assessments WHERE user_id = v_user_id;

  -- Playtime planner stores (036) and Pelikirja (Playbook) game themes (066)
  DELETE FROM playtime_game_subs WHERE user_id = v_user_id;
  DELETE FROM playtime_plan_links WHERE user_id = v_user_id;
  DELETE FROM playtime_plans WHERE user_id = v_user_id;
  DELETE FROM game_themes WHERE user_id = v_user_id;

  -- Games (SET NULL on seasons/tournaments/teams)
  DELETE FROM games WHERE user_id = v_user_id;

  -- Player adjustments (SET NULL on seasons/tournaments)
  DELETE FROM player_adjustments WHERE user_id = v_user_id;

  -- Team players (would CASCADE from teams)
  DELETE FROM team_players WHERE user_id = v_user_id;

  -- Independent entities
  DELETE FROM teams WHERE user_id = v_user_id;
  DELETE FROM tournaments WHERE user_id = v_user_id;
  DELETE FROM seasons WHERE user_id = v_user_id;
  DELETE FROM personnel WHERE user_id = v_user_id;
  DELETE FROM players WHERE user_id = v_user_id;
  DELETE FROM warmup_plans WHERE user_id = v_user_id;
  DELETE FROM user_settings WHERE user_id = v_user_id;

  -- Success - transaction commits automatically
END;
$$;

-- Restrict execute to authenticated users only
REVOKE ALL ON FUNCTION clear_all_user_data FROM PUBLIC;
GRANT EXECUTE ON FUNCTION clear_all_user_data TO authenticated;
```

**Note**: `user_consents` is intentionally NOT deleted by `clear_all_user_data()`. Consent records must be retained for GDPR compliance even after account deletion to prove consent was given.

**Note**: `account_features` (migration 064) is also NOT deleted by `clear_all_user_data()`: granted features belong to the account and only the service role can grant them. They are removed with the account (FK cascade).

**Note**: `playbook_access` (migration 065) is NOT deleted by `clear_all_user_data()` either, for the same reason: access to a playbook is granted by the service role. It is removed with the account (FK cascade).

**Why RPC instead of sequential client-side deletes?**
- **Atomicity**: Single PostgreSQL transaction ensures all-or-nothing semantics
- **Network resilience**: One round-trip instead of 14 (one per table)
- **No partial state**: If any delete fails, entire transaction rolls back
- **Performance**: Database executes deletes in sequence without network latency

### Merge Practice Results (migration 088)

`merge_settings_runs(p_runs jsonb) RETURNS TABLE (status text, runs jsonb)` - SECURITY INVOKER
(the row's RLS applies), `SET search_path = public, pg_temp`, `auth.uid()` required, EXECUTE to
`authenticated` only.

A device's practice results (`training_settings.runs`) are merged into the caller's settings row in
one transaction: the row is locked (`SELECT ... FOR UPDATE`), each run merged with the client's rules
(`mergeRunsAfterRefusedWrite`, `src/training/types.ts`: a run the row lacks is added; the later
`endedAt` wins; at the same end the later `savedAt` when both have one, otherwise a rated copy beats an
unrated one; otherwise the stored copy stays), the newest 100 kept, and only that key written. The
row's `edited_at` moves by 1 microsecond instead of `now()` (the 059 trigger stamps `now()` on an
UPDATE that leaves it unchanged), so the merge is not a newer edit of the other settings and an older
queued edit of them from an offline device still passes `sync_write_check`. `updated_at` = `now()`.

Status: `merged` (written), `unchanged` (nothing newer; not written), `no_row` (no settings row; the
app falls back to a full settings write). Used by the sync push-back after a refused settings write
(`pushBackRuns`, `src/sync/createSyncExecutor.ts`); a database without the function (PGRST202 / 42883)
makes the app fall back to its client-side merge. Covered by `scripts/supabase-staging-smoke.sh` (11c).

The rules live in one function, `merge_training_runs(base, incoming)` (pure, no table access), used by
the RPC and by the BEFORE UPDATE trigger `user_settings_keep_runs`: on every update of a settings row
the stored runs are merged into the incoming row (the incoming row is the base), so no whole-row save
from any device or app version can drop a stored practice result, while a newer copy (later end, a
re-rating) still replaces the older one. The trigger changes only `training_settings.runs` (a NULL
`training_settings` becomes `{"runs": ...}`), never `edited_at`, and fires only when the stored row
has runs and the update changes them.

### Record User Consent (GDPR)

```sql
-- Function to record user consent for Terms/Privacy Policy
-- SECURITY: Uses auth.uid() exclusively - cannot record consent for other users
-- IDEMPOTENT: Safe to call multiple times with same version
CREATE OR REPLACE FUNCTION record_user_consent(
  p_consent_type text,
  p_policy_version text,
  p_ip_address text DEFAULT NULL,
  p_user_agent text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp  -- REQUIRED: Prevents search_path injection
AS $$
DECLARE
  v_user_id uuid;
  v_consent_id text;
  v_result jsonb;
BEGIN
  -- CRITICAL: Get authenticated user ID from Supabase Auth
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  -- Validate consent_type
  IF p_consent_type NOT IN ('terms_and_privacy', 'marketing') THEN
    RAISE EXCEPTION 'Invalid consent_type: %', p_consent_type;
  END IF;

  -- Generate consent ID
  v_consent_id := 'consent_' || extract(epoch from now())::bigint || '_' || substr(md5(random()::text), 1, 8);

  -- Insert consent record (idempotent: ON CONFLICT DO NOTHING)
  -- If user already consented to this version, no duplicate is created
  INSERT INTO user_consents (id, user_id, consent_type, policy_version, ip_address, user_agent)
  VALUES (v_consent_id, v_user_id, p_consent_type, p_policy_version, p_ip_address, p_user_agent)
  ON CONFLICT (user_id, consent_type, policy_version) DO NOTHING;

  -- Return the consent record (either newly inserted or existing)
  SELECT jsonb_build_object(
    'id', uc.id,
    'user_id', uc.user_id,
    'consent_type', uc.consent_type,
    'policy_version', uc.policy_version,
    'consented_at', uc.consented_at
  ) INTO v_result
  FROM user_consents uc
  WHERE uc.user_id = v_user_id
    AND uc.consent_type = p_consent_type
    AND uc.policy_version = p_policy_version;

  RETURN v_result;
END;
$$;

-- Restrict execute to authenticated users only
REVOKE ALL ON FUNCTION record_user_consent FROM PUBLIC;
GRANT EXECUTE ON FUNCTION record_user_consent TO authenticated;
```

**Check User Consent Version**:

```sql
-- Function to check if user has consented to a specific policy version
-- Returns the latest consent record for the given type, or null if none exists
CREATE OR REPLACE FUNCTION get_user_consent(
  p_consent_type text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
DECLARE
  v_user_id uuid;
  v_consent record;
BEGIN
  v_user_id := auth.uid();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'Not authenticated';
  END IF;

  SELECT id, consent_type, policy_version, consented_at
  INTO v_consent
  FROM user_consents
  WHERE user_id = v_user_id AND consent_type = p_consent_type
  ORDER BY consented_at DESC
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN NULL;
  END IF;

  RETURN jsonb_build_object(
    'id', v_consent.id,
    'consent_type', v_consent.consent_type,
    'policy_version', v_consent.policy_version,
    'consented_at', v_consent.consented_at
  );
END;
$$;

-- Restrict execute to authenticated users only
REVOKE ALL ON FUNCTION get_user_consent FROM PUBLIC;
GRANT EXECUTE ON FUNCTION get_user_consent TO authenticated;
```

---

## Row Level Security (RLS)

**Every table enforces**: `auth.uid() = user_id`

**Benefits**:
1. **Defense in Depth**: Database enforces access control, not just app logic
2. **Multi-tenancy**: Users can't access other users' data
3. **API Security**: Supabase APIs automatically filter by user

**Policy Pattern**:
```sql
CREATE POLICY "Users can only access their own {table}"
  ON {table} FOR ALL
  USING (auth.uid() = user_id);
```

**Performance**: `user_id` indexed on all tables for efficient RLS filtering

---

## Foreign Key Strategy

### ON DELETE Behaviors

| Parent Table | Child Table | Behavior | Rationale |
|--------------|-------------|----------|-----------|
| `auth.users` | All tables | `CASCADE` | Delete all user data when account deleted |
| `teams` | `team_players` | `CASCADE` | Roster belongs to team (see note below) |
| `teams` | `games` | `SET NULL` | Games survive team deletion |
| `seasons` | `games` | `SET NULL` | Games survive season deletion (can be reassigned) |
| `tournaments` | `games` | `SET NULL` | Games survive tournament deletion |
| `games` | `game_events` | `CASCADE` | Events belong to game |
| `games` | `player_assessments` | `CASCADE` | Assessments belong to game |
| `games` | `game_tactical_data` | `CASCADE` | Tactical data belongs to game |

**Behavior Difference: Team Roster Deletion**

| Mode | Behavior | Rationale |
|------|----------|-----------|
| **Local** | Roster preserved after team delete | Recovery possible; roster data kept for undo |
| **Cloud** | Roster deleted (CASCADE) | Referential integrity; no orphaned data |

This is an **intentional behavior change** for cloud mode:
- Cloud prioritizes data integrity over recovery
- Deleted teams are permanent (no undo in cloud)
- Users should archive teams instead of deleting if roster preservation is desired
- Migration handles this by requiring users to confirm team deletions are intentional

### Intentionally No Foreign Keys

**Player References** (`player_id` in various tables):
- **Reason**: Graceful degradation when players deleted
- **Behavior**: UI shows last known name via snapshot
- **Trade-off**: Risk of orphaned references (acceptable)

**Tournament Awards** (`tournaments.awarded_player_id`):
- **Reason**: Award remains visible even if player deleted
- **Behavior**: UI hides trophy if player not found
- **Trade-off**: More resilient to deletions

**Context Bindings** (`teams.bound_season_id`, etc.):
- **Reason**: Flexible filtering, not strict relationships
- **Behavior**: Invalid bindings ignored during filtering
- **Trade-off**: Simpler schema, no cascade complexity

---

## Migration Data Integrity

### Stale Reference Handling

Local mode doesn't enforce referential integrity. During migration, data may contain orphaned references that would violate FK constraints.

**Migration Transform Requirements**:

| Reference | Strategy |
|-----------|----------|
| `games.season_id` → deleted season | Set to `NULL` if season doesn't exist |
| `games.tournament_id` → deleted tournament | Set to `NULL` if tournament doesn't exist |
| `games.team_id` → deleted team | Set to `NULL` if team doesn't exist |
| `team_rosters` for deleted teams | Skip entirely (team doesn't exist) |
| `player_adjustments.season_id` → deleted | Set to `NULL` if season doesn't exist |
| `player_adjustments.tournament_id` → deleted | Set to `NULL` if tournament doesn't exist |

### Empty String Normalization

The app uses empty string `''` to represent "not set" for optional fields. The database uses `NULL`. Transform layer MUST normalize:

| Field | App Value | DB Value |
|-------|-----------|----------|
| `season_id` | `''` | `NULL` |
| `tournament_id` | `''` | `NULL` |
| `tournament_series_id` | `''` | `NULL` |
| `tournament_level` | `''` | `NULL` |
| `team_id` | `''` | `NULL` |
| `game_time` | `''` | `NULL` |
| `game_location` | `''` | `NULL` |
| `age_group` | `''` | `NULL` |
| `league_id` | `''` | `NULL` |
| `custom_league_name` | `''` | `NULL` |

**Critical**: `game_time` accepts empty string in Zod schema (`z.union([z.literal(''), z.string().regex(...)])`). The DB column is `time` type which rejects empty strings - MUST normalize to NULL.

**Implementation**:
```typescript
// In migration service
function sanitizeGameForMigration(game: AppState, validIds: {
  seasons: Set<string>;
  tournaments: Set<string>;
  teams: Set<string>;
}): AppState {
  return {
    ...game,
    seasonId: validIds.seasons.has(game.seasonId) ? game.seasonId : null,
    tournamentId: validIds.tournaments.has(game.tournamentId) ? game.tournamentId : null,
    teamId: validIds.teams.has(game.teamId) ? game.teamId : null,
  };
}
```

### Uniqueness Constraint Conflicts

**Issue**: Schema uses simple `(user_id, name)` uniqueness, but app allows same name with different context:
- Teams: same name allowed with different `boundSeasonId`/`boundTournamentId`/`gameType`
- Seasons: same name allowed with different `clubSeason`/`gameType`/`gender`
- Tournaments: same name allowed with different `clubSeason`/`gameType`/`gender`

**Migration Strategy Options**:

1. **Pre-migration validation** (Recommended):
   - Scan for name collisions before migration
   - Alert user to rename duplicates manually
   - Block migration until resolved

2. **Automatic suffix**:
   - Append context to name if collision detected
   - Example: "Team A" → "Team A (Soccer 24/25)"
   - Risk: User may not recognize renamed entities

3. **Drop DB uniqueness** (Alternative):
   - Remove `CONSTRAINT *_name_user_unique` from schema
   - Rely on app-level validation only
   - Risk: Cloud API could create duplicates bypassing app

**Current Approach**: No plain name constraints remain (003 for teams/seasons/tournaments, 056 for personnel). Teams, seasons and tournaments have composite unique indexes (011) matching the app-level composite keys; duplicates are prevented by the app per device.

---

## Indexes

### Performance Optimization

**Primary Access Patterns**:
1. Get user's entities: `user_id` index (all tables)
2. Get games by season: `season_id` index
3. Get games by date: `(user_id, game_date DESC)` composite
4. Get games by type/gender: `(user_id, game_type)`, `(user_id, gender)`
5. Get team roster: `team_id` index
6. Get game events in order: `(game_id, order_index)` composite
7. Get user's personnel: `user_id` index on personnel table

**Index Strategy**:
- Every `user_id` column indexed (RLS filtering)
- Foreign key columns indexed (join performance)
- Composite indexes for common queries
- Date columns for chronological queries

---

## Data Types

### PostgreSQL ↔ TypeScript Mapping

| PostgreSQL | TypeScript | Notes |
|------------|------------|-------|
| `text` | `string` | Primary keys preserve app format |
| `uuid` | `string` | Only for user_id (from Supabase Auth) |
| `integer` | `number` | 32-bit signed |
| `numeric(5,4)` | `number` | Precise decimals (0.0000-1.0000) |
| `boolean` | `boolean` | true/false |
| `date` | `string` | ISO 8601: "2025-03-15" |
| `time` | `string` | ISO 8601: "14:30:00" |
| `timestamptz` | `string` | ISO 8601: "2025-03-15T14:30:00Z" |
| `jsonb` | `object/array` | Arbitrary JSON |
| `date[]` | `string[]` | Array of ISO dates |
| `text[]` | `string[]` | Array of strings (e.g., game_personnel) |

### ID Generation (Client-Side)

**Strategy**: Preserve existing ID format for offline support
```typescript
// src/utils/idGenerator.ts
const id = generateId('player'); // "player_1703123456789_a1b2c"
```

**Benefits**:
- Works offline (no server round-trip)
- Chronological sorting via `extractTimestampFromId()`
- No migration transformation needed

---

## Migration Mapping

### Key-Value → Relational

| Storage Key | Target Table(s) | Transformation |
|-------------|-----------------|----------------|
| `MASTER_ROSTER_KEY` | `players` | Array → rows |
| `TEAMS_INDEX_KEY` | `teams` | Record<teamId, Team> → flattened rows |
| `TEAM_ROSTERS_KEY` | `team_players` | Object → rows with `team_id` FK |
| `SEASONS_LIST_KEY` | `seasons` | Array → rows |
| `TOURNAMENTS_LIST_KEY` | `tournaments` | Array → rows |
| `PERSONNEL_KEY` | `personnel` | Record<personnelId, Personnel> → flattened rows |
| `SAVED_GAMES_KEY` | `games` + `game_players` + `game_events` + `player_assessments` + `game_tactical_data` | Object → 5 tables |
| `PLAYER_ADJUSTMENTS_KEY` | `player_adjustments` | Record<playerId, []> → flattened rows |
| `WARMUP_PLAN_KEY` | `warmup_plans` | Object → row |
| `APP_SETTINGS_KEY` | `user_settings` | Object → single row |

### Special Transformations

**Empty String → NULL** (all nullable string fields):
```typescript
// Complete list of fields requiring empty-string normalization:
const normalize = (value: string | undefined) => value === '' ? null : value;

// On games table:
const season_id = normalize(game.seasonId);           // games.season_id
const tournament_id = normalize(game.tournamentId);   // games.tournament_id
const tournament_series_id = normalize(game.tournamentSeriesId);  // games.tournament_series_id
const tournament_level = normalize(game.tournamentLevel);         // games.tournament_level
const game_time = normalize(game.gameTime);           // games.game_time
const game_location = normalize(game.gameLocation);   // games.game_location
const age_group = normalize(game.ageGroup);           // games.age_group
const league_id = normalize(game.leagueId);           // games.league_id
const custom_league_name = normalize(game.customLeagueName);      // games.custom_league_name

// On players/teams/seasons/tournaments:
const nickname = normalize(player.nickname);          // players.nickname, team_players.nickname
const notes = normalize(entity.notes);                // All entities with notes field
const color = normalize(entity.color);                // All entities with color field
const badge = normalize(entity.badge);                // seasons.badge, tournaments.badge
```

**Events Array → order_index**:
```typescript
// Preserve array index as order_index
game.gameEvents.map((event, index) => ({
  ...transformEvent(event),
  order_index: index,
}));
```

---

## Storage Estimates

### Row Counts (Typical User)

| Table | Rows | Size per Row | Total Size |
|-------|------|--------------|------------|
| `players` | 50 | 200 bytes | 10 KB |
| `teams` | 1 | 200 bytes | 200 bytes |
| `team_players` | 50 | 200 bytes | 10 KB |
| `seasons` | 2 | 400 bytes | 800 bytes |
| `tournaments` | 3 | 450 bytes | 1.3 KB |
| `personnel` | 5 | 200 bytes | 1 KB |
| `games` | 100 | 900 bytes | 90 KB |
| `game_players` | 2000 | 150 bytes | 300 KB |
| `game_events` | 500 | 120 bytes | 60 KB |
| `player_assessments` | 1500 | 300 bytes | 450 KB |
| `game_tactical_data` | 100 | 500 bytes | 50 KB |
| `player_adjustments` | 20 | 400 bytes | 8 KB |
| `warmup_plans` | 1 | 1000 bytes | 1 KB |
| `user_settings` | 1 | 300 bytes | 300 bytes |
| **Total** | | | **~980 KB** |

**vs. Current**: ~530 KB (IndexedDB) → ~980 KB (PostgreSQL)
**Overhead**: ~85% increase due to normalization and indexing

**Supabase Free Tier**: 500 MB database (enough for 500+ users with typical data)

---

## Security Considerations

### Row Level Security

**Every query filtered by user**:
```sql
-- User tries to query another user's data
SELECT * FROM games WHERE id = 'other_user_game';
-- RLS returns 0 rows (not an error)
```

**RPC Function Security**:
```sql
-- SECURITY DEFINER ensures RLS is enforced
CREATE FUNCTION save_game_with_relations(...)
RETURNS text AS $$ ... $$
LANGUAGE plpgsql SECURITY DEFINER;
```

### API Key Security

**Supabase Keys**:
- **Anon Key**: Public, embedded in client (safe with RLS)
- **Service Key**: Server-only, never exposed to client
- **User JWT**: Generated by Supabase Auth, expires after session

---

## Edge Functions

Supabase Edge Functions handle operations that require service role access or external API calls.

### delete-account

**Purpose**: Securely delete user account and all data.

**Location**: `supabase/functions/delete-account/index.ts` (logic in `handler.ts`)

**Security**:
- Requires valid user JWT
- Uses service role to delete auth user
- Rate-limited via `check_rate_limit()` (migration 024)
- Calls `clear_all_user_data()` RPC first (as the user), then deletes the auth user; `user_consents` rows go with it (`ON DELETE CASCADE`, migration 063)
- Club layer (migration 077): rows owned by a club team are not deleted by `clear_all_user_data()`; the `auth.users` delete trigger keeps a copy with the team (`club_team_kept_rows`) before the cascade
- Club layer (migration 078): the account's pre-move snapshots (`club_move_snapshots`) are deleted with it (FK cascade)

**Endpoint**: `POST /functions/v1/delete-account`

### verify-subscription

**Purpose**: Verify Google Play subscription purchases and store status in Supabase. Monetization is parked (`PREMIUM_ENFORCEMENT_ENABLED = false`), so the app does not depend on it today.

**Location**: `supabase/functions/verify-subscription/index.ts`

**Security**:
- Requires valid user JWT
- Uses service role to upsert subscription record
- Verifies purchase token with Google Play Developer API

**Environment Variables**:
| Variable | Required | Description |
|----------|----------|-------------|
| `MOCK_BILLING` | No | Set to `true` to accept test tokens (prefix: `test-`) |
| `GOOGLE_SERVICE_ACCOUNT_JSON` | Production | Google Cloud service account JSON |

**Endpoint**: `POST /functions/v1/verify-subscription`

**Request Body**:
```json
{
  "purchaseToken": "string",
  "productId": "matchops_premium_monthly"
}
```

**Response**:
```json
{
  "success": true,
  "status": "active",
  "periodEnd": "2026-02-23T12:00:00.000Z",
  "graceEnd": "2026-03-02T12:00:00.000Z"
}
```

---

## Summary of Changes from Previous Version

| Issue | Previous | Fixed |
|-------|----------|-------|
| ID type | `uuid` | `text` (preserves `{prefix}_{timestamp}_{random}` format) |
| Team fields | 3 fields | 10 fields (added bindings, notes, age_group, game_type) |
| Season fields | 10 fields | 16 fields (added placements, game_type, gender, league, club_season) |
| Tournament fields | 11 fields | 16 fields (added series, placements, game_type, gender, club_season) |
| Game fields | 18 fields | 26 fields (added personnel, formations, elapsed time, game_type, gender, league) |
| Personnel table | Missing | Added |
| Personnel fields | Missing `certifications` | Added `certifications text[]`, removed unused `is_active` |
| Warmup table | Missing | Added |
| Warmup structure | Wrong (exercises/duration) | Fixed to match app (`version`, `sections[]` with id/title/content) |
| season_id constraint | `NOT NULL` | Nullable (games can be unassigned) |
| Event ordering | None | `order_index` column added |
| Settings types | Integer months | Text dates (matches app) |
| Timer state | Table defined | LOCAL ONLY (documented) |
| Transactions | Not specified | RPC functions documented |
| demand_factor range | `0.5-1.5` | `0.1-10` (matches app validation) |
| game_players fields | Missing notes, fair_play_card | Added `notes`, `received_fair_play_card` |
| Assessment sliders | `integer` | `numeric(3,1)` (supports step=0.5 values) |
| Assessment createdAt | `timestamptz` | `bigint` (epoch milliseconds matches TypeScript) |
| PLAYER_ADJUSTMENTS_KEY | "array" | `Record<playerId, []>` with flatten docs |
| Uniqueness constraints | Simple name | Documented app-level composite uniqueness |
| Empty-string normalization | Only seasonId | Comprehensive list of all nullable fields |

---

**Next Steps**:
- Review [Migration Strategy](../../08-archived/completed-active-plans/backend-evolution/migration-strategy.md) for transformation logic
- See `src/interfaces/DataStore.ts` for the unified API over both backends
