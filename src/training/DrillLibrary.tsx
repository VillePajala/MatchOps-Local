'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiMagnifyingGlass,
  HiXMark,
  HiPlus,
  HiStar,
  HiOutlineAdjustmentsHorizontal,
  HiOutlineListBullet,
  HiOutlineSquares2X2,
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
  chipStyle,
  iconButtonCancelStyle,
  primaryButtonStyle,
  searchInputStyle,
  secondaryButtonStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import BodyLayer from './BodyLayer';
import ChoiceSheet from './ChoiceSheet';
import DrillDetailView from './DrillDetailView';
import DrillPicture from './DrillPicture';
import DrillEditor, { ageLabel, categoryLabel, drillAgeLabel, focusTagLabel, shelfLabel, type AiDrillDraftInfo } from './DrillEditor';
import DrillSketchSheet, { EMPTY_SKETCH, type SketchState } from './DrillSketchSheet';
import LibraryFilterSheet, { minutesLabel, viewLabel } from './LibraryFilterSheet';
import { useAiProviderState } from '@/utils/aiProvider';
import { copyStarterDrill, duplicateDrill, newDrill, parseAgeKey, playerRangeText, starterDrillsFor, tagsIn, type SportFilter } from './drillLibraryLogic';
import SportChoice from './SportChoice';
import { DRILL_SHELVES, shelfOf } from './drillBrowse';
import { LIBRARY_VIEWS, NO_FILTERS, activeFilterCount, clearedFilters, filterLibrary, libraryViewOf, normalizeLibraryFilters, toggleView, type LibraryFilters } from './libraryActions';
import { useCoachSports, useDrills } from './useDrills';
import type { GameType } from '@/types/game';
import { useTrainingSettings } from './useTrainingSettings';
import { DRILL_FOCUS_TAGS, type Drill } from './types';

/**
 * Harjoitteet (r5 design 5; r13 option A2): the coach's own drills and the
 * MatchOps starter drills in one library, shown in place as Treenit's
 * "Harjoitteet" segment. One row: the search as a magnifier (a tap opens it
 * across the row, its x closes and clears it), the view chips Omat · Suosikit
 * · Valmiit (toggles; none on = everything; Suosikit only once there are
 * favourites, a star alone under 380 px) and ONE "Suodata" (a sheet: age,
 * players, minutes, type, Teemat - the same filters for own and starter
 * drills; ringed with a count while on). The filters that are on read as one
 * summary line under the row with an x that clears them. A card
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


/** The open search across the library's row: its x clears it and closes it (the chips come back). */
const SearchField = React.forwardRef<
  HTMLInputElement,
  { t: ReturnType<typeof useTranslation>['t']; value: string; onChange: (v: string) => void; onClose: () => void; testId: string }
>(function SearchField({ t, value, onChange, onClose, testId }, ref) {
  return (
    <label className="relative block min-w-0 flex-1">
      <span className="sr-only">{t('training.drills.searchLabel', 'Search drills')}</span>
      <HiMagnifyingGlass className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
      <input
        ref={ref}
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === 'Escape') {
            // Closes the search only (not a sheet or the app behind it).
            e.stopPropagation();
            onClose();
          }
        }}
        placeholder={t('training.library.searchShort', 'Search…')}
        className={`${searchInputStyle} pr-12 [&::-webkit-search-cancel-button]:hidden`}
        data-testid={testId}
      />
      <button
        type="button"
        onClick={onClose}
        aria-label={t('training.library.closeSearch', 'Close search')}
        className={`${iconButtonCancelStyle} absolute right-1 top-1/2 -translate-y-1/2`}
        data-testid="drill-search-close"
      >
        <HiXMark className="h-5 w-5" aria-hidden="true" />
      </button>
    </label>
  );
});

/** The row's round icon buttons (the magnifier, Suodata): 52 px, the raised navy face. */
/**
 * 52 px; 44 px under 380 px, where the row holds four of them since the layout toggle came (r33 T5).
 * The view chips scroll sideways when even that does not fit (large text): never under a button.
 */
const ROW_ICON_BUTTON =
  'relative flex h-[52px] w-[52px] max-[379px]:h-11 max-[379px]:w-11 flex-shrink-0 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon';

