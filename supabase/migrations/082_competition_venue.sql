-- ============================================================================
-- 082: Where a league / tournament is played (street address + map pin)
-- ============================================================================
-- A season or tournament could only NAME its venue (`location`), so every game
-- created in it got the name but no address and no pin: the coach had to pick
-- the address again on each match. These columns let the competition carry the
-- same three facts a game does (migrations 048/049: games.location_lat,
-- location_lng, location_address), so they are picked once and copied to each
-- new game in it.
--
-- `location` stays the venue NAME (what the coach calls the place). The new
-- columns are the optional upgrade to it, exactly as on games:
--   location_address  the street address picked from the map search
--   location_lat/lng  the pin, set only by picking (never by typing)
--
-- Additive only: nullable, no default, no backfill. NULL = typed name only.
--
-- CHECKs: games carry no constraint on these columns; here they are added from
-- the start because the app normalizes before every write (validation.ts
-- withNormalizedCompetitionVenue: a coordinate out of range, or one without the
-- other, is dropped as a pair), so a valid client never trips them and a bad
-- one cannot store half a pin.
--
-- Nothing else needs recreating (same as 068):
-- - seasons/tournaments are written by direct insert/update/upsert in
--   SupabaseDataStore and read with select('*'); no RPC lists their columns.
-- - RLS is per row (user_id = auth.uid()); grants are table-level.
-- - The sync triggers/RPCs of migration 059 are column-agnostic.
-- - clear_all_user_data / delete-account delete whole rows.
-- - An older client omits the columns from its upserts and PostgREST only sets
--   the columns it is sent, so an old client's edit never clears a saved pin.
--
-- DEPLOY ORDER: apply to the database BEFORE the client that writes the
-- columns is released - PostgREST refuses an unknown column, so every
-- season/tournament write from the new client would fail without it.
-- ============================================================================

ALTER TABLE public.seasons ADD COLUMN IF NOT EXISTS location_address text;
ALTER TABLE public.seasons ADD COLUMN IF NOT EXISTS location_lat double precision;
ALTER TABLE public.seasons ADD COLUMN IF NOT EXISTS location_lng double precision;

ALTER TABLE public.tournaments ADD COLUMN IF NOT EXISTS location_address text;
ALTER TABLE public.tournaments ADD COLUMN IF NOT EXISTS location_lat double precision;
ALTER TABLE public.tournaments ADD COLUMN IF NOT EXISTS location_lng double precision;

-- Re-runnable: drop before add (ADD CONSTRAINT has no IF NOT EXISTS).
ALTER TABLE public.seasons DROP CONSTRAINT IF EXISTS seasons_location_coords_check;
ALTER TABLE public.seasons ADD CONSTRAINT seasons_location_coords_check CHECK (
  (location_lat IS NULL AND location_lng IS NULL)
  OR (location_lat IS NOT NULL AND location_lng IS NOT NULL
      AND location_lat BETWEEN -90 AND 90
      AND location_lng BETWEEN -180 AND 180)
);

ALTER TABLE public.tournaments DROP CONSTRAINT IF EXISTS tournaments_location_coords_check;
ALTER TABLE public.tournaments ADD CONSTRAINT tournaments_location_coords_check CHECK (
  (location_lat IS NULL AND location_lng IS NULL)
  OR (location_lat IS NOT NULL AND location_lng IS NOT NULL
      AND location_lat BETWEEN -90 AND 90
      AND location_lng BETWEEN -180 AND 180)
);

COMMENT ON COLUMN public.seasons.location_address IS
  'Street address of the league venue, picked from the map search. NULL = typed name only.';
COMMENT ON COLUMN public.seasons.location_lat IS
  'Latitude of the league venue; NULL when the venue was typed rather than picked.';
COMMENT ON COLUMN public.seasons.location_lng IS
  'Longitude of the league venue; NULL when the venue was typed rather than picked.';
COMMENT ON COLUMN public.tournaments.location_address IS
  'Street address of the tournament venue, picked from the map search. NULL = typed name only.';
COMMENT ON COLUMN public.tournaments.location_lat IS
  'Latitude of the tournament venue; NULL when the venue was typed rather than picked.';
COMMENT ON COLUMN public.tournaments.location_lng IS
  'Longitude of the tournament venue; NULL when the venue was typed rather than picked.';
