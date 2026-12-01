-- ============================================================================
-- 069: Taso read trial - the club key store and the Taso match link on games
-- ============================================================================
-- The "lite" read trial (docs/10-analysis/taso-torneopal-api.md, 10 and 10.4):
-- ONE club's Taso REST key in ONE coach's account, that coach's team only, no
-- club layer, behind the per-account flag 'taso_trial' (account_features, 064).
-- The taso-sync Edge Function reads the key server-side, calls Taso REST and
-- hands the app a minimal, normalised payload. Nothing here is visible to a
-- client, and nothing is switched on for anyone: without a key row and the
-- flag the trial does not exist for an account.
--
-- Three parts, all additive:
--
-- 1. games.taso_match_id text NULL - the Taso match a game was imported from,
--    so a re-import updates that game instead of adding a duplicate.
--    No RPC change, on purpose: save_game_with_relations inserts the game
--    row with jsonb_populate_record (column-agnostic), so a NEW game carries
--    the id; its ON CONFLICT DO UPDATE list does not name the column, so a
--    later save never changes or clears it. The link is set once, when the
--    import creates the game, and is meant to stay as it was - that is
--    exactly the behaviour the unchanged RPC gives. An app version that does
--    not know the field cannot clear it either.
--    A database without the column (production, until this is applied there)
--    ignores the key in p_game the same way, so the client is safe on both.
--
-- 2. taso_connections - one row per account that has a Taso key: the Vault
--    secret id of the key and the Taso team the coach picked. RLS on, NO
--    policies, and no privileges for anon / authenticated: clients can never
--    read it, not even their own row. The Edge Function uses the service role.
--
-- 3. The key itself lives in Supabase Vault (encrypted at rest), never in a
--    plain column. Three service-role-only functions manage it:
--      taso_set_key(user_id, key)  - create or replace the account's key
--      taso_get_key(user_id)       - the decrypted key (Edge Function only)
--      taso_remove_key(user_id)    - delete the key and the row
--    plus a trigger that deletes the Vault secret whenever a taso_connections
--    row goes, so account deletion (FK cascade) leaves no orphaned key.
--    Call them through PostgREST (scripts/taso-key.sh) so the key travels as a
--    bound parameter, never inside SQL text that could reach a statement log.
--
-- clear_all_user_data ("delete all cloud data", account kept) does not touch
-- taso_connections: like account_features, the key belongs to the account's
-- set-up (the club gave it), not to the coach's match data. taso_remove_key or
-- deleting the account removes it.
--
-- Not applied to production (trial runs on staging only). Additive and
-- re-runnable (IF NOT EXISTS / CREATE OR REPLACE / DROP ... IF EXISTS).
-- ============================================================================

-- Vault ships enabled on every Supabase project; the IF NOT EXISTS keeps a
-- from-scratch apply honest without touching an existing installation.
CREATE EXTENSION IF NOT EXISTS supabase_vault WITH SCHEMA vault;

-- ---------------------------------------------------------------------------
-- 1. games.taso_match_id
-- ---------------------------------------------------------------------------
ALTER TABLE public.games ADD COLUMN IF NOT EXISTS taso_match_id text;

COMMENT ON COLUMN public.games.taso_match_id IS
  'Taso match_id this game was imported from (Taso read trial, migration 069). Set when the game is created; save_game_with_relations never updates it. NULL = not from Taso.';

-- ---------------------------------------------------------------------------
-- 2. taso_connections
-- ---------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.taso_connections (
  user_id       uuid PRIMARY KEY REFERENCES auth.users(id) ON DELETE CASCADE,
  secret_id     uuid NOT NULL,
  -- The Taso team the coach picked (getTeams' team_id). NULL until picked.
  taso_team_id  text CHECK (taso_team_id IS NULL OR taso_team_id ~ '^[0-9A-Za-z_-]{1,32}$'),
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

COMMENT ON TABLE public.taso_connections IS
  'Taso read trial (069): the Vault id of an account''s Taso club key and the picked Taso team. Service role only; clients have no access. Kept by clear_all_user_data, removed with the account.';

ALTER TABLE public.taso_connections ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.taso_connections FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 3. Key management (service role only)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.taso_set_key(p_user_id uuid, p_api_key text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
DECLARE
  v_secret_id uuid;
  v_key text := btrim(coalesce(p_api_key, ''));
BEGIN
  -- Messages never echo the key.
  IF v_key = '' OR length(v_key) > 512 THEN
    RAISE EXCEPTION 'Invalid key' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM auth.users WHERE id = p_user_id) THEN
    RAISE EXCEPTION 'Unknown user' USING ERRCODE = '22023';
  END IF;

  SELECT secret_id INTO v_secret_id FROM public.taso_connections WHERE user_id = p_user_id FOR UPDATE;
  IF FOUND THEN
    PERFORM vault.update_secret(v_secret_id, v_key);
    UPDATE public.taso_connections SET updated_at = now() WHERE user_id = p_user_id;
  ELSE
    -- Vault secret names are unique: the user id makes it one per account.
    v_secret_id := vault.create_secret(v_key, 'taso_key_' || p_user_id::text, 'Taso club REST key (read trial, migration 069)');
    INSERT INTO public.taso_connections (user_id, secret_id) VALUES (p_user_id, v_secret_id);
  END IF;
END;
$$;

CREATE OR REPLACE FUNCTION public.taso_get_key(p_user_id uuid)
RETURNS text
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path = ''
AS $$
  SELECT s.decrypted_secret
  FROM public.taso_connections c
  JOIN vault.decrypted_secrets s ON s.id = c.secret_id
  WHERE c.user_id = p_user_id;
$$;

CREATE OR REPLACE FUNCTION public.taso_remove_key(p_user_id uuid)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  -- The trigger below deletes the Vault secret with the row.
  DELETE FROM public.taso_connections WHERE user_id = p_user_id;
  RETURN FOUND;
END;
$$;

CREATE OR REPLACE FUNCTION public.taso_connections_delete_secret()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = ''
AS $$
BEGIN
  DELETE FROM vault.secrets WHERE id = OLD.secret_id;
  RETURN OLD;
END;
$$;

DROP TRIGGER IF EXISTS taso_connections_delete_secret ON public.taso_connections;
CREATE TRIGGER taso_connections_delete_secret
  AFTER DELETE ON public.taso_connections
  FOR EACH ROW EXECUTE FUNCTION public.taso_connections_delete_secret();

-- Service role only. Supabase's default privileges grant EXECUTE on new
-- public functions to anon and authenticated; take it back explicitly.
REVOKE EXECUTE ON FUNCTION public.taso_set_key(uuid, text) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.taso_get_key(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.taso_remove_key(uuid) FROM PUBLIC, anon, authenticated;
REVOKE EXECUTE ON FUNCTION public.taso_connections_delete_secret() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.taso_set_key(uuid, text) TO service_role;
GRANT EXECUTE ON FUNCTION public.taso_get_key(uuid) TO service_role;
GRANT EXECUTE ON FUNCTION public.taso_remove_key(uuid) TO service_role;