/** A summary item in lower case after the first letter where it is one of the app's own words ("enintään 10 min"). */
const lowerFirst = (text: string) => (text ? text.charAt(0).toLocaleLowerCase() + text.slice(1) : text);
const FIXED_TAGS = new Set<string>(DRILL_FOCUS_TAGS);

const GRID_CLASS = 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4';
const LIST_CLASS = 'flex flex-col gap-2';

/** The library's layout (r33 T5): cards in a grid (default) or rows with a small picture. Remembered on the device. */
export type DrillLayout = 'grid' | 'list';
export const DRILL_LAYOUT_KEY = 'matchops.training.drillLayout';

function readDrillLayout(): DrillLayout {
  try {
    return typeof window !== 'undefined' && window.localStorage.getItem(DRILL_LAYOUT_KEY) === 'list' ? 'list' : 'grid';
  } catch {
    return 'grid';
  }
}

function writeDrillLayout(layout: DrillLayout): void {
  try {
    window.localStorage.setItem(DRILL_LAYOUT_KEY, layout);
  } catch {
    // Storage unavailable: the choice holds while the library is open.
  }
}

/** A drill's details on one line: minutes, players and ages ("10 min · 6 pel. · 10–12 v"). */
function drillMeta(t: ReturnType<typeof useTranslation>['t'], drill: Drill): string {
  const range = playerRangeText(drill);
  return [
    drill.durationMinutes > 0 ? t('training.drills.minutesShort', '{{n}} min', { n: drill.durationMinutes }) : null,
    range ? t('training.drills.playersShort', '{{range}} pl.', { range }) : null,
    drillAgeLabel(t, drill) || null,
  ]
    .filter(Boolean)
    .join(' · ');
}

const FAVORITE_MARK = (
  <span className="absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-full bg-black/60" data-testid="drill-card-star">
    <HiStar className="h-4 w-4 text-action" aria-hidden="true" />
  </span>
);

/**
 * One drill as a card (r33 T1, option E1): the picture in the same 2:3 frame on every card (the whole
 * pitch, the surface across the frame; no picture = the sport's surface with the type's glyph and
 * name), then the name on one line and the details on one line, so every card is the same height.
 */
