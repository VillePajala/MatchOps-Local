'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiMagnifyingGlass,
  HiXMark,
  HiPlus,
  HiStar,
  HiOutlineAdjustmentsHorizontal,
  HiOutlineClipboardDocumentList,
  HiOutlineSparkles,
  HiOutlineCamera,
  HiOutlinePencilSquare,
} from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useToast } from '@/contexts/ToastProvider';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { lazyModal } from '@/components/lazyModal';
import {
  chipSelectedStyle,
  iconButtonCancelStyle,
  primaryButtonStyle,
  searchInputStyle,
  secondaryButtonStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import BodyLayer from './BodyLayer';
import ChoiceSheet from './ChoiceSheet';
import DrillDetailView from './DrillDetailView';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import DrillEditor, { ageLabel, categoryLabel, drillAgeLabel, focusTagLabel, shelfLabel, type AiDrillDraftInfo } from './DrillEditor';
import DrillSketchSheet, { EMPTY_SKETCH, type SketchState } from './DrillSketchSheet';
import LibraryFilterSheet, { minutesLabel, sourceLabel } from './LibraryFilterSheet';
import { useAiProviderState } from '@/utils/aiProvider';
import { copyStarterDrill, duplicateDrill, newDrill, parseAgeKey, playerRangeText, tagsIn } from './drillLibrary';
import { DRILL_SHELVES, shelfOf } from './drillBrowse';
import { NO_FILTERS, activeFilterCount, filterLibrary, type LibraryFilters } from './libraryActions';
import { getStarterDrills } from './starterDrills';
import { useDrills } from './useDrills';
import { useTrainingSettings } from './useTrainingSettings';
import type { Drill } from './types';

/**
 * Harjoitteet (r5 design 5): the coach's own drills and the MatchOps starter
 * drills in one library, shown in place as Treenit's "Harjoitteet" segment.
 * A search field and ONE "Suodata" (a sheet: which drills, age, players,
 * minutes, type, Teemat - the same filters for own and starter drills), the
 * filters that are on as removable chips, and cards with big pictures. A card
 * opens the drill read first (DrillDetailView): "+ Lisää
 * harjoitustapahtumaan", "Kopioi omaksi" (starter) or "Muokkaa" (own); an
 * own drill's favourite, duplicate and delete live there (none on the cards).
 *
 * "+" is the one way in to a new drill: with the AI connected (labs,
 * consent, key) it opens a sheet - Käsin · Luonnoksesta (AI) · Kuvasta (AI);
 * without it the editor opens at once. A new drill is stored only when saved
 * with a name.
 *
 * Lazily loaded from the Training tab. Its full-screen surfaces are portalled
 * to the body: Home's tab content is its own stacking context (BodyLayer).
 */

/** "Lisää harjoitustapahtumaan" reads the practice sessions: loaded only when a coach taps it. */
const AddToSessionSheet = lazyModal(() => import('./AddToSessionSheet'), { warm: false });

const NONE_STARTERS: Drill[] = [];

/** The caller's view request: 'starter' opens the library on the starter drills (Treenit's first-open card). */
export type DrillSection = 'own' | 'starter';

interface DrillLibraryProps {
  /** 'starter' shows the starter drills; the library reports 'own' once that filter is let go. */
  section?: DrillSection;
  onSectionChange?: (section: DrillSection) => void;
  /** Which drills show first when the library holds the choice itself. */
  initialSection?: DrillSection;
  /** "+ Uusi harjoitustapahtuma" under "Lisää harjoitustapahtumaan": a new practice session with the drill (the caller's editor). */
  onAddToNewSession?: (drill: Drill) => void;
  locale?: string;
  /**
   * The host's "+" (Treenit's top row, owner r3 2026-12-11: the same place in
   * both tabs): each new number starts a new drill as the library's own "+"
   * would. With it the library's search row is search + filter only.
   */
  newRequest?: number;
}

const CHIP_ROW = 'no-scrollbar scroll-fade-x-phone -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0';

/** The house search field with its own clear button (no browser-blue ×, X7). */
function SearchField({ t, value, onChange, testId }: { t: ReturnType<typeof useTranslation>['t']; value: string; onChange: (v: string) => void; testId: string }) {
  return (
    <label className="relative block min-w-0 flex-1">
      <span className="sr-only">{t('training.drills.searchLabel', 'Search drills')}</span>
      <HiMagnifyingGlass className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('training.library.searchShort', 'Search…')}
        className={`${searchInputStyle} pr-12 [&::-webkit-search-cancel-button]:hidden`}
        data-testid={testId}
      />
      {value && (
        <button
          type="button"
          onClick={() => onChange('')}
          aria-label={t('training.drills.clearSearch', 'Clear search')}
          className={`${iconButtonCancelStyle} absolute right-1 top-1/2 -translate-y-1/2`}
        >
          <HiXMark className="h-5 w-5" aria-hidden="true" />
        </button>
      )}
    </label>
  );
}

