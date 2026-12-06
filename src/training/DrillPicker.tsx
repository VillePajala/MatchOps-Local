'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiMagnifyingGlass, HiOutlineClipboardDocumentList, HiOutlinePencilSquare, HiStar, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import { categoryLabel } from './DrillEditor';
import { filterDrills, matchesDrillQuery } from './drillLibrary';
import { ageGroupLabel } from './StarterDrillView';
import type { Drill } from './types';

/**
 * Pick one drill for a session block or a station: one tap picks it. The
 * coach's own drills first (favourites first, then A-Z), then the MatchOps
 * starter drills in their own order; search narrows both. Full screen over
 * the session editor. A picked drill is copied into the session, so a starter
 * drill needs no own copy to be used. "New drill" (when offered) opens the
 * drill editor in place (plan section 13 #16).
 */
export default function DrillPicker({
  drills,
  starterDrills = [],
  title,
  onPick,
  onNew,
  onClose,
}: {
  drills: Drill[];
  /** The read-only MatchOps starter drills, shown after the coach's own. */
  starterDrills?: Drill[];
  title: string;
  onPick: (drill: Drill) => void;
  /** "New drill": design one in the drill editor; it goes to the practice and the library. */
  onNew?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const shown = useMemo(() => filterDrills(drills, { query }), [drills, query]);
  const shownStarters = useMemo(() => starterDrills.filter((d) => matchesDrillQuery(d, query)), [starterDrills, query]);
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, onClose);

  const row = (d: Drill) => (
    <li key={d.id}>
      <button
        type="button"
        onClick={() => onPick(d)}
        className="s1-raised flex min-h-[72px] w-full items-center gap-3 rounded-[16px] p-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid={d.source === 'starter' ? 'drill-picker-starter' : 'drill-picker-item'}
      >
        <div className="w-[84px] flex-shrink-0 overflow-hidden rounded-[10px]">
          {d.diagram ? (
            <DrillDiagramThumb diagram={d.diagram} gameType={d.gameType} fallbackWidth={84} />
          ) : (
            <div className="flex aspect-[4/3] w-full items-center justify-center bg-surface-2" aria-hidden="true">
              <HiOutlineClipboardDocumentList className="h-6 w-6 text-ink-3" />
            </div>
          )}
        </div>
        <span className="min-w-0 flex-1">
          <span className="flex items-center gap-1.5">
            {d.isFavorite && <HiStar className="h-4 w-4 flex-shrink-0 text-action" aria-label={t('training.drills.favorite', 'Favourite')} />}
            <span className="line-clamp-2 font-display text-[18px] font-extrabold leading-[1.1] text-ink">{d.name}</span>
          </span>
          <span className="mt-1 block truncate text-[13px] text-ink-3">
            {categoryLabel(t, d.category)}
            {d.durationMinutes > 0 ? ` · ${t('training.drills.minutesShort', '{{n}} min', { n: d.durationMinutes })}` : ''}
            {d.source === 'starter' && d.ageGroups?.length ? ` · ${d.ageGroups.map((a) => ageGroupLabel(t, a)).join(', ')}` : ''}
          </span>
        </span>
      </button>
    </li>
  );

  const nothing = drills.length === 0 && starterDrills.length === 0;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="drill-picker-title"
      data-testid="drill-picker"
      className="s1-canvas fixed inset-0 z-[70] overflow-y-auto font-ui text-ink antialiased"
      style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
    >
      <div className="mx-auto flex w-full max-w-[640px] flex-col gap-4 px-4 sm:px-7">
        <div className="flex items-center gap-3">
          <h2 id="drill-picker-title" className="min-w-0 flex-1 font-display text-[clamp(26px,7vw,32px)] font-extrabold leading-none">
            {title}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="drill-picker-close"
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {onNew && (
          <button
            type="button"
            onClick={onNew}
            className="s1-primary flex h-12 items-center justify-center gap-2 rounded-full px-5 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-testid="drill-picker-new"
          >
            <HiOutlinePencilSquare className="h-5 w-5" aria-hidden="true" />
            {t('training.session.newDrill', 'New drill')}
          </button>
        )}

        {nothing ? (
          <p className="rounded-2xl bg-surface px-4 py-6 text-center text-[15px] leading-relaxed text-ink-2" data-testid="drill-picker-empty">
            {t('training.session.noDrills', 'Your drill library is empty. Design a new drill, or add drills under Training > Drills.')}
          </p>
        ) : (
          <>
            <label className="relative block">
              <span className="sr-only">{t('training.drills.searchLabel', 'Search drills')}</span>
              <HiMagnifyingGlass className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
              <input
                type="search"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder={t('training.drills.searchPlaceholder', 'Search drills…')}
                className="h-12 w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] pl-11 pr-4 text-[16px] text-ink placeholder:text-ink-3 focus:border-action/60 focus:outline-none"
                data-testid="drill-picker-search"
              />
            </label>
            {shown.length === 0 && shownStarters.length === 0 ? (
              <p className="py-8 text-center text-[16px] text-ink-2">{t('training.drills.noResults', 'No drills match.')}</p>
            ) : (
              <>
                {shown.length > 0 && (
                  <ul className="flex flex-col gap-2" aria-label={t('training.drills.ownTitle', 'Your drills')}>
                    {shown.map(row)}
                  </ul>
                )}
                {shownStarters.length > 0 && (
                  <>
                    <h3 className="px-1 pt-1 text-[13px] font-semibold uppercase tracking-[0.08em] text-ink-3">
                      {t('training.starter.title', 'MatchOps starter drills')}
                    </h3>
                    <ul className="flex flex-col gap-2" aria-label={t('training.starter.title', 'MatchOps starter drills')}>
                      {shownStarters.map(row)}
                    </ul>
                  </>
                )}
              </>
            )}
          </>
        )}
      </div>
    </div>
  );
}
