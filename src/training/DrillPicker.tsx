'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { EmptyCard } from '@/components/StateCards';
import { HiCheck, HiMagnifyingGlass, HiOutlineClipboardDocumentList, HiOutlineInformationCircle, HiOutlinePencilSquare, HiStar, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  ModalStickyPrimary,
  Z_LAYER,
  chipSelectedStyle,
  chipStyle,
  groupedListStyle,
  iconButtonCancelStyle,
  iconButtonEditStyle,
  searchInputStyle,
  sectionLabelStyle,
  secondaryButtonStyle,
  subtextStyle,
  useCollapsingHeader,
} from '@/styles/modalStyles';
import DrillPicture from './DrillPicture';
import TrainingModal from './TrainingModal';
import DrillPreviewSheet, { useLongPress } from './DrillPreviewSheet';
import { ageLabel, categoryLabel, drillAgeLabel, focusTagLabel, shelfLabel } from './DrillEditor';
import {
  DRILL_SHELVES,
  drillUsage,
  lastThemeDrillIds,
  pickerSections,
  readTheme,
  shelfOf,
  usageNote,
  type DrillShelf,
  type PickerSection,
} from './drillBrowse';
import { AGE_PRESETS, ageKey, parseAgeKey, playerRangeText, starterDrillsFor, tagsIn, type AgeRange, type SportFilter } from './drillLibraryLogic';
import SportChoice from './SportChoice';
import type { GameType } from '@/types/game';
import { TRAINING_LIMITS, type Drill, type TrainingSession } from './types';

/** The player-count filter's choices. */
const PLAYER_OPTIONS = Array.from({ length: 30 }, (_, i) => i + 1).filter((n) => n <= TRAINING_LIMITS.PLAYERS_MAX);

/** The practice's age group (#31): its name ("U10") and the ages it means. */
export interface PracticeAge {
  label: string;
  range: AgeRange;
}

/**
 * The age filter's choices (#31): the practice's age group first when known,
 * then the quick ranges (one entry per range). Values are `ageKey`s.
 */
export function ageFilterOptions(t: ReturnType<typeof useTranslation>['t'], practiceAge?: PracticeAge | null): { value: string; label: string }[] {
  const out: { value: string; label: string }[] = [];
  if (practiceAge) {
    out.push({
      value: ageKey(practiceAge.range),
      label: t('training.picker.agePractice', '{{group}} ({{ages}})', {
        group: practiceAge.label,
        ages: ageLabel(t, practiceAge.range),
      }),
    });
  }
  for (const p of AGE_PRESETS) {
    if (!out.some((o) => o.value === ageKey(p))) out.push({ value: ageKey(p), label: ageLabel(t, p) });
  }
  return out;
}

/**
 * The age filter as a chip that is a select (#31). `value` is an ageKey ('' = all ages).
 */
export function AgeFilterSelect({
  value,
  onChange,
  options,
  testId,
}: {
  value: string;
  onChange: (value: string) => void;
  options: { value: string; label: string }[];
  testId: string;
}) {
  const { t } = useTranslation();
  // A range not among the choices (never from the UI) still shows as itself.
  const shown = value && !options.some((o) => o.value === value) ? [...options, { value, label: ageLabel(t, parseAgeKey(value)) }] : options;
  return (
    <label className="relative flex-shrink-0">
      <span className="sr-only">{t('training.picker.ageFilter', 'Ages')}</span>
      <select value={value} onChange={(e) => onChange(e.target.value)} className={chipSelectClass(!!value)} data-testid={testId}>
        <option value="">{t('training.picker.ageAll', 'Ages: all')}</option>
        {shown.map((o) => (
          <option key={o.value} value={o.value}>
            {o.label}
          </option>
        ))}
      </select>
    </label>
  );
}

