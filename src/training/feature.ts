/**
 * The training planner's (Treenit) server-side account flag
 * (`account_features.feature`, migration 064). Since the release to everyone
 * (owner 2026-12-09) the flag no longer decides anything while
 * TRAINING_FOR_EVERYONE is true; it is kept so that the owner and the pilot
 * coaches keep Treenit if the switch below is ever turned off:
 *
 *   insert into public.account_features (user_id, feature) values ('<uuid>', 'training');
 *
 * Always refer to the flag through this constant.
 *
 * Kept in its own dependency-free module (like src/playbook/feature.ts) so
 * tests that mock the hooks can still import the real value.
 */
export const TRAINING_FEATURE = 'training';

/**
 * Treenit for every coach (owner 2026-12-09): cloud AND local mode, signed in
 * or not, no SQL grant. The ONE switch to roll the UI back: set this to false
 * and deploy - then only accounts with the `training` flag see Treenit.
 *
 * Only the UI follows this switch. The data paths (sync, cloud -> local
 * download and hydration, the deletion pass, backup, migration, account and
 * data deletion) are never gated: turning the UI off must never leave a
 * coach's practices behind when the cloud is cleared (release review T1).
 */
export const TRAINING_FOR_EVERYONE: boolean = true;

/** Whether the Treenit UI shows: everyone while TRAINING_FOR_EVERYONE, else the flag. */
export function isTrainingVisible(hasTrainingFlag: boolean): boolean {
  return TRAINING_FOR_EVERYONE || hasTrainingFlag;
}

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
