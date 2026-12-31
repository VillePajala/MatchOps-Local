/**
 * Home's plan card / row ("Talviturnaus · 3 ottelua vasta suunnitelmassa"):
 * the plans whose card the coach hid with "Piilota". Hidden for good, on this
 * device - the card is a reminder, not data, so it does not follow the
 * account. A missing or refusing storage means "not hidden" (the card shows).
 */

import logger from '@/utils/logger';

const KEY = 'matchops_hidden_plan_prompts';
/** Only the latest plan ever has a card, so a short memory is plenty. */
const MAX_KEPT = 20;

export function readHiddenPlanPrompts(): Set<string> {
  if (typeof window === 'undefined') return new Set();
  try {
    // eslint-disable-next-line no-restricted-globals -- device-local view preference, never synced (see file comment)
    const raw = localStorage.getItem(KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(parsed) ? parsed.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Hides this plan's card for good. Returns false when storage refused (hidden this visit only). */
export function hidePlanPrompt(planId: string): boolean {
  const kept = [...readHiddenPlanPrompts()].filter((id) => id !== planId);
  try {
    // eslint-disable-next-line no-restricted-globals -- device-local view preference, never synced (see file comment)
    localStorage.setItem(KEY, JSON.stringify([...kept, planId].slice(-MAX_KEPT)));
    return true;
  } catch (error) {
    logger.warn('[hiddenPlanPrompts] could not remember the hidden card', {
      name: error instanceof Error ? error.name : 'unknown',
    });
    return false;
  }
}
