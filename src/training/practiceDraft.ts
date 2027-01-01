/**
 * The practices left half-made in the session editor. What the coach has changed
 * is written to this device at every change, so a closed app (the phone ends it
 * in the background, a battery runs out) never costs the work; the Treenit tab
 * offers the newest one back. Per account, never synced. A draft goes when the
 * practice is saved or the changes are discarded.
 */
import type { TFunction } from 'i18next';
import { writeKeptTheme } from './keptThemePractice';
import { normalizeTrainingSession, type TrainingSession } from './types';

const DRAFTS_KEY = 'matchops.training.drafts.';
/** Several can wait (another practice started before the first was continued); the oldest goes first. */
const DRAFTS_MAX = 5;
const DRAFT_STALE_MS = 14 * 24 * 60 * 60 * 1000;

export interface PracticeDraft {
  /** When it was last changed (epoch ms). */
  at: number;
  isNew: boolean;
  /** The practice as it was when the editor opened. */
  base: TrainingSession;
  draft: TrainingSession;
  /** The "repeats weekly" switch, when the coach touched it. */
  repeat: boolean | null;
}

const keyOf = (userId: string | null | undefined) => DRAFTS_KEY + (userId ?? 'local');

function parseDraft(raw: unknown): PracticeDraft | null {
  const value = raw as Partial<PracticeDraft> | null;
  if (!value || typeof value.at !== 'number') return null;
  const base = normalizeTrainingSession(value.base);
  const draft = normalizeTrainingSession(value.draft);
  if (!base || !draft || base.id !== draft.id) return null;
  return { at: value.at, isNew: value.isNew === true, base, draft, repeat: typeof value.repeat === 'boolean' ? value.repeat : null };
}

/** Newest first; what is too old or unreadable is left out. */
export function readPracticeDrafts(userId: string | null | undefined, now = Date.now()): PracticeDraft[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw: unknown = JSON.parse(window.localStorage.getItem(keyOf(userId)) ?? '[]');
    if (!Array.isArray(raw)) return [];
    return raw
      .map(parseDraft)
      .filter((d): d is PracticeDraft => d !== null && now - d.at < DRAFT_STALE_MS)
      .sort((a, b) => b.at - a.at);
  } catch {
    return [];
  }
}

function write(userId: string | null | undefined, drafts: PracticeDraft[]): void {
  try {
    if (drafts.length > 0) window.localStorage.setItem(keyOf(userId), JSON.stringify(drafts.slice(0, DRAFTS_MAX)));
    else window.localStorage.removeItem(keyOf(userId));
  } catch {
    // Storage full or refused: the editor still holds the work while it is open.
  }
}

export function keepPracticeDraft(userId: string | null | undefined, draft: PracticeDraft): void {
  write(userId, [draft, ...readPracticeDrafts(userId).filter((d) => d.draft.id !== draft.draft.id)]);
}

export function dropPracticeDraft(userId: string | null | undefined, sessionId: string): void {
  const drafts = readPracticeDrafts(userId);
  const left = drafts.filter((d) => d.draft.id !== sessionId);
  if (left.length !== drafts.length) write(userId, left);
}

/** Every draft of the account leaves this device (the account is deleted, or all its data is). */
export function forgetPracticeDrafts(userId: string | null | undefined): void {
  write(userId, []);
  writeKeptTheme(userId, null);
}

/** The content, whatever the save stamps say (a sync restamps an unchanged practice). */
const content = (session: TrainingSession) => {
  const normal = normalizeTrainingSession(session);
  return JSON.stringify({ ...normal, createdAt: '', updatedAt: '' });
};

/**
 * Can this draft still be continued? A new practice: until it is in the list. A saved one: only while
 * it is as it was when the editing began - one changed or deleted since (another device) must not be
 * overwritten by the older draft.
 */
export function draftStillFits(draft: PracticeDraft, sessions: readonly TrainingSession[]): boolean {
  const stored = sessions.find((s) => s.id === draft.draft.id);
  if (draft.isNew) return !stored;
  return !!stored && content(stored) === content(draft.base);
}

/** The question before unsaved work goes: a new practice goes whole, a saved one only loses its changes. */
export const discardQuestion = (t: TFunction, isNew: boolean): { title: string; message: string } =>
  isNew
    ? {
        title: t('training.session.discardNewTitle', 'Discard this practice session?'),
        message: t('training.session.discardNewBody', 'The unfinished practice session is not saved.'),
      }
    : {
        title: t('training.drills.discardTitle', 'Discard changes?'),
        message: t('training.session.discardBody', 'Your changes to this practice session are not saved.'),
      };
