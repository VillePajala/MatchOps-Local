'use client';

import React, { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiMagnifyingGlass, HiXMark, HiOutlineSignalSlash, HiCheck, HiOutlineEye, HiOutlineExclamationTriangle, HiOutlineAdjustmentsHorizontal, HiOutlineKey, HiOutlineDocumentDuplicate, HiPlus } from 'react-icons/hi2';
import type { TFunction } from 'i18next';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import {
  chipSelectedStyle,
  chipStyle,
  iconButtonCancelStyle,
  searchInputStyle,
  segmentSelectedStyle,
  segmentStyle,
  segmentTrackStyle,
  subtextStyle,
  useModalCloseVisible,
} from '@/styles/modalStyles';
import DrillPicture from '@/training/DrillPicture';
import { conceptThumb } from './conceptDiagram';
import PlaybookPresentation from './PlaybookPresentation';
import PresentationWithAddToNextGame, { type NextGameTarget } from './AddToNextGame';
import PlaybookCodeSheet from './PlaybookCodeSheet';
import {
  FORMAT_KEYS,
  conceptFormatKey,
  formatForTeam,
  formatKeysIn,
  knownPhase,
  matchesQuery,
  phasesIn,
  samePhase,
  type FormatFilter,
  type FormatKey,
  type LibraryTeam,
} from './library';
import { usePlaybooks, type Playbook } from './usePlaybooks';
import type { Concept } from './types';
import { gameThemeKey, sameGameTheme, MAX_GAME_THEMES, type GameTheme } from './gameThemeTypes';
import { resolveGameThemes } from './resolveGameThemes';
import { OWN_PLAYBOOK_ID, newOwnConceptId, type OwnConcept } from './ownConcepts';
import type { OwnConceptHost } from './OwnConceptActions';
import { NewConceptSheet } from './ConceptSheets';
import { newConceptDraft } from './conceptEditorModel';

/** "Uusi pelikonsepti"'s editor: loaded when a coach makes one (the drill editor and the own-concept store). */
const NewOwnConcept = React.lazy(() => import('./NewOwnConcept'));

/**
 * Playbook library (portrait): the account's playbooks as a grid of concept
 * cards - a still picture of the first step, the title and the step count -
 * filtered by format, phase of play and a search over the texts. A card opens
 * the presentation view on top; closing it comes back here with the filters
 * as they were.
 *
 * Selection mode (`selection`, a game's themes): the same view, but a card
 * tap picks or unpicks the concept (numbered in pick order), the eye on a card
 * previews it, and "Done" hands the picked list back. Picked concepts the
 * account can no longer read (a withdrawn grant) are listed as unavailable at
 * the top, removable, never a crash. Back / the close button cancel.
 *
 * Header (owner 2026-12-23, as the Treenit drill library's): one row of the
 * magnifier, the phase chips and "Suodata" (the format: 5v5 · 8v8 · 11v11 ·
 * Futsal · Kaikki, in a small sheet), and under it the collection as a
 * segmented choice - "<club's collection> | MatchOps 8v8" - when there is
 * more than one. Our four built-in collections are one choice, "MatchOps",
 * narrowed by the format. A club collection always stays on the row; tapped
 * while it has none of the chosen format, it brings its own format.
 *
 * Format pre-filter (`team`, Home's chosen team; the game's when picking
 * themes): the team's format (formatForTeam) is chosen when the library opens.
 * No team, or one with no known age group: "Kaikki". Either way the view opens
 * on MatchOps (club collections load later and must not swap the view).
 *
 * "Omat" (Issue #1270, PR 2): the coach's own concepts, first on the collection row (always while
 * browsing, so it is found before there is anything in it; when picking themes only when there are
 * some). Empty: a line on how to get one (open a concept, "Kopioi omaksi") and a way back to MatchOps.
 * An own concept opens with "Muokkaa · Kopioi · Poista"; a copy made from any concept opens here
 * at once, in Omat.
 *
 * "Seuran koodi" (browsing, cloud accounts) is a small outlined pill at the
 * right of the title (owner 2026-12-23: nobody found it under the list); it
 * opens a small sheet, and a code that works unlocks the club's playbook and
 * the view switches to it.
 *
 * Lazily loaded from the home screen and only for accounts with the
 * playbook flag (lazyModal with warm: false): nobody else downloads it.
 */

export interface LibrarySelection {
  /** The game's current themes (the starting selection). */
  initial: GameTheme[];
  onDone: (themes: GameTheme[]) => void;
}

interface PlaybookLibraryProps {
  isOpen: boolean;
  onClose: () => void;
  selection?: LibrarySelection;
  /**
   * The coach's current team (Home's chosen team; when picking themes, the game's sport and age group):
   * opens on (and narrows to) its built-in collection.
   */
  team?: LibraryTeam | null;
  /**
   * The next upcoming match (the one the Home next-match card shows): a concept's coach view offers
   * "Lisää seuraavaan otteluun". None: not offered. Never in selection mode.
   */
  nextGame?: NextGameTarget | null;
}

