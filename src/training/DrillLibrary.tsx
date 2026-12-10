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
  HiOutlineSparkles,
  HiOutlineCamera,
  HiOutlinePencilSquare,
} from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useToast } from '@/contexts/ToastProvider';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  chipSelectedStyle,
  chipStyle,
  iconButtonCancelStyle,
  iconButtonDangerStyle,
  iconButtonEditStyle,
  primaryButtonStyle,
  searchInputStyle,
  secondaryButtonStyle,
  segmentSelectedStyle,
  segmentStyle,
  segmentTrackStyle,
  subtextStyle,
} from '@/styles/modalStyles';
import { AgeFilterSelect, ageFilterOptions, chipSelectClass } from './DrillPicker';
import BodyLayer from './BodyLayer';
import ChoiceSheet from './ChoiceSheet';
import { DrillDiagramThumb } from './DrillDiagramBoard';
import DrillEditor, { ageLabel, categoryLabel, drillAgeLabel, focusTagLabel, shelfLabel, type AiDrillDraftInfo } from './DrillEditor';
import DrillSketchSheet, { EMPTY_SKETCH, type SketchState } from './DrillSketchSheet';
import { useAiProviderState } from '@/utils/aiProvider';
import {
  AGE_PRESETS,
  ageKey,
  copyStarterDrill,
  drillAgeRange,
  duplicateDrill,
  filterByAge,
  filterDrills,
  newDrill,
  parseAgeKey,
  playerRangeText,
  tagsIn,
} from './drillLibrary';
import { DRILL_SHELVES, matchesPickerQuery, shelfOf, type DrillShelf } from './drillBrowse';
import { getStarterDrills } from './starterDrills';
import StarterDrillView from './StarterDrillView';
import { useDrills } from './useDrills';
import { TRAINING_LIMITS, type Drill } from './types';

/**
 * Harjoitteet: the coach's own drill library, shown in place as Treenit's
 * "Harjoitteet" segment (phase 1 S, owner 2026-12-10; it was a full-screen
 * modal behind a "Harjoitteet" row). Search, filter by type or favourites,
 * and per drill: open to edit, favourite, duplicate, delete (asks first).
 *
 * "+ Uusi harjoite" is the one way in to a new drill: with the AI connected
 * (labs, consent, key) it opens a sheet - Käsin · Luonnoksesta (AI) · Kuvasta
 * (AI); without it there is only one way, so the editor opens at once (a
 * one-row sheet would be a wasted tap). A new drill is stored only when saved
 * with a name.
 *
 * A second view lists the MatchOps starter drills (MatchOps-perusharjoitteet,
 * plan A6c): read-only, filtered by age (#31), each opening a read-only view
 * whose "Kopioi omaksi" saves an editable own copy and opens it.
 *
 * Lazily loaded from the Training tab. Its full-screen surfaces (the drill
 * editor, a starter drill, the AI sketch, the delete question) are portalled
 * to the body: Home's tab content is its own stacking context (BodyLayer).
 */

export type DrillSection = 'own' | 'starter';

interface DrillLibraryProps {
  /** Own drills or the starter drills, when the caller holds the choice (Treenit's first-open card opens the starters). */
  section?: DrillSection;
  onSectionChange?: (section: DrillSection) => void;
  /** Which view shows first when the library holds the choice itself. */
  initialSection?: DrillSection;
}

