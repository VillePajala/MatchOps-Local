import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { useAuth } from '@/contexts/AuthProvider';
import { useAccountFeatures } from '@/hooks/useAccountFeatures';
import { PLAYBOOK_FEATURE } from '@/playbook/feature';
import logger from '@/utils/logger';
import { createRefreshWatcher } from '@/utils/accountRefreshWatcher';
import { BUILT_IN_COLLECTIONS } from './builtInPlaybooks';
import { validateConcept } from './validateConcept';
import { redeemPlaybookCode, type RedeemCodeResult } from './playbookCodes';
import { useOwnConceptsData } from './useOwnConcepts';
import { OWN_PLAYBOOK_ID } from './ownConcepts';
import type { Concept } from './types';

/**
 * The Playbook playbooks this account may read.
 *
 * - Only for accounts with the server-side playbook flag (PLAYBOOK_FEATURE); everyone else gets
 *   nothing and nothing is fetched.
 * - Cloud mode, signed in: the playbooks and concepts the account has been
 *   granted (Supabase playbooks / playbook_concepts; RLS does the filtering,
 *   migration 065), fetched in the background when the library opens and when
 *   the app resumes. A "no answer" (no session yet right after sign-in, no
 *   signal) is retried after 1 s, 3 s and 10 s, and on a cold start again when
 *   the auth session arrives (accountRefreshWatcher.ts). Every concept is validated; an invalid one is skipped
 *   with a warning, never shown and never a crash.
 * - The last answer is kept per user in IndexedDB, so a tablet at an arena with
 *   no signal still has the playbooks. A failed fetch keeps it (status
 *   'offline').
 * - A club code unlocks a playbook (`redeemCode`, cloud mode only); on success
 *   the playbooks are fetched again so the new one is there.
 * - Local mode: no club playbooks.
 * - The coach's own concepts ("Omat", Issue #1270; local-first through the
 *   DataStore, useOwnConcepts.ts) as the playbook OWN_PLAYBOOK_ID, first in
 *   the list - only when there are some (or deleted ones a played match still
 *   names). While they are read for the first time the status is 'loading',
 *   so a theme pointing at one never reads as unavailable meanwhile.
 * - Always (for flagged accounts) our own universal collections "MatchOps:
 *   <format>-perusteet" (5v5, 8v8, 11v11, futsal), built into the app
 *   (builtInPlaybooks.ts), last in the list.
 */

export interface Playbook {
  id: string;
  name: string;
  /** Our own built-in collection (name is translated by the view). */
  builtIn: boolean;
  /** The coach's own concepts ("Omat"): name translated by the view. */
  own?: boolean;
  /** Own playbook only: titles of own concepts deleted on this device (a played match names them). */
  deletedTitles?: Readonly<Record<string, string>>;
  concepts: Concept[];
}

/** 'loading': no answer and nothing cached yet. 'offline': the last fetch failed (cached data shown). */
export type PlaybooksStatus = 'loading' | 'ready' | 'offline';

export interface PlaybooksResult {
  playbooks: Playbook[];
  status: PlaybooksStatus;
  /** The club collections' own status (without the own concepts' first read). */
  clubStatus?: PlaybooksStatus;
  /** The own concepts' first read has not answered yet. */
  ownLoading?: boolean;
  /** Fetch again (deduplicated). */
  refresh: () => void;
  /**
   * Unlock a club playbook with a code; resolves after the playbooks were
   * fetched again. Absent when the account cannot unlock (local mode, not
   * signed in, no flag).
   */
  redeemCode?: (code: string) => Promise<RedeemCodeResult>;
}

/** The rows as they come from the database (and as they are cached). */
export interface PlaybookRows {
  playbooks: Array<{ id: string; name: string }>;
  concepts: Array<{ playbook_id: string; id: string; sort: number; data: unknown }>;
}

// Stored key keeps the feature's original name ("pelitapa") so existing
// offline caches stay readable after the rename to Playbook.
const CACHE_KEY = 'pelitapa_playbooks_v1';

/** Our own collections as playbooks, in the library's order. */
export const BUILT_IN_PLAYBOOKS: readonly Playbook[] = BUILT_IN_COLLECTIONS.map((b) => ({
  id: b.id,
  name: b.name,
  builtIn: true,
  concepts: b.concepts,
}));
export const BUILT_IN_PLAYBOOK_IDS: readonly string[] = BUILT_IN_PLAYBOOKS.map((p) => p.id);

