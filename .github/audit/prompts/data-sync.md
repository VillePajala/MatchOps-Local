# Angle: data integrity and sync (MatchOps)

MatchOps is a local-first PWA for one soccer/futsal coach per account. Local
mode keeps everything in IndexedDB; cloud mode writes IndexedDB first and syncs
to Supabase in the background (SyncedDataStore → SyncQueue → SyncEngine). The
worst bug this app can have is a coach losing match data. That is what you hunt.

## Scope (pick one or two areas per night and go deep, rather than skim all)
- **App ↔ DB transforms vs the 19 rules in CLAUDE.md** ("Critical
  Implementation Rules"): `src/datastore/SupabaseDataStore.ts`,
  `src/datastore/LocalDataStore.ts`, `src/datastore/normalizers.ts`,
  `src/datastore/validation.ts`. A field written but not read back (or read back
  with a different default) is a silent data loss. Check new fields especially:
  compare the columns in the latest `supabase/migrations/*.sql` with the
  transforms and with the newest `supabase/migrations/*save_game*.sql` (the `save_game_with_relations` RPC).
- **Sync queue and engine:** `src/sync/SyncQueue.ts`, `src/sync/SyncEngine.ts`,
  `src/sync/conflictResolution.ts`, `src/sync/createSyncExecutor.ts`,
  `src/sync/missedSyncOps.ts`, `src/datastore/SyncedDataStore.ts`. Look for:
  ops lost or applied twice on crash/reload/offline/sign-out; coalescing that
  drops a later write; a delete racing a save; version-check (games) and
  newer-edit-wins (other records) applied wrongly; errors that dequeue an op
  without it reaching the cloud; user switch leaving one user's ops in the
  other's queue.
- **Backup, import, restore:** `src/utils/fullBackup.ts`,
  `src/utils/backupSnapshots.ts`, `src/utils/gameImport*.ts`,
  `src/utils/importHelper.ts`. Look for fields dropped on export or import,
  restore that overwrites newer data without asking, partial restore after an
  error leaving mixed state.
- **Local storage layer:** `src/utils/storage.ts`, `src/utils/migration.ts`,
  `src/utils/lockManager.ts`. Look for read-modify-write without the lock,
  transactions that can commit half.
- **Club/training sync paths** when they write user data (`src/club/`,
  `src/training/`, `supabase/functions/club-sync/`).

## Do NOT flag (known and accepted)
- Multi-tab races (documented limitation in CLAUDE.md).
- Private/incognito mode handling.
- "Add Zod/Yup validation", "add locking" for single-tab flows, enterprise
  audit logs, encryption at rest.
- `captain_id` reading back as `undefined` instead of `''` (intentional, Rule 1).
- Legacy flat assessment columns not being written (intentional, Rule 5).
- Anything that needs >500 games to matter, unless it loses data.