/** One drill as a card: the picture big, the name, the minutes / players and the ages. A tap opens it. */
function DrillCard({ drill, starter, onOpen }: { drill: Drill; starter: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const range = playerRangeText(drill);
  const age = drillAgeLabel(t, drill);
  const meta = [
    drill.durationMinutes > 0 ? t('training.drills.minutesShort', '{{n}} min', { n: drill.durationMinutes }) : null,
    range ? t('training.drills.playersShort', '{{range}} pl.', { range }) : null,
  ].filter(Boolean);
  return (
    <li className="s1-raised min-w-0 overflow-hidden rounded-[18px]" data-testid={starter ? 'starter-card' : 'drill-card'}>
      <button
        type="button"
        onClick={onOpen}
        className="flex h-full w-full min-w-0 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
        aria-label={t('training.starter.open', 'Open: {{name}}', { name: drill.name })}
      >
        <span className="relative block w-full">
          <DrillDiagramThumb diagram={drill.diagram} gameType={drill.gameType} fallbackWidth={180} label={categoryLabel(t, drill.category)} kind={drill.category} />
          {drill.isFavorite && (
            <span className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60" data-testid="drill-card-star">
              <HiStar className="h-4 w-4 text-action" aria-hidden="true" />
            </span>
          )}
        </span>
        <span className="flex flex-1 flex-col px-3 pt-2 pb-3">
          <span className="line-clamp-2 block font-display text-[18px] font-extrabold leading-[1.08] text-ink">{drill.name}</span>
          {meta.length > 0 && <span className="mt-1 block truncate text-[13px] text-ink-3">{meta.join(' · ')}</span>}
          {age && <span className="block truncate text-[13px] text-ink-3">{age}</span>}
        </span>
      </button>
    </li>
  );
}

export default function DrillLibrary({ section: sectionProp, onSectionChange, initialSection = 'own', onAddToNewSession, locale, newRequest }: DrillLibraryProps) {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const { drills, isLoading, isError, save, remove } = useDrills();
  const [filters, setFilters] = useState<LibraryFilters>(() => ({
    ...NO_FILTERS,
    source: (sectionProp ?? initialSection) === 'starter' ? 'starter' : 'all',
  }));
  // The caller asks for the starter drills (the first-open card): the source filter follows.
  // (Adjusted while rendering, on a change of the prop: no effect round.)
  const [seenSection, setSeenSection] = useState(sectionProp);
  if (sectionProp !== seenSection) {
    setSeenSection(sectionProp);
    if (sectionProp === 'starter' && filters.source !== 'starter') setFilters({ ...filters, source: 'starter' });
  }
  const changeFilters = (next: LibraryFilters) => {
    setFilters(next);
    const asked: DrillSection = next.source === 'starter' ? 'starter' : 'own';
    if (onSectionChange && asked !== (sectionProp ?? 'own')) onSectionChange(asked);
  };
  const [query, setQuery] = useState('');
  const [filtering, setFiltering] = useState(false);
  // Fix C: a starred starter drill reads as a favourite everywhere in the library (the star on its card,
  // Suosikit); the stars are kept in the training settings, the starter drills themselves never change.
  const { favoriteStarters, toggleFavoriteStarter } = useTrainingSettings();
  const starters = useMemo(() => {
    const starred = new Set(favoriteStarters);
    return getStarterDrills(i18n?.language).map((d) => (starred.has(d.id) ? { ...d, isFavorite: true } : d));
  }, [i18n?.language, favoriteStarters]);
  // The editor's most used themes (P) and the filter's choices: the coach's drills and the starter drills.
  const themeLibrary = useMemo(() => [...drills, ...starters], [drills, starters]);
  /** The drill being read: an own one by id (it follows saves), a starter one as it is. */
  const [open, setOpen] = useState<{ id: string; starter: boolean } | null>(null);
  const [adding, setAdding] = useState<Drill | null>(null);
  const [copying, setCopying] = useState(false);
  const [editing, setEditing] = useState<{ drill: Drill; isNew: boolean; ai?: AiDrillDraftInfo } | null>(null);
  // "Luonnostele (AI)" (#35): only while the coach's own AI is connected (labs, consent, key).
  const ai = useAiProviderState();
  const [sketching, setSketching] = useState(false);
  /** "+ Uusi harjoite": the ways to start (only while the AI is connected). */
  const [choosingNew, setChoosingNew] = useState(false);
  // The last sketch stays until the library closes, so a discarded draft can be sketched again.
  const [lastSketch, setLastSketch] = useState<SketchState>(EMPTY_SKETCH);
  const [deleting, setDeleting] = useState<Drill | null>(null);

  const openDrill = open ? (open.starter ? starters : drills).find((d) => d.id === open.id) : undefined;

  const tagLabel = useCallback((x: string) => focusTagLabel(t, x), [t]);
  const shown = useMemo(() => filterLibrary(drills, starters, filters, query, tagLabel), [drills, starters, filters, query, tagLabel]);
  const shelves = useMemo(() => DRILL_SHELVES.filter((x) => themeLibrary.some((d) => shelfOf(d) === x)), [themeLibrary]);
  const tags = useMemo(() => tagsIn(themeLibrary), [themeLibrary]);
  const anyFavorite = drills.some((d) => d.isFavorite) || starters.some((d) => d.isFavorite);
  const filterCount = activeFilterCount(filters);
  const resultCount = shown.own.length + shown.starters.length;
  const showOwn = filters.source !== 'starter';
  const showStarters = filters.source === 'all' || filters.source === 'starter' || filters.source === 'favorites';
  const noOwnYet = !isLoading && !isError && drills.length === 0;

  // The phone's back answers an open delete question ("keep it"); the question has no back handling of its own.
  useModalHardwareBack(!!deleting, () => {
    setDeleting(null);
    return false;
  });

  /**
   * Saves an own drill. A new, edited, copied (Monista / Kopioi omaksi) or AI-drafted drill is
   * then shown (owner r11 bug: it stayed hidden until the filters were touched, e.g. when the
   * library was on the starter drills): when the search or the filters would hide it, they are
   * let go. A star tapped on a card (`reveal` false) leaves the view as it is.
   */
  const saveDrill = async (drill: Drill, reveal = true): Promise<boolean> => {
    const saved = await save(drill);
    if (!saved) {
      showToast(t('training.drills.saveFailed', 'Could not save the drill. Try again.'), 'error');
      return false;
    }
    if (reveal && filterLibrary([saved], NONE_STARTERS, filters, query, tagLabel).own.length === 0) {
      setQuery('');
      changeFilters({ ...NO_FILTERS, source: 'all' });
    }
    return true;
  };

  const toggleFavorite = (drill: Drill) => void saveDrill({ ...drill, isFavorite: !drill.isFavorite }, false);
  const toggleStarterFavorite = async (drill: Drill) => {
    if (!(await toggleFavoriteStarter(drill.id))) showToast(t('training.drills.saveFailed', 'Could not save the drill. Try again.'), 'error');
  };

  const duplicate = async (drill: Drill) => {
    const ok = await saveDrill(duplicateDrill(drill, t('training.drills.copySuffix', '(copy)')));
    if (ok) showToast(t('training.drills.duplicated', 'Copy made.'), 'success');
  };

  const confirmDelete = async () => {
    const target = deleting;
    setDeleting(null);
    if (!target) return;
    const ok = await remove(target.id);
    if (!ok) {
      showToast(t('training.drills.deleteFailed', 'Could not delete the drill. Try again.'), 'error');
      return;
    }
    setOpen((o) => (o && !o.starter && o.id === target.id ? null : o));
  };

  const startManual = () => setEditing({ drill: newDrill(), isNew: true });
  /** "+ Uusi harjoite": the sheet while the AI is connected, else straight to the editor. */
  const startNew = () => (ai.connected ? setChoosingNew(true) : startManual());
  // The host's "+" (adjusted while rendering, on a new number: no effect round). Counted from 0,
  // so a tap made while this chunk was still loading is not lost.
  const hostNew = newRequest !== undefined;
  const [seenNewRequest, setSeenNewRequest] = useState(0);
  if (hostNew && newRequest !== seenNewRequest) {
    setSeenNewRequest(newRequest);
    if (newRequest > seenNewRequest) startNew();
  }
  /** Luonnoksesta (AI) opens the sketch on the pen, Kuvasta (AI) on the photo; the last sketch is kept. */
  const startSketch = (mode: 'draw' | 'photo') => {
    setLastSketch((s) => ({ ...s, mode }));
    setSketching(true);
  };

  /** "Kopioi omaksi": save an own copy, then open it in the editor (its read view under it). */
  const copyStarter = async (drill: Drill) => {
    if (copying) return;
    setCopying(true);
    const copy = copyStarterDrill(drill);
    const ok = await saveDrill(copy);
    setCopying(false);
    if (!ok) return;
    setOpen({ id: copy.id, starter: false });
    showToast(t('training.starter.copied', 'Copied to your drills.'), 'success');
    setEditing({ drill: copy, isNew: false });
  };

  /** The filters that are on, each a chip that takes it away. */
  const activeChips = [
    filters.source !== 'all' && { key: 'source', label: sourceLabel(t, filters.source), next: { ...filters, source: 'all' as const } },
    !!filters.age && { key: 'age', label: ageLabel(t, parseAgeKey(filters.age)), next: { ...filters, age: '' } },
    !!filters.players && { key: 'players', label: t('training.drills.playersN', '{{n}} players', { n: filters.players }), next: { ...filters, players: null } },
    !!filters.minutes && { key: 'minutes', label: minutesLabel(t, filters.minutes), next: { ...filters, minutes: null } },
    !!filters.shelf && { key: 'shelf', label: shelfLabel(t, filters.shelf), next: { ...filters, shelf: null } },
    !!filters.tag && { key: 'tag', label: focusTagLabel(t, filters.tag), next: { ...filters, tag: null } },
  ].filter((x): x is { key: string; label: string; next: LibraryFilters } => !!x);

  const sectionTitle = (text: string, count: number) => (
    <h3 className="flex items-baseline gap-2 px-1 font-display text-[20px] font-extrabold leading-tight text-ink">
      {text}
      <span className="font-ui text-[13px] font-semibold text-ink-3">{count}</span>
    </h3>
  );

  return (
    <>
      <div className="flex flex-col gap-3" data-testid="drill-library">
        {/* Search, "Suodata" and (without the host's "+") "+" (a new drill) on one row */}
        <div className="flex items-center gap-2">
          <SearchField t={t} value={query} onChange={setQuery} testId="drill-search" />
          <button
            type="button"
            onClick={() => setFiltering(true)}
            aria-label={filterCount > 0 ? t('training.library.filterOn', 'Filter ({{count}} on)', { count: filterCount }) : t('training.library.filter', 'Filter')}
            className={`${filterCount > 0 ? chipSelectedStyle : secondaryButtonStyle} min-h-[52px]! flex-shrink-0 px-3.5!`}
            data-testid="drill-filter-open"
          >
            <HiOutlineAdjustmentsHorizontal className="h-5 w-5" aria-hidden="true" />
            <span className="hidden min-[380px]:inline">{t('training.library.filter', 'Filter')}</span>
            {filterCount > 0 && (
              <span className="flex h-5 min-w-5 items-center justify-center rounded-full bg-on-action px-1 text-[12px] font-bold text-action" data-testid="drill-filter-count">
                {filterCount}
              </span>
            )}
          </button>
          {!hostNew && (
          <button
            type="button"
            onClick={startNew}
            aria-label={t('training.drills.new', 'New drill')}
            title={t('training.drills.new', 'New drill')}
            className="s1-primary flex h-[52px] w-[52px] flex-shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon"
            data-testid="drill-new"
          >
            <HiPlus className="h-6 w-6" aria-hidden="true" />
          </button>
          )}
        </div>

        {activeChips.length > 0 && (
          <div role="group" aria-label={t('training.library.active', 'Filters on')} className={CHIP_ROW} data-testid="drill-active-filters">
            {activeChips.map((c) => (
              <button
                key={c.key}
                type="button"
                onClick={() => changeFilters(c.next)}
                aria-label={t('training.library.remove', 'Remove filter: {{name}}', { name: c.label })}
                className={`${chipSelectedStyle} min-h-11! flex-shrink-0 whitespace-nowrap pr-3!`}
                data-testid={`drill-active-${c.key}`}
              >
                {c.label}
                <HiXMark className="h-4 w-4" aria-hidden="true" />
              </button>
            ))}
          </div>
        )}

        {shown.ageFellBack && (
          <p className={`${subtextStyle} px-1`} role="status" data-testid="drill-age-note">
            {t('training.picker.ageNone', 'No drills for {{ages}} – showing all.', { ages: ageLabel(t, parseAgeKey(filters.age)) })}
          </p>
        )}

        {isError && (
          <p role="alert" className="rounded-2xl bg-surface px-4 py-3 text-[14px] text-ink-2" data-testid="drill-load-error">
            {t('training.drills.loadFailed', 'Could not load your drills. Try again later.')}
          </p>
        )}

        {/* Own drills: none yet = what a drill is and the way to make one */}
        {showOwn && noOwnYet && filters.source !== 'favorites' && (
          <div className="s1-list flex flex-col items-center gap-2 px-5 py-6 text-center" data-testid="drill-empty">
            <HiOutlineClipboardDocumentList className="h-9 w-9 text-ink-2" aria-hidden="true" />
            <h3 className="text-[17px] font-semibold leading-snug text-ink">{t('training.drills.emptyTitle', 'No drills yet')}</h3>
            <p className="max-w-[34ch] text-sm leading-relaxed text-ink-3">
              {t(
                'training.drills.emptyBody',
                'Save the drills you use: minutes, key points and a quick picture of the field. You can then build your practice sessions from them.',
              )}
            </p>
            <button type="button" onClick={startNew} className={`${primaryButtonStyle} mt-1 min-h-12`} data-testid="drill-new-first">
              <HiPlus className="h-5 w-5" aria-hidden="true" />
              {t('training.drills.createFirst', 'Create your first drill')}
            </button>
            {filters.source === 'own' && (
              <button type="button" onClick={() => changeFilters({ ...filters, source: 'starter' })} className={`${secondaryButtonStyle} min-h-12`} data-testid="drill-browse-starters">
                {t('training.starter.browse', 'Browse the starter drills')}
              </button>
            )}
          </div>
        )}
        {showOwn && shown.own.length > 0 && (
          <section className="flex flex-col gap-2" data-testid="drill-own-section">
            {filters.source === 'all' && sectionTitle(t('training.drills.ownTitle', 'Your drills'), shown.own.length)}
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label={t('training.drills.ownTitle', 'Your drills')}>
              {shown.own.map((d) => (
                <DrillCard key={d.id} drill={d} starter={false} onOpen={() => setOpen({ id: d.id, starter: false })} />
              ))}
            </ul>
          </section>
        )}

        {/* MatchOps starter drills */}
        {showStarters && shown.starters.length > 0 && (
          <section className="flex flex-col gap-2" data-testid="starter-drills">
            {sectionTitle(t('training.starter.title', 'MatchOps starter drills'), shown.starters.length)}
            <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label={t('training.starter.title', 'MatchOps starter drills')}>
              {shown.starters.map((d) => (
                <DrillCard key={d.id} drill={d} starter onOpen={() => setOpen({ id: d.id, starter: true })} />
              ))}
            </ul>
          </section>
        )}

        {resultCount === 0 && !isLoading && !(noOwnYet && filters.source === 'own') && (
          <div className="flex flex-col items-center gap-4 py-10 text-center" data-testid="drill-no-results">
            <p className="text-[16px] text-ink-2">{t('training.drills.noResults', 'No drills match.')}</p>
            {(filterCount > 0 || !!query.trim()) && (
              <button
                type="button"
                className={secondaryButtonStyle}
                onClick={() => {
                  setQuery('');
                  changeFilters(NO_FILTERS);
                }}
              >
                {t('training.drills.showAll', 'Show all')}
              </button>
            )}
          </div>
        )}
      </div>

      <BodyLayer>
        {filtering && (
          <LibraryFilterSheet
            filters={filters}
            onChange={changeFilters}
            shelves={shelves}
            tags={tags}
            anyFavorite={anyFavorite}
            resultCount={resultCount}
            onClose={() => setFiltering(false)}
          />
        )}

        {choosingNew && (
          <ChoiceSheet
            t={t}
            title={t('training.drills.new', 'New drill')}
            testId="drill-new-sheet"
            onClose={() => setChoosingNew(false)}
            options={[
              {
                id: 'drill-new-manual',
                icon: HiOutlinePencilSquare,
                label: t('training.newDrill.manual', 'By hand'),
                hint: t('training.newDrill.manualHint', 'Draw the field and write the drill yourself'),
                onSelect: () => {
                  setChoosingNew(false);
                  startManual();
                },
              },
              {
                id: 'drill-new-sketch',
                icon: HiOutlineSparkles,
                label: t('training.newDrill.sketch', 'From a sketch (AI)'),
                hint: t('training.newDrill.sketchHint', 'Draw and/or dictate, and the AI makes the drill'),
                onSelect: () => {
                  setChoosingNew(false);
                  startSketch('draw');
                },
              },
              {
                id: 'drill-new-photo',
                icon: HiOutlineCamera,
                label: t('training.newDrill.photo', 'From a photo (AI)'),
                hint: t('training.newDrill.photoHint', 'A photo of a drill drawn on paper'),
                onSelect: () => {
                  setChoosingNew(false);
                  startSketch('photo');
                },
              },
            ]}
          />
        )}

        {openDrill && open && (
          <DrillDetailView
            drill={openDrill}
            starter={open.starter}
            covered={!!adding || !!editing || !!deleting}
            onClose={() => setOpen(null)}
            onAdd={() => setAdding(openDrill)}
            copying={copying}
            onCopy={open.starter ? () => void copyStarter(openDrill) : undefined}
            onEdit={open.starter ? undefined : () => setEditing({ drill: openDrill, isNew: false })}
            onToggleFavorite={open.starter ? () => void toggleStarterFavorite(openDrill) : () => toggleFavorite(openDrill)}
            onDuplicate={open.starter ? undefined : () => void duplicate(openDrill)}
            onDelete={open.starter ? undefined : () => setDeleting(openDrill)}
          />
        )}

        {adding && (
          <AddToSessionSheet
            drill={adding}
            locale={locale ?? i18n?.language}
            onClose={() => setAdding(null)}
            onNewSession={
              onAddToNewSession
                ? () => {
                    const drill = adding;
                    setAdding(null);
                    setOpen(null);
                    onAddToNewSession(drill);
                  }
                : undefined
            }
          />
        )}

        {sketching && (
          <DrillSketchSheet
            initial={lastSketch}
            onChange={setLastSketch}
            onResult={(result, sketch) => {
              setSketching(false);
              setEditing({
                drill: result.drill,
                isNew: true,
                ai:
                  sketch.mode === 'photo'
                    ? { overlay: [], overlayArea: sketch.area, dropped: result.dropped, model: result.model, source: 'photo', note: result.note }
                    : { overlay: sketch.strokes, overlayArea: sketch.area, dropped: result.dropped, model: result.model, note: result.note },
              });
            }}
            onClose={() => setSketching(false)}
          />
        )}

        {editing && (
          <DrillEditor
            drill={editing.drill}
            isNew={editing.isNew}
            aiDraft={editing.ai}
            library={themeLibrary}
            onSave={(d) => saveDrill(d)}
            onClose={() => setEditing(null)}
          />
        )}

        <ConfirmationModal
          isOpen={!!deleting}
          title={t('training.drills.deleteTitle', 'Delete drill?')}
          message={t('training.drills.deleteBody', '"{{name}}" is removed from your drills. Practice sessions that already use it keep their copy.', {
            name: deleting?.name ?? '',
          })}
          confirmLabel={t('training.drills.delete', 'Delete')}
          variant="danger"
          onConfirm={() => void confirmDelete()}
          onCancel={() => setDeleting(null)}
        />
      </BodyLayer>
    </>
  );
}
