'use client';

import { useCallback, useMemo } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useDataStore } from '@/hooks/useDataStore';
import { queryKeys } from '@/config/queryKeys';
import logger from '@/utils/logger';
import { hasMatchStarted, isFixtureDayOver } from '@/utils/homeSummary';
import type { AppState } from '@/types';
import { MAX_GAME_THEMES, normalizeGameThemes, sameGameTheme, type GameTheme } from './gameThemeTypes';
import {
  OWN_CONCEPT_TITLE_MAX,
  OWN_PLAYBOOK_ID,
  charCount,
  clampChars,
  compareOwnConcepts,
  copyAsOwnConcept,
  withConceptTexts,
  type OwnConcept,
  type OwnConceptTexts,
} from './ownConcepts';
import type { Concept } from './types';

/**
 * The coach's own Pelikirja concepts ("Omat", Issue #1270) through the
 * DataStore: local-first like the drills (IndexedDB at once; in cloud mode the
 * push is queued, so it works offline). React Query keeps one list per user;
 * the app's cache-wide refresh after a cloud pull (another device's concepts)
 * re-reads it.
 */
export interface OwnConceptsData {
  records: OwnConcept[];
  /** Titles of own concepts deleted on this device (a played match names them "(poistettu)"). */
  deletedTitles: Record<string, string>;
  /** The first read has not answered yet (a theme pointing at an own concept is not "unavailable" yet). */
  isLoading: boolean;
}

const NONE: OwnConcept[] = [];
const NO_TITLES: Record<string, string> = {};

export function useOwnConceptsKey(): readonly unknown[] {
  const { userId } = useDataStore();
  return useMemo(() => [...queryKeys.ownConcepts, userId ?? 'local'] as const, [userId]);
}

/** The list (only read when `enabled`: the Pelikirja flag). */
export function useOwnConceptsData(enabled: boolean): OwnConceptsData {
  const { getStore } = useDataStore();
  const key = useOwnConceptsKey();
  const query = useQuery({
    queryKey: key,
    enabled,
    // Local data (IndexedDB): read also when the device is offline (the default would pause the query).
    networkMode: 'always',
    queryFn: async () => {
      const store = await getStore();
      const [records, deletedTitles] = await Promise.all([store.getOwnConcepts(), store.getDeletedOwnConceptTitles()]);
      return { records, deletedTitles };
    },
  });
  return {
    records: query.data?.records ?? NONE,
    deletedTitles: query.data?.deletedTitles ?? NO_TITLES,
    // A failed read is not "loading" for ever: the themes then read as unavailable, as for a club.
    isLoading: enabled && query.isLoading,
  };
}

/**
 * A match still ahead of the coach, as Home's next-match card decides it (homeSummary's isAhead):
 * not begun, and its day not over (or marked not played).
 */
export function isUpcomingGame(game: AppState, today: string, nowMinutes?: number): boolean {
  if (hasMatchStarted(game, today)) return false;
  return !isFixtureDayOver(game, today, nowMinutes) || game.isPlayed === false;
}

/** What a delete took out of upcoming matches, for Undo. */
export interface OwnConceptDeletion {
  record: OwnConcept;
  /** gameId -> that game's themes before the delete. */
  removedFrom: Record<string, GameTheme[]>;
}

export interface OwnConceptActions {
  /**
   * "Kopioi omaksi pelikonseptiksi": a new own concept from any concept (`titleSuffix`, e.g. "(kopio)",
   * names a copy of an own concept apart from it). Null when the save failed.
   */
  copyAsOwn: (concept: Concept, playbookId: string, titleSuffix?: string) => Promise<OwnConcept | null>;
  /** "Muokkaa": new texts (title, step titles and texts, question). Null when the save failed. */
  saveTexts: (record: OwnConcept, texts: OwnConceptTexts) => Promise<OwnConcept | null>;
  /**
   * The steps editor's Valmis (PR 3): the whole edited concept over the record, or a new own concept
   * ("Uusi pelikonsepti", `record` null). Null when the save failed.
   */
  saveConcept: (record: OwnConcept | null, concept: Concept) => Promise<OwnConcept | null>;
  /** The matches that have this concept as a theme: the upcoming ones (the delete dialog names them) and how many played. */
  themeGames: (id: string) => Promise<{ upcoming: Array<{ id: string; date: string; opponent: string }>; played: number }>;
  /**
   * "Poista": the concept goes, and with it its place in UPCOMING matches' themes (owner
   * 2026-12-24); played matches keep the theme, shown as "<title> (poistettu)". Null when it failed.
   */
  remove: (record: OwnConcept) => Promise<OwnConceptDeletion | null>;
  /** Undo of a delete: the concept and the upcoming matches' themes back as they were. */
  undoRemove: (deletion: OwnConceptDeletion) => Promise<boolean>;
}