const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-11! flex-shrink-0 whitespace-nowrap`;
const CHIP_ROW = '-mx-4 flex gap-2 overflow-x-auto px-4 pb-1 sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0';

/** The house search field with its own clear button (no browser-blue ×, X7). */
function SearchField({ t, value, onChange, testId }: { t: ReturnType<typeof useTranslation>['t']; value: string; onChange: (v: string) => void; testId: string }) {
  return (
    <label className="relative block">
      <span className="sr-only">{t('training.drills.searchLabel', 'Search drills')}</span>
      <HiMagnifyingGlass className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
      <input
        type="search"
        value={value}
        onChange={(e) => onChange(e.target.value)}
        placeholder={t('training.drills.searchPlaceholder', 'Search drills…')}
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

/** The player-count filter's choices. */
const PLAYER_OPTIONS = Array.from({ length: 30 }, (_, i) => i + 1).filter((n) => n <= TRAINING_LIMITS.PLAYERS_MAX);


export default function DrillLibrary({ section: sectionProp, onSectionChange, initialSection = 'own' }: DrillLibraryProps) {
  const { t, i18n } = useTranslation();
  const { showToast } = useToast();
  const { drills, isLoading, isError, save, remove } = useDrills();
  const [ownSection, setOwnSection] = useState<DrillSection>(initialSection);
  const section = sectionProp ?? ownSection;
  const setSection = (next: DrillSection) => {
    setOwnSection(next);
    onSectionChange?.(next);
  };
  // The age filter (#31), shared by both views: an ageKey, '' = all ages. The library has no practice: it starts on all.
  const [ageValue, setAgeValue] = useState('');
  const age = useMemo(() => parseAgeKey(ageValue), [ageValue]);
  const ageOptions = useMemo(() => ageFilterOptions(t), [t]);
  const [starterOpen, setStarterOpen] = useState<Drill | null>(null);
  const [copying, setCopying] = useState(false);
  const starters = useMemo(() => getStarterDrills(i18n?.language), [i18n?.language]);
  // The editor's most used themes (P): the coach's drills and the starter drills.
  const themeLibrary = useMemo(() => [...drills, ...starters], [drills, starters]);
  const [query, setQuery] = useState('');
  // Browse category (#14): the same categories as "Lisää harjoite".
  const [shelf, setShelf] = useState<DrillShelf | null>(null);
  const [favoritesOnly, setFavoritesOnly] = useState(false);
  const [tag, setTag] = useState<string | null>(null);
  const [players, setPlayers] = useState<number | null>(null);
  const [editing, setEditing] = useState<{ drill: Drill; isNew: boolean; ai?: AiDrillDraftInfo } | null>(null);
  // "Luonnostele (AI)" (#35): only while the coach's own AI is connected (labs, consent, key).
  const ai = useAiProviderState();
  const [sketching, setSketching] = useState(false);
  /** "+ Uusi harjoite": the ways to start (only while the AI is connected). */
  const [choosingNew, setChoosingNew] = useState(false);
  // The last sketch stays until the library closes, so a discarded draft can be sketched again.
  const [lastSketch, setLastSketch] = useState<SketchState>(EMPTY_SKETCH);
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
  const anyAge = drills.some((d) => drillAgeRange(d) !== null);
  const filtered = !!query.trim() || !!shelf || favoritesOnly || !!tag || !!players || !!age;
  const resetFilters = () => {
    setQuery('');
    setShelf(null);
    setFavoritesOnly(false);
    setTag(null);
    setPlayers(null);
    setAgeValue('');
  };
  // Drills for other ages are left out, those that suit the age first; never an empty list because of the age (#31).
  const ownAged = useMemo(() => filterByAge(shown, age), [shown, age]);

  const startersAged = useMemo(
    () => filterByAge(starters.filter((d) => (!shelf || shelfOf(d) === shelf) && matchesPickerQuery(d, query, tagLabel)), age),
    [starters, age, query, shelf, tagLabel],
  );
  const starterShelves = useMemo(() => DRILL_SHELVES.filter((x) => starters.some((d) => shelfOf(d) === x)), [starters]);

  // The phone's back answers an open delete question ("keep it"); the question has no back handling of its own.
  useModalHardwareBack(!!deleting, () => {
    setDeleting(null);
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

  const startManual = () => setEditing({ drill: newDrill(), isNew: true });
  /** "+ Uusi harjoite": the sheet while the AI is connected, else straight to the editor. */
  const startNew = () => (ai.connected ? setChoosingNew(true) : startManual());
  /** Luonnoksesta (AI) opens the sketch on the pen, Kuvasta (AI) on the photo; the last sketch is kept. */
  const startSketch = (mode: 'draw' | 'photo') => {
    setLastSketch((s) => ({ ...s, mode }));
    setSketching(true);
  };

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

  // A view switch, not an action: the house segmented control (X3).
  const sectionTab = (on: boolean) => `${on ? segmentSelectedStyle : segmentStyle} py-1.5 leading-tight`;

  return (
    <>
      <div className="flex flex-col gap-3" data-testid="drill-library">
          {section === 'own' && drills.length > 0 && (
            <button type="button" onClick={startNew} className={`${primaryButtonStyle} w-full min-h-[52px] text-base`} data-testid="drill-new">
              <HiPlus className="h-5 w-5" aria-hidden="true" />
              {t('training.drills.new', 'New drill')}
            </button>
          )}
          {/* Own drills | MatchOps starter drills */}
          <div role="group" aria-label={t('training.drills.show', 'Show')} className={segmentTrackStyle}>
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
              drills={startersAged.drills}
              ageFellBack={startersAged.fellBack}
              ageValue={ageValue}
              onAge={setAgeValue}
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
              {t('training.drills.loadFailed', 'Could not load your drills. Try again later.')}
            </p>
          )}

          {!isLoading && !isError && drills.length === 0 ? (
            /* Empty state: what a drill is, and one way forward. */
            <div className="flex flex-col items-center gap-3 px-6 py-10 text-center" data-testid="drill-empty">
              <HiOutlineClipboardDocumentList className="h-11 w-11 text-ink-2" aria-hidden="true" />
              <h3 className="text-lg font-semibold leading-snug text-ink">{t('training.drills.emptyTitle', 'No drills yet')}</h3>
              <p className="max-w-[34ch] text-sm leading-relaxed text-ink-3">
                {t(
                  'training.drills.emptyBody',
                  'Save the drills you use: minutes, key points and a quick picture of the field. You can then build your practice sessions from them.',
                )}
              </p>
              <button
                type="button"
                onClick={startNew}
                className={`${primaryButtonStyle} mt-2 min-h-12`}
                data-testid="drill-new-first"
              >
                <HiPlus className="h-5 w-5" aria-hidden="true" />
                {t('training.drills.createFirst', 'Create your first drill')}
              </button>
              <button
                type="button"
                onClick={() => setSection('starter')}
                className={`${secondaryButtonStyle} min-h-12`}
                data-testid="drill-browse-starters"
              >
                {t('training.starter.browse', 'Browse the starter drills')}
              </button>
            </div>
          ) : (
            <>
              {/* Search */}
              <SearchField t={t} value={query} onChange={setQuery} testId="drill-search" />

              {/* Filters: all, favourites, the types present */}
              {(shelves.length > 1 || anyFavorite) && (
                <div role="group" aria-label={t('training.drills.filter', 'Filter')} className={CHIP_ROW}>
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

              {/* Ages (#31), focus tags and player count */}
              {(tags.length > 0 || anyCount || anyAge) && (
                <div className={`${CHIP_ROW} items-center`}>
                  {anyAge && <AgeFilterSelect value={ageValue} onChange={setAgeValue} options={ageOptions} testId="drill-age-filter" />}
                  {anyCount && (
                    <label className="relative flex-shrink-0">
                      <span className="sr-only">{t('training.drills.playersFilter', 'Players')}</span>
                      <select
                        value={players ?? ''}
                        onChange={(e) => setPlayers(e.target.value ? Number(e.target.value) : null)}
                        className={chipSelectClass(!!players)}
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
                    <div role="group" aria-label={t('training.drills.focus', 'Themes')} className="flex gap-2 sm:flex-wrap">
                      {tags.map((x) => (
                        <button key={x} type="button" className={chip(tag === x)} aria-pressed={tag === x} onClick={() => setTag(tag === x ? null : x)}>
                          {focusTagLabel(t, x)}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}

              {ownAged.fellBack && (
                <p className={`${subtextStyle} px-1`} role="status" data-testid="drill-age-note">
                  {t('training.picker.ageNone', 'No drills for {{ages}} – showing all.', { ages: ageLabel(t, age) })}
                </p>
              )}
              {shown.length === 0 && !isLoading ? (
                <div className="flex flex-col items-center gap-4 py-12 text-center" data-testid="drill-no-results">
                  <p className="text-[16px] text-ink-2">{t('training.drills.noResults', 'No drills match.')}</p>
                  {filtered && (
                    <button type="button" className={secondaryButtonStyle} onClick={resetFilters}>
                      {t('training.drills.showAll', 'Show all')}
                    </button>
                  )}
                </div>
              ) : (
                <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4" aria-label={t('training.drills.title', 'Drills')}>
                  {ownAged.drills.map((d) => (
                    <li key={d.id} className="s1-raised flex h-full min-w-0 flex-col rounded-[20px] p-2.5" data-testid="drill-card">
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
                          {drillAgeRange(d) && <span className="block truncate text-[13px] text-ink-3">{drillAgeLabel(t, d)}</span>}
                        </span>
                      </button>
                      <div className="mt-auto flex items-center justify-between pt-1">
                        <button
                          type="button"
                          className={iconButtonEditStyle}
                          aria-pressed={d.isFavorite}
                          aria-label={t('training.drills.favoriteOf', 'Favourite: {{name}}', { name: d.name })}
                          onClick={() => toggleFavorite(d)}
                          data-testid="drill-card-favorite"
                        >
                          {d.isFavorite ? <HiStar className="h-5 w-5 text-action" aria-hidden="true" /> : <HiOutlineStar className="h-5 w-5" aria-hidden="true" />}
                        </button>
                        <button
                          type="button"
                          className={iconButtonEditStyle}
                          aria-label={t('training.drills.duplicateOf', 'Duplicate: {{name}}', { name: d.name })}
                          onClick={() => void duplicate(d)}
                          data-testid="drill-card-duplicate"
                        >
                          <HiOutlineDocumentDuplicate className="h-5 w-5" aria-hidden="true" />
                        </button>
                        <button
                          type="button"
                          className={iconButtonDangerStyle}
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

      <BodyLayer>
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
              hint: t('training.newDrill.sketchHint', 'Sketch or dictate it, and the AI drafts the drill'),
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

      {starterOpen && (
        <StarterDrillView drill={starterOpen} copying={copying} onCopy={() => void copyStarter(starterOpen)} onClose={() => setStarterOpen(null)} />
      )}

      {sketching && (
        <DrillSketchSheet
          initial={lastSketch}
          onChange={setLastSketch}
          onResult={(result, sketch) => {
            setSketching(false);
            setSection('own');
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
          onSave={saveDrill}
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

const ageChip = chip;

/** MatchOps-perusharjoitteet: read-only cards by age group; a card opens the drill, "Kopioi omaksi" copies it. */
function StarterSection({
  t,
  drills,
  ageFellBack,
  ageValue,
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
  ageFellBack: boolean;
  /** An ageKey ('' = all ages). */
  ageValue: string;
  onAge: (age: string) => void;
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
        <h3 id="starter-drills-title" className="font-display text-[22px] font-bold leading-tight text-ink">
          {t('training.starter.title', 'MatchOps starter drills')}
        </h3>
        <p className={subtextStyle}>
          {t('training.starter.intro', "MatchOps' own basic drills. Read-only: copy one to your drills to change it.")}
        </p>
      </div>
      <SearchField t={t} value={query} onChange={onQuery} testId="starter-search" />
      <div role="group" aria-label={t('training.starter.ageFilter', 'Age group')} className={CHIP_ROW}>
        {/* Two chip rows: each "all" chip says which row it is (release review U6). */}
        <button type="button" className={ageChip(!ageValue)} aria-pressed={!ageValue} onClick={() => onAge('')} data-testid="starter-age-all">
          {t('training.drills.ageAny', 'All ages')}
        </button>
        {AGE_PRESETS.map((p) => {
          const key = ageKey(p);
          return (
            <button
              key={key}
              type="button"
              className={ageChip(ageValue === key)}
              aria-pressed={ageValue === key}
              onClick={() => onAge(ageValue === key ? '' : key)}
              data-testid={`starter-age-${key}`}
            >
              {ageLabel(t, p)}
            </button>
          );
        })}
      </div>
      {ageFellBack && (
        <p className={subtextStyle} role="status" data-testid="starter-age-note">
          {t('training.picker.ageNone', 'No drills for {{ages}} – showing all.', { ages: ageLabel(t, parseAgeKey(ageValue)) })}
        </p>
      )}
      {shelves.length > 1 && (
        <div role="group" aria-label={t('training.picker.categories', 'Categories')} className={CHIP_ROW}>
          <button type="button" className={ageChip(!shelf)} aria-pressed={!shelf} onClick={() => onShelf(null)} data-testid="starter-shelf-all">
            {t('training.starter.allTypes', 'All types')}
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
            <li key={d.id} className="s1-raised flex h-full min-w-0 flex-col rounded-[20px] p-2.5" data-testid="starter-card">
              <button
                type="button"
                onClick={() => onOpen(d)}
                className="mb-2 flex min-w-0 flex-col gap-2 rounded-[12px] text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                aria-label={t('training.starter.open', 'Open: {{name}}', { name: d.name })}
              >
                {/* Every card keeps the picture's height, so the grid rows line up (L1). */}
                {d.diagram ? (
                  <DrillDiagramThumb diagram={d.diagram} gameType={d.gameType} />
                ) : (
                  <div className="flex aspect-[4/3] w-full items-center justify-center rounded-[10px] bg-white/[0.04]" aria-hidden="true">
                    <HiOutlineClipboardDocumentList className="h-8 w-8 text-ink-3" />
                  </div>
                )}
                <span className="px-1">
                  <span className="line-clamp-2 block font-display text-[18px] font-extrabold leading-[1.1] text-ink">{d.name}</span>
                  <span className="mt-1 block truncate text-[13px] text-ink-3">
                    {t('training.drills.minutesShort', '{{n}} min', { n: d.durationMinutes })}
                    {playerRangeText(d) ? ` · ${t('training.drills.playersShort', '{{range}} pl.', { range: playerRangeText(d) })}` : ''}
                  </span>
                  <span className="block truncate text-[13px] text-ink-3">{drillAgeLabel(t, d)}</span>
                </span>
              </button>
              <button
                type="button"
                onClick={() => onCopy(d)}
                // One line at 320 px (release review U7): the short verb; the full name is the aria-label.
                className={`${secondaryButtonStyle} mt-auto min-h-11! whitespace-nowrap px-3! text-sm!`}
                aria-label={t('training.starter.copyOf', 'Copy to my drills: {{name}}', { name: d.name })}
                title={t('training.starter.copy', 'Copy to my drills')}
                data-testid="starter-card-copy"
              >
                <HiOutlineDocumentDuplicate className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                {t('training.starter.copyCompact', 'Copy')}
              </button>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
