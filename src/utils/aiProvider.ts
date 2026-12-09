/**
 * Kirjuri BYOK provider state - device-local, dependency-free.
 *
 * The coach's own AI key and the versioned consent that gates the whole AI
 * feature live here, in localStorage under `matchops_*` keys like the other
 * device-local flags. Structurally outside sync, backup and export: the full
 * backup is an explicit allowlist of DataStore keys, and this module never
 * touches the DataStore. The key value is never logged and never passed to
 * `logger.*` (Sentry scrubs `sk-` shapes as a second line of defence).
 *
 * See docs/03-active-plans/kirjuri-ai-plan.md - consent gate + data rules.
 */

import { useSyncExternalStore } from 'react';
import logger from '@/utils/logger';
import { isLabsEnabled, onLabsChange } from '@/utils/labs';

/** Bump whenever the gate text changes; everyone re-accepts. */
export const AI_CONSENT_VERSION = '2026-09';

export type AiProviderId = 'openai';
export const AI_PROVIDERS: Record<AiProviderId, { label: string; host: string; keysUrl: string }> = {
  openai: { label: 'OpenAI', host: 'https://api.openai.com', keysUrl: 'https://platform.openai.com/api-keys' },
};

const KEY = 'matchops_ai_key';
const PROVIDER = 'matchops_ai_provider';
const CONSENT = 'matchops_ai_consent';
const PSEUDONYMIZE = 'matchops_ai_pseudonymize';
const MODEL = 'matchops_ai_model';
const SKETCH_MODEL = 'matchops_ai_sketch_model';

const ALL_KEYS = [KEY, PROVIDER, CONSENT, PSEUDONYMIZE, MODEL, SKETCH_MODEL];

const listeners = new Set<() => void>();
const notify = () => listeners.forEach((listener) => listener());

/*
 * Per ACCOUNT (review 3.15). Stored once per device, coach A's key and consent
 * carried over to whoever signed in next on that device: B's requests went out
 * under A's key - billed to A - and B never saw the consent gate; and the key
 * outlived A's account deletion. Signed in, every value lives under the account's
 * id; without an account (local mode) the plain device keys are used as before.
 */
let accountId: string | null = null;
const storageName = (name: string) => (accountId ? `${name}_${accountId}` : name);

function rawRead(name: string): string | null {
  try {
    // eslint-disable-next-line no-restricted-globals -- device-local secret/preference, never synced or backed up
    return localStorage.getItem(name);
  } catch {
    return null;
  }
}

function rawWrite(name: string, value: string | null): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- device-local secret/preference, never synced or backed up
    if (value === null) localStorage.removeItem(name);
    // eslint-disable-next-line no-restricted-globals -- device-local secret/preference, never synced or backed up
    else localStorage.setItem(name, value);
  } catch {
    // Not persistable on this device - the UI simply stays disconnected.
  }
}

const read = (name: string) => rawRead(storageName(name));
const write = (name: string, value: string | null) => rawWrite(storageName(name), value);

// One-time upgrade bookkeeping. The plain keys are ALSO local mode's live setup, so
// "plain keys exist" is not evidence of a pre-update setup: only what existed when
// this code first ran on the device may ever be handed to an account.
const SCOPED_MARKER = 'matchops_ai_scoped_v1';
const LEGACY_PENDING = 'matchops_ai_legacy_pending';

function noteUpgradeOnce(): void {
  if (rawRead(SCOPED_MARKER) !== null) return;
  rawWrite(SCOPED_MARKER, '1');
  if (rawRead(KEY) !== null || rawRead(CONSENT) !== null) rawWrite(LEGACY_PENDING, '1');
}

/**
 * Whose AI setup to use: the signed-in account's id, or null without an account.
 * Called by AuthProvider whenever the signed-in account changes.
 *
 * Upgrade: a setup stored device-wide before this change belonged to whoever was
 * using the device then. It is handed over only to an account whose session was
 * RESTORED (`restored`: it was already signed in here), never to one signing in
 * interactively - that may be another coach on a shared device. Only once, and only
 * to an account without a setup of its own.
 */
