/**
 * The club layer's server-side account flag (`account_features.feature`,
 * migration 064). Off for everyone by default: it is granted with SQL to the
 * accounts testing the club layer on staging (club-layer-plan.md, section 5:
 * "a flag `club_layer` only while staging-only").
 *
 * Kept in its own dependency-free module (like src/playbook/feature.ts) so
 * tests that mock the hooks can still import the real value.
 */
export const CLUB_LAYER_FEATURE = 'club_layer';
