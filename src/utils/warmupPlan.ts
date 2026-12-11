import { getDataStore } from '@/datastore';
import type { WarmupPlan, WarmupPlanSection } from '@/types/warmupPlan';
import { WARMUP_PLAN_SCHEMA_VERSION } from '@/types/warmupPlan';
import logger from '@/utils/logger';
import type { TFunction } from 'i18next';

/**
 * Generates a unique ID for warmup plan sections
 */
const generateId = (): string =>
  `wp_${Date.now()}_${Math.random().toString(36).substring(2, 9)}`;

/**
 * Retrieves the user's warm-up plan from storage.
 * @param userId - User ID for user-scoped storage. Pass undefined for legacy storage.
 * @returns The WarmupPlan if it exists, null otherwise.
 */
export const getWarmupPlan = async (userId?: string): Promise<WarmupPlan | null> => {
  try {
    const dataStore = await getDataStore(userId);
    return await dataStore.getWarmupPlan();
  } catch (error) {
    logger.error('[getWarmupPlan] Error reading warmup plan:', error);
    return null;
  }
};

/**
 * Saves a warm-up plan to storage.
 * DataStore handles lastModified update and setting isDefault to false.
 * @param plan - The WarmupPlan to save.
 * @param userId - User ID for user-scoped storage. Pass undefined for legacy storage.
 * @returns true if successful, false otherwise.
 */
export const saveWarmupPlan = async (plan: WarmupPlan, userId?: string): Promise<boolean> => {
  try {
    const dataStore = await getDataStore(userId);
    return await dataStore.saveWarmupPlan(plan);
  } catch (error) {
    logger.error('[saveWarmupPlan] Error saving warmup plan:', error);
    return false;
  }
};

/**
 * Deletes the user's custom warm-up plan, resetting to default.
 * @param userId - User ID for user-scoped storage. Pass undefined for legacy storage.
 * @returns true if successful, false otherwise.
 */
export const deleteWarmupPlan = async (userId?: string): Promise<boolean> => {
  try {
    const dataStore = await getDataStore(userId);
    return await dataStore.deleteWarmupPlan();
  } catch (error) {
    logger.error('[deleteWarmupPlan] Error deleting warmup plan:', error);
    return false;
  }
};

/**
 * Type guard to check if a value is an array of strings
 */
const isStringArray = (value: unknown): value is string[] =>
  Array.isArray(value) && value.every((item): item is string => typeof item === 'string');

/**
 * Creates the default warm-up plan from i18n translations.
 * This is used when no custom plan exists.
 * @param t - The i18next translation function
 * @returns A WarmupPlan populated with default content
 */
export const createDefaultWarmupPlan = (t: TFunction): WarmupPlan => {
  // Helper to convert array of strings to bullet point text
  const arrayToText = (key: string): string => {
    const result: unknown = t(key, { returnObjects: true, defaultValue: [] });
    if (isStringArray(result)) {
      return result.map((item: string) => `• ${item}`).join('\n');
    }
    return '';
  };

  // Helper to create a section with type safety
  const createSection = (title: string, content: string): WarmupPlanSection => ({
    id: generateId(),
    title,
    content,
  });

  const sections: WarmupPlanSection[] = [
    createSection(
      t('warmup.section1Title', '1. 30 min / Gathering'),
      [
        t('warmup.section1Goal', 'Goal: Create a positive atmosphere and review the day\'s agenda.'),
        '',
        arrayToText('warmup.section1Points'),
      ].filter(Boolean).join('\n')
    ),
    createSection(
      t('warmup.section2Title', '2. 20 min / Warm-up'),
      [
        t('warmup.section2Goal', 'Goal: Raise body temperature, tune minds for the game.'),
        '',
        arrayToText('warmup.section2Activities'),
      ].filter(Boolean).join('\n')
    ),
    createSection(
      t('warmup.section3Title', '3. 10 min / Ball Work'),
      [
        t('warmup.section3Goal', 'Goal: Activate ball touch and prepare for the game.'),
        '',
        t('warmup.section3PairWork', 'Partner + Ball:'),
        arrayToText('warmup.section3PairWorkPoints'),
      ].filter(Boolean).join('\n')
    ),
    createSection(
      t('warmup.section3GoalieWarmup', 'Goalkeeper Warm-up (Assistant coach can help):'),
      arrayToText('warmup.section3GoalieWarmupPoints')
    ),
    createSection(
      t('warmup.section3CombinedGoalieWarmup', 'Combined GK warm-up (if space allows):'),
      arrayToText('warmup.section3CombinedGoalieWarmupPoints')
    ),
    createSection(
      t('warmup.section4Title', '4. 2 min / Bench Area'),
      [
        t('warmup.section4Goal', 'Goal: Final preparations before the game.'),
        '',
        arrayToText('warmup.section4Points'),
      ].filter(Boolean).join('\n')
    ),
    createSection(
      t('warmup.duringGameTitle', 'During the Game:'),
      arrayToText('warmup.duringGamePoints')
    ),
  ];

  return {
    id: 'user_warmup_plan',
    version: WARMUP_PLAN_SCHEMA_VERSION,
    lastModified: new Date().toISOString(),
    isDefault: true,
    sections,
  } satisfies WarmupPlan;
};