/**
 * Rows -> playbooks: concepts validated (invalid ones skipped with a warning),
 * ordered by `sort`, playbooks by name; playbooks with no valid concept are
 * left out.
 */
export function buildPlaybooks(rows: PlaybookRows): Playbook[] {
  const out: Playbook[] = [];
  for (const pb of [...rows.playbooks].sort((a, b) => a.name.localeCompare(b.name, 'fi'))) {
    const concepts: Concept[] = [];
    const seen = new Set<string>();
    const ofBook = rows.concepts
      .filter((c) => c.playbook_id === pb.id)
      .sort((a, b) => a.sort - b.sort || a.id.localeCompare(b.id));
    for (const row of ofBook) {
      const v = validateConcept(row.data);
      if (!v.ok) {
        logger.warn(`[Playbook] Skipping invalid concept ${pb.id}/${row.id}`, v.errors.slice(0, 5));
        continue;
      }
      if (seen.has(v.concept.id)) {
        logger.warn(`[Playbook] Skipping duplicate concept id ${pb.id}/${v.concept.id}`);
        continue;
      }
      seen.add(v.concept.id);
      concepts.push(v.concept);
    }
    if (concepts.length > 0) out.push({ id: pb.id, name: pb.name, builtIn: false, concepts });
  }
  return out;
}

function isRows(v: unknown): v is PlaybookRows {
  if (typeof v !== 'object' || v === null) return false;
  const r = v as Record<string, unknown>;
  return (
    Array.isArray(r.playbooks) &&
    r.playbooks.every(
      (p) => typeof p === 'object' && p !== null && typeof (p as Record<string, unknown>).id === 'string' && typeof (p as Record<string, unknown>).name === 'string',
    ) &&
    Array.isArray(r.concepts) &&
    r.concepts.every((c) => {
      if (typeof c !== 'object' || c === null) return false;
      const o = c as Record<string, unknown>;
      return typeof o.playbook_id === 'string' && typeof o.id === 'string' && typeof o.sort === 'number';
    })
  );
}

// --- Per-user store -------------------------------------------------------

interface UserState {
  remote: Playbook[];
  status: PlaybooksStatus;
  /** A network answer arrived this session (a late cache read must not overwrite it). */
  fromNetwork: boolean;
}

const INITIAL: UserState = { remote: [], status: 'loading', fromNetwork: false };
const states = new Map<string, UserState>();
const listeners = new Set<() => void>();
const inFlight = new Map<string, Promise<boolean>>();
const cacheRead = new Set<string>();

function setState(userId: string, next: UserState): void {
  states.set(userId, next);
  listeners.forEach((l) => l());
}

