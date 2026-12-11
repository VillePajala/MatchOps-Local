'use client';

import React, { useId } from 'react';
import { useTranslation } from 'react-i18next';
import { HiCheck, HiMinus, HiPlus, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  MODAL_BACKDROP_BLOCKING,
  Z_LAYER,
  chipSelectedStyle,
  chipStyle,
  dialogTitleStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  sectionLabelStyle,
  wizardCloseButtonStyle,
} from '@/styles/modalStyles';
import { ageLabel, focusTagLabel, shelfLabel } from './DrillEditor';
import { AGE_PRESETS, ageKey } from './drillLibrary';
import type { DrillShelf } from './drillBrowse';
import { LIBRARY_SOURCES, MINUTE_BUCKETS, NO_FILTERS, activeFilterCount, type LibraryFilters, type LibrarySource, type MinuteBucket } from './libraryActions';
import { TRAINING_LIMITS } from './types';

type TFn = ReturnType<typeof useTranslation>['t'];

const SOURCE_FALLBACK: Record<LibrarySource, string> = { all: 'All', own: 'Own', starter: 'Starter drills', favorites: 'Favourites' };
const MINUTES_FALLBACK: Record<MinuteBucket, string> = { short: 'Up to 10 min', mid: '11–20 min', long: 'Over 20 min' };

export const sourceLabel = (t: TFn, s: LibrarySource): string => t(`training.library.source.${s}`, SOURCE_FALLBACK[s]);
export const minutesLabel = (t: TFn, m: MinuteBucket): string => t(`training.library.minutes.${m}`, MINUTES_FALLBACK[m]);

/** The players the stepper starts from (a usual group). */
const PLAYERS_START = 10;