export function setAiAccount(userId: string | null, options: { restored?: boolean } = {}): void {
  noteUpgradeOnce();
  if (userId === accountId) return;
  accountId = userId;
  if (userId && options.restored && rawRead(LEGACY_PENDING) !== null
    && rawRead(`${KEY}_${userId}`) === null && rawRead(`${CONSENT}_${userId}`) === null) {
    for (const name of ALL_KEYS) {
      const value = rawRead(name);
      if (value !== null) rawWrite(`${name}_${userId}`, value);
      rawWrite(name, null);
    }
    rawWrite(LEGACY_PENDING, null);
  }
  refresh();
}

/** Remove an account's AI setup from this device (account deletion). */
export function forgetAiAccount(userId: string): void {
  for (const name of ALL_KEYS) rawWrite(`${name}_${userId}`, null);
  if (accountId === userId) refresh();
}

export interface AiProviderState {
  provider: AiProviderId;
  hasKey: boolean;
  /** Last 4 characters, for the "connected as" line. Never the key itself. */
  keyHint: string | null;
  consentVersion: string | null;
  /** Consent for the CURRENT gate text. */
  hasConsent: boolean;
  /**
   * Consent + key + the device's labs switch: the AI features are usable.
   * While labs is off (the default) this is false even with a stored key, so
   * every AI entry point that checks it stays hidden; the setup itself is kept.
   */
  connected: boolean;
  pseudonymize: boolean;
  /**
   * The drafting model the coach picked, or null for the app's default. Stored
   * per device like the key: it is a property of this phone's setup, not of the
   * team's data, and it must never travel in a backup or to another device.
   */
  model: string | null;
  /**
   * The model for drill sketches (Treenit), or null for the sketch default.
   * Separate from the drafting model: a sketch is a drawing job that has to
   * read a picture and answer fast, a report is a writing job.
   */
  sketchModel: string | null;
}

// Cached snapshot: useSyncExternalStore needs referential stability.
let snapshot: AiProviderState | null = null;

function compute(): AiProviderState {
  const key = read(KEY);
  const consentVersion = read(CONSENT);
  const hasConsent = consentVersion === AI_CONSENT_VERSION;
  const hasKey = !!key;
  // Validate the stored id: a removed/renamed provider or a hand-edited value
  // must fall back, never crash the Settings modal (review #749).
  const stored = read(PROVIDER);
  const provider: AiProviderId = stored !== null && stored in AI_PROVIDERS ? (stored as AiProviderId) : 'openai';
  return {
    provider,
    hasKey,
    keyHint: key ? key.slice(-4) : null,
    consentVersion,
    hasConsent,
    connected: isLabsEnabled() && hasConsent && hasKey,
    pseudonymize: read(PSEUDONYMIZE) !== '0',
    model: read(MODEL),
    sketchModel: read(SKETCH_MODEL),
  };
}

export function getAiProviderState(): AiProviderState {
  if (!snapshot) snapshot = compute();
  return snapshot;
}

function refresh(): void {
  snapshot = compute();
  notify();
}

/**
 * The raw key for a request. Callers must never log it or put it in a URL.
 * Null while the labs switch is off: no request can go out with it then, even
 * from a path that forgot to check `connected`.
 */
export function getAiProviderKey(): string | null {
  if (!isLabsEnabled()) return null;
  return read(KEY);
}

export function setAiProviderKey(key: string, provider: AiProviderId = 'openai'): void {
  const trimmed = key.trim();
  if (!trimmed) return;
  write(KEY, trimmed);
  write(PROVIDER, provider);
  refresh();
}

export function clearAiProviderKey(): void {
  write(KEY, null);
  refresh();
}

export function acceptAiConsent(): void {
  write(CONSENT, AI_CONSENT_VERSION);
  refresh();
}

/** Disconnect fully: key and consent gone; the gate shows again next time. */
export function revokeAiConsent(): void {
  write(KEY, null);
  write(CONSENT, null);
  refresh();
}

export function setPseudonymizeNames(enabled: boolean): void {
  write(PSEUDONYMIZE, enabled ? '1' : '0');
  refresh();
}

