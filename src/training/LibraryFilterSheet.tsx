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
  wizardCloseButtonStyle,
} from '@/styles/modalStyles';
import { focusTagLabel, shelfLabel } from './DrillEditor';
import { AGE_PRESETS, ageKey } from './drillLibrary';
import type { DrillShelf } from './drillBrowse';
import { MINUTE_BUCKETS, NO_FILTERS, activeFilterCount, type LibraryFilters, type LibraryView, type MinuteBucket } from './libraryActions';
import { SPORTS, sportName } from './SportChoice';
import { TRAINING_LIMITS } from './types';

type TFn = ReturnType<typeof useTranslation>['t'];

const VIEW_FALLBACK: Record<LibraryView, string> = { own: 'Own', favorites: 'Favourites', starter: 'Starter' };
const MINUTES_FALLBACK: Record<MinuteBucket, string> = { short: 'Up to 10 min', mid: '11–20 min', long: 'Over 20 min' };
/** The minutes as a segment (the "min" is by the heading): 1–10, 11–20, Yli 20. */
const MINUTES_SEGMENT_FALLBACK: Record<MinuteBucket, string> = { short: '1–10', mid: '11–20', long: 'Over 20' };

/** A view chip's name on the library's row (Omat · Suosikit · Valmiit). */
export const viewLabel = (t: TFn, v: LibraryView): string => t(`training.library.view.${v}`, VIEW_FALLBACK[v]);
export const minutesLabel = (t: TFn, m: MinuteBucket): string => t(`training.library.minutes.${m}`, MINUTES_FALLBACK[m]);

/** An age preset as a segment: "6–9", "16+" ("vuotta" is by the heading). */
const ageSegment = (p: (typeof AGE_PRESETS)[number]): string => (p.max === undefined ? `${p.min}+` : `${p.min}–${p.max}`);

/** The players the stepper starts from (a usual group). */
const PLAYERS_START = 10;

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

/**
 * A group card in the editor's "..." menu style (BarMenu): the dark canvas, a fine edge, a
 * sentence-case heading with an optional note or action at its right.
 */
function Group({ title, aside, children, testId }: { title: string; aside?: React.ReactNode; children: React.ReactNode; testId?: string }) {
  const id = useId();
  return (
    <section aria-labelledby={id} className="s1-canvas rounded-[16px] border border-white/10 p-1.5 shadow-[0_10px_24px_-14px_rgb(0_0_0/0.6)]" data-testid={testId}>
      <GroupHeading id={id} title={title} aside={aside} />
      {children}
    </section>
  );
}

function GroupHeading({ id, title, aside }: { id: string; title: string; aside?: React.ReactNode }) {
  return (
    <div className="flex min-h-9 items-center gap-2 px-2.5 py-1.5">
      <h3 id={id} className="text-[15px] font-semibold text-ink">
        {title}
      </h3>
      {aside && <span className="ml-auto text-[13px] font-medium text-ink-3">{aside}</span>}
    </div>
  );
}

/** A full-width segmented choice (the "..." menu's Kiinnitys style): one amber segment at most. */
function Segments({ labelledBy, testId, children }: { labelledBy: string; testId: string; children: React.ReactNode }) {
  return (
    <div role="group" aria-labelledby={labelledBy} className="mx-1 mb-1.5 flex rounded-full bg-white/[0.07] p-[3px]" data-testid={testId}>
      {children}
    </div>
  );
}

function Segment({ on, onClick, testId, children }: { on: boolean; onClick: () => void; testId: string; children: React.ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={`flex h-10 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full px-1 text-[14px] font-semibold tabular-nums ${FOCUS} ${
        on ? 'bg-action text-[#1a1205]' : 'text-ink-2 hover:text-ink'
      }`}
      data-testid={testId}
    >
      {children}
    </button>
  );
}

/**
 * "Suodattimet" (r5 design 5; r13 option B, in the editor's "..." menu style): the library's
 * filters in grouped cards - Ikä and Minuutit as full-width segments, Pelaajamäärä as a centred
 * stepper, Tyyppi as a two-column grid of names, Teemat as chips - the same filters for the own
 * and the starter drills. Which drills show (Omat · Suosikit · Valmiit) is on the library's own
 * row, not here. Filters apply as they are tapped (the list behind follows); "Näytä N" closes,
 * "Tyhjennä" clears them all (the view chips stay).
 */