/**
 * The library looks like the Treenit drill library (owner 2026-12-22): the same card (the picture in
 * the drill card's frame, drawn by the drill board; the title, then the steps), the same grid, the
 * row of a magnifier and chips over a segmented choice, and the section titles with a count.
 */
const GRID_CLASS = 'grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4';
/** The row's round icon buttons (as the drill library's): 52 px, 44 px under 380 px. */
const ROW_ICON_BUTTON =
  'relative flex h-[52px] w-[52px] max-[379px]:h-11 max-[379px]:w-11 flex-shrink-0 items-center justify-center rounded-full text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon';
/** The format filter: the same round button's height, as wide as its label ("8v8", "Kaikki"). */
const ROW_PILL_BUTTON =
  'relative flex h-[52px] max-[379px]:h-11 min-w-[52px] max-[379px]:min-w-11 flex-shrink-0 items-center justify-center gap-1.5 rounded-full px-3.5 max-[379px]:px-3 text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action focus-visible:ring-offset-2 focus-visible:ring-offset-carbon';

/** A still first step in the drill card's frame. */
const ConceptThumb = memo(function ConceptThumb({ concept }: { concept: Concept }) {
  const thumb = useMemo(() => conceptThumb(concept), [concept]);
  return <DrillPicture shape="frame" className="w-full" diagram={thumb.diagram} teaching={thumb.teaching} />;
});

/** In selection mode: this card's place in the pick order (1-based), or 0 when not picked. */
interface CardPick {
  order: number;
  onPreview: (c: Concept) => void;
}

function ConceptCard({ concept, onOpen, pick }: { concept: Concept; onOpen: (c: Concept) => void; pick?: CardPick }) {
  const { t } = useTranslation();
  const picked = !!pick && pick.order > 0;
  const meta = [
    t('playbook.library.steps', '{{count}} steps', { count: concept.steps.length }),
    concept.question?.trim() ? t('playbook.toQuestion', 'Think about it') : null,
  ]
    .filter(Boolean)
    .join(' · ');
  return (
    <li className={`drill-card s1-raised relative min-w-0 overflow-hidden ${picked ? 'ring-2 ring-action' : ''}`}>
      <button
        type="button"
        onClick={() => onOpen(concept)}
        data-testid="playbook-card"
        aria-pressed={pick ? picked : undefined}
        className="flex h-full w-full min-w-0 flex-col text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
      >
        <span className="relative block w-full">
          <ConceptThumb concept={concept} />
        </span>
        <span className="flex min-w-0 flex-col px-3 pt-2 pb-3">
          {/* Up to three lines: an own concept's name may be 36 characters (two lines cut it at 150 % text). */}
          <span className="line-clamp-3 break-words font-display text-[18px] font-extrabold leading-[1.15] text-ink" data-testid="playbook-card-title">
            {/* "2-1-3-1" stays on one line. */}
            {concept.title.replace(/(\d)-(?=\d)/g, '$1\u2011')}
          </span>
          <span className="mt-0.5 line-clamp-2 min-h-[2.6em] break-words text-[13px] leading-[1.3] text-ink-3">{meta}</span>
        </span>
      </button>
      {pick && (
        <>
          {/* Selection mode: the pick mark (order number) and a preview button over the picture. */}
          <span
            aria-hidden="true"
            data-testid="playbook-pick-mark"
            className={`pointer-events-none absolute right-2 top-2 flex h-8 w-8 items-center justify-center rounded-full text-[15px] font-extrabold tabular-nums shadow-[0_2px_8px_rgb(0_0_0/0.35)] ${
              picked ? 'bg-action text-on-action' : 'border-2 border-white/70 bg-[rgb(15_23_42/0.45)]'
            }`}
          >
            {picked ? pick.order : ''}
          </span>
          <button
            type="button"
            onClick={() => pick.onPreview(concept)}
            aria-label={t('playbook.themes.preview', 'Preview: {{title}}', { title: concept.title })}
            data-testid="playbook-preview"
            className="absolute left-2 top-2 flex h-9 w-9 items-center justify-center rounded-full bg-[rgb(15_23_42/0.62)] text-ink backdrop-blur-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            <HiOutlineEye className="h-5 w-5" aria-hidden="true" />
          </button>
        </>
      )}
    </li>
  );
}

/** A concept with the collection it is read from (a theme names both). */
interface Entry {
  concept: Concept;
  playbookId: string;
}

function Grid({ entries, onOpen, pickOf }: { entries: Entry[]; onOpen: (e: Entry) => void; pickOf?: (e: Entry) => CardPick }) {
  return (
    <ul className={GRID_CLASS}>
      {entries.map((e) => (
        <ConceptCard key={`${e.playbookId}:${e.concept.id}`} concept={e.concept} onOpen={() => onOpen(e)} pick={pickOf?.(e)} />
      ))}
    </ul>
  );
}

/** Our built-in collections as one choice on the collection row (never a club playbook's id). */
const MATCHOPS_SOURCE = 'matchops';