/** Pick the drafting model, or pass null to go back to the app's default. */
export function setAiModel(model: string | null): void {
  write(MODEL, model && model.trim() ? model.trim() : null);
  refresh();
}

/** Pick the drill-sketch model, or pass null to go back to the sketch default. */
export function setAiSketchModel(model: string | null): void {
  write(SKETCH_MODEL, model && model.trim() ? model.trim() : null);
  refresh();
}

/**
 * Models from THIS account that are safe to offer for a match report.
 *
 * Two filters, for two different reasons.
 *
 * 1. We cannot know what any given account has, so the list is read from the
 *    account itself. The models endpoint is free - it is the same one the key
 *    test uses - so listing costs nothing.
 *
 * 2. Only the cheap tiers are offered: ids ending in `-mini` or `-nano`. A
 *    match report is a summarising job and does not need a flagship model, and
 *    a mis-tap in a settings list should not be able to run up a real bill. It
 *    also keeps the cost figures meaningful, since they are the default's
 *    prices and the cheap tiers sit in the same ballpark - a flagship would
 *    make every estimate in the app a lie.
 */
export async function listAiModels(provider: AiProviderId = 'openai'): Promise<string[]> {
  const key = getAiProviderKey();
  if (!key) return [];
  try {
    const response = await fetch(`${AI_PROVIDERS[provider].host}/v1/models`, {
      headers: { Authorization: `Bearer ${key}` },
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(KEY_TEST_TIMEOUT_MS) : undefined,
    });
    if (!response.ok) return [];
    const body = (await response.json()) as { data?: Array<{ id?: unknown }> };
    const ids = (body.data ?? [])
      .map((m) => (typeof m.id === 'string' ? m.id : ''))
      .filter((id) => id.startsWith('gpt-'))
      .filter((id) => !/(codex|search|audio|realtime|transcribe|tts|image|embedding|instruct)/.test(id))
      .filter((id) => !/-\d{4}-\d{2}-\d{2}$/.test(id))
      // Cheap tiers only - see (2) above.
      .filter((id) => /-(mini|nano)$/.test(id));
    return [...new Set(ids)].sort();
  } catch {
    // A picker that cannot list simply offers the default.
    return [];
  }
}

// The labs switch changes `connected`; recompute when it flips.
onLabsChange(() => refresh());

const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const serverSnapshot: AiProviderState = {
  provider: 'openai', hasKey: false, keyHint: null, consentVersion: null, hasConsent: false, connected: false, pseudonymize: true, model: null, sketchModel: null,
};
const getServerSnapshot = () => serverSnapshot;

export function useAiProviderState(): AiProviderState {
  return useSyncExternalStore(subscribe, getAiProviderState, getServerSnapshot);
}

/** Test-only: drop the cached snapshot after the test cleared storage. */
export function resetAiProviderStateForTests(): void {
  snapshot = null;
  accountId = null;
  rawWrite(SCOPED_MARKER, null);
  rawWrite(LEGACY_PENDING, null);
}

export type AiKeyTestResult = 'ok' | 'unauthorized' | 'rateLimited' | 'network';

/** A stalled network must not leave the Connect button on "Checking..." forever. */
const KEY_TEST_TIMEOUT_MS = 10_000;

/**
 * Cheapest authenticated call the provider offers. The key travels only in the
 * Authorization header of this one request; the result never includes it.
 */
export async function testAiProviderKey(key: string, provider: AiProviderId = 'openai'): Promise<AiKeyTestResult> {
  const trimmed = key.trim();
  if (!trimmed) return 'unauthorized';
  try {
    const response = await fetch(`${AI_PROVIDERS[provider].host}/v1/models?limit=1`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${trimmed}` },
      signal: typeof AbortSignal.timeout === 'function' ? AbortSignal.timeout(KEY_TEST_TIMEOUT_MS) : undefined,
    });
    if (response.ok) return 'ok';
    if (response.status === 401 || response.status === 403) return 'unauthorized';
    if (response.status === 429) return 'rateLimited';
    logger.warn('[aiProvider] key test returned an unexpected status', { status: response.status });
    return 'network';
  } catch {
    logger.warn('[aiProvider] key test could not reach the provider');
    return 'network';
  }
}
