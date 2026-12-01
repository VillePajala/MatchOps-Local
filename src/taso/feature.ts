/**
 * The Taso read trial's server-side account flag (`account_features.feature`,
 * migration 064; the trial itself is migration 069). Off for everyone: it is
 * granted with SQL to one trial account on staging, never by the app.
 *
 * Underscore, not a dash: the table's CHECK allows [a-z0-9_] only. The
 * taso-sync Edge Function checks the same value (TASO_TRIAL_FEATURE in
 * supabase/functions/taso-sync/taso.ts; a contract test keeps them equal).
 */
export const TASO_TRIAL_FEATURE = 'taso_trial';