/** One choice on the collection row: our built-in collections together, or one club collection. */
interface Source {
  id: string;
  builtIn: boolean;
  /** The coach's own concepts ("Omat"). */
  own?: boolean;
  /** The club collection's own name (ours are named by the view). */
  name: string;
  /** Its concepts in the chosen format (a club collection with none still shows on the row). */
  entries: Entry[];
  /** The formats it has at all. */
  formats: FormatKey[];
}

/** A format's name: "Futsal", "Kaikki", else the format ("8v8"). */
function formatName(t: TFunction, f: FormatFilter): string {
  return f === 'all' ? t('playbook.library.all', 'All') : f === 'futsal' ? t('playbook.library.futsal', 'Futsal') : f;
}

/**
 * "Pelimuoto" (the row's "Suodata"): 5v5 · 8v8 · 11v11 · Futsal · Kaikki in one row, the team's format
 * named under them. A chip applies at once (the list behind follows); "Näytä N" closes.
 */
function FormatSheet({
  value,
  teamFormat,
  resultCount,
  onPick,
  onClose,
}: {
  value: FormatFilter;
  teamFormat: FormatKey | null;
  resultCount: number;
  onPick: (f: FormatFilter) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  useEscapeToClose(true, onClose);
  useHardwareBackSubLevel(true, onClose);
  const options: FormatFilter[] = [...FORMAT_KEYS, 'all'];
  return (
    <div className="fixed inset-0 z-[61] flex items-end justify-center bg-[rgb(2_6_23/0.6)] sm:items-center" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="playbook-format-title"
        data-testid="playbook-format-sheet"
        className="s1-sheet flex w-full max-w-md flex-col gap-3 rounded-t-[28px] px-5 pt-5 pb-[max(20px,env(safe-area-inset-bottom))] font-ui text-ink sm:rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="playbook-format-title" className="font-display text-[24px] font-extrabold leading-tight">
          {t('playbook.library.formats', 'Format')}
        </h3>
        {/* One row, as the Treenit filter sheet's Ikä: the chosen one amber. */}
        <div role="group" aria-labelledby="playbook-format-title" className="flex rounded-full bg-white/[0.07] p-[3px]" data-testid="playbook-format-chips">
          {options.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={value === f}
              onClick={() => onPick(f)}
              className={`flex h-11 min-w-0 flex-1 items-center justify-center whitespace-nowrap rounded-full px-1 text-[14px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                value === f ? 'bg-action text-[#1a1205]' : 'text-ink-2 hover:text-ink'
              }`}
              data-testid={`playbook-format-${f}`}
            >
              {formatName(t, f)}
            </button>
          ))}
        </div>
        {teamFormat && (
          <p className={`${subtextStyle} -mt-1`} data-testid="playbook-format-team">
            {t('playbook.library.teamFormat', 'Your team: {{format}}', { format: formatName(t, teamFormat) })}
          </p>
        )}
        <button
          type="button"
          onClick={onClose}
          className="s1-primary mt-1 flex h-12 w-full items-center justify-center gap-2 rounded-full text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          data-testid="playbook-format-done"
        >
          <HiCheck className="h-5 w-5" aria-hidden="true" />
          {t('playbook.library.showN', 'Show {{n}}', { n: resultCount })}
        </button>
      </div>
    </div>
  );
}

/** A section's title with its count, as the drill library's. */
function SectionHead({ children, count }: { children: React.ReactNode; count: number }) {
  return (
    <h3 className="mb-2 flex items-baseline gap-2 px-1 font-display text-[20px] font-extrabold leading-tight text-ink">
      {children}
      <span className="font-ui text-[13px] font-semibold text-ink-3" aria-hidden="true">
        {count}
      </span>
    </h3>
  );
}

