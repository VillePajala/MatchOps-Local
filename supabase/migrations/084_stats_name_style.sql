-- 084: Player names in statistics - full name or nickname
--
-- Settings -> "Pelaajien nimet tilastoissa: Koko nimi / Lempinimi" (EN "Player
-- names in statistics: Full name / Nickname"). Stored per account in
-- user_settings.stats_name_style. NULL = never chosen = full name, so every
-- existing account keeps exactly the statistics it has always seen. The app
-- checks the value on read (SupabaseDataStore.transformSettingsFromDb) and
-- writes the column only once the coach has picked a style.
--
-- ADDITIVE ONLY: one nullable column with a CHECK. No data rewrite, no function
-- or policy change (RLS, the 059 sync triggers, sync_write_check and
-- clear_all_user_data work per row / via to_jsonb and are unaffected).
-- Apply BEFORE a client that writes this column reaches an environment:
-- PostgREST rejects unknown columns.

ALTER TABLE user_settings ADD COLUMN IF NOT EXISTS stats_name_style text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'user_settings_stats_name_style_check' AND conrelid = 'public.user_settings'::regclass
  ) THEN
    ALTER TABLE user_settings ADD CONSTRAINT user_settings_stats_name_style_check
      CHECK (stats_name_style IS NULL OR stats_name_style IN ('full', 'nickname'));
  END IF;
END $$;

COMMENT ON COLUMN user_settings.stats_name_style IS
  'How player names appear in the statistics: ''full'' or ''nickname'' (nickname falls back to the full name); NULL = never chosen = full (084).';