const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-11! flex-shrink-0 whitespace-nowrap`;
/** A filter chip that is a select: the chip with the house chevron (X7). */
export const chipSelectClass = (on: boolean) =>
  `${chip(on)} s1-select appearance-none pr-9! [color-scheme:dark] ${on ? '[--color-ink-3:var(--color-on-action)]' : ''}`;
/** One row of a grouped list (hairline above, not above the first). */
const ROW = 'relative before:absolute before:top-0 before:left-4 before:right-0 before:h-px before:bg-hairline first:before:hidden';

/**
 * "Lisää harjoite" (plan section 13 #14): pick one drill for the practice;
 * one tap picks it and copies it in (a starter drill needs no own copy).
 * Browse by category (Lämmittely & pallorutiinit, Tekniikka, Pienpelit &
 * rondot, Maalinteko, Pelit, Maalivahti, Omat), narrow by a focus tag, the
 * player count or a search (name, instructions, points and tags). Without a
 * category chosen the list is "Teemaan sopivat" (the practice's theme <->
 * the drills' focus tags), "Viimeksi käytetyt", then the rest by category;
 * each row says what the library has learned (#15: used last time with this
 * theme / used n times / never used). "Uusi harjoite" (when offered) opens
 * the drill editor in place (#16). Full screen over the session editor.
 */
export default function DrillPicker({
  drills,
  starterDrills = [],
  sessions = [],
  theme,
  sessionId,
  title,
  onPick,
  onUnpick,
  keepOpen = false,
  onNew,
  onClose,
  initialShelf,
  practiceAge = null,
  sport,
}: {
  drills: Drill[];
  /** The read-only MatchOps starter drills. */
  starterDrills?: Drill[];
  /** The coach's sessions: what was used, when and with which theme. */
  sessions?: readonly TrainingSession[];
  /** The practice's theme (draft): its matches come first. */
  theme?: string;
  /** The practice being planned (left out of "last time with this theme"). */
  sessionId?: string;
  title: string;
  onPick: (drill: Drill) => void;
  /**
   * r38 B1: the picker stays open after a pick ("3 lisätty · Valmis"), so a 5-drill practice is not
   * 15 taps. A second tap on a drill added here takes it out again (`onUnpick`).
   */
  keepOpen?: boolean;
  onUnpick?: (drill: Drill) => void;
  /** "New drill": design one in the drill editor; it goes to the practice and the library. */
  onNew?: () => void;
  onClose: () => void;
  /** The shelf open at the start (#18: an empty practice starts on the warm-up shelf); the chips change it. */
  initialShelf?: DrillShelf;
  /** The practice's age group (#31): the age filter starts on it. */
  practiceAge?: PracticeAge | null;
  /**
   * The practice's sport (owner r18; the session editor always gives it, r19): the "Laji" filter shows
   * in view and starts on it, and the starter drills are that sport's (futsal: the indoor ones on the
   * futsal floor). Left out, the given `starterDrills` show as they are, with no sport filter.
   */
  sport?: GameType;
}) {
  const { t, i18n } = useTranslation();
  const [sportFilter, setSportFilter] = useState<SportFilter>(sport ?? 'all');
  const starterSport: GameType = sportFilter === 'all' ? (sport ?? 'soccer') : sportFilter;
  const starters = useMemo(
    () => (sport ? starterDrillsFor(i18n?.language, starterSport) : starterDrills),
    [sport, starterDrills, i18n?.language, starterSport],
  );
  const collapse = useCollapsingHeader();
  const [query, setQuery] = useState('');
  const [shelf, setShelf] = useState<DrillShelf | 'own' | null>(initialShelf ?? null);
  const [tag, setTag] = useState<string | null>(null);
  const [players, setPlayers] = useState<number | null>(null);
  const [ageValue, setAgeValue] = useState(() => ageKey(practiceAge?.range));
  const age = useMemo(() => parseAgeKey(ageValue), [ageValue]);
  // P: the preview sheet over the list owns Escape and back while it is open.
  const [preview, setPreview] = useState<Drill | null>(null);
  // r38 B1: the drills added in this visit (keepOpen), in order.
  const [added, setAdded] = useState<string[]>([]);
  const choose = (d: Drill) => {
    if (!keepOpen) {
      onPick(d);
      return;
    }
    if (added.includes(d.id) && onUnpick) {
      onUnpick(d);
      setAdded((a) => a.filter((id) => id !== d.id));
      return;
    }
    onPick(d);
    setAdded((a) => [...a, d.id]);
  };
  useEscapeToClose(true, onClose, !preview);
  useModalHardwareBack(true, onClose);

  const all = useMemo(
    () => [...drills, ...starters].filter((d) => !sport || sportFilter === 'all' || d.gameType === sportFilter),
    [drills, starters, sport, sportFilter],
  );
  const longPress = useLongPress((row) => {
    const d = all.find((x) => x.id === row.dataset.drillId);
    if (d) setPreview(d);
  });
  const usage = useMemo(() => drillUsage(sessions), [sessions]);
  const lastTheme = useMemo(() => lastThemeDrillIds(sessions, theme, sessionId), [sessions, theme, sessionId]);
  const themeMatch = useMemo(() => readTheme(theme), [theme]);
  // The age filter never empties the list (#31): with nothing for the age, the same list without it and a note.
  const { sections, ageFellBack } = useMemo(() => {
    const ctx = {
      theme: themeMatch,
      usage,
      lastTheme,
      tagLabel: (x: string) => focusTagLabel(t, x),
    };
    const aged = pickerSections(all, { query, shelf, tag, players, age }, ctx);
    if (aged.length > 0 || !age) return { sections: aged, ageFellBack: false };
    const unaged = pickerSections(all, { query, shelf, tag, players }, ctx);
    return { sections: unaged, ageFellBack: unaged.length > 0 };
  }, [all, query, shelf, tag, players, age, themeMatch, usage, lastTheme, t]);
  const ageOptions = useMemo(() => ageFilterOptions(t, practiceAge), [t, practiceAge]);
  const shelves = useMemo(() => DRILL_SHELVES.filter((s) => all.some((d) => shelfOf(d) === s)), [all]);
  const tags = useMemo(() => tagsIn(all), [all]);
  const anyCount = all.some((d) => d.playersMin !== undefined || d.playersMax !== undefined);

  const sectionTitle = (s: PickerSection): string | null => {
    switch (s.kind) {
      case 'theme':
        return t('training.picker.themeMatches', 'Suits the theme: {{theme}}', {
          theme: theme?.trim() ?? '',
        });
      case 'recent':
        return t('training.picker.recent', 'Recently used');
      case 'shelf':
        return shelfLabel(t, s.shelf);
      case 'other':
        return t('training.category.other', 'Other');
      case 'filtered':
        return null;
    }
  };

  const noteText = (d: Drill): string | null => {
    const note = usageNote(d, usage, lastTheme);
    if (!note) return null;
    if (note.kind === 'lastWithTheme') return t('training.picker.lastWithTheme', 'Used last time with this theme');
    if (note.kind === 'used')
      return t('training.picker.usedTimes', 'Used {{count}} times', {
        count: note.count,
      });
    return t('training.picker.neverUsed', 'Not used yet');
  };

  /** `inShelf`: the section heading already names the category, so the row does not repeat it (P2). */
  const row = (d: Drill, inShelf: boolean) => {
    const note = noteText(d);
    const range = playerRangeText(d);
    const isAdded = keepOpen && added.includes(d.id);
    return (
      <li key={d.id} className={`${ROW} flex items-stretch ${isAdded ? 'bg-action/[0.07]' : ''}`}>
        <button
          type="button"
          onClick={() => choose(d)}
          aria-pressed={keepOpen ? isAdded : undefined}
          data-added={isAdded || undefined}
          {...longPress}
          className="flex min-h-[72px] min-w-0 flex-1 items-start gap-3 py-3 pl-4 pr-1 text-left transition-colors select-none [-webkit-touch-callout:none] hover:bg-white/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
          data-testid={d.source === 'starter' ? 'drill-picker-starter' : 'drill-picker-item'}
          data-drill-id={d.id}
        >
          {/* Polish #2: one square shape for every row; a drill without a drawing shows the no-picture tile. */}
          <DrillPicture diagram={d.diagram} shape="square" fallbackWidth={76} kind={d.category} className="w-[76px]" testId="drill-picker-thumb" />
          <span className="min-w-0 flex-1">
            <span className="flex items-start gap-1.5">
              {d.isFavorite && <HiStar className="mt-0.5 h-4 w-4 flex-shrink-0 text-action" aria-label={t('training.drills.favorite', 'Favourite')} />}
              <span className="line-clamp-2 font-display text-[18px] font-extrabold leading-[1.1] text-ink">{d.name}</span>
            </span>
            <span className="mt-1 line-clamp-2 block text-[13px] leading-snug text-ink-3">
              {[
                inShelf ? null : categoryLabel(t, d.category),
                d.durationMinutes > 0
                  ? t('training.drills.minutesShort', '{{n}} min', {
                      n: d.durationMinutes,
                    })
                  : null,
                range
                  ? t('training.drills.playersShort', '{{range}} pl.', {
                      range,
                    })
                  : null,
                drillAgeLabel(t, d) || (d.source === 'starter' ? t('training.picker.starter', 'Starter drill') : null),
              ]
                .filter(Boolean)
                .join(' · ')}
            </span>
            {isAdded ? (
              <span className="mt-0.5 flex items-center gap-1 text-[13px] font-semibold text-action" data-testid="drill-picker-added">
                <HiCheck className="h-4 w-4" aria-hidden="true" />
                {t('training.picker.addedRow', 'Added')}
              </span>
            ) : (
              note && (
                <span className="mt-0.5 block text-[13px] font-medium text-ink-2" data-testid="drill-picker-note">
                  {note}
                </span>
              )
            )}
          </span>
        </button>
        {/* P: the drill before it goes in (also a long press on the row) */}
        <button
          type="button"
          onClick={() => setPreview(d)}
          aria-label={t('training.picker.preview', 'Show the drill: {{name}}', { name: d.name })}
          className={`${iconButtonEditStyle} my-auto mr-1.5 flex-shrink-0`}
          data-testid="drill-picker-info"
        >
          <HiOutlineInformationCircle className="h-6 w-6" aria-hidden="true" />
        </button>
      </li>
    );
  };

  const nothing = all.length === 0;
  const filtered = !!query.trim() || !!shelf || !!tag || !!players || !!age;

  return (
    <TrainingModal
      title={title}
      onClose={onClose}
      closeLabel={t('common.close', 'Close')}
      closeTestId="drill-picker-close"
      zClass={Z_LAYER.modalNested}
      testId="drill-picker"
      collapse={collapse}
      footer={
        keepOpen && added.length > 0 ? (
          <ModalStickyPrimary onClick={onClose} dataTestId="drill-picker-done">
            {t('training.picker.addedDone', '{{count}} added · Done', { count: added.length })}
          </ModalStickyPrimary>
        ) : undefined
      }
      header={
        <div className="mx-auto flex w-full max-w-[640px] flex-col gap-3 px-4 pt-1 pb-3">
          {/* Not amber: this screen is for picking; a new drill is the side road (P3). */}
          {onNew && (
            <button type="button" onClick={onNew} className={`${secondaryButtonStyle} w-full`} data-testid="drill-picker-new">
              <HiOutlinePencilSquare className="h-5 w-5" aria-hidden="true" />
              {t('training.session.newDrill', 'New drill')}
            </button>
          )}
          {!nothing && (
            <>
              <label className="relative block">
                <span className="sr-only">{t('training.drills.searchLabel', 'Search drills')}</span>
                <HiMagnifyingGlass className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('training.picker.searchPlaceholder', 'Search by name or theme…')}
                  className={`${searchInputStyle} pr-12 [&::-webkit-search-cancel-button]:hidden`}
                  data-testid="drill-picker-search"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label={t('training.drills.clearSearch', 'Clear search')}
                    className={`${iconButtonCancelStyle} absolute right-1 top-1/2 -translate-y-1/2`}
                  >
                    <HiXMark className="h-5 w-5" aria-hidden="true" />
                  </button>
                )}
              </label>

              {/* "Laji" (owner r18; r19: every coach, in view): starts on the practice's sport. */}
              {sport && (
                <SportChoice<SportFilter>
                  t={t}
                  value={sportFilter}
                  onPick={setSportFilter}
                  label={t('training.sport.label', 'Sport')}
                  all={t('training.drills.all', 'All')}
                  testId="drill-picker-sport"
                />
              )}

              {/* Categories (#14): all, the browse categories present, the coach's own */}
              <div
                role="group"
                aria-label={t('training.picker.categories', 'Categories')}
                className="no-scrollbar scroll-fade-x -mx-4 flex gap-2 overflow-x-auto px-4 pb-1"
                data-testid="drill-picker-shelves"
              >
                <button type="button" className={chip(!shelf)} aria-pressed={!shelf} onClick={() => setShelf(null)} data-testid="drill-picker-shelf-all">
                  {t('training.drills.all', 'All')}
                </button>
                {shelves.map((s) => (
                  <button
                    key={s}
                    type="button"
                    className={chip(shelf === s)}
                    aria-pressed={shelf === s}
                    onClick={() => setShelf(shelf === s ? null : s)}
                    data-testid={`drill-picker-shelf-${s}`}
                  >
                    {shelfLabel(t, s)}
                  </button>
                ))}
                {drills.length > 0 && (
                  <button
                    type="button"
                    className={chip(shelf === 'own')}
                    aria-pressed={shelf === 'own'}
                    onClick={() => setShelf(shelf === 'own' ? null : 'own')}
                    data-testid="drill-picker-shelf-own"
                  >
                    {t('training.picker.own', 'Mine')}
                  </button>
                )}
              </div>

              {/* The ages (#31), the player count and the focus tags */}
              <div className="no-scrollbar scroll-fade-x -mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1" data-testid="drill-picker-tags">
                <AgeFilterSelect value={ageValue} onChange={setAgeValue} options={ageOptions} testId="drill-picker-age" />
                {anyCount && (
                  <label className="relative flex-shrink-0">
                    <span className="sr-only">{t('training.drills.playersFilter', 'Players')}</span>
                    <select
                      value={players ?? ''}
                      onChange={(e) => setPlayers(e.target.value ? Number(e.target.value) : null)}
                      className={chipSelectClass(!!players)}
                      data-testid="drill-picker-players"
                    >
                      <option value="">{t('training.drills.playersAny', 'Players: any')}</option>
                      {PLAYER_OPTIONS.map((n) => (
                        <option key={n} value={n}>
                          {t('training.drills.playersN', '{{n}} players', {
                            n,
                          })}
                        </option>
                      ))}
                    </select>
                  </label>
                )}
                {tags.map((x) => (
                  <button
                    key={x}
                    type="button"
                    className={chip(tag === x)}
                    aria-pressed={tag === x}
                    onClick={() => setTag(tag === x ? null : x)}
                    data-testid="drill-picker-tag"
                  >
                    {focusTagLabel(t, x)}
                  </button>
                ))}
              </div>
            </>
          )}
        </div>
      }
    >
      {nothing ? (
        <EmptyCard
          icon={HiOutlineClipboardDocumentList}
          title={t('training.session.noDrills', 'No drills in the library yet')}
          body={t('training.session.noDrillsHint', 'Add them under Training > Drills.')}
          testId="drill-picker-empty"
        />
      ) : sections.length === 0 ? (
        <EmptyCard
          quiet
          title={t('training.drills.noResults', 'No drills match.')}
          action={filtered
            ? {
                label: t('training.drills.showAll', 'Show all'),
                onClick: () => {
                  setQuery('');
                  setShelf(null);
                  setTag(null);
                  setPlayers(null);
                  setAgeValue('');
                },
              }
            : undefined}
          testId="drill-picker-no-results"
        />
      ) : (
        <>
          {ageFellBack && (
            <p className={`${subtextStyle} px-1`} role="status" data-testid="drill-picker-age-note">
              {t('training.picker.ageNone', 'No drills for {{ages}} – showing all.', {
                ages: ageOptions.find((o) => o.value === ageValue)?.label ?? ageLabel(t, age),
              })}
            </p>
          )}
          {sections.map((s) => {
            const heading = sectionTitle(s);
            const key = s.kind === 'shelf' ? `shelf-${s.shelf}` : s.kind;
            return (
              <section key={key} className="flex flex-col gap-2" data-testid={`drill-picker-section-${key}`}>
                {heading && <h3 className={`${sectionLabelStyle} truncate px-1`}>{heading}</h3>}
                <ul className={groupedListStyle} aria-label={heading ?? title}>
                  {s.drills.map((d) => row(d, s.kind === 'shelf'))}
                </ul>
              </section>
            );
          })}
        </>
      )}
      {preview && (
        <DrillPreviewSheet
          drill={preview}
          onAdd={() => {
            setPreview(null);
            // The preview only ever adds (never the second-tap removal).
            if (!(keepOpen && added.includes(preview.id))) choose(preview);
          }}
          onClose={() => setPreview(null)}
        />
      )}
    </TrainingModal>
  );
}
