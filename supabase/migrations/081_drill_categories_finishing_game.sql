-- 081: Training planner - two more drill categories (iteration 1, PR 4)
--
-- Owner observation 2026-12-06 (training-planner-plan.md, section 13, #14):
-- "Lisää harjoite" and the drill library are browsed by category -
-- Lämmittely & pallorutiinit, Tekniikka, Pienpelit & rondot, Maalinteko,
-- Pelit, Maalivahti, Omat. The existing ten categories cover all of them
-- except Maalinteko (finishing) and Pelit (game: the final game / match
-- play), so drills.category accepts two more values.
--
-- ADDITIVE ONLY: the CHECK is replaced by a superset of itself (every
-- existing row stays valid, nothing is rewritten). No function, policy or
-- trigger change (RLS, the 059 sync triggers, sync_write_check,
-- clear_all_user_data and the club functions read category as text).
-- Depends on 071. Apply BEFORE a client that writes the new values reaches an
-- environment: the old CHECK rejects them (the drill would not sync).

ALTER TABLE drills DROP CONSTRAINT IF EXISTS drills_category_check;
ALTER TABLE drills ADD CONSTRAINT drills_category_check CHECK (category IN (
  'warmup', 'technical', 'tactical', 'physical', 'small_sided_game',
  'rondo', 'set_piece', 'goalkeeping', 'cooldown', 'other',
  'finishing', 'game'));