function stateFor(userId: string): UserState {
  return states.get(userId) ?? INITIAL;
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

async function readCache(userId: string): Promise<void> {
  if (cacheRead.has(userId)) return;
  cacheRead.add(userId);
  try {
    const { getUserStorageAdapter } = await import('@/utils/storage');
    const raw = await (await getUserStorageAdapter(userId)).getItem(CACHE_KEY);
    if (!raw) return;
    const parsed: unknown = JSON.parse(raw);
    if (!isRows(parsed)) return;
    const current = stateFor(userId);
    if (current.fromNetwork) return;
    setState(userId, { ...current, remote: buildPlaybooks(parsed), status: current.status === 'loading' ? 'ready' : current.status });
  } catch (error) {
    logger.debug('[Playbook] Could not read the cached playbooks', error);
  }
}

async function writeCache(userId: string, rows: PlaybookRows): Promise<void> {
  try {
    const { getUserStorageAdapter } = await import('@/utils/storage');
    await (await getUserStorageAdapter(userId)).setItem(CACHE_KEY, JSON.stringify(rows));
  } catch (error) {
    // The in-memory answer still holds for this session.
    logger.debug('[Playbook] Could not cache the playbooks', error);
  }
}

async function fetchRows(userId: string): Promise<PlaybookRows> {
  const { getSupabaseClient } = await import('@/datastore/supabase/client');
  const client = getSupabaseClient();
  // Without a session for THIS user the query would run as anon and return no
  // rows, which would wrongly empty the cache. Treat it as "no answer".
  const { data: sessionData } = await client.auth.getSession();
  if (sessionData.session?.user.id !== userId) throw new Error('No session for the signed-in user');
  const [pb, cs] = await Promise.all([
    client.from('playbooks').select('id, name'),
    client.from('playbook_concepts').select('playbook_id, id, sort, data'),
  ]);
  if (pb.error) throw new Error(pb.error.message);
  if (cs.error) throw new Error(cs.error.message);
  return { playbooks: pb.data ?? [], concepts: cs.data ?? [] };
}

/**
 * Fetch the account's playbooks (deduplicated per user). Never throws.
 * Resolves true when the server answered, false on "no answer".
 * `fresh`: the answer must reflect a change made just now (a redeemed code, a
 * session that just arrived), so a fetch already running is followed by a new
 * one instead of reused.
 */
export function refreshPlaybooks(userId: string, { fresh = false }: { fresh?: boolean } = {}): Promise<boolean> {
  const running = inFlight.get(userId);
  // After the running one, a plain call: concurrent fresh callers share one new fetch.
  if (running) return fresh ? running.then(() => refreshPlaybooks(userId)) : running;
  const run = fetchRows(userId)
    .then(async (rows) => {
      setState(userId, { remote: buildPlaybooks(rows), status: 'ready', fromNetwork: true });
      await writeCache(userId, rows);
      return true;
    })
    .catch((error: unknown) => {
      logger.debug('[Playbook] Playbook fetch failed; keeping the cached ones', error);
      setState(userId, { ...stateFor(userId), status: 'offline' });
      return false;
    })
    .finally(() => {
      inFlight.delete(userId);
    });
  inFlight.set(userId, run);
  return run;
}

const watcher = createRefreshWatcher({
  refresh: refreshPlaybooks,
  needsAnswer: (userId) => !stateFor(userId).fromNetwork,
});

/** Tests only. */
export function __resetPlaybooksForTests(): void {
  watcher.reset();
  states.clear();
  listeners.clear();
  inFlight.clear();
  cacheRead.clear();
}

const NONE: Playbook[] = [];
const ONLY_BUILT_IN: Playbook[] = [...BUILT_IN_PLAYBOOKS];
const noop = () => {};

export function usePlaybooks(): PlaybooksResult {
  const { user, mode } = useAuth();
  const { hasFeature } = useAccountFeatures();
  const enabled = hasFeature(PLAYBOOK_FEATURE);
  const userId = enabled && mode === 'cloud' && user && !user.isAnonymous ? user.id : null;

  const state = useSyncExternalStore(
    subscribe,
    () => (userId ? stateFor(userId) : INITIAL),
    () => INITIAL,
  );

  useEffect(() => {
    if (!userId) return;
    void readCache(userId);
    const release = watcher.watch(userId);
    watcher.kick(userId);
    return release;
  }, [userId]);

  const refresh = useCallback(() => {
    if (userId) watcher.kick(userId);
  }, [userId]);

  const redeemCode = useCallback(
    async (code: string): Promise<RedeemCodeResult> => {
      if (!userId) return { ok: false, error: 'failed' };
      const result = await redeemPlaybookCode(code, userId);
      if (result.ok) await refreshPlaybooks(userId, { fresh: true });
      return result;
    },
    [userId],
  );

  const own = useOwnConceptsData(enabled);
  const ownPlaybook = useMemo<Playbook | null>(
    () =>
      own.records.length === 0 && Object.keys(own.deletedTitles).length === 0
        ? null
        : { id: OWN_PLAYBOOK_ID, name: 'Omat', builtIn: false, own: true, deletedTitles: own.deletedTitles, concepts: own.records.map((r) => r.concept) },
    [own.records, own.deletedTitles],
  );

  const playbooks = useMemo(() => {
    const base = !enabled ? NONE : userId ? [...state.remote, ...BUILT_IN_PLAYBOOKS] : ONLY_BUILT_IN;
    return enabled && ownPlaybook ? [ownPlaybook, ...base] : base;
  }, [enabled, userId, state.remote, ownPlaybook]);

  const remoteStatus: PlaybooksStatus = userId ? state.status : 'ready';
  return {
    playbooks,
    status: own.isLoading ? 'loading' : remoteStatus,
    clubStatus: remoteStatus,
    ownLoading: own.isLoading,
    refresh: userId ? refresh : noop,
    redeemCode: userId ? redeemCode : undefined,
  };
}
