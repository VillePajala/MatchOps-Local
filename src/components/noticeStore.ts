'use client';

import { useLayoutEffect, useSyncExternalStore } from 'react';

/**
 * Home's notices share ONE place under the header (HomeNotices). Module level,
 * like setupWizardActive.ts: the update card is rendered by
 * ServiceWorkerRegistration in layout.tsx, outside the page tree.
 *
 * Notices that ask something show ONE AT A TIME, in this order. The rest wait
 * (nothing about them is marked seen or closed) and come up as the one before
 * is answered. The offline and cloud-check lines are status, not questions:
 * they stay above the card for as long as they are true.
 */
export const NOTICE_ORDER = ['update', 'invitation', 'samsung', 'backup'] as const;
export type HomeNoticeKind = (typeof NOTICE_ORDER)[number];

/** A tap this soon after one card took another's place was meant for the other card. */
export const NOTICE_TAP_GUARD_MS = 400;

const due = new Set<HomeNoticeKind>();
let current: HomeNoticeKind | null = null;
let replacedAt = 0;
let updateSlot: HTMLElement | null = null;
let offline = false;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
};
const notify = () => listeners.forEach((l) => l());

const setDue = (kind: HomeNoticeKind, value: boolean): void => {
  if (due.has(kind) === value) return;
  if (value) due.add(kind);
  else due.delete(kind);
  const next = NOTICE_ORDER.find((k) => due.has(k)) ?? null;
  if (next === current) return;
  if (current !== null && next !== null) replacedAt = Date.now();
  current = next;
  notify();
};

const getCurrent = () => current;
const none = () => null;

/** True when `kind` is due and it is its turn to show. */
export function useNoticeTurn(kind: HomeNoticeKind, isDue: boolean): boolean {
  const turn = useSyncExternalStore(subscribe, getCurrent, none);
  useLayoutEffect(() => {
    setDue(kind, isDue);
    return () => setDue(kind, false);
  }, [kind, isDue]);
  return isDue && turn === kind;
}

/** A card has just taken another one's place under the coach's finger. */
export const noticeJustReplaced = (): boolean => Date.now() - replacedAt < NOTICE_TAP_GUARD_MS;

/** Ref of the element on Home that holds the update card. */
export const setUpdateSlot = (element: HTMLElement | null): void => {
  if (updateSlot === element) return;
  updateSlot = element;
  notify();
};
const getSlot = () => updateSlot;

/** Where the update card goes on Home; null when Home's notices are not on screen. */
export function useUpdateSlot(): HTMLElement | null {
  return useSyncExternalStore(subscribe, getSlot, none);
}

/** Published by page.tsx while the match view is open on a cached session (offline). */
export const setMatchOffline = (value: boolean): void => {
  if (offline === value) return;
  offline = value;
  notify();
};
const getOffline = () => offline;
const notOffline = () => false;

/** The match view shows its offline line. */
export function useMatchOffline(): boolean {
  return useSyncExternalStore(subscribe, getOffline, notOffline);
}