const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-11!`;

function ChipGroup({ label, children, testId }: { label: string; children: React.ReactNode; testId: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="flex flex-col gap-2">
      <h3 id={id} className={sectionLabelStyle}>
        {label}
      </h3>
      <div role="group" aria-labelledby={id} className="flex flex-wrap gap-2" data-testid={testId}>
        {children}
      </div>
    </section>
  );
}

/**
 * "Suodata" (r5 design 5): every library filter in one sheet - which drills
 * (all / own / starter / favourites), age (with 16+), players, minutes, type
 * and Teemat - for the own and the starter drills alike. Filters apply as
 * they are tapped (the list behind follows); "Näytä N" closes, "Tyhjennä"
 * clears them all.
 */
export default function LibraryFilterSheet({
  filters,
  onChange,
  shelves,
  tags,
  anyFavorite,
  resultCount,
  onClose,
}: {
  filters: LibraryFilters;
  onChange: (next: LibraryFilters) => void;
  shelves: readonly DrillShelf[];
  tags: readonly string[];
  anyFavorite: boolean;
  resultCount: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  const set = <K extends keyof LibraryFilters>(key: K, value: LibraryFilters[K]) => onChange({ ...filters, [key]: value });
  const toggle = <K extends keyof LibraryFilters>(key: K, value: LibraryFilters[K], off: LibraryFilters[K]) =>
    set(key, filters[key] === value ? off : value);
  const players = filters.players;
  const sources = LIBRARY_SOURCES.filter((s) => s !== 'favorites' || anyFavorite || filters.source === 'favorites');

  return (
    <div
      className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.modal} items-end! font-ui text-ink sm:items-center!`}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      data-testid="library-filter-sheet"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="s1-sheet flex max-h-[88dvh] w-full max-w-[520px] flex-col rounded-t-[24px] sm:rounded-[24px]"
      >
        <div className="flex items-center gap-3 px-4 pt-4 pb-2">
          <h2 id={titleId} className={`${dialogTitleStyle} min-w-0 flex-1`}>
            {t('training.library.filter', 'Filter')}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle}>
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-5 overflow-y-auto px-4 pt-1 pb-4">
          <ChipGroup label={t('training.library.show', 'Show')} testId="filter-source">
            {sources.map((s) => (
              <button key={s} type="button" aria-pressed={filters.source === s} onClick={() => set('source', s)} className={chip(filters.source === s)} data-testid={`filter-source-${s}`}>
                {sourceLabel(t, s)}
              </button>
            ))}
          </ChipGroup>

          <ChipGroup label={t('training.drills.age', 'Ages')} testId="filter-age">
            <button type="button" aria-pressed={!filters.age} onClick={() => set('age', '')} className={chip(!filters.age)} data-testid="filter-age-all">
              {t('training.drills.ageAny', 'All ages')}
            </button>
            {AGE_PRESETS.map((p) => {
              const key = ageKey(p);
              return (
                <button key={key} type="button" aria-pressed={filters.age === key} onClick={() => toggle('age', key, '')} className={chip(filters.age === key)} data-testid={`filter-age-${key}`}>
                  {ageLabel(t, p)}
                </button>
              );
            })}
          </ChipGroup>

          <section className="flex flex-col gap-2">
            <h3 id={`${titleId}-players`} className={sectionLabelStyle}>
              {t('training.drills.playersFilter', 'Players')}
            </h3>
            <div className="flex items-center gap-3">
              <div
                role="group"
                aria-labelledby={`${titleId}-players`}
                className="flex h-12 items-center gap-1 rounded-full bg-[#0b1222] px-1 shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08)]"
                data-testid="filter-players"
              >
                <button
                  type="button"
                  onClick={() => set('players', players === null ? PLAYERS_START : players <= 1 ? null : players - 1)}
                  aria-label={t('training.library.playersLess', 'Fewer players')}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  data-testid="filter-players-less"
                >
                  <HiMinus className="h-5 w-5" aria-hidden="true" />
                </button>
                <span className="min-w-[96px] text-center font-display text-[20px] font-extrabold tabular-nums text-ink" aria-live="polite" data-testid="filter-players-value">
                  {players === null ? t('training.library.playersAll', 'Any') : t('training.drills.playersN', '{{n}} players', { n: players })}
                </span>
                <button
                  type="button"
                  onClick={() => set('players', players === null ? PLAYERS_START : Math.min(TRAINING_LIMITS.PLAYERS_MAX, players + 1))}
                  aria-label={t('training.library.playersMore', 'More players')}
                  className="flex h-10 w-10 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  data-testid="filter-players-more"
                >
                  <HiPlus className="h-5 w-5" aria-hidden="true" />
                </button>
              </div>
              {players !== null && (
                <button type="button" onClick={() => set('players', null)} className={`${chipStyle} min-h-11!`} data-testid="filter-players-any">
                  {t('training.library.playersAll', 'Any')}
                </button>
              )}
            </div>
          </section>

          <ChipGroup label={t('training.drills.minutes', 'Minutes')} testId="filter-minutes">
            {MINUTE_BUCKETS.map((m) => (
              <button key={m} type="button" aria-pressed={filters.minutes === m} onClick={() => toggle('minutes', m, null)} className={chip(filters.minutes === m)} data-testid={`filter-minutes-${m}`}>
                {minutesLabel(t, m)}
              </button>
            ))}
          </ChipGroup>

          {shelves.length > 0 && (
            <ChipGroup label={t('training.drills.category', 'Type')} testId="filter-shelf">
              {shelves.map((s) => (
                <button key={s} type="button" aria-pressed={filters.shelf === s} onClick={() => toggle('shelf', s, null)} className={chip(filters.shelf === s)} data-testid={`filter-shelf-${s}`}>
                  {shelfLabel(t, s)}
                </button>
              ))}
            </ChipGroup>
          )}

          {tags.length > 0 && (
            <ChipGroup label={t('training.drills.focus', 'Themes')} testId="filter-tags">
              {tags.map((tag) => (
                <button key={tag} type="button" aria-pressed={filters.tag === tag} onClick={() => toggle('tag', tag, null)} className={chip(filters.tag === tag)} data-testid="filter-tag" data-tag={tag}>
                  {focusTagLabel(t, tag)}
                </button>
              ))}
            </ChipGroup>
          )}
        </div>

        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 border-t border-hairline px-4 pt-3" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}>
          <button
            type="button"
            onClick={() => onChange(NO_FILTERS)}
            disabled={activeFilterCount(filters) === 0}
            className={`${secondaryButtonStyle} min-h-12 px-5!`}
            data-testid="filter-clear"
          >
            {t('training.library.clear', 'Clear')}
          </button>
          <button type="button" onClick={onClose} className={`${primaryButtonStyle} min-h-12`} data-testid="filter-done">
            <HiCheck className="h-5 w-5" aria-hidden="true" />
            {t('training.library.showN', 'Show {{count}}', { count: resultCount })}
          </button>
        </div>
      </div>
    </div>
  );
}
