'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  HiMagnifyingGlass,
  HiXMark,
  HiPlus,
  HiOutlineStar,
  HiStar,
  HiOutlineDocumentDuplicate,
  HiOutlineTrash,
  HiOutlineClipboardDocumentList,
} from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useToast } from '@/contexts/ToastProvider';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useModalCloseVisible } from '@/styles/modalStyles';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import DrillEditor, { categoryLabel, focusTagLabel, shelfLabel } from './DrillEditor';
import { copyStarterDrill, duplicateDrill, filterDrills, newDrill, playerRangeText, tagsIn } from './drillLibrary';
import { DRILL_SHELVES, matchesPickerQuery, shelfOf, type DrillShelf } from './drillBrowse';
import { STARTER_AGE_GROUPS, filterByAgeGroup, getStarterDrills } from './starterDrills';
import StarterDrillView, { ageGroupLabel } from './StarterDrillView';
import { useDrills } from './useDrills';
import { TRAINING_LIMITS, type Drill } from './types';

/**
 * Harjoitteet: the coach's own drill library (full screen, portrait). Search,
 * filter by type or favourites, and per drill: open to edit, favourite,
 * duplicate, delete (asks first). "New drill" opens the editor on a blank
 * drill; it is stored only when saved with a name.
 *
 * A second view lists the MatchOps starter drills (MatchOps-perusharjoitteet,
 * plan A6c): read-only, filtered by age group, each opening a read-only view
 * whose "Kopioi omaksi" saves an editable own copy and opens it.
 *
 * Lazily loaded from the Training tab, which only accounts with the
 * `training` flag see.
 */

interface DrillLibraryProps {
  isOpen: boolean;
  onClose: () => void;
}

const chip = (on: boolean) =>
  `h-11 flex-shrink-0 rounded-full px-[18px] text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
    on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2 hover:text-ink'
  }`;

/** The player-count filter's choices. */
const PLAYER_OPTIONS = Array.from({ length: 30 }, (_, i) => i + 1).filter((n) => n <= TRAINING_LIMITS.PLAYERS_MAX);

const iconBtn =
  'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