function DrillCard({ drill, starter, onOpen }: { drill: Drill; starter: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const meta = drillMeta(t, drill);
  return (
    <li className="drill-card s1-raised min-w-0 overflow-hidden" data-testid={starter ? 'starter-card' : 'drill-card'}>
      <button
        type="button"
        onClick={onOpen}
        className="flex h-full w-full min-w-0 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
        aria-label={t('training.starter.open', 'Open: {{name}}', { name: drill.name })}
      >
        <span className="relative block w-full">
          <DrillPicture shape="frame" className="w-full" diagram={drill.diagram} court={drill.gameType} label={categoryLabel(t, drill.category)} kind={drill.category} />
          {drill.isFavorite && FAVORITE_MARK}
        </span>
        <span className="flex min-w-0 flex-col px-3 pt-2 pb-3">
          <span className="block truncate font-display text-[18px] font-extrabold leading-[1.15] text-ink" data-testid="drill-card-name">{drill.name}</span>
          {/* T25 (owner 2026-12-18): two lines reserved for the details on every card (the same height
              with or without them); "…" only past two lines. */}
          <span className="mt-0.5 line-clamp-2 min-h-[2.6em] break-words text-[13px] leading-[1.3] text-ink-3" data-testid="drill-card-meta">{meta}</span>
        </span>
      </button>
    </li>
  );
}

/** One drill as a list row (r33 T5): a small 2:3 picture, the name, the details and the themes (each one line). */
function DrillRow({ drill, starter, onOpen }: { drill: Drill; starter: boolean; onOpen: () => void }) {
  const { t } = useTranslation();
  const meta = drillMeta(t, drill);
  const themes = (drill.focusTags ?? []).map((tag) => focusTagLabel(t, tag)).join(', ');
  return (
    <li className="drill-card s1-raised min-w-0 overflow-hidden" data-testid={starter ? 'starter-row' : 'drill-row'}>
      <button
        type="button"
        onClick={onOpen}
        className="flex w-full min-w-0 items-center gap-3 p-2 pr-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
        aria-label={t('training.starter.open', 'Open: {{name}}', { name: drill.name })}
      >
        <span className="relative block w-[56px] flex-shrink-0">
          <DrillPicture shape="frame" className="w-full" diagram={drill.diagram} court={drill.gameType} kind={drill.category} fallbackWidth={56} />
        </span>
        <span className="flex min-w-0 flex-1 flex-col">
          <span className="flex min-w-0 items-center gap-1.5">
            <span className="block min-w-0 truncate font-display text-[18px] font-extrabold leading-[1.15] text-ink" data-testid="drill-row-name">{drill.name}</span>
            {drill.isFavorite && <HiStar className="h-4 w-4 flex-shrink-0 text-action" role="img" aria-label={t('training.drills.favorite', 'Favourite')} data-testid="drill-card-star" />}
          </span>
          {meta && <span className="mt-0.5 line-clamp-2 break-words text-[13px] leading-[1.3] text-ink-3" data-testid="drill-row-meta">{meta}</span>}
          {themes && <span className="block truncate text-[13px] leading-[1.3] text-ink-2" data-testid="drill-row-themes">{themes}</span>}
        </span>
      </button>
    </li>
  );
}

export default function DrillLibrary({ section: sectionProp, onSectionChange, initialSection = 'own', onAddToNewSession, locale, newRequest }: DrillLibraryProps) {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const { drills, isLoading, isError, save, remove } = useDrills();
  // The caller's section (the first-open card asks for the starter drills) is read like an old
  // "Näytä" choice: 'starter' = the Valmiit chip on.
  const [filters, setFilters] = useState<LibraryFilters>(() => normalizeLibraryFilters({ source: (sectionProp ?? initialSection) === 'starter' ? 'starter' : 'all' }));
  // The caller asks for the starter drills (the first-open card): the Valmiit chip follows.
  // (Adjusted while rendering, on a change of the prop: no effect round.)
  const [seenSection, setSeenSection] = useState(sectionProp);
  if (sectionProp !== seenSection) {
    setSeenSection(sectionProp);
    if (sectionProp === 'starter' && !(filters.views.length === 1 && filters.views[0] === 'starter')) setFilters({ ...filters, views: ['starter'] });
  }
  const changeFilters = (next: LibraryFilters) => {
    setFilters(next);
    const asked: DrillSection = next.views.length === 1 && next.views[0] === 'starter' ? 'starter' : 'own';
    if (onSectionChange && asked !== (sectionProp ?? 'own')) onSectionChange(asked);
  };
  const [query, setQuery] = useState('');
  /** The search is open across the row (a magnifier while closed); a search typed keeps it open. */
  const [searchWanted, setSearchOpen] = useState(false);
  const searchOpen = searchWanted || query.trim() !== '';
  const searchRef = useRef<HTMLInputElement>(null);
  const searchButtonRef = useRef<HTMLButtonElement>(null);
  /** Where the focus goes after the search opened or closed (only after the coach's own tap). */
  const focusAfter = useRef<'search' | 'button' | null>(null);
  useEffect(() => {
    const target = focusAfter.current;
    focusAfter.current = null;
    if (target === 'search') searchRef.current?.focus();
    else if (target === 'button') searchButtonRef.current?.focus();
  }, [searchOpen]);
  const openSearch = () => {
    focusAfter.current = 'search';
    setSearchOpen(true);
  };
  const closeSearch = () => {
    focusAfter.current = 'button';
    setQuery('');
    setSearchOpen(false);
  };
  const [filtering, setFiltering] = useState(false);
  const [layout, setLayout] = useState<DrillLayout>(readDrillLayout);
  const switchLayout = () => {
    const next: DrillLayout = layout === 'grid' ? 'list' : 'grid';
    setLayout(next);
    writeDrillLayout(next);
  };
  // Fix C: a starred starter drill reads as a favourite everywhere in the library (the star on its card,
  // Suosikit); the stars are kept in the training settings, the starter drills themselves never change.
  const { favoriteStarters, toggleFavoriteStarter } = useTrainingSettings();
  // The coach's sports (owner r18): the starter drills are the "Laji" filter's sport's (futsal: the
  // indoor ones on the futsal floor), else (Kaikki) the coach's main sport's.
  const sports = useCoachSports();
  const sport: GameType = filters.sport === 'all' ? sports.main : filters.sport;
  const starters = useMemo(() => {
    const starred = new Set(favoriteStarters);
    return starterDrillsFor(i18n?.language, sport).map((d) => (starred.has(d.id) ? { ...d, isFavorite: true } : d));
  }, [i18n?.language, favoriteStarters, sport]);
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
  const view = libraryViewOf(filters.views);
  const showOwn = view.showOwn;
  const showStarters = view.showStarters;
  const rowRef = useRef<HTMLDivElement>(null);
  const viewsRef = useRef<HTMLDivElement>(null);
  const [chipsBelow, setChipsBelow] = useState(false);
  // The chips' own width (each chip keeps its width) against the room the icons leave in the row.
  useEffect(() => {
    const row = rowRef.current;
    if (!row || typeof ResizeObserver === 'undefined') return;
    const GAP = 6;
    const check = () => {
      const views = viewsRef.current;
      if (!views) return;
      const chips = [...views.children] as HTMLElement[];
      const need = chips.reduce((w, c) => w + c.offsetWidth, 0) + GAP * Math.max(0, chips.length - 1);
      const others = ([...row.children] as HTMLElement[]).filter((c) => c !== views && c.getAttribute('aria-hidden') !== 'true');
      const room = row.clientWidth - others.reduce((w, c) => w + c.offsetWidth, 0) - GAP * others.length;
      setChipsBelow(need > room + 1);
    };
    check();
    const ro = new ResizeObserver(check);
    ro.observe(row);
    if (viewsRef.current) ro.observe(viewsRef.current);
    return () => ro.disconnect();
  }, [searchOpen, chipsBelow]);
  const noOwnYet = !isLoading && !isError && drills.length === 0;
  // T26 (owner 2026-12-18): the own-drills card only with no own drills at all, in "Kaikki" with no
  // search and no filter (the starter drills are then right below it). Anything narrower that finds
  // nothing shows the usual no-results line.
  const showOwnEmpty = noOwnYet && filters.views.length === 0 && filterCount === 0 && !query.trim();
  // Suosikit only once there is a favourite (or while it is on: it can always be let go).
  const viewChips = LIBRARY_VIEWS.filter((v) => v !== 'favorites' || anyFavorite || filters.views.includes('favorites'));

  // Final review S2: the phone's back closes an open search (and lets its words go) instead of leaving the app.
  useModalHardwareBack(searchOpen, closeSearch);
  // The phone's back answers an open delete question ("keep it"); the question has no back handling of its own.
  useModalHardwareBack(!!deleting, () => {
    setDeleting(null);
    return false;
  });

  /**
   * Saves an own drill. A new, edited, copied (Monista / Kopioi omaksi) or AI-drafted drill is
   * then shown (owner r11 bug: it stayed hidden until the filters were touched, e.g. when the
   * library was on the starter drills): when the search, the view chips or the filters would hide
   * it, they are all let go (the search closes). A star tapped on a card (`reveal` false) leaves
   * the view as it is.
   */
  const saveDrill = async (drill: Drill, reveal = true): Promise<boolean> => {
    const saved = await save(drill);
    if (!saved) {
      showToast(t('training.drills.saveFailed', 'Could not save the drill. Try again.'), 'error');
      return false;
    }
    if (reveal && filterLibrary([saved], NONE_STARTERS, filters, query, tagLabel).own.length === 0) {
      setQuery('');
      setSearchOpen(false);
      changeFilters(NO_FILTERS);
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

  // A new drill is of the filter's sport, else the coach's main sport (owner r18).
  const startManual = () => setEditing({ drill: newDrill(sport), isNew: true });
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

  /** The filters that are on, as one summary line ("Suodattimet: 10–12 v, enintään 10 min"). */
  const summaryParts = [
    filters.age ? ageLabel(t, parseAgeKey(filters.age)) : null,
    filters.players ? t('training.drills.playersN', '{{n}} players', { n: filters.players }) : null,
    filters.minutes ? lowerFirst(minutesLabel(t, filters.minutes)) : null,
    filters.shelf ? lowerFirst(shelfLabel(t, filters.shelf)) : null,
    filters.tag ? (FIXED_TAGS.has(filters.tag) ? lowerFirst(focusTagLabel(t, filters.tag)) : filters.tag) : null,
  ].filter((x): x is string => !!x);
  const clearFilters = () => changeFilters(clearedFilters(filters));

  const sectionTitle = (text: string, count: number) => (
    <h3 className="flex items-baseline gap-2 px-1 font-display text-[20px] font-extrabold leading-tight text-ink">
      {text}
      <span className="font-ui text-[13px] font-semibold text-ink-3">{count}</span>
    </h3>
  );

  // r38 A5: with large text the view chips no longer fit beside the icons ("Valmiit" was cut off or
  // scrolled out of sight): then they take a row of their own under the icons.
  const viewsGroup = (
          <div role="group" aria-label={t('training.library.show', 'Show')} ref={viewsRef}
            className={`no-scrollbar flex min-w-0 items-center gap-1.5 ${chipsBelow ? 'flex-wrap' : 'flex-1 overflow-x-auto'}`}
            data-testid="drill-views"
            data-below={chipsBelow ? 'true' : undefined}
          >
            {viewChips.map((v) => {
              const on = filters.views.includes(v);
              const label = viewLabel(t, v);
              return (
                <button
                  key={v}
                  type="button"
                  aria-pressed={on}
                  onClick={() => changeFilters({ ...filters, views: toggleView(filters.views, v) })}
                  // Suosikit is a star alone under 380 px: the name stays its accessible name.
                  aria-label={v === 'favorites' ? label : undefined}
                  className={`${on ? chipSelectedStyle : chipStyle} min-h-10! flex-shrink-0 whitespace-nowrap px-3! ${v === 'favorites' ? 'max-[379px]:w-10 max-[379px]:justify-center max-[379px]:px-0!' : ''}`}
                  data-testid={`drill-view-${v}`}
                >
                  {v === 'favorites' && <HiStar className="h-[18px] w-[18px] min-[380px]:hidden" aria-hidden="true" />}
                  <span className={v === 'favorites' ? 'max-[379px]:hidden' : undefined}>{label}</span>
                </button>
              );
            })}
          </div>
  );

  return (
    <>
      <div className="flex flex-col gap-3" data-testid="drill-library">
        {/*
          One row (r13 option A2): the magnifier, the view chips, "Suodata" and (without the host's
          "+") "+" (a new drill). The open search takes the row; its x brings the chips back.
        */}
        <div ref={rowRef} className="flex items-center gap-1.5" data-testid="drill-library-row">
          {searchOpen ? (
            <SearchField ref={searchRef} t={t} value={query} onChange={setQuery} onClose={closeSearch} testId="drill-search" />
          ) : (
            <>
              <button
                ref={searchButtonRef}
                type="button"
                onClick={openSearch}
                aria-label={t('training.drills.searchLabel', 'Search drills')}
                className={`s1-raised ${ROW_ICON_BUTTON}`}
                data-testid="drill-search-open"
              >
                <HiMagnifyingGlass className="h-[22px] w-[22px]" aria-hidden="true" />
              </button>
              {chipsBelow ? <div className="min-w-0 flex-1" aria-hidden="true" /> : viewsGroup}
            </>
          )}
          {/* Kortit / Lista (r33 T5): the icon shows the layout a press switches to. */}
          <button
            type="button"
            onClick={switchLayout}
            aria-label={layout === 'grid' ? t('training.library.showList', 'Show as a list') : t('training.library.showGrid', 'Show as cards')}
            title={layout === 'grid' ? t('training.library.showList', 'Show as a list') : t('training.library.showGrid', 'Show as cards')}
            className={`s1-raised ${ROW_ICON_BUTTON}`}
            data-testid="drill-layout-toggle"
            data-layout={layout}
          >
            {layout === 'grid' ? <HiOutlineListBullet className="h-6 w-6" aria-hidden="true" /> : <HiOutlineSquares2X2 className="h-6 w-6" aria-hidden="true" />}
          </button>
          <button
            type="button"
            onClick={() => setFiltering(true)}
            aria-label={filterCount > 0 ? t('training.library.filterOn', 'Filter ({{count}} on)', { count: filterCount }) : t('training.library.filter', 'Filter')}
            title={t('training.library.filter', 'Filter')}
            className={`s1-raised ${ROW_ICON_BUTTON} ${filterCount > 0 ? 'text-action! shadow-[inset_0_0_0_1.5px_var(--color-action)]' : ''}`}
            data-testid="drill-filter-open"
            data-on={filterCount > 0 ? 'true' : undefined}
          >
            <HiOutlineAdjustmentsHorizontal className="h-6 w-6" aria-hidden="true" />
            {filterCount > 0 && (
              <span
                className="absolute -right-[3px] -top-[3px] flex h-5 min-w-5 items-center justify-center rounded-full bg-action px-[5px] text-[12px] font-extrabold text-on-action shadow-[0_0_0_2px_var(--color-carbon)]"
                aria-hidden="true"
                data-testid="drill-filter-count"
              >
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

        {chipsBelow && !searchOpen && viewsGroup}

        {/* "Laji" (owner r19): every coach, in view under the row - the starter drills follow it (futsal: the indoor ones). */}
        <SportChoice<SportFilter>
          t={t}
          value={filters.sport}
          onPick={(sport) => changeFilters({ ...filters, sport })}
          label={t('training.sport.label', 'Sport')}
          all={t('training.library.any', 'All')}
          testId="drill-library-sport"
        />

        {summaryParts.length > 0 && (
          <div className="-mt-1 flex min-h-8 items-center gap-1.5 pl-1" data-testid="drill-filter-summary">
            <p className="min-w-0 flex-1 truncate text-[13px] text-ink-3">
              {t('training.library.summary', 'Filters:')} <span className="font-semibold text-ink-2">{summaryParts.join(', ')}</span>
            </p>
            <button
              type="button"
              onClick={clearFilters}
              aria-label={t('training.library.clearFilters', 'Clear the filters')}
              className="-my-1.5 flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="drill-filter-summary-clear"
            >
              <span className="flex h-8 w-8 items-center justify-center rounded-full bg-white/[0.06] text-ink-2" aria-hidden="true">
                <HiXMark className="h-4 w-4" />
              </span>
            </button>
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

        {/* T26: no own drills yet = a compact card (no big icon) and the way to make one. */}
        {showOwnEmpty && (
          <div className="s1-list flex flex-col items-center gap-2 px-5 py-4 text-center" data-testid="drill-empty">
            <h3 className="text-[17px] font-semibold leading-snug text-ink">{t('training.drills.emptyTitle', 'No drills of your own yet')}</h3>
            <p className="max-w-[34ch] text-sm leading-relaxed text-ink-3">
              {t('training.drills.emptyBody', 'Make your own or start from a ready drill below.')}
            </p>
            <button type="button" onClick={startNew} className={`${primaryButtonStyle} mt-1 min-h-12`} data-testid="drill-new-first">
              {t('training.drills.createFirst', 'Add your own drill')}
            </button>
          </div>
        )}
        {showOwn && shown.own.length > 0 && (
          <section className="flex flex-col gap-2" data-testid="drill-own-section">
            {sectionTitle(t('training.drills.ownTitle', 'Your drills'), shown.own.length)}
            <ul className={layout === 'grid' ? GRID_CLASS : LIST_CLASS} aria-label={t('training.drills.ownTitle', 'Your drills')}>
              {shown.own.map((d) =>
                layout === 'grid' ? (
                  <DrillCard key={d.id} drill={d} starter={false} onOpen={() => setOpen({ id: d.id, starter: false })} />
                ) : (
                  <DrillRow key={d.id} drill={d} starter={false} onOpen={() => setOpen({ id: d.id, starter: false })} />
                ),
              )}
            </ul>
          </section>
        )}

        {/* MatchOps starter drills */}
        {showStarters && shown.starters.length > 0 && (
          <section className="flex flex-col gap-2" data-testid="starter-drills">
            {sectionTitle(t('training.starter.title', 'Starter drills'), shown.starters.length)}
            <ul className={layout === 'grid' ? GRID_CLASS : LIST_CLASS} aria-label={t('training.starter.title', 'Starter drills')}>
              {shown.starters.map((d) =>
                layout === 'grid' ? (
                  <DrillCard key={d.id} drill={d} starter onOpen={() => setOpen({ id: d.id, starter: true })} />
                ) : (
                  <DrillRow key={d.id} drill={d} starter onOpen={() => setOpen({ id: d.id, starter: true })} />
                ),
              )}
            </ul>
          </section>
        )}

        {resultCount === 0 && !isLoading && !showOwnEmpty && (
          <div className="flex flex-col items-center gap-4 py-10 text-center" data-testid="drill-no-results">
            <p className="text-[16px] text-ink-2">{t('training.drills.noResults', 'No drills match.')}</p>
            {(filterCount > 0 || filters.views.length > 0 || !!query.trim()) && (
              <button
                type="button"
                className={secondaryButtonStyle}
                onClick={() => {
                  setQuery('');
                  setSearchOpen(false);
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
            gameType={sport}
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
