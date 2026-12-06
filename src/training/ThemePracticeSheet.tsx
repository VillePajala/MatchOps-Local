'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowPath, HiCheck, HiOutlineClipboardDocumentList, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { GameType } from '@/types/game';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import { FIELD, LABEL, Stepper, minutesText } from './SessionBlocks';
import {
  drillUsage,
  lastThemeDrillIds,
  readTheme,
  suggestPractice,
  suggestionBlocks,
  swapSuggestion,
  usageNote,
  type SuggestContext,
  type SuggestSlot,
  type SuggestedItem,
} from './drillBrowse';
import { sessionThemeOptions } from './sessionBuilder';
import { DRILL_FOCUS_TAGS, TRAINING_LIMITS, type ActivityBlock, type Drill, type TrainingSession } from './types';

/** Theme chips shown (the most used first; the text field takes any other). */
const THEME_CHIPS_MAX = 10;

const chip = (on: boolean) =>
  `min-h-[40px] max-w-full truncate rounded-full px-4 text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
    on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2 hover:text-ink'
  }`;
const sameText = (a?: string, b?: string) => !!a && !!b && a.trim().toLocaleLowerCase() === b.trim().toLocaleLowerCase();

/**
 * "Uusi harjoitus teemasta" (plan section 13 #15): choose a theme and the
 * app suggests a whole practice from the coach's library and the starter
 * drills - a warm-up, 2-3 harjoitteet that suit the theme and a final game -
 * with the minutes summing to the practice's length. Each suggestion is
 * swapped with one tap ("Vaihda") for another that suits the same place and
 * theme. What the library learned shows on each row (used last time with
 * this theme / used n times / never used). "Käytä" hands the harjoitteet
 * (library copies) to the session editor, where everything stays editable.
 */