// ---------------------------------------------------------------------------
// Reading a section as structure (polish #13): the stored plan stays free text
// (title + content); the read view picks out the number, the minutes, the goal,
// the sub-headings and the bullet lists, so a section is not a wall of text.
// Nothing is rewritten: an edited plan that does not follow the pattern reads
// as plain paragraphs, as before.
// ---------------------------------------------------------------------------

export interface WarmupSectionHead {
  /** "1." in "1. 30 min / Kokoontuminen". */
  index?: number;
  /** "30" in "1. 30 min / Kokoontuminen". */
  minutes?: number;
  /** The name without the number and the minutes (a trailing colon dropped). */
  name: string;
}

/** "1. 30 min / Kokoontuminen" -> { index: 1, minutes: 30, name: "Kokoontuminen" }; anything else -> { name }. */
export function parseWarmupTitle(title: string): WarmupSectionHead {
  const text = title.trim();
  const m = /^(\d{1,2})\.\s*(\d{1,3})\s*min\.?\s*[/–—-]\s*(.+)$/i.exec(text);
  if (m) return { index: Number(m[1]), minutes: Number(m[2]), name: m[3].trim() };
  return { name: text.replace(/:\s*$/, '') };
}

export type WarmupBlock =
  | { kind: 'goal'; label: string; text: string }
  | { kind: 'heading'; text: string }
  | { kind: 'bullets'; items: string[] }
  | { kind: 'text'; text: string };

const BULLET = /^\s*[•\-*·]\s+(.*)$/;
/** "Tavoite: ..." / "Goal: ..." - one short word or two before the colon, then the text. */
const LABELLED = /^([\p{L}][\p{L} ]{1,18}):\s+(\S.*)$/u;

/** A section's content as blocks: the goal line, sub-headings ("Pari + pallo:"), bullet lists and paragraphs. */
export function parseWarmupContent(content: string): WarmupBlock[] {
  const blocks: WarmupBlock[] = [];
  let bullets: string[] = [];
  const flush = () => {
    if (bullets.length > 0) blocks.push({ kind: 'bullets', items: bullets });
    bullets = [];
  };
  for (const raw of content.split('\n')) {
    const line = raw.trim();
    const b = BULLET.exec(raw);
    if (b) {
      if (b[1].trim()) bullets.push(b[1].trim());
      continue;
    }
    flush();
    if (!line) continue;
    const labelled = LABELLED.exec(line);
    if (labelled && blocks.length === 0) {
      // Only the first line of a section reads as its goal ("Tavoite: ...").
      blocks.push({ kind: 'goal', label: labelled[1].trim(), text: labelled[2].trim() });
    } else if (line.endsWith(':') && line.length <= 80) {
      blocks.push({ kind: 'heading', text: line.slice(0, -1).trim() });
    } else {
      blocks.push({ kind: 'text', text: line });
    }
  }
  flush();
  return blocks;
}

/** The minutes of the numbered sections together (0 when none says its minutes). */
export const warmupTotalMinutes = (sections: { title: string }[]): number =>
  sections.reduce((sum, s) => sum + (parseWarmupTitle(s.title).minutes ?? 0), 0);
