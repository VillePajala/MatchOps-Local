'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowPath, HiCheck } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import type { GameType } from '@/types/game';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import {
  ModalStickyPrimary,
  Z_LAYER,
  chipSelectedStyle,
  chipStyle,
  groupedListStyle,
  inputBaseStyle,
  labelStyle,
  secondaryButtonStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import { Stepper, minutesText } from './SessionBlocks';
import TrainingModal from './TrainingModal';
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

const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-10 flex-shrink-0 whitespace-nowrap`;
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
    <TrainingModal
      title={t('training.suggest.title', 'New session from a theme')}
      onClose={onClose}
      closeLabel={t('common.close', 'Close')}
      closeTestId="theme-practice-close"
      zClass={Z_LAYER.modalNested}
      testId="theme-practice"
      footer={
        <ModalStickyPrimary
          disabled={items.length === 0}
          onClick={() => onApply({ theme: theme.trim(), minutes, blocks: suggestionBlocks(items) })}
          dataTestId="theme-practice-apply"
        >
          {t('training.suggest.apply', 'Use these')}
        </ModalStickyPrimary>
      }
    >
      {/* Theme */}
      <div className="flex flex-col">
        <label htmlFor="theme-practice-theme" className={labelStyle}>
          {t('training.session.theme', 'Theme')}
        </label>
        <input
          id="theme-practice-theme"
          type="text"
          value={theme}
          maxLength={TRAINING_LIMITS.SHORT_TEXT_MAX}
          onChange={(e) => setTheme(e.target.value)}
          placeholder={t('training.session.themePlaceholder', 'e.g. Passing and moving')}
          className={inputBaseStyle}
          data-testid="theme-practice-input"
        />
        <div
          role="group"
          aria-label={t('training.session.themeChips', 'Themes')}
          className="-mx-4 flex gap-2 overflow-x-auto px-4 pt-2 pb-1"
          data-testid="theme-practice-chips"
        >
          {themeOptions.map((x) => {
            const on = sameText(x, theme);
            return (
              <button key={x} type="button" className={chip(on)} aria-pressed={on} onClick={() => setTheme(on ? '' : x)} data-testid="theme-practice-chip">
                {x}
              </button>
            );
          })}
        </div>
      </div>

      {/* Length */}
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <span className={labelStyle}>{t('training.session.planned', 'Session length')}</span>
          <p className="text-[14px] leading-snug text-ink-2">
            {t('training.session.drillsTotal', 'Drills in total')}{' '}
            <span className="font-semibold tabular-nums text-ink" data-testid="theme-practice-total">
              {t('training.session.totalOfPlanned', '{{total}} / {{planned}} min', { total, planned: minutes })}
            </span>
          </p>
        </div>
        <Stepper value={minutes} onChange={(n) => setMinutes(Math.max(15, n))} min={15} label={t('training.session.planned', 'Session length')} testId="theme-practice-minutes" />
      </div>

      {/* Suggestions */}
      {!theme.trim() ? (
        <p className={`${subtextStyle} px-1 py-4 text-center`} data-testid="theme-practice-hint">
          {t('training.suggest.pickTheme', 'Choose a theme: the app suggests a warm-up, drills for the theme and a final game from your library.')}
        </p>
      ) : items.length === 0 ? (
        <p className={`${subtextStyle} px-1 py-4 text-center`} data-testid="theme-practice-empty">
          {t('training.suggest.none', 'Your library has no drills to suggest yet.')}
        </p>
      ) : (
        <ol className={groupedListStyle} aria-label={t('training.suggest.listLabel', 'Suggested drills')}>
          {items.map((x, i) => {
            const n = note(x);
            return (
              <li
                key={`${x.slot}-${i}`}
                className="relative flex items-start gap-3 py-3 pl-4 pr-2 before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden"
                data-testid="theme-practice-item"
                data-slot={x.slot}
              >
                {x.drill.diagram && (
                  <div className="w-[72px] flex-shrink-0 overflow-hidden rounded-[10px]">
                    <DrillDiagramThumb diagram={x.drill.diagram} gameType={gameType} fallbackWidth={72} />
                  </div>
                )}
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-medium text-ink-3">
                    {slotName(x.slot)} · {minutesText(t, x.minutes)}
                  </p>
                  <p className="break-words font-display text-[17px] font-extrabold leading-[1.15] text-ink" data-testid="theme-practice-name">
                    {x.drill.name}
                  </p>
                  {(x.themeMatch || n) && (
                    <p className="text-[12px] font-semibold text-ink-3">
                      {x.themeMatch && (
                        <span className="text-ink-2">
                          <HiCheck className="mr-0.5 inline h-3.5 w-3.5 align-[-2px]" aria-hidden="true" />
                          {t('training.suggest.suitsTheme', 'Suits the theme')}
                        </span>
                      )}
                      {x.themeMatch && n ? ' · ' : ''}
                      {n}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => swap(i)}
                  aria-label={t('training.suggest.swapOf', 'Swap: {{name}}', { name: x.drill.name })}
                  className={`${secondaryButtonStyle} min-h-11! flex-shrink-0 px-3! text-sm!`}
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
    </TrainingModal>
  );
}