export default function DrillLibrary({ isOpen, onClose }: DrillLibraryProps) {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const { drills, isLoading, isError, save, remove } = useDrills();
  const [section, setSection] = useState<'own' | 'starter'>('own');
  const [age, setAge] = useState<string | null>(null);
  const [starterOpen, setStarterOpen] = useState<Drill | null>(null);
  const [copying, setCopying] = useState(false);
  const starters = useMemo(() => getStarterDrills(i18n?.language), [i18n?.language]);
  const [query, setQuery] = useState('');
  // Browse category (#14): the same categories as "Lisää harjoite".
  const [shelf, setShelf] = useState<DrillShelf | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  const [players, setPlayers] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ drill: Drill; isNew: boolean } | null>(null);
  const [deleting, setDeleting] = useState<Drill | null>(null);

  const tagLabel = useCallback((x: string) => focusTagLabel(t, x), [t]);
  const shown = useMemo(
    () =>
      filterDrills(drills, { favoritesOnly, tag, players }).filter(
        (d) => (!shelf || shelfOf(d) === shelf) && matchesPickerQuery(d, query, tagLabel),
      ),
    [drills, query, shelf, favoritesOnly, tag, players, tagLabel],
  );
  const shelves = useMemo(() => DRILL_SHELVES.filter((x) => drills.some((d) => shelfOf(d) === x)), [drills]);
  const tags = useMemo(() => tagsIn(drills), [drills]);
  const anyCount = drills.some((d) => d.playersMin !== undefined || d.playersMax !== undefined);
  const anyFavorite = drills.some((d) => d.isFavorite);
  const filtered = !!query.trim() || !!shelf || favoritesOnly || !!tag || !!players;
  const resetFilters = () => {
    setQuery('');
    setShelf(null);
    setFavoritesOnly(false);
    setTag(null);
    setPlayers(null);
  };

  const shownStarters = useMemo(
    () => filterByAgeGroup(starters, age).filter((d) => (!shelf || shelfOf(d) === shelf) && matchesPickerQuery(d, query, tagLabel)),
    [starters, age, query, shelf, tagLabel],
  );
  const starterShelves = useMemo(() => DRILL_SHELVES.filter((x) => starters.some((d) => shelfOf(d) === x)), [starters]);

  const covered = !!editing || !!deleting || !!starterOpen;
  useEscapeToClose(isOpen && !covered, onClose);
  const showClose = useModalCloseVisible();
  // Back answers an open delete question first ("keep it"), then closes the library.
  useModalHardwareBack(isOpen, () => {
    if (deleting) {
      setDeleting(null);
      return true;
    }
    onClose();
    return false;
  });

  const saveDrill = async (drill: Drill): Promise<boolean> => {
    const saved = await save(drill);
    if (!saved) {
      showToast(t('training.drills.saveFailed', 'Could not save the drill. Try again.'), 'error');
      return false;
    }
    return true;
  };

  const toggleFavorite = (drill: Drill) => void saveDrill({ ...drill, isFavorite: !drill.isFavorite });

  const duplicate = async (drill: Drill) => {
    const ok = await saveDrill(duplicateDrill(drill, t('training.drills.copySuffix', '(copy)')));
    if (ok) showToast(t('training.drills.duplicated', 'Copy made.'), 'success');
  };

  const confirmDelete = async () => {
    const target = deleting;
    setDeleting(null);
    if (!target) return;
    const ok = await remove(target.id);
    if (!ok) showToast(t('training.drills.deleteFailed', 'Could not delete the drill. Try again.'), 'error');
  };

  const startNew = () => setEditing({ drill: newDrill(), isNew: true });

  /** "Kopioi omaksi": save an own copy, then open it in the editor among the own drills. */
  const copyStarter = async (drill: Drill) => {
    if (copying) return;
    setCopying(true);
    const copy = copyStarterDrill(drill);
    const ok = await saveDrill(copy);
    setCopying(false);
    if (!ok) return;
    setStarterOpen(null);
    setSection('own');
    showToast(t('training.starter.copied', 'Copied to your drills.'), 'success');
    setEditing({ drill: copy, isNew: false });
  };

  const sectionTab = (on: boolean) =>
    `min-h-11 flex-1 rounded-full px-3 py-1.5 text-[15px] font-semibold leading-tight focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
      on ? 's1-primary' : 'text-ink-2 hover:text-ink'
    }`;

  if (!isOpen) return null;

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="drill-library-title"
        data-testid="drill-library"
        className="s1-canvas fixed inset-0 z-[60] overflow-y-auto font-ui text-ink antialiased"
        style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
        aria-hidden={covered ? true : undefined}
      >
        <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-4 px-4 sm:px-7">
          <div className="flex items-center gap-3">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3">{t('startScreen.tabTraining', 'Training')}</p>
              <h2 id="drill-library-title" className="font-display text-[clamp(32px,6vw,40px)] font-extrabold leading-none">
                {t('training.drills.title', 'Drills')}
              </h2>
            </div>
            {section === 'own' && drills.length > 0 && (
              <button
                type="button"
                onClick={startNew}
                className="s1-primary flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full pl-3.5 pr-5 text-[15px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                data-testid="drill-new"
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
                {t('training.drills.new', 'New drill')}
              </button>
            )}
            {showClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label={t('common.close', 'Close')}
                data-testid="drill-library-close"
                className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              >
                <HiXMark className="h-5 w-5" aria-hidden="true" />
              </button>
            )}
          </div>

          {/* Own drills | MatchOps starter drills */}
          <div role="group" aria-label={t('training.drills.show', 'Show')} className="flex gap-1 rounded-full border border-white/10 bg-surface-2 p-1">
            <button type="button" className={sectionTab(section === 'own')} aria-pressed={section === 'own'} onClick={() => setSection('own')} data-testid="drill-section-own">
              {t('training.drills.ownTitle', 'Your drills')}
            </button>
            <button type="button" className={sectionTab(section === 'starter')} aria-pressed={section === 'starter'} onClick={() => setSection('starter')} data-testid="drill-section-starter">
              {t('training.starter.tab', 'Starter drills')}
            </button>
          </div>

          {section === 'starter' ? (
            <StarterSection
              t={t}
              drills={shownStarters}
              age={age}
              onAge={setAge}
              query={query}
              onQuery={setQuery}
              shelves={starterShelves}
              shelf={shelf}
              onShelf={setShelf}
              onOpen={setStarterOpen}
              onCopy={(d) => void copyStarter(d)}
            />
          ) : (
          <>
          {isError && (
            <p role="alert" className="rounded-2xl bg-surface px-4 py-3 text-[14px] text-ink-2" data-testid="drill-load-error">
              {t('training.drills.loadFailed', 'Could not load your drills. Close and try again.')}
            </p>
          )}

          {!isLoading && !isError && drills.length === 0 ? (
            /* Empty state: what a drill is, and one way forward. */
            <div className="s1-list flex flex-col items-center gap-3 px-6 py-10 text-center" data-testid="drill-empty">
              <HiOutlineClipboardDocumentList className="h-11 w-11 text-ink-2" aria-hidden="true" />
              <h3 className="text-lg font-semibold leading-snug text-ink">{t('training.drills.emptyTitle', 'No drills yet')}</h3>
              <p className="max-w-[34ch] text-sm leading-relaxed text-ink-3">
                {t(
                  'training.drills.emptyBody',
                  'Save the drills you use: minutes, coaching points and a quick picture of the field. You can then build your sessions from them.',
                )}
              </p>
              <button
                type="button"
                onClick={startNew}
                className="s1-primary mt-2 flex h-12 items-center gap-2 rounded-full px-6 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                data-testid="drill-new-first"
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
                {t('training.drills.createFirst', 'Create your first drill')}
              </button>
              <button
                type="button"
                onClick={() => setSection('starter')}
                className="s1-ghost flex h-12 items-center gap-2 rounded-full px-6 text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                data-testid="drill-browse-starters"
              >
                {t('training.starter.browse', 'Browse the starter drills')}
              </button>
            </div>
          ) : (
            <>
              {/* Search */}
              <label className="relative block">
                <span className="sr-only">{t('training.drills.searchLabel', 'Search drills')}</span>
                <HiMagnifyingGlass className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
                <input
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  placeholder={t('training.drills.searchPlaceholder', 'Search drills…')}
                  className="h-12 w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] pl-11 pr-12 text-[16px] text-ink placeholder:text-ink-3 focus:border-action/60 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
                  data-testid="drill-search"
                />
                {query && (
                  <button
                    type="button"
                    onClick={() => setQuery('')}
                    aria-label={t('training.drills.clearSearch', 'Clear search')}
                    className="absolute right-1.5 top-1/2 flex h-9 w-9 -translate-y-1/2 items-center justify-center rounded-full text-ink-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  >
                    <HiXMark className="h-5 w-5" aria-hidden="true" />
                  </button>
                )}
              </label>

              {/* Filters: all, favourites, the types present */}
              {(shelves.length > 1 || anyFavorite) && (
                <div
                  role="group"
                  aria-label={t('training.drills.filter', 'Filter')}
                  className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
                >
                  <button
                    type="button"
                    className={chip(!shelf && !favoritesOnly)}
                    aria-pressed={!shelf && !favoritesOnly}
                    onClick={() => {
                      setShelf(null);
                      setFavoritesOnly(false);
                    }}
                  >
                    {t('training.drills.all', 'All')}
                  </button>
                  {anyFavorite && (
                    <button type="button" className={chip(favoritesOnly)} aria-pressed={favoritesOnly} onClick={() => setFavoritesOnly((f) => !f)}>
                      {t('training.drills.favorites', 'Favourites')}
                    </button>
                  )}
                  {shelves.length > 1 &&
                    shelves.map((c) => (
                      <button
                        key={c}
                        type="button"
                        className={chip(shelf === c)}
                        aria-pressed={shelf === c}
                        onClick={() => setShelf(shelf === c ? null : c)}
                        data-testid={`drill-shelf-${c}`}
                      >
                        {shelfLabel(t, c)}
                      </button>
                    ))}
                </div>
              )}

              {/* Focus tags and player count */}
              {(tags.length > 0 || anyCount) && (
                <div className="-mx-4 flex items-center gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0">
                  {anyCount && (
                    <label className="relative flex-shrink-0">
                      <span className="sr-only">{t('training.drills.playersFilter', 'Players')}</span>
                      <select
                        value={players ?? ''}
                        onChange={(e) => setPlayers(e.target.value ? Number(e.target.value) : null)}
                        className={`h-11 appearance-none rounded-full pl-[18px] pr-[18px] text-[15px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                          players ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2'
                        }`}
                        data-testid="drill-players-filter"
                      >
                        <option value="">{t('training.drills.playersAny', 'Players: any')}</option>
                        {PLAYER_OPTIONS.map((n) => (
                          <option key={n} value={n}>
                            {t('training.drills.playersN', '{{n}} players', { n })}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {tags.length > 0 && (
                    <div role="group" aria-label={t('training.drills.focus', 'Focus')} className="flex gap-2 sm:flex-wrap">
                      {tags.map((x) => (
                        <button key={x} type="button" className={chip(tag === x)} aria-pressed={tag === x} onClick={() => setTag(tag === x ? null : x)}>
                          {focusTagLabel(t, x)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {shown.length === 0 && !isLoading ? (
                <div className="flex flex-col items-center gap-4 py-12 text-center" data-testid="drill-no-results">
                  <p className="text-[16px] text-ink-2">{t('training.drills.noResults', 'No drills match.')}</p>
                  {filtered && (
                    <button
                      type="button"
                      className="s1-ghost h-11 rounded-full px-5 text-[15px] font-semibold"
                      onClick={resetFilters}
                    >
                      {t('training.drills.showAll', 'Show all')}
                    </button>
                  )}
                </div>
              ) : (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label={t('training.drills.title', 'Drills')}>
                  {shown.map((d) => (
                    <li key={d.id} className="s1-raised flex min-w-0 flex-col rounded-[20px] p-2.5" data-testid="drill-card">
                      <button
                        type="button"
                        onClick={() => setEditing({ drill: d, isNew: false })}
                        className="flex min-w-0 flex-col gap-2 rounded-[12px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                        aria-label={t('training.drills.open', 'Edit: {{name}}', { name: d.name })}
                      >
                        {d.diagram ? (
                          <DrillDiagramThumb diagram={d.diagram} gameType={d.gameType} />
                        ) : (
                          <div className="flex aspect-[4/3] w-full items-center justify-center rounded-[10px] bg-surface-2" aria-hidden="true">
                            <HiOutlineClipboardDocumentList className="h-8 w-8 text-ink-3" />
                          </div>
                        )}
                        <span className="px-1">
                          <span className="line-clamp-2 block font-display text-[18px] font-extrabold leading-[1.1] text-ink">{d.name}</span>
                          <span className="mt-1 block truncate text-[13px] text-ink-3">
                            {categoryLabel(t, d.category)}
                            {d.durationMinutes > 0 ? ` · ${t('training.drills.minutesShort', '{{n}} min', { n: d.durationMinutes })}` : ''}
                            {playerRangeText(d) ? ` · ${t('training.drills.playersShort', '{{range}} pl.', { range: playerRangeText(d) })}` : ''}
                          </span>
                        </span>
                      </button>
                      <div className="mt-1 flex items-center justify-between">
                        <button
                          type="button"
                          className={iconBtn}
                          aria-pressed={d.isFavorite}
                          aria-label={t('training.drills.favoriteOf', 'Favourite: {{name}}', { name: d.name })}
                          onClick={() => toggleFavorite(d)}
                          data-testid="drill-card-favorite"
                        >
                          {d.isFavorite ? <HiStar className="h-5 w-5 text-action" aria-hidden="true" /> : <HiOutlineStar className="h-5 w-5" aria-hidden="true" />}
                        </button>
                        <button
                          type="button"
                          className={iconBtn}
                          aria-label={t('training.drills.duplicateOf', 'Duplicate: {{name}}', { name: d.name })}
                          onClick={() => void duplicate(d)}
                          data-testid="drill-card-duplicate"
                        >
                          <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={iconBtn}
                          aria-label={t('training.drills.deleteOf', 'Delete: {{name}}', { name: d.name })}
                          onClick={() => setDeleting(d)}
                          data-testid="drill-card-delete"
                        >
                          <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
                        </button>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </>
          )}
          </>
          )}
        </div>
      </div>

      {starterOpen && (
        <StarterDrillView drill={starterOpen} copying={copying} onCopy={() => void copyStarter(starterOpen)} onClose={() => setStarterOpen(null)} />
      )}

      {editing && (
        <DrillEditor drill={editing.drill} isNew={editing.isNew} onSave={saveDrill} onClose={() => setEditing(null)} />
      )}

      <ConfirmationModal
        isOpen={!!deleting}
        title={t('training.drills.deleteTitle', 'Delete drill?')}
        message={t('training.drills.deleteBody', '"{{name}}" is removed from your drills. Sessions that already use it keep their copy.', {
          name: deleting?.name ?? '',
        })}
        confirmLabel={t('training.drills.delete', 'Delete')}
        variant="danger"
        onConfirm={() => void confirmDelete()}
        onCancel={() => setDeleting(null)}
      />
    </>
  );
}

const ageChip = (on: boolean) =>
  `h-11 flex-shrink-0 rounded-full px-[18px] text-[15px] font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
    on ? 's1-primary' : 'border border-white/10 bg-surface-2 text-ink-2 hover:text-ink'
  }`;

/** MatchOps-perusharjoitteet: read-only cards by age group; a card opens the drill, "Kopioi omaksi" copies it. */
function StarterSection({
  t,
  drills,
  age,
  onAge,
  query,
  onQuery,
  shelves,
  shelf,
  onShelf,
  onOpen,
  onCopy,
}: {
  t: ReturnType<typeof useTranslation>['t'];
  drills: Drill[];
  age: string | null;
  onAge: (age: string | null) => void;
  query: string;
  onQuery: (query: string) => void;
  shelves: readonly DrillShelf[];
  shelf: DrillShelf | null;
  onShelf: (shelf: DrillShelf | null) => void;
  onOpen: (drill: Drill) => void;
  onCopy: (drill: Drill) => void;
}) {
  return (
    <section aria-labelledby="starter-drills-title" className="flex flex-col gap-4" data-testid="starter-drills">
      <div>
        <h3 id="starter-drills-title" className="font-display text-[22px] font-extrabold leading-tight text-ink">
          {t('training.starter.title', 'MatchOps starter drills')}
        </h3>
        <p className="text-[14px] leading-snug text-ink-3">
          {t('training.starter.intro', 'Basic drills by age group, written for MatchOps. Read-only: copy one to your drills to change it.')}
        </p>
      </div>
      <label className="relative block">
        <span className="sr-only">{t('training.drills.searchLabel', 'Search drills')}</span>
        <HiMagnifyingGlass className="pointer-events-none absolute left-4 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
        <input
          type="search"
          value={query}
          onChange={(e) => onQuery(e.target.value)}
          placeholder={t('training.drills.searchPlaceholder', 'Search drills…')}
          className="h-12 w-full rounded-[14px] border border-white/[0.08] bg-[#0b1222] pl-11 pr-4 text-[16px] text-ink placeholder:text-ink-3 focus:border-action/60 focus:outline-none [&::-webkit-search-cancel-button]:hidden"
          data-testid="starter-search"
        />
      </label>
      <div
        role="group"
        aria-label={t('training.starter.ageFilter', 'Age group')}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
      >
        <button type="button" className={ageChip(!age)} aria-pressed={!age} onClick={() => onAge(null)}>
          {t('training.drills.all', 'All')}
        </button>
        {STARTER_AGE_GROUPS.map((a) => (
          <button key={a} type="button" className={ageChip(age === a)} aria-pressed={age === a} onClick={() => onAge(age === a ? null : a)} data-testid={`starter-age-${a}`}>
            {ageGroupLabel(t, a)}
          </button>
        ))}
      </div>
      {shelves.length > 1 && (
        <div
          role="group"
          aria-label={t('training.picker.categories', 'Categories')}
          className="-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0"
        >
          <button type="button" className={ageChip(!shelf)} aria-pressed={!shelf} onClick={() => onShelf(null)}>
            {t('training.drills.all', 'All')}
          </button>
          {shelves.map((x) => (
            <button
              key={x}
              type="button"
              className={ageChip(shelf === x)}
              aria-pressed={shelf === x}
              onClick={() => onShelf(shelf === x ? null : x)}
              data-testid={`starter-shelf-${x}`}
            >
              {shelfLabel(t, x)}
            </button>
          ))}
        </div>
      )}
      {drills.length === 0 ? (
        <p className="py-10 text-center text-[16px] text-ink-2" data-testid="starter-no-results">
          {t('training.drills.noResults', 'No drills match.')}
        </p>
      ) : (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label={t('training.starter.title', 'MatchOps starter drills')}>
          {drills.map((d) => (
            <li key={d.id} className="s1-raised flex min-w-0 flex-col rounded-[20px] p-2.5" data-testid="starter-card">
              <button
                type="button"
                onClick={() => onOpen(d)}
                className="flex min-w-0 flex-col gap-2 rounded-[12px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                aria-label={t('training.starter.open', 'Open: {{name}}', { name: d.name })}
              >
                {d.diagram && <DrillDiagramThumb diagram={d.diagram} gameType={d.gameType} />}
                <span className="px-1">
                  <span className="line-clamp-2 block font-display text-[18px] font-extrabold leading-[1.1] text-ink">{d.name}</span>
                  <span className="mt-1 block truncate text-[13px] text-ink-3">
                    {t('training.drills.minutesShort', '{{n}} min', { n: d.durationMinutes })}
                    {playerRangeText(d) ? ` · ${t('training.drills.playersShort', '{{range}} pl.', { range: playerRangeText(d) })}` : ''}
                  </span>
                  <span className="block truncate text-[13px] text-ink-3">{(d.ageGroups ?? []).map((a) => ageGroupLabel(t, a)).join(', ')}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => onCopy(d)}
                className="s1-ghost mt-2 flex h-11 items-center justify-center gap-1.5 rounded-full px-3 text-[14px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                aria-label={t('training.starter.copyOf', 'Copy to my drills: {{name}}', { name: d.name })}
                data-testid="starter-card-copy"
              >
                <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
                {t('training.starter.copyShort', 'Copy to mine')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