const todayIso = (): string => {
  const d = new Date();
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

export function useOwnConceptActions(): OwnConceptActions {
  const { getStore } = useDataStore();
  const queryClient = useQueryClient();
  const key = useOwnConceptsKey();

  const put = useCallback(
    (record: OwnConcept) =>
      queryClient.setQueryData<{ records: OwnConcept[]; deletedTitles: Record<string, string> }>(key, (data) => {
        const { [record.id]: _gone, ...deletedTitles } = data?.deletedTitles ?? NO_TITLES;
        return {
          records: [...(data?.records ?? NONE).filter((r) => r.id !== record.id), record].sort(compareOwnConcepts),
          deletedTitles,
        };
      }),
    [queryClient, key],
  );

  const save = useCallback(
    async (record: OwnConcept): Promise<OwnConcept | null> => {
      try {
        const saved = await (await getStore()).saveOwnConcept(record);
        put(saved);
        return saved;
      } catch (error) {
        logger.warn('[Playbook] Could not save the own concept', error);
        return null;
      }
    },
    [getStore, put],
  );

  const copyAsOwn = useCallback(
    (concept: Concept, playbookId: string, titleSuffix?: string) => {
      const made = copyAsOwnConcept(concept, { playbookId });
      if (!titleSuffix) return save(made);
      // The suffix always shows: the name is shortened to make room (36 at most).
      const room = OWN_CONCEPT_TITLE_MAX - charCount(titleSuffix) - 1;
      const title = `${clampChars(concept.title.trim(), Math.max(1, room)).trim()} ${titleSuffix}`;
      return save({ ...made, concept: { ...made.concept, title: clampChars(title, OWN_CONCEPT_TITLE_MAX) } });
    },
    [save],
  );

  const saveTexts = useCallback(
    (record: OwnConcept, texts: OwnConceptTexts) => save({ ...record, concept: withConceptTexts(record.concept, texts) }),
    [save],
  );

  const saveConcept = useCallback(
    (record: OwnConcept | null, concept: Concept) => {
      if (record) return save({ ...record, concept: { ...concept, id: record.id } });
      const now = new Date().toISOString();
      return save({ id: concept.id, concept, createdAt: now, updatedAt: now });
    },
    [save],
  );

  /** The games that have this own concept as a theme, split into upcoming and played. */
  const gamesWith = useCallback(
    async (id: string) => {
      const store = await getStore();
      const [all, games] = await Promise.all([store.getAllGameThemes(), store.getGames()]);
      const theme: GameTheme = { playbookId: OWN_PLAYBOOK_ID, conceptId: id };
      const today = todayIso();
      const now = new Date();
      const nowMinutes = now.getHours() * 60 + now.getMinutes();
      const upcoming: Array<{ gameId: string; themes: GameTheme[]; game: AppState }> = [];
      let played = 0;
      for (const [gameId, themes] of Object.entries(all)) {
        const game = games[gameId];
        if (!game || !themes.some((t) => sameGameTheme(t, theme))) continue;
        if (isUpcomingGame(game, today, nowMinutes)) upcoming.push({ gameId, themes, game });
        else played++;
      }
      return { upcoming, played };
    },
    [getStore],
  );

  const themeGames = useCallback(
    async (id: string) => {
      try {
        const { upcoming, played } = await gamesWith(id);
        return {
          upcoming: upcoming
            .map(({ gameId, game }) => ({ id: gameId, date: game.gameDate ?? '', opponent: game.opponentName ?? '' }))
            .sort((a, b) => a.date.localeCompare(b.date)),
          played,
        };
      } catch (error) {
        logger.warn('[Playbook] Could not read the matches of an own concept', error);
        return { upcoming: [], played: 0 };
      }
    },
    [gamesWith],
  );

  const refreshThemes = useCallback(
    () => void queryClient.invalidateQueries({ queryKey: queryKeys.gameThemes }),
    [queryClient],
  );

  const remove = useCallback(
    async (record: OwnConcept): Promise<OwnConceptDeletion | null> => {
      const theme: GameTheme = { playbookId: OWN_PLAYBOOK_ID, conceptId: record.id };
      const removedFrom: Record<string, GameTheme[]> = {};
      try {
        const store = await getStore();
        // The upcoming matches first: a failure here leaves the concept in place (nothing half-done).
        for (const { gameId, themes } of (await gamesWith(record.id)).upcoming) {
          await store.setGameThemes(gameId, themes.filter((t) => !sameGameTheme(t, theme)));
          removedFrom[gameId] = themes;
        }
        await store.deleteOwnConcept(record.id);
      } catch (error) {
        logger.warn('[Playbook] Could not delete the own concept', error);
        return null;
      } finally {
        if (Object.keys(removedFrom).length > 0) refreshThemes();
      }
      queryClient.setQueryData<{ records: OwnConcept[]; deletedTitles: Record<string, string> }>(key, (data) => ({
        records: (data?.records ?? NONE).filter((r) => r.id !== record.id),
        deletedTitles: { ...(data?.deletedTitles ?? NO_TITLES), [record.id]: record.concept.title },
      }));
      return { record, removedFrom };
    },
    [getStore, gamesWith, queryClient, key, refreshThemes],
  );

  const undoRemove = useCallback(
    async ({ record, removedFrom }: OwnConceptDeletion): Promise<boolean> => {
      const saved = await save(record);
      if (!saved) return false;
      const theme: GameTheme = { playbookId: OWN_PLAYBOOK_ID, conceptId: record.id };
      try {
        const store = await getStore();
        for (const [gameId, before] of Object.entries(removedFrom)) {
          // Back in its own place, on the game's list as it is now (other changes kept).
          const now = await store.getGameThemes(gameId);
          // Already back, or the match got a full list meanwhile (an insert would push another theme out).
          if (now.some((t) => sameGameTheme(t, theme)) || now.length >= MAX_GAME_THEMES) continue;
          const at = before.findIndex((t) => sameGameTheme(t, theme));
          const next = [...now];
          next.splice(Math.min(Math.max(at, 0), next.length), 0, theme);
          await store.setGameThemes(gameId, normalizeGameThemes(next));
        }
      } catch (error) {
        logger.warn('[Playbook] Could not put the own concept back into the matches', error);
      } finally {
        refreshThemes();
      }
      return true;
    },
    [save, getStore, refreshThemes],
  );

  return { copyAsOwn, saveTexts, saveConcept, themeGames, remove, undoRemove };
}