export default function LibraryFilterSheet({
  filters,
  onChange,
  shelves,
  tags,
  resultCount,
  showSport = false,
  onClose,
}: {
  filters: LibraryFilters;
  /** "Laji" (owner r18): only for a coach with a futsal team. */
  showSport?: boolean;
  onChange: (next: LibraryFilters) => void;
  shelves: readonly DrillShelf[];
  tags: readonly string[];
  resultCount: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const titleId = useId();
  const ageId = useId();
  const minutesId = useId();
  const playersId = useId();
  const sportId = useId();
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  const set = <K extends keyof LibraryFilters>(key: K, value: LibraryFilters[K]) => onChange({ ...filters, [key]: value });
  const toggle = <K extends keyof LibraryFilters>(key: K, value: LibraryFilters[K], off: LibraryFilters[K]) =>
    set(key, filters[key] === value ? off : value);
  const players = filters.players;
  const stepButton = `flex h-12 w-12 flex-none items-center justify-center rounded-full bg-white/[0.08] text-ink hover:bg-white/[0.12] ${FOCUS}`;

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
        <div className="flex items-center gap-3 px-4 pt-4 pb-2.5">
          <h2 id={titleId} className={`${dialogTitleStyle} min-w-0 flex-1`}>
            {t('training.library.filterTitle', 'Filters')}
          </h2>
          <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle}>
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto px-3 pt-0.5 pb-3.5" data-testid="filter-body">
          {showSport && (
            <section className="s1-canvas rounded-[16px] border border-white/10 p-1.5 shadow-[0_10px_24px_-14px_rgb(0_0_0/0.6)]" data-testid="filter-card-sport">
              <GroupHeading id={sportId} title={t('training.sport.label', 'Sport')} />
              <Segments labelledBy={sportId} testId="filter-sport">
                <Segment on={filters.sport === 'all'} onClick={() => set('sport', 'all')} testId="filter-sport-all">
                  {t('training.library.any', 'All')}
                </Segment>
                {SPORTS.map((sport) => (
                  <Segment key={sport} on={filters.sport === sport} onClick={() => toggle('sport', sport, 'all')} testId={`filter-sport-${sport}`}>
                    {sportName(t, sport)}
                  </Segment>
                ))}
              </Segments>
            </section>
          )}
          {/* Ikä and Minuutit in one card, a rule between them. */}
          <section className="s1-canvas rounded-[16px] border border-white/10 p-1.5 shadow-[0_10px_24px_-14px_rgb(0_0_0/0.6)]" data-testid="filter-card-age-minutes">
            <GroupHeading id={ageId} title={t('training.drills.age', 'Ages')} aside={t('training.library.ageUnit', 'years')} />
            <Segments labelledBy={ageId} testId="filter-age">
              <Segment on={!filters.age} onClick={() => set('age', '')} testId="filter-age-all">
                {t('training.library.any', 'All')}
              </Segment>
              {AGE_PRESETS.map((p) => {
                const key = ageKey(p);
                return (
                  <Segment key={key} on={filters.age === key} onClick={() => toggle('age', key, '')} testId={`filter-age-${key}`}>
                    {ageSegment(p)}
                  </Segment>
                );
              })}
            </Segments>
            <div className="mx-2 my-1.5 h-px bg-white/10" aria-hidden="true" />
            <GroupHeading id={minutesId} title={t('training.drills.minutes', 'Minutes')} aside={t('training.library.minutesUnit', 'min')} />
            <Segments labelledBy={minutesId} testId="filter-minutes">
              <Segment on={!filters.minutes} onClick={() => set('minutes', null)} testId="filter-minutes-all">
                {t('training.library.any', 'All')}
              </Segment>
              {MINUTE_BUCKETS.map((m) => (
                <Segment key={m} on={filters.minutes === m} onClick={() => toggle('minutes', m, null)} testId={`filter-minutes-${m}`}>
                  {t(`training.library.minutesSegment.${m}`, MINUTES_SEGMENT_FALLBACK[m])}
                </Segment>
              ))}
            </Segments>
          </section>

          <section className="s1-canvas rounded-[16px] border border-white/10 p-1.5 shadow-[0_10px_24px_-14px_rgb(0_0_0/0.6)]" aria-labelledby={playersId}>
            <div className="flex min-h-9 items-center gap-2 px-2.5 py-1">
              <h3 id={playersId} className="text-[15px] font-semibold text-ink">
                {t('training.drills.playersFilter', 'Players')}
              </h3>
              {players !== null && (
                <button
                  type="button"
                  onClick={() => set('players', null)}
                  className={`-my-1 ml-auto flex min-h-11 items-center rounded-full px-2 text-[13px] font-semibold text-action ${FOCUS}`}
                  data-testid="filter-players-any"
                >
                  {t('training.library.playersAll', 'Any')}
                </button>
              )}
            </div>
            <div role="group" aria-labelledby={playersId} className="flex items-center justify-center gap-1.5 pt-0.5 pb-2" data-testid="filter-players">
              <button
                type="button"
                onClick={() => set('players', players === null ? PLAYERS_START : players <= 1 ? null : players - 1)}
                aria-label={t('training.library.playersLess', 'Fewer players')}
                className={stepButton}
                data-testid="filter-players-less"
              >
                <HiMinus className="h-5 w-5" aria-hidden="true" />
              </button>
              <span className="flex min-w-[132px] flex-col items-center text-center" aria-live="polite">
                <span className="font-display text-[24px] font-extrabold leading-tight tabular-nums text-ink" data-testid="filter-players-value">
                  {players === null ? t('training.library.playersAll', 'Any') : t('training.drills.playersN', '{{n}} players', { n: players })}
                </span>
                {players !== null && <span className="-mt-px text-[12px] font-medium text-ink-3">{t('training.library.playersFits', 'suits this many')}</span>}
              </span>
              <button
                type="button"
                onClick={() => set('players', players === null ? PLAYERS_START : Math.min(TRAINING_LIMITS.PLAYERS_MAX, players + 1))}
                aria-label={t('training.library.playersMore', 'More players')}
                className={stepButton}
                data-testid="filter-players-more"
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </section>

          {shelves.length > 0 && (
            <Group title={t('training.drills.category', 'Type')} testId="filter-card-shelf">
              {/* Names only (no pictures of our own making); a long name wraps to two lines. */}
              <div role="group" aria-label={t('training.drills.category', 'Type')} className="grid grid-cols-2 gap-1.5 px-1 pb-1" data-testid="filter-shelf">
                {shelves.map((s) => {
                  const on = filters.shelf === s;
                  return (
                    <button
                      key={s}
                      type="button"
                      aria-pressed={on}
                      onClick={() => toggle('shelf', s, null)}
                      className={`flex min-h-12 min-w-0 items-center rounded-[12px] px-3 py-1.5 text-left text-[14px] font-semibold leading-tight ${FOCUS} ${
                        on ? 'bg-white/[0.08] text-action shadow-[inset_0_0_0_2px_var(--color-action)]' : 'bg-white/[0.07] text-ink hover:bg-white/[0.1]'
                      }`}
                      data-testid={`filter-shelf-${s}`}
                    >
                      <span className="min-w-0 [overflow-wrap:normal] [word-break:normal]">{shelfLabel(t, s)}</span>
                    </button>
                  );
                })}
              </div>
            </Group>
          )}

          {tags.length > 0 && (
            <Group title={t('training.drills.focus', 'Themes')} testId="filter-card-tags">
              <div role="group" aria-label={t('training.drills.focus', 'Themes')} className="flex flex-wrap gap-1.5 px-1 pb-1.5" data-testid="filter-tags">
                {tags.map((tag) => (
                  <button
                    key={tag}
                    type="button"
                    aria-pressed={filters.tag === tag}
                    onClick={() => toggle('tag', tag, null)}
                    className={`${filters.tag === tag ? chipSelectedStyle : chipStyle} min-h-10!`}
                    data-testid="filter-tag"
                    data-tag={tag}
                  >
                    {focusTagLabel(t, tag)}
                  </button>
                ))}
              </div>
            </Group>
          )}
        </div>

        <div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2 border-t border-hairline px-4 pt-3" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}>
          <button
            type="button"
            onClick={() => onChange({ ...NO_FILTERS, views: filters.views })}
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