export default function PlaybookLibrary({ isOpen, onClose, selection, team, nextGame }: PlaybookLibraryProps) {
  const { t } = useTranslation();
  const { playbooks, status, clubStatus, ownLoading, redeemCode } = usePlaybooks();
  const [codeOpen, setCodeOpen] = useState(false);
  const closeCode = useCallback(() => setCodeOpen(false), []);
  const selecting = !!selection;
  const [picked, setPicked] = useState<GameTheme[]>(() => selection?.initial ?? []);

  const [sourceId, setSourceId] = useState<string | null>(null);
  const [phase, setPhase] = useState<string | null>(null);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  // An open search, or one that still filters (it stays open with its words).
  const searching = searchOpen || !!query;
  const searchRef = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (searchOpen) searchRef.current?.focus();
  }, [searchOpen]);
  const closeSearch = useCallback(() => {
    setQuery('');
    setSearchOpen(false);
  }, []);
  const [opened, setOpened] = useState<{ concept: Concept; playbookId: string } | null>(null);
  const open = opened?.concept ?? null;

  // The format: the coach's choice, else the team's, else every format.
  const teamFormat = formatForTeam(team);
  const [formatChoice, setFormatChoice] = useState<FormatFilter | null>(null);
  const formatFilter: FormatFilter = formatChoice ?? teamFormat ?? 'all';
  const [formatOpen, setFormatOpen] = useState(false);
  const closeFormat = useCallback(() => setFormatOpen(false), []);

  // The collection row: every club collection (one without the format stays in view, so it is never
  // hidden by the team's age group - a tap brings its format), then ours together.
  const sources = useMemo<Source[]>(() => {
    const fits = (c: Concept) => formatFilter === 'all' || conceptFormatKey(c) === formatFilter;
    const entriesOf = (p: Playbook) => p.concepts.filter(fits).map((concept) => ({ concept, playbookId: p.id }));
    const list: Source[] = playbooks
      .filter((p) => !p.builtIn && !p.own)
      .map((p) => ({ id: p.id, builtIn: false, name: p.name, entries: entriesOf(p), formats: formatKeysIn(p.concepts) }));
    // Omat first (usePlaybooks has it only when there are own concepts; browsing shows it anyway).
    const ownBook = playbooks.find((p) => p.own);
    if (ownBook?.concepts.length || !selecting) {
      list.unshift({
        id: OWN_PLAYBOOK_ID,
        builtIn: false,
        own: true,
        name: '',
        entries: ownBook ? entriesOf(ownBook) : [],
        formats: formatKeysIn(ownBook?.concepts ?? []),
      });
    }
    const builtIns = playbooks.filter((p) => p.builtIn);
    if (builtIns.length > 0) {
      list.push({
        id: MATCHOPS_SOURCE,
        builtIn: true,
        name: 'MatchOps',
        entries: builtIns.flatMap(entriesOf),
        formats: formatKeysIn(builtIns.flatMap((p) => p.concepts)),
      });
    }
    return list;
  }, [playbooks, formatFilter, selecting]);
  // The chosen collection (when it has the format), else ours, else the first with the format. Ours
  // first also without a team: the club collections load later and must not swap the view under a finger.
  const withFormat = sources.filter((src) => src.entries.length > 0);
  // Omat with nothing in it at all stays chosen (its empty state says how to get one).
  const emptyOwn = sources.find((src) => src.own && src.formats.length === 0);
  const source: Source | undefined =
    withFormat.find((src) => src.id === sourceId) ??
    (sourceId === OWN_PLAYBOOK_ID ? emptyOwn : undefined) ??
    withFormat.find((src) => src.builtIn) ??
    withFormat[0];
  /** A collection tapped on the row; one without the chosen format brings its own format (or Kaikki). */
  const pickSource = (src: Source) => {
    setSourceId(src.id);
    if (src.entries.length === 0 && src.formats.length > 0) setFormatChoice(src.formats.length === 1 ? src.formats[0] : 'all');
  };
  const all = useMemo(() => source?.entries ?? [], [source]);
  const phases = useMemo(() => phasesIn(all.map((e) => e.concept)), [all]);
  const activePhase = phase && phases.some((p) => samePhase(p, phase)) ? phase : null;
  const shown = useMemo(
    () => all.filter((e) => (!activePhase || samePhase(e.concept.phase, activePhase)) && matchesQuery(e.concept, query)),
    [all, activePhase, query],
  );
  // "Kaikki" over formats: sections by format (a phase chip still narrows them); else by phase.
  const groups = useMemo(() => {
    const keys = formatKeysIn(shown.map((e) => e.concept));
    if (formatFilter === 'all' && keys.length > 1) {
      return keys.map((k) => ({ key: k, label: formatName(t, k), entries: shown.filter((e) => conceptFormatKey(e.concept) === k) }));
    }
    if (activePhase) return null;
    return phasesIn(shown.map((e) => e.concept)).map((p) => ({ key: p, label: '', entries: shown.filter((e) => samePhase(e.concept.phase, p)) }));
  }, [formatFilter, activePhase, shown, t]);

  const phaseLabel = useCallback(
    (p: string) => {
      const key = knownPhase(p);
      return key ? t(`playbook.library.phase.${key}`, p) : p;
    },
    [t],
  );
  // Ours: the header names the format's collection ("MatchOps: 8v8 perusteet"), the row "MatchOps 8v8".
  const ownName = t('playbook.own.collection', 'Own');
  const sourceName = (src: Source) =>
    src.own
      ? formatFilter === 'all'
        ? ownName
        : `${ownName} · ${formatName(t, formatFilter)}`
      : !src.builtIn
      ? // A club collection of several formats, narrowed to one: say so.
        src.formats.length > 1 && formatFilter !== 'all'
        ? `${src.name} · ${formatName(t, formatFilter)}`
        : src.name
      : formatFilter === 'all'
        ? t('playbook.library.builtInAll', 'MatchOps: all basics')
        : t(
            `playbook.library.builtIn.matchops-${formatFilter}`,
            playbooks.find((p) => p.builtIn && p.id === `matchops-${formatFilter}`)?.name ?? `MatchOps: ${formatFilter}`,
          );
  const segmentName = (src: Source) =>
    src.own
      ? ownName
      : !src.builtIn
      ? src.name
      : formatFilter === 'all'
        ? 'MatchOps'
        : t('playbook.library.matchopsFormat', 'MatchOps {{format}}', { format: formatName(t, formatFilter) });

  /** Opens a concept (or closes it), with the collection it is read from (a theme needs it). */
  const setOpen = useCallback((e: Entry | null) => setOpened(e ? { concept: e.concept, playbookId: e.playbookId } : null), []);
  const closePresentation = useCallback(() => setOpened(null), []);
  // The own concept on view as it is now (edited texts show at once).
  const ownConcepts = playbooks.find((p) => p.own)?.concepts;
  const openConcept =
    opened && opened.playbookId === OWN_PLAYBOOK_ID
      ? (ownConcepts?.find((c) => c.id === opened.concept.id) ?? opened.concept)
      : opened?.concept;
  /** An own concept just made (a copy, a new one): shown at once, in Omat (in its own format). */
  const showOwn = useCallback(
    (record: OwnConcept) => {
      setSourceId(OWN_PLAYBOOK_ID);
      setQuery('');
      setPhase(null);
      setFormatChoice((f) => {
        const now = f ?? teamFormat ?? 'all';
        return now === 'all' || now === conceptFormatKey(record.concept) ? f : conceptFormatKey(record.concept);
      });
      setOpened({ concept: record.concept, playbookId: OWN_PLAYBOOK_ID });
    },
    [teamFormat],
  );
  // "Uusi pelikonsepti" (PR 3): the sheet (name, format, phase), then the steps editor on the draft.
  const [creating, setCreating] = useState<'sheet' | Concept | null>(null);
  const closeNew = (made: OwnConcept | null) => {
    setCreating(null);
    if (made) showOwn(made);
  };
  const ownHost = useMemo<OwnConceptHost | undefined>(
    () =>
      opened
        ? {
            playbookId: opened.playbookId,
            // A copy opens at once, in Omat (in its own format).
            onCopiedAsOwn: showOwn,
            // Picking themes: the pick stays (listed as deleted, removable) - Undo brings it back as it was,
            // and a played match keeps it, as the dialog says.
            onDeleted: () => setOpened(null),
          }
        : undefined,
    [opened, showOwn],
  );
  // A code just unlocked a playbook: show it, unfiltered (every format, so it is surely in the list).
  const showUnlocked = useCallback((id: string) => {
    setSourceId(id);
    setFormatChoice('all');
    setQuery('');
    setPhase(null);
  }, []);

  // --- Selection mode.
  const pickOrder = useMemo(() => new Map(picked.map((p, i) => [gameThemeKey(p), i + 1])), [picked]);
  const togglePick = useCallback(
    (e: Entry) => {
      const theme: GameTheme = { playbookId: e.playbookId, conceptId: e.concept.id };
      setPicked((list) =>
        list.some((p) => sameGameTheme(p, theme))
          ? list.filter((p) => !sameGameTheme(p, theme))
          : list.length >= MAX_GAME_THEMES
            ? list
            : [...list, theme],
      );
    },
    [],
  );
  const pickOf = useCallback(
    (e: Entry): CardPick => ({
      order: pickOrder.get(gameThemeKey({ playbookId: e.playbookId, conceptId: e.concept.id })) ?? 0,
      onPreview: () => setOpen(e),
    }),
    [pickOrder, setOpen],
  );
  // Picked concepts this account cannot read (any more). Not decided while the
  // club playbooks are still loading for the first time.
  const unavailable = useMemo(
    () =>
      selecting && status !== 'loading'
        ? resolveGameThemes(picked, playbooks).filter((r) => !r.concept)
        : [],
    [selecting, status, picked, playbooks],
  );
  // Picks that are readable but not in this collection and format (another collection, or a format the
  // filter hides): the Done bar says how many, so a count with fewer marked cards is never a mystery.
  const hiddenPicks = useMemo(() => {
    if (!selecting) return 0;
    const inView = new Set(all.map((e) => gameThemeKey({ playbookId: e.playbookId, conceptId: e.concept.id })));
    const gone = new Set(unavailable.map((r) => r.key));
    return picked.filter((p) => !inView.has(gameThemeKey(p)) && !gone.has(gameThemeKey(p))).length;
  }, [selecting, all, unavailable, picked]);
  useEscapeToClose(isOpen && !open && !codeOpen && !formatOpen && !creating, onClose);
  // Where there is no back gesture (iOS home-screen app, desktop) the library
  // needs its own way out; picking themes always shows it as Cancel.
  const showClose = useModalCloseVisible();
  useModalHardwareBack(isOpen, onClose);

  if (!isOpen) return null;

  const loadingClub = (clubStatus ?? status) === 'loading' && playbooks.every((p) => p.builtIn || p.own);
  const ownEmpty = !!source?.own && source.formats.length === 0;
  const filtered = !!query.trim() || !!activePhase;

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="playbook-library-title"
        data-testid="playbook-library"
        className="s1-canvas fixed inset-0 z-[60] overflow-y-auto font-ui text-ink antialiased"
        style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(24px, env(safe-area-inset-bottom))' }}
        aria-hidden={open || codeOpen || formatOpen || creating ? true : undefined}
      >
        <div className="mx-auto flex w-full max-w-[1040px] flex-col gap-4 px-4 sm:px-7">
          {/* Header: playbook name + title. Back = the phone's back button, as everywhere in the app;
              the X shows where there is none (useModalCloseVisible). */}
          <div>
            <p className="truncate text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3" data-testid="playbook-playbook-name">
              {source ? sourceName(source) : ''}
            </p>
            {/* The title's line: the title, then (right) the club code pill and the X, centred on the title. */}
            <div className="flex items-center gap-3">
              <h2 id="playbook-library-title" className="min-w-0 flex-1 font-display text-[clamp(32px,6vw,40px)] font-extrabold leading-none">
                {selecting ? t('playbook.themes.pickTitle', 'Choose themes') : t('playbook.library.title', 'Playbook')}
              </h2>
              {/* Unlock a club's playbook with the code the club gave: a small pill beside the title. */}
              {redeemCode && !selecting && (
                <button
                  type="button"
                  onClick={() => setCodeOpen(true)}
                  aria-label={t('playbook.code.title', 'Enter a club code')}
                  className="flex h-11 flex-shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border border-white/15 px-3.5 text-[14px] font-semibold text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                  data-testid="playbook-code-open"
                >
                  <HiOutlineKey className="h-[18px] w-[18px] flex-shrink-0" aria-hidden="true" />
                  {t('playbook.code.label', 'Club code')}
                </button>
              )}
              {(selecting || showClose) && (
                <button
                  type="button"
                  onClick={onClose}
                  aria-label={selecting ? t('common.cancel', 'Cancel') : t('common.close', 'Close')}
                  data-testid={selecting ? 'playbook-pick-cancel' : 'playbook-library-close'}
                  className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                >
                  <HiXMark className="h-5 w-5" aria-hidden="true" />
                </button>
              )}
            </div>
          </div>
          {/* The drill library's row: the magnifier (a tap opens the search, which then takes the row
              but "Suodata"), the phases as chips, and "Suodata" (the format). */}
          <div className="flex items-center gap-1.5" data-testid="playbook-library-row">
            {searching ? (
              <label className="relative block min-w-0 flex-1">
                <span className="sr-only">{t('playbook.library.searchLabel', 'Search game concepts')}</span>
                <HiMagnifyingGlass className="pointer-events-none absolute left-3.5 top-1/2 h-5 w-5 -translate-y-1/2 text-ink-3" aria-hidden="true" />
                <input
                  ref={searchRef}
                  type="search"
                  value={query}
                  onChange={(e) => setQuery(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Escape') {
                      // Closes the search only (not the library).
                      e.stopPropagation();
                      closeSearch();
                    }
                  }}
                  placeholder={t('playbook.library.searchPlaceholder', 'Search game concepts…')}
                  className={`${searchInputStyle} pr-12 [&::-webkit-search-cancel-button]:hidden`}
                  data-testid="playbook-search"
                />
                <button
                  type="button"
                  onClick={closeSearch}
                  aria-label={t('playbook.library.clearSearch', 'Clear search')}
                  className={`${iconButtonCancelStyle} absolute right-1 top-1/2 -translate-y-1/2`}
                  data-testid="playbook-search-close"
                >
                  <HiXMark className="h-5 w-5" aria-hidden="true" />
                </button>
              </label>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => setSearchOpen(true)}
                  aria-label={t('playbook.library.searchLabel', 'Search game concepts')}
                  className={`s1-raised ${ROW_ICON_BUTTON}`}
                  data-testid="playbook-search-open"
                >
                  <HiMagnifyingGlass className="h-[22px] w-[22px]" aria-hidden="true" />
                </button>
                {/* Phases present in the collection. */}
                <div role="group" aria-label={t('playbook.library.phases', 'Phase of play')} className="no-scrollbar flex min-w-0 flex-1 items-center gap-1.5 overflow-x-auto">
                  {phases.length > 1 && (
                    <>
                      <button type="button" className={`${!activePhase ? chipSelectedStyle : chipStyle} min-h-10! flex-shrink-0 whitespace-nowrap px-3!`} aria-pressed={!activePhase} onClick={() => setPhase(null)}>
                        {t('playbook.library.all', 'All')}
                      </button>
                      {phases.map((p) => {
                        const on = !!activePhase && samePhase(p, activePhase);
                        return (
                          <button key={p} type="button" className={`${on ? chipSelectedStyle : chipStyle} min-h-10! flex-shrink-0 whitespace-nowrap px-3!`} aria-pressed={on} onClick={() => setPhase(p)}>
                            {phaseLabel(p)}
                          </button>
                        );
                      })}
                    </>
                  )}
                </div>
              </>
            )}
            {/* "Suodata": the format, named on the button ("8v8", "Kaikki"; owner 2026-12-24: no amber "1"
                badge). Neutral like the Treenit filter button's resting state: the label says what is shown. */}
            <button
              type="button"
              onClick={() => setFormatOpen(true)}
              aria-label={t('playbook.library.filterFormat', 'Filter, format: {{format}}', { format: formatName(t, formatFilter) })}
              title={t('playbook.library.filter', 'Filter')}
              className={`s1-raised ${ROW_PILL_BUTTON}`}
              data-testid="playbook-format-open"
              data-on={formatFilter !== 'all' ? 'true' : undefined}
            >
              <HiOutlineAdjustmentsHorizontal className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              <span className="whitespace-nowrap text-[14px] font-semibold" aria-hidden="true" data-testid="playbook-format-label">
                {formatName(t, formatFilter)}
              </span>
            </button>
          </div>

          {/* The collection, as Treenit's "Kaikki | Jalkapallo | Futsal": when there is a choice. */}
          {sources.length > 1 && (
            <div role="group" aria-label={t('playbook.library.playbooks', 'Collection')} className={segmentTrackStyle} data-testid="playbook-sources">
              {sources.map((src) => {
                const on = src.id === source?.id;
                return (
                  <button
                    key={src.id}
                    type="button"
                    aria-pressed={on}
                    onClick={() => pickSource(src)}
                    className={`${on ? segmentSelectedStyle : segmentStyle} py-1 leading-tight`}
                    data-testid={`playbook-source-${src.own ? OWN_PLAYBOOK_ID : src.builtIn ? MATCHOPS_SOURCE : 'club'}`}
                  >
                    {segmentName(src)}
                  </button>
                );
              })}
            </div>
          )}

          {/* Selection: picked concepts that can no longer be shown. */}
          {unavailable.length > 0 && (
            <div role="status" className="rounded-2xl bg-surface px-4 py-3" data-testid="playbook-unavailable">
              <p className="flex items-center gap-2 text-[14px] font-semibold text-ink-2">
                <HiOutlineExclamationTriangle className="h-5 w-5 flex-shrink-0 text-ink-3" aria-hidden="true" />
                {t('playbook.themes.unavailableTitle', 'No longer available')}
              </p>
              <p className="mt-1 text-[13px] text-ink-3">
                {t('playbook.themes.unavailableHint', 'This account can no longer open these. Remove them, or keep them in case access returns.')}
              </p>
              <ul className="mt-2 flex flex-col gap-1">
                {unavailable.map((r) => (
                  <li key={r.key} className="flex min-h-11 items-center gap-2">
                    {/* Its title is not readable any more: name it by its place in the pick order (a deleted own
                        concept by its title). */}
                    <span className="min-w-0 flex-1 truncate text-[14px] text-ink-2">
                      {r.deletedTitle
                        ? t('playbook.own.deletedTitle', '{{title}} (deleted)', { title: r.deletedTitle })
                        : t('playbook.themes.unavailableItem', 'Theme {{n}}', { n: (pickOrder.get(r.key) ?? 0) })}
                    </span>
                    <button
                      type="button"
                      onClick={() => setPicked((list) => list.filter((p) => !sameGameTheme(p, r.theme)))}
                      className="s1-ghost h-10 flex-shrink-0 rounded-full px-4 text-[14px] font-semibold"
                    >
                      {t('playbook.themes.remove', 'Remove')}
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          )}

          {/* Status. */}
          {status === 'offline' && (
            <p role="status" className="flex items-center gap-2 rounded-2xl bg-surface px-4 py-3 text-[14px] text-ink-2" data-testid="playbook-offline">
              <HiOutlineSignalSlash className="h-5 w-5 flex-shrink-0 text-ink-3" aria-hidden="true" />
              {t('playbook.library.offline', "No connection. Showing what's saved on this device.")}
            </p>
          )}
          {loadingClub && (
            <p role="status" className="text-[14px] text-ink-3" data-testid="playbook-loading">
              {t('playbook.library.loading', "Loading your club's collections…")}
            </p>
          )}

          {/* Omat: "Uusi pelikonsepti" first, above the list (never under it). */}
          {source?.own && !ownEmpty && !selecting && (
            <button
              type="button"
              onClick={() => setCreating('sheet')}
              className="s1-ghost flex min-h-12 w-full items-center justify-center gap-2 rounded-2xl px-4 py-2 text-[16px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action sm:w-auto sm:self-start"
              data-testid="playbook-own-new"
            >
              <HiPlus className="h-5 w-5 text-action" aria-hidden="true" />
              {t('playbook.steps.newTitle', 'New game concept')}
            </button>
          )}

          {/* Concepts. */}
          {ownEmpty ? (
            ownLoading ? null : (
              <div className="flex flex-col items-center gap-3 px-2 py-14 text-center" data-testid="playbook-own-empty">
                <HiOutlineDocumentDuplicate className="h-10 w-10 text-ink-3" aria-hidden="true" />
                <p className="font-display text-[22px] font-extrabold leading-tight text-ink">{t('playbook.own.emptyTitle', 'No game concepts of your own yet')}</p>
                <p className="max-w-[340px] text-[15px] leading-snug text-ink-2">
                  {t('playbook.own.emptyHint', `Make a game concept of your own or copy a ready one: open it and choose "Copy as your own".`)}
                </p>
                {!selecting && (
                  <button
                    type="button"
                    onClick={() => setCreating('sheet')}
                    className="s1-primary mt-1 flex h-12 items-center gap-2 rounded-full px-6 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                    data-testid="playbook-own-new-empty"
                  >
                    <HiPlus className="h-5 w-5" aria-hidden="true" />
                    {t('playbook.steps.newTitle', 'New game concept')}
                  </button>
                )}
                {sources.some((src) => src.builtIn) && (
                  <button
                    type="button"
                    onClick={() => setSourceId(MATCHOPS_SOURCE)}
                    className="s1-ghost mt-1 h-12 rounded-full px-5 text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
                    data-testid="playbook-own-browse"
                  >
                    {t('playbook.own.browseMatchOps', 'Browse the MatchOps game concepts')}
                  </button>
                )}
              </div>
            )
          ) : shown.length === 0 ? (
            <div className="flex flex-col items-center gap-4 py-16 text-center" data-testid="playbook-empty">
              <p className="text-[16px] text-ink-2">{t('playbook.library.noResults', 'The search found no game concepts.')}</p>
              {filtered && (
                <button
                  type="button"
                  className="s1-ghost h-11 rounded-full px-5 text-[15px] font-semibold"
                  onClick={() => {
                    setQuery('');
                    setPhase(null);
                  }}
                >
                  {t('playbook.library.clearSearch', 'Clear search')}
                </button>
              )}
            </div>
          ) : groups ? (
            groups.map((g) => {
              const label = g.label || phaseLabel(g.key);
              return (
                <section key={g.key} aria-label={label}>
                  <SectionHead count={g.entries.length}>{label}</SectionHead>
                  <Grid entries={g.entries} onOpen={selecting ? togglePick : setOpen} pickOf={selecting ? pickOf : undefined} />
                </section>
              );
            })
          ) : (
            <Grid entries={shown} onOpen={selecting ? togglePick : setOpen} pickOf={selecting ? pickOf : undefined} />
          )}
          {/* Room for the Done bar. */}
          {selecting && <div aria-hidden="true" className="h-20" />}
        </div>
      </div>

      {selection && !open && (
        <div
          className="fixed inset-x-0 bottom-0 z-[60] border-t border-white/[0.06] bg-[rgb(2_6_23/0.92)] backdrop-blur-sm"
          style={{ paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
        >
          <div className="mx-auto flex w-full max-w-[1040px] items-center gap-3 px-4 pt-3 sm:px-7">
            <p className="min-w-0 flex-1 truncate text-[15px] text-ink-2" aria-live="polite" data-testid="playbook-pick-count">
              {picked.length === 0
                ? t('playbook.themes.noneChosen', 'No theme chosen')
                : hiddenPicks > 0
                  ? t('playbook.themes.chosenCountHidden', '{{n}} chosen · {{hidden}} elsewhere', { n: picked.length, hidden: hiddenPicks })
                  : t('playbook.themes.chosenCount', '{{n}} chosen', { n: picked.length })}
            </p>
            <button
              type="button"
              onClick={() => selection.onDone(picked)}
              className="s1-primary flex h-12 min-w-[132px] items-center justify-center gap-2 rounded-full px-6 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              data-testid="playbook-pick-done"
            >
              <HiCheck className="h-5 w-5" aria-hidden="true" />
              {t('playbook.themes.done', 'Done')}
            </button>
          </div>
        </div>
      )}

      {opened &&
        openConcept &&
        (nextGame && !selecting ? (
          <PresentationWithAddToNextGame
            concept={openConcept}
            playbookId={opened.playbookId}
            nextGame={nextGame}
            onClose={closePresentation}
            copyToDrill
            ownHost={ownHost}
          />
        ) : (
          <PlaybookPresentation isOpen concept={openConcept} onClose={closePresentation} copyToDrill ownHost={ownHost} />
        ))}
      {formatOpen && (
        <FormatSheet
          value={formatFilter}
          teamFormat={teamFormat}
          resultCount={shown.length}
          onPick={(f) => setFormatChoice(f)}
          onClose={closeFormat}
        />
      )}
      {creating === 'sheet' && (
        <NewConceptSheet
          teamFormat={teamFormat}
          onClose={() => setCreating(null)}
          onContinue={({ title, phase, format }) =>
            setCreating(
              newConceptDraft({
                id: newOwnConceptId(),
                title,
                phase,
                // Futsal is a 5v5 concept on the futsal court.
                format: format === 'futsal' ? '5v5' : format,
                ...(format === 'futsal' ? { sport: 'futsal' as const } : {}),
              }),
            )
          }
        />
      )}
      {creating && creating !== 'sheet' && (
        <React.Suspense fallback={null}>
          <NewOwnConcept draft={creating} onClose={closeNew} />
        </React.Suspense>
      )}
      {codeOpen && redeemCode && (
        <PlaybookCodeSheet onClose={closeCode} onRedeem={redeemCode} onUnlocked={showUnlocked} />
      )}
    </>
  );
}
