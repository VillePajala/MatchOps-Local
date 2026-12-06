/**
 * The training planner's (Harjoitukset) server-side account flag
 * (`account_features.feature`, migration 064). Off for everyone until the
 * owner grants it with SQL - first the owner and chosen pilot coaches (plan
 * Q3, docs/03-active-plans/training-planner-plan.md):
 *
 *   insert into public.account_features (user_id, feature) values ('<uuid>', 'training');
 *
 * With the flag off the coach sees no training UI and no training request is
 * made. Always refer to the flag through this constant.
 *
 * Kept in its own dependency-free module (like src/playbook/feature.ts) so
 * tests that mock the hooks can still import the real value.
 */
export const TRAINING_FEATURE = 'training';

/**
 * "Ryhmissä" (plan section 13 #7 / #10 / #12 / #13), hidden for now (owner
 * 2026-12-06, plan section 13.7 #20: "an unnecessary complication and an edge
 * case"). With this false the UI offers no groups part and nothing that only
 * serves one: the models A / B / C, the groups editor, named groups, coaches
 * per piste / group, the coach views and the rotation table on the Practice
 * Card, the player levels with their level groups and level variants, and the
 * expected count (it only sized the groups).
 *
 * Only the UI is switched: the types, the stored data, the conversion of old
 * stations, the migrations and the share output stay as they are. A session
 * that already has a groups part still shows it (its harjoitteet, its groups
 * and players), can edit its harjoitteet and can delete it.
 *
 * To switch Ryhmissä back on, set this to true: every hidden piece reads this
 * one constant (tests that cover the groups UI mock it to true).
 */
export const TRAINING_GROUPS_ENABLED: boolean = false;
