import type { Concept } from './types';
import type { Playbook } from './usePlaybooks';
import { gameThemeKey, type GameTheme } from './gameThemeTypes';

/**
 * A game's picked themes matched to the playbooks this account can read now.
 * A theme whose playbook or concept is not there (access withdrawn, concept
 * removed or invalid) resolves without a concept: shown as unavailable,
 * skipped by the presentation, never a crash. While the playbooks are still
 * loading for the first time, `pending` is true and nothing is unavailable yet.
 */
export interface ResolvedGameTheme {
  key: string;
  theme: GameTheme;
  concept: Concept | null;
  playbook: Playbook | null;
  /**
   * An own concept deleted on this device: its title, so a played match still names it
   * ("<title> (poistettu)", Issue #1270). Only when `concept` is null.
   */
  deletedTitle?: string;
}

export function resolveGameThemes(themes: readonly GameTheme[], playbooks: readonly Playbook[]): ResolvedGameTheme[] {
  return themes.map((theme) => {
    const playbook = playbooks.find((p) => p.id === theme.playbookId) ?? null;
    const concept = playbook?.concepts.find((c) => c.id === theme.conceptId) ?? null;
    const deletedTitle = !concept ? playbook?.deletedTitles?.[theme.conceptId] : undefined;
    return { key: gameThemeKey(theme), theme, concept, playbook: concept ? playbook : null, ...(deletedTitle ? { deletedTitle } : {}) };
  });
}

/** The concepts that can be shown, in pick order. */
export function availableConcepts(resolved: readonly ResolvedGameTheme[]): Concept[] {
  return resolved.flatMap((r) => (r.concept ? [r.concept] : []));
}
