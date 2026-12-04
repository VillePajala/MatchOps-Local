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