export default function ThemePracticeSheet({
  sessions,
  drills,
  starterDrills,
  initialTheme,
  initialMinutes,
  players,
  sessionId,
  gameType = 'soccer',
  onApply,
  onClose,
}: {
  sessions: readonly TrainingSession[];
  drills: readonly Drill[];
  starterDrills: readonly Drill[];
  initialTheme?: string;
  initialMinutes: number;
  /** The expected player count: drills for that many come first. */
  players?: number;
  /** The practice being planned (left out of what the library learned). */
  sessionId?: string;
  gameType?: GameType;
  onApply: (result: { theme: string; minutes: number; blocks: ActivityBlock[] }) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [theme, setTheme] = useState(initialTheme ?? '');
  const [minutes, setMinutes] = useState(initialMinutes > 0 ? initialMinutes : 75);
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, onClose);

  const others = useMemo(() => sessions.filter((s) => s.id !== sessionId), [sessions, sessionId]);
  const themeOptions = useMemo(
    () => sessionThemeOptions(others, DRILL_FOCUS_TAGS.map((tag) => t(`training.focus.${tag}`, tag))).slice(0, THEME_CHIPS_MAX),
    [others, t],
  );
  const ctx = useMemo<SuggestContext>(
    () => ({
      drills: [...drills, ...starterDrills],
      theme: readTheme(theme),
      usage: drillUsage(others),
      lastTheme: lastThemeDrillIds(others, theme),
      ...(players && players > 0 ? { players } : {}),
    }),
    [drills, starterDrills, theme, others, players],
  );
  const suggested = useMemo(() => (theme.trim() ? suggestPractice(ctx, minutes) : []), [ctx, minutes, theme]);
  // Swaps hold for the theme and length they were made for; a new theme or length suggests afresh.
  const key = `${theme.trim().toLocaleLowerCase()}|${minutes}`;
  const [swapped, setSwapped] = useState<{ key: string; items: SuggestedItem[] } | null>(null);
  const items = swapped?.key === key ? swapped.items : suggested;
  const total = items.reduce((sum, x) => sum + x.minutes, 0);

  const swap = (index: number) => setSwapped({ key, items: swapSuggestion(items, index, ctx) });

  const slotName = (slot: SuggestSlot): string =>
    slot === 'warmup'
      ? t('training.suggest.slot.warmup', 'Warm-up')
      : slot === 'final'
        ? t('training.suggest.slot.final', 'Final game')
        : t('training.suggest.slot.main', 'Theme drill');

  const note = (x: SuggestedItem): string | null => {
    const n = usageNote(x.drill, ctx.usage, ctx.lastTheme);
    if (n?.kind === 'lastWithTheme') return t('training.picker.lastWithTheme', 'Used last time with this theme');
    if (n?.kind === 'used') return t('training.picker.usedTimes', 'Used {{count}} times', { count: n.count });
    if (n?.kind === 'new') return t('training.picker.neverUsed', 'Not used yet');
    return null;
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="theme-practice-title"
      data-testid="theme-practice"
      className="s1-canvas fixed inset-0 z-[70] overflow-y-auto font-ui text-ink antialiased"
      style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 pb-28 sm:px-7">
        <div className="flex items-center gap-3">
          <h2 id="theme-practice-title" className="min-w-0 flex-1 font-display text-[clamp(26px,7vw,32px)] font-extrabold leading-none">
            {t('training.suggest.title', 'New session from a theme')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="theme-practice-close"
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {/* Theme */}
        <div className="flex flex-col gap-1.5">
          <label htmlFor="theme-practice-theme" className={LABEL}>
            {t('training.session.theme', 'Theme')}
          </label>
          <div role="group" aria-label={t('training.session.themeChips', 'Themes')} className="flex flex-wrap gap-2" data-testid="theme-practice-chips">
            {themeOptions.map((x) => {
              const on = sameText(x, theme);
              return (
                <button key={x} type="button" className={chip(on)} aria-pressed={on} onClick={() => setTheme(on ? '' : x)} data-testid="theme-practice-chip">
                  {x}
                </button>
              );
            })}
          </div>
          <input
            id="theme-practice-theme"
            type="text"
            value={theme}
            maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
            onChange={(e) => setTheme(e.target.value)}
            placeholder={t('training.session.themePlaceholder', 'e.g. Passing and moving')}
            className={`${FIELD} h-12`}
            data-testid="theme-practice-input"
          />
        </div>

        {/* Length */}
        <div className="flex items-center gap-3">
          <div className="min-w-0 flex-1">
            <p className={LABEL}>{t('training.session.planned', 'Planned length')}</p>
            <p className="font-display text-[24px] font-extrabold leading-tight tabular-nums" data-testid="theme-practice-total">
              {t('training.session.totalOfPlanned', '{{total}} / {{planned}} min', { total, planned: minutes })}
            </p>
          </div>
          <Stepper value={minutes} onChange={(n) => setMinutes(Math.max(15, n))} min={15} label={t('training.session.planned', 'Planned length')} testId="theme-practice-minutes" />
        </div>

        {/* Suggestions */}
        {!theme.trim() ? (
          <p className="rounded-2xl bg-surface px-4 py-5 text-center text-[15px] leading-relaxed text-ink-2" data-testid="theme-practice-hint">
            {t('training.suggest.pickTheme', 'Choose a theme: the app suggests a warm-up, drills for the theme and a final game from your library.')}
          </p>
        ) : items.length === 0 ? (
          <p className="rounded-2xl bg-surface px-4 py-5 text-center text-[15px] leading-relaxed text-ink-2" data-testid="theme-practice-empty">
            {t('training.suggest.none', 'Your library has no drills to suggest yet.')}
          </p>
        ) : (
          <ol className="flex flex-col gap-2" aria-label={t('training.suggest.listLabel', 'Suggested drills')}>
            {items.map((x, i) => {
              const n = note(x);
              return (
                <li key={`${x.slot}-${i}`} className="s1-raised flex items-center gap-3 rounded-[16px] p-2" data-testid="theme-practice-item" data-slot={x.slot}>
                  <div className="w-[76px] flex-shrink-0 overflow-hidden rounded-[10px]">
                    {x.drill.diagram ? (
                      <DrillDiagramThumb diagram={x.drill.diagram} gameType={gameType} fallbackWidth={76} />
                    ) : (
                      <div className="flex aspect-[4/3] w-full items-center justify-center bg-surface-2" aria-hidden="true">
                        <HiOutlineClipboardDocumentList className="h-6 w-6 text-ink-3" />
                      </div>
                    )}
                  </div>
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[12px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                      {slotName(x.slot)} · {minutesText(t, x.minutes)}
                    </p>
                    <p className="line-clamp-2 font-display text-[17px] font-extrabold leading-[1.1] text-ink" data-testid="theme-practice-name">
                      {x.drill.name}
                    </p>
                    <p className="truncate text-[12px] font-semibold text-ink-3">
                      {x.themeMatch && (
                        <span className="text-action">
                          <HiCheck className="mr-0.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
                          {t('training.suggest.suitsTheme', 'Suits the theme')}
                        </span>
                      )}
                      {x.themeMatch && n ? ' · ' : ''}
                      {n}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => swap(i)}
                    aria-label={t('training.suggest.swapOf', 'Swap: {{name}}', { name: x.drill.name })}
                    className="flex h-11 flex-shrink-0 items-center gap-1 rounded-full border border-white/10 bg-surface-2 px-3 text-[14px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                    data-testid="theme-practice-swap"
                  >
                    <HiArrowPath className="h-4 w-4" aria-hidden="true" />
                    {t('training.suggest.swap', 'Swap')}
                  </button>
                </li>
              );
            })}
          </ol>
        )}
      </div>

      <div
        className="fixed inset-x-0 bottom-0 z-[70] border-t border-white/[0.06] bg-[rgb(2_6_23/0.92)] backdrop-blur-sm"
        style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto flex w-full max-w-[640px] items-center gap-3 px-4 pt-3 sm:px-7">
          <button
            type="button"
            onClick={onClose}
            className="s1-ghost h-12 flex-1 rounded-full px-5 text-[16px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            {t('common.cancel', 'Cancel')}
          </button>
          <button
            type="button"
            disabled={items.length === 0}
            onClick={() => onApply({ theme: theme.trim(), minutes, blocks: suggestionBlocks(items) })}
            className="s1-primary h-12 flex-[2] rounded-full px-6 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white disabled:opacity-40"
            data-testid="theme-practice-apply"
          >
            {t('training.suggest.apply', 'Use these')}
          </button>
        </div>
      </div>
    </div>
  );
}
