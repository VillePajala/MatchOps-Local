'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiChevronLeft, HiChevronRight, HiArrowPath, HiXMark, HiPlay, HiPlus, HiCheck, HiArrowsPointingOut } from 'react-icons/hi2';
import type { Player } from '@/types';
import { useDataStore } from '@/hooks/useDataStore';
import { useWakeLock } from '@/hooks/useWakeLock';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack, useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { getCurrentGameIdSetting } from '@/utils/appSettings';
import { useModalCloseVisible } from '@/styles/modalStyles';
import logger from '@/utils/logger';
import { formatLabel } from './library';
import { validateConcept } from './validateConcept';
import { crossesCut, resolveStep } from './resolveStep';
import { planMotion } from './motion';
import { assignPlayers, discName } from './assignNames';
import ConceptBoard, { type ConceptTransition } from './ConceptBoard';
import CopyConceptToDrill from './CopyConceptToDrill';
import OwnConceptActions, { type OwnConceptHost } from './OwnConceptActions';
import { OWN_PLAYBOOK_ID } from './ownConcepts';
import { conceptAspect, stepPlaces } from './conceptDiagram';
import type { Concept } from './types';

/**
 * Playbook presentation (portrait): a concept played step by step on a big pitch. Two views of the
 * same concept, the same step (owner 2026-12-23, feature review section 3):
 *
 * - **Pelaajille (the players' view; it was "focus mode")**: what the coach holds up to the group.
 *   The pitch as big as the screen allows, the step dots and the counter on top, the step TITLE as
 *   the one big sentence under it (the sentence the coach says out loud; no body text), and big
 *   controls. A tap on the right half of the pitch goes forward, the left half back (a disc tap
 *   still picks the name), a swipe works too; the question fills the board at the end. Arrows are
 *   drawn ~30 % thicker (glare), and the moves can be slowed down (×0.6, remembered per device).
 * - **Valmentajalle (the coach view)**: laid out like the Treenit drill card: the board, then the
 *   step's title and text under it, then "Painopisteet" (v1: the steps' titles as a numbered list),
 *   and - from the library, when there is an upcoming match - "Lisää seuraavaan otteluun".
 *
 * Steps: ‹ goes back a step (the move plays backwards), ↻ Uudestaan replays the CURRENT step's move
 * from its start (the most common need: kids miss the move the first time), Seuraava goes on. A step
 * dot jumps to that step's start and plays its move. "Alkuun" (start over) is the end screen's
 * button and a long press on ↻. Arrow keys step too. The screen stays awake while open.
 *
 * Which view opens: the one the coach chose last on this device (MODE_PREF_KEY), written only once
 * the coach has switched; until then by the concept's format: 5v5 and 8v8 (and futsal) open for
 * the players, 11v11 for the coach (U14+ read the text themselves).
 *
 * The phone's back button and Escape leave the players' view for the coach view on the same step;
 * a button in the players' view's top-left corner does the same. The coach view shows a close X
 * where there is no back gesture (useModalCloseVisible).
 *
 * Lazily loaded (lazyModal): nothing here is in the start-up or match bundles.
 */

/**
 * Playing several concepts in a row (a game's themes): after this concept's
 * last step (or its question) the primary button reads "Next theme" and moves
 * on instead of starting over. The last concept of the sequence ends as usual.
 * Going back from a concept's first step returns to the previous concept's
 * end (its question, else its last step).
 */
export interface PresentationSequence {
  /** This concept's place in the sequence, 0-based. */
  index: number;
  total: number;
  /** Move to the next concept; `focus` is the view to open it in (true = the players' view, as it was opened). */
  onNext: (state: { focus: boolean }) => void;
  /** Move back to the previous concept (opened at its end); `focus` is the view to open it in. */
  onPrev?: (state: { focus: boolean }) => void;
}

/** "Lisää seuraavaan otteluun" in the coach view (the library, with an upcoming match). */
export interface AddToGameAction {
  /** The match, e.g. "ti 15.12. vs Rantakylän FC". */
  label: string;
  /** Already one of that match's themes: shown as done, not addable again. */
  added: boolean;
  onAdd: () => void;
}

interface PlaybookPresentationProps {
  isOpen: boolean;
  onClose: () => void;
  concept: Concept;
  sequence?: PresentationSequence;
  /**
   * Open straight in the players' view (Home, Teemakortit, a match's themes): Sulje and the phone's
   * back then close the whole presentation. Without it the concept opens in the coach view (the
   * library), and the players' view opened from there returns to it.
   */
  initialFocus?: boolean;
  /** Open at the concept's end (its question, else its last step): coming back from the next theme. */
  startAtEnd?: boolean;
  addToGame?: AddToGameAction;
  /**
   * "Kopioi omaksi harjoitteeksi" in the coach view (Issue #1270, PR 1): the library's presentation
   * (browsing and picking themes alike). Needs the DataStore and React Query (Treenit's drills).
   */
  copyToDrill?: boolean;
  /**
   * The coach's own concepts (Issue #1270, PR 2), with `copyToDrill`: "Kopioi omaksi" offers a copy
   * as an own concept or a drill, and an own concept (playbookId 'own') gets "Muokkaa · Kopioi ·
   * Poista". Without it only "Kopioi omaksi harjoitteeksi" (PR 1).
   */
  ownHost?: OwnConceptHost;
}

type Stage = number | 'question';

/** Fallback board size before the first measurement (and in tests). */
const FALLBACK_W = 358;

/** The coach view's header, text and controls are this wide at most. */
const PANEL_MAX_W = 760;
/**
 * The coach view's step text: title (up to 2 lines) + body (up to 4 lines) at the panel's type
 * sizes. FIXED, so the pitch is the same size on every step (a long text scrolls in its box).
 */
const TEXT_PANEL_HEIGHT =
  'calc(2 * 1.15 * clamp(22px, 3.6vw, 30px) + 4px + 4 * 1.45 * clamp(16px, 2.6vw, 21px))';

/**
 * The players' view's step title: ≈40 px on a phone, ≈56 px on a tablet; a long title one step
 * smaller so it keeps to two lines (the content lint keeps titles at MAX_STEP_TITLE_CHARS).
 */
const PLAYERS_TITLE_SIZE = 'clamp(30px, calc(24px + 4vw), 60px)';
const PLAYERS_TITLE_SIZE_LONG = 'clamp(26px, calc(20px + 3.4vw), 52px)';
/** Titles longer than this get the smaller size. */
const LONG_TITLE_CHARS = 26;
/** The title's box: two lines of the larger size, so the pitch keeps its size on every step. */
const PLAYERS_TITLE_BOX = `calc(2 * 1.08 * ${PLAYERS_TITLE_SIZE} + 12px)`;

/** The players' view's arrows, this much thicker than the board's own (they are lost first in sunlight). */
export const PLAYERS_ARROW_SCALE = 1.3;
/** The players' view's slow motion. */
export const SLOW_MOTION_SPEED = 0.6;
/** A press this long on ↻ starts over. */
const LONG_PRESS_MS = 600;

// The view a concept opens in is no longer remembered (owner 2026-12-25, option A: the coach view is
// home, the players' view its presentation). An old 'matchops_pelitapa_focus_mode' value is never read.
/** Slow motion on ('1') in the players' view, on this device. */
const SLOW_PREF_KEY = 'matchops_pelikirja_slow_motion';

function readPref(key: string): string | null {
  try {
    // eslint-disable-next-line no-restricted-globals -- a per-device view preference, not app data
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function writePref(key: string, value: string | null): void {
  try {
    // eslint-disable-next-line no-restricted-globals -- a per-device view preference, not app data
    if (value === null) localStorage.removeItem(key);
    // eslint-disable-next-line no-restricted-globals -- a per-device view preference, not app data
    else localStorage.setItem(key, value);
  } catch {
    // Storage blocked: the choice just is not remembered.
  }
}

const MOTION_CSS = `
.pt-text { animation: pt-rise 320ms ease-out; }
@keyframes pt-rise { from { opacity: 0; transform: translateY(6px); } to { opacity: 1; transform: none; } }
@media (prefers-reduced-motion: reduce) {
  .pt-text { animation: none; opacity: 1; }
}
`;

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
const ROUND_BUTTON = `flex flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink transition-opacity disabled:opacity-35 ${FOCUS_RING}`;

/** A long press (touch or mouse): `onLong` after LONG_PRESS_MS; the click that follows is then swallowed. */
function useLongPress(onLong: () => void) {
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const fired = useRef(false);
  const clear = () => {
    if (timer.current !== null) clearTimeout(timer.current);
    timer.current = null;
  };
  useEffect(() => clear, []);
  return {
    /** Whether a long press just fired (and the click it leaves behind is to be ignored); resets it. */
    takeFired: () => {
      const was = fired.current;
      fired.current = false;
      return was;
    },
    handlers: {
      onPointerDown: () => {
        fired.current = false;
        clear();
        timer.current = setTimeout(() => {
          timer.current = null;
          fired.current = true;
          onLong();
        }, LONG_PRESS_MS);
      },
      onPointerUp: clear,
      onPointerLeave: clear,
      onPointerCancel: clear,
      // A long press on a phone would otherwise open the browser's menu.
      onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
    },
  };
}

export default function PlaybookPresentation({
  isOpen,
  onClose,
  concept,
  sequence,
  initialFocus,
  startAtEnd,
  addToGame,
  copyToDrill = false,
  ownHost,
}: PlaybookPresentationProps) {
  const { t, i18n } = useTranslation();
  const { userId, getStore } = useDataStore();
  const validation = useMemo(() => validateConcept(concept), [concept]);
  useEffect(() => {
    if (!validation.ok) logger.warn('[Playbook] Invalid concept', validation.errors);
  }, [validation]);

  /**
   * The step on screen and the one it came from (a move over a `cut` step jumps). `replay`: put
   * everyone where the step's move begins and play it (↻, a step dot).
   */
  const [nav, setNav] = useState<{ stage: Stage; from: Stage; replay?: boolean }>(() => {
    if (!startAtEnd || !validation.ok) return { stage: 0, from: 0 };
    const end: Stage = validation.concept.question?.trim() ? 'question' : Math.max(0, validation.concept.steps.length - 1);
    return { stage: end, from: end };
  });
  // The concept may change under the view (an own concept's steps edited, PR 3): a step past the end,
  // or the question once it is gone, becomes the last step (adjusted during render, React's pattern).
  const shownSteps = validation.ok ? validation.concept.steps.length : concept.steps.length;
  const shownQuestion = !!(validation.ok ? validation.concept.question : concept.question)?.trim();
  const clampStage = (s: Stage): Stage =>
    (s === 'question' && !shownQuestion) || (typeof s === 'number' && s > shownSteps - 1) ? Math.max(0, shownSteps - 1) : s;
  if (clampStage(nav.stage) !== nav.stage || clampStage(nav.from) !== nav.from) {
    setNav({ stage: clampStage(nav.stage), from: clampStage(nav.from) });
  }
  const stage = nav.stage;
  const setStage = useCallback((update: Stage | ((s: Stage) => Stage)) => {
    setNav((n) => ({ stage: typeof update === 'function' ? update(n.stage) : update, from: n.stage }));
  }, []);
  /** Show step `k` by playing its move from its start (step 1 and a new variation just appear). */
  const playStep = useCallback((k: number) => setNav({ stage: k, from: k, replay: true }), []);
  const [roster, setRoster] = useState<Player[]>([]);
  const [fieldPlayers, setFieldPlayers] = useState<Player[]>([]);
  const [overrides, setOverrides] = useState<Record<string, string | null>>({});
  const [picking, setPicking] = useState<string | null>(null);
  // The drill editor of "Kopioi omaksi harjoitteeksi" is open over the presentation: it owns the keys.
  const [drillEditing, setDrillEditing] = useState(false);

  // --- The view: the coach view is home; the players' view (focus) is its presentation.
  /** Opened straight in the players' view: Sulje and back leave it to where it was opened from. */
  const [direct] = useState(() => !!initialFocus);
  const [focus, setFocus] = useState(direct);
  const enterFocus = useCallback(() => setFocus(true), []);
  const exitFocus = useCallback(() => setFocus(false), []);
  const focusRef = useRef(focus);
  useEffect(() => {
    focusRef.current = focus;
  }, [focus]);

  // --- Slow motion (the players' view), per device.
  const [slow, setSlow] = useState(() => readPref(SLOW_PREF_KEY) === '1');
  const toggleSlow = useCallback(() => {
    setSlow((s) => {
      writePref(SLOW_PREF_KEY, s ? null : '1');
      return !s;
    });
  }, []);

  // --- The team: roster + the current game's formation (best effort, never blocks).
  useEffect(() => {
    if (!isOpen) return;
    let cancelled = false;
    (async () => {
      try {
        const store = await getStore();
        const players = await store.getPlayers();
        if (cancelled) return;
        setRoster(players);
        const gameId = await getCurrentGameIdSetting(userId);
        const game = gameId ? await store.getGameById(gameId) : null;
        if (!cancelled && game?.playersOnField?.length) setFieldPlayers(game.playersOnField);
      } catch (error) {
        logger.warn('[Playbook] Could not read the team for the discs', error);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [isOpen, getStore, userId]);

  // --- Wake lock while open.
  const { syncWakeLock } = useWakeLock();
  useEffect(() => {
    if (!isOpen) return;
    void syncWakeLock(true);
    return () => {
      void syncWakeLock(false);
    };
  }, [isOpen, syncWakeLock]);

  // --- Board size. The players' view: the largest pitch that fits its area. The coach view: the
  // largest that leaves the dots and the step text visible under it (Painopisteet scroll below).
  const areaRef = useRef<HTMLDivElement>(null);
  /** The coach view: the column the board sits in (its width) and what must stay visible under the board. */
  const columnRef = useRef<HTMLDivElement>(null);
  const belowRef = useRef<HTMLDivElement>(null);
  const textRef = useRef<HTMLDivElement>(null);
  const textReserveRef = useRef<HTMLDivElement>(null);
  /** The coach view's header (it scrolls with the rest, but the pitch is sized under it). */
  const headerRef = useRef<HTMLDivElement>(null);
  /** The coach view scrolls on below the fold: a fade at the bottom says so. */
  const [moreBelow, setMoreBelow] = useState(false);
  const updateMoreBelow = useCallback(() => {
    const el = areaRef.current;
    setMoreBelow(!!el && el.scrollHeight - el.scrollTop - el.clientHeight > 8);
  }, []);
  const [area, setArea] = useState<{ w: number; h: number }>({ w: 0, h: 0 });
  useLayoutEffect(() => {
    const el = areaRef.current;
    if (!el) return;
    const measure = () => {
      const col = columnRef.current;
      let w = el.clientWidth;
      if (col) {
        const cs = window.getComputedStyle(col);
        w = col.clientWidth - (parseFloat(cs.paddingLeft) || 0) - (parseFloat(cs.paddingRight) || 0);
      }
      // The step text's box grows with its text (up to TEXT_PANEL_HEIGHT), but the pitch is sized as if
      // it were always full, so the pitch stays the same size on every step and what follows (the
      // actions, Painopisteet) flows right under a short text instead of leaving an empty gap.
      const text = textRef.current?.offsetHeight ?? 0;
      const reserve = textReserveRef.current?.offsetHeight ?? text;
      const below = (belowRef.current?.offsetHeight ?? 0) - text + reserve;
      const header = headerRef.current?.offsetHeight ?? 0;
      setArea({ w: Math.max(0, w), h: Math.max(0, el.clientHeight - header - below) });
      updateMoreBelow();
    };
    measure();
    if (typeof ResizeObserver === 'undefined') {
      window.addEventListener('resize', measure);
      return () => window.removeEventListener('resize', measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    if (columnRef.current) ro.observe(columnRef.current);
    if (belowRef.current) ro.observe(belowRef.current);
    if (headerRef.current) ro.observe(headerRef.current);
    return () => ro.disconnect();
  }, [isOpen, focus, updateMoreBelow]);
  // The pitch keeps its true aspect (a stretched pitch would distort the distances and angles the
  // animations teach). A futsal concept's court is longer for its width than a football pitch.
  const aspect = conceptAspect(concept);
  const boardW = Math.floor(area.w > 0 && area.h > 0 ? Math.min(area.w, area.h * aspect) : FALLBACK_W);

  // --- Navigation.
  const steps = validation.ok ? validation.concept.steps : [];
  const last = Math.max(0, steps.length - 1);
  const hasQuestion = validation.ok && !!validation.concept.question?.trim();
  const index = stage === 'question' ? last : stage;

  // In a sequence, the end of this concept leads to the next one.
  const atEnd = stage === 'question' || (stage === last && !hasQuestion);
  const toNextTheme = !!sequence && sequence.index < sequence.total - 1 && atEnd;
  const next = useCallback(() => {
    if (toNextTheme && sequence) {
      sequence.onNext({ focus: focusRef.current });
      return;
    }
    setStage((s) => {
      if (s === 'question') return 0;
      if (s < last) return s + 1;
      return hasQuestion ? 'question' : 0;
    });
  }, [last, hasQuestion, setStage, toNextTheme, sequence]);
  // In a sequence, back from this concept's first step leads to the previous one.
  const toPrevTheme = !!sequence?.onPrev && sequence.index > 0 && stage === 0;
  const prev = useCallback(() => {
    if (toPrevTheme && sequence?.onPrev) {
      sequence.onPrev({ focus: focusRef.current });
      return;
    }
    setStage((s) => (s === 'question' ? last : Math.max(0, s - 1)));
  }, [last, setStage, toPrevTheme, sequence]);
  const restart = useCallback(() => setStage(0), [setStage]);
  const replay = useCallback(() => {
    if (stage !== 'question') playStep(stage);
  }, [stage, playStep]);
  const longPress = useLongPress(restart);
  const onReplayClick = () => {
    if (longPress.takeFired()) return;
    replay();
  };

  const closePicker = useCallback(() => setPicking(null), []);
  const showClose = useModalCloseVisible();
  useEscapeToClose(isOpen && !picking && !focus && !drillEditing, onClose);
  /** "✕ Sulje" in the players' view: back to the coach view, or out when it was opened straight in it. */
  const closePresentation = direct ? onClose : exitFocus;
  useEscapeToClose(isOpen && !picking && focus && !drillEditing, closePresentation);
  useEscapeToClose(!!picking, closePicker);
  // Order matters: the players' view's guard sits above the modal's, the picker's above both. Opened
  // straight in the players' view, the modal's own guard closes it.
  useModalHardwareBack(isOpen, onClose);
  useHardwareBackSubLevel(isOpen && focus && !direct, exitFocus);
  useHardwareBackSubLevel(!!picking, closePicker);

  useEffect(() => {
    if (!isOpen || picking || drillEditing) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'ArrowRight') {
        e.preventDefault();
        next();
      } else if (e.key === 'ArrowLeft') {
        e.preventDefault();
        prev();
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, picking, drillEditing, next, prev]);

  // Swipe on the pitch: a clearly horizontal drag.
  const swipeStart = useRef<{ x: number; y: number; id: number } | null>(null);
  /** A swipe just changed the step: the click the browser may still send is not a tap. */
  const swiped = useRef(false);
  const onPointerDown = (e: React.PointerEvent) => {
    swiped.current = false;
    if (e.pointerType === 'mouse') return;
    swipeStart.current = { x: e.clientX, y: e.clientY, id: e.pointerId };
  };
  const onPointerUp = (e: React.PointerEvent) => {
    const s = swipeStart.current;
    swipeStart.current = null;
    if (!s || s.id !== e.pointerId) return;
    const dx = e.clientX - s.x;
    const dy = e.clientY - s.y;
    if (Math.abs(dx) < 50 || Math.abs(dx) < Math.abs(dy) * 1.5) return;
    swiped.current = true;
    if (dx < 0) next();
    else prev();
  };

  // The players' view: a tap on the right half goes forward, the left half back. A disc's own tap
  // (the name picker) comes first.
  const onFocusTap = (e: React.MouseEvent<HTMLElement>) => {
    if (picking || swiped.current) return;
    const target = e.target as Element;
    if (target.closest('[data-player][role="button"]') || target.closest('[data-pt-picker]')) return;
    const rect = e.currentTarget.getBoundingClientRect();
    if (e.clientX - rect.left >= rect.width / 2) next();
    else prev();
  };

  // The coach view: a tap on the pitch (not a swipe, not a vertical scroll, which the browser takes
  // over and never sends as a click) opens the players' view. The names are chosen there.
  const onCoachPitchTap = () => {
    if (swiped.current) return;
    enterFocus();
  };

  // --- Names on the discs.
  const rosterById = useMemo(() => new Map(roster.map((p) => [p.id, p])), [roster]);
  const assignment = useMemo(() => {
    if (!validation.ok) return {};
    const auto = assignPlayers(validation.concept, roster, fieldPlayers);
    const merged: Record<string, string | undefined> = { ...auto };
    for (const [cid, pid] of Object.entries(overrides)) merged[cid] = pid ?? undefined;
    return merged;
  }, [validation, roster, fieldPlayers, overrides]);
  const names = useMemo(() => {
    const out: Record<string, string> = {};
    if (!validation.ok) return out;
    for (const p of validation.concept.players) {
      if (p.side !== 'us') continue;
      const player = assignment[p.id] ? rosterById.get(assignment[p.id] as string) : undefined;
      const name = player ? discName(player) : '';
      if (name) out[p.id] = name;
    }
    return out;
  }, [validation, assignment, rosterById]);
  const discTapLabel = useCallback(
    (id: string) =>
      names[id]
        ? t('playbook.changePlayerNamed', 'Change player: {{name}}', { name: names[id] })
        : t('playbook.changePlayer', 'Choose a player'),
    [names, t],
  );

  const choose = (playerId: string | null) => {
    if (!picking) return;
    setOverrides((o) => {
      const nextO = { ...o, [picking]: playerId };
      // The chosen player leaves the disc they were on: swap the two.
      if (playerId) {
        const from = Object.entries(assignment).find(([cid, pid]) => pid === playerId && cid !== picking)?.[0];
        if (from) nextO[from] = assignment[picking] ?? null;
      }
      return nextO;
    });
    setPicking(null);
  };

  // How the players get to the step on screen: a new object per step change or replay (none when
  // the step stays, e.g. the last step -> the question).
  const transition = useMemo<ConceptTransition | null>(() => {
    if (!validation.ok) return null;
    const c = validation.concept;
    const to = nav.stage === 'question' ? last : nav.stage;
    if (nav.replay) {
      // The step's own move, from where it begins. Step 1 and a new variation have none: their marks fade in again.
      if (to === 0 || crossesCut(c, to - 1, to)) return { motion: null };
      return { motion: planMotion(c, to - 1, to), startAt: stepPlaces(resolveStep(c, to - 1)) };
    }
    const from = nav.from === 'question' ? last : nav.from;
    if (from === to) return null;
    return { motion: crossesCut(c, from, to) ? null : planMotion(c, from, to) };
  }, [validation, nav, last]);

  if (!isOpen) return null;

  if (!validation.ok) {
    return (
      <div role="dialog" aria-modal="true" className="fixed inset-0 z-[60] flex flex-col items-center justify-center gap-4 bg-carbon px-6 text-center text-ink">
        <p className="text-lg">{t('playbook.invalidConcept', 'This game concept cannot be shown.')}</p>
        <button type="button" onClick={onClose} className="s1-ghost h-12 rounded-full px-6 font-semibold">
          {t('common.close', 'Close')}
        </button>
      </div>
    );
  }

  const c = validation.concept;
  const resolved = resolveStep(c, index);
  const inQuestion = stage === 'question';
  const primaryLabel = toNextTheme
    ? t('playbook.nextTheme', 'Next theme')
    : inQuestion
      ? t('playbook.restart', 'Start over')
      : index < last
        ? t('playbook.next', 'Next')
        : hasQuestion
          ? t('playbook.toQuestion', 'Think about it')
          : t('playbook.restart', 'Start over');
  /** The primary goes on to the next step: it gets the › arrow (the longer labels need the room). */
  const primaryForward = !inQuestion && index < last;
  const pickingPlayer = picking ? assignment[picking] : undefined;
  const pickable = roster.filter((p) => !p.archived);

  const pitch = (
    <ConceptBoard
      key={c.id}
      concept={c}
      index={index}
      width={boardW}
      transition={transition}
      names={names}
      // Names are chosen in the players' view; in the coach view a tap on a disc opens it like the pitch.
      onDiscTap={focus && pickable.length > 0 ? setPicking : undefined}
      discTapLabel={discTapLabel}
      focus={focus}
      speed={focus && slow ? SLOW_MOTION_SPEED : 1}
      arrowScale={focus ? PLAYERS_ARROW_SCALE : undefined}
    />
  );
  const pitchLabel = t('playbook.pitchLabel', 'Pitch, step {{current}} of {{total}}', { current: index + 1, total: steps.length });
  const replayLabel = t('playbook.replay', 'Again');
  const replayHint = t('playbook.replayHint', 'Plays this step again. Hold to start over.');

  const picker = picking && (
    <div data-pt-picker className="fixed inset-0 z-[61] flex items-end justify-center bg-[rgb(2_6_23/0.6)] sm:items-center" onClick={closePicker}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="playbook-pick-title"
        className="s1-sheet max-h-[75vh] w-full max-w-md overflow-y-auto rounded-t-[28px] px-4 pt-4 pb-[max(20px,env(safe-area-inset-bottom))] sm:rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <h3 id="playbook-pick-title" className="px-1 pb-3 font-display text-[24px] font-extrabold">
          {t('playbook.changePlayer', 'Choose a player')}
        </h3>
        <ul className="flex flex-col gap-1">
          {pickable.map((p) => {
            const current = p.id === pickingPlayer;
            return (
              <li key={p.id}>
                <button
                  type="button"
                  onClick={() => choose(p.id)}
                  aria-pressed={current}
                  className={`flex h-12 w-full items-center justify-between rounded-2xl px-4 text-left text-[16px] font-semibold ${
                    current ? 'bg-action/15 text-action' : 'text-ink hover:bg-white/5'
                  }`}
                >
                  <span className="truncate">{p.name}</span>
                  {p.jerseyNumber && <span className="text-ink-3 tabular-nums">#{p.jerseyNumber}</span>}
                </button>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              onClick={() => choose(null)}
              className="flex h-12 w-full items-center rounded-2xl px-4 text-left text-[16px] text-ink-3 hover:bg-white/5"
            >
              {t('playbook.noName', 'No name')}
            </button>
          </li>
        </ul>
        <button type="button" onClick={closePicker} className="s1-ghost mt-3 h-12 w-full rounded-full font-semibold">
          {t('common.cancel', 'Cancel')}
        </button>
      </div>
    </div>
  );

  /**
   * The step dots: a tap jumps to that step's start and plays its move. Sized in px (final review D2),
   * like the controls: a large text size must not take the pitch's room.
   */
  const dots = (big: boolean) => (
    <div className={`flex min-w-0 flex-1 ${big ? 'gap-[8px]' : 'gap-[6px]'}`} data-testid="playbook-dots">
      {steps.map((_, i) => {
        const on = !inQuestion && i === index;
        const done = inQuestion || i < index;
        return (
          <button
            key={i}
            type="button"
            onClick={() => playStep(i)}
            aria-label={t('playbook.stepN', 'Step {{n}}', { n: i + 1 })}
            aria-current={on ? 'step' : undefined}
            // The small row's tap area is 40 px tall in a 24 px slot (-my-2): easy to hit, no room taken from the pitch.
            className={`group flex flex-1 items-center focus-visible:outline-none ${big ? 'h-[44px]' : '-my-[8px] h-[40px]'}`}
          >
            <span
              className={`block w-full rounded-full transition-colors group-focus-visible:ring-2 group-focus-visible:ring-action ${big ? 'h-[8px]' : 'h-[6px]'} ${
                on ? 'bg-action' : done ? 'bg-action/45' : 'bg-white/15'
              }`}
            />
          </button>
        );
      })}
    </div>
  );

  /**
   * ‹  ↻ Uudestaan  Seuraava ›: the same in both views, bigger for the players. Sized in px (final review
   * D2, like the app's other fixed control bars): at 150 % text on a 360 px phone the rem sizes grew the
   * row to two 84 px rows and left the coach view's pitch ~150 px wide. The labels are px-sized already.
   */
  const controls = (big: boolean) => {
    const h = big ? 'h-[64px] max-[419px]:h-[56px]' : 'h-[56px]';
    return (
      // A row under 320 px (a phone narrower than 352 px): the primary takes a full row of its own above
      // ‹ and ↻, so its label is never cut ("S…").
      <div className="@container w-full">
      <div className="flex w-full flex-wrap items-center gap-[8px]" data-testid="playbook-controls">
        <button
          type="button"
          onClick={prev}
          disabled={stage === 0 && !toPrevTheme}
          aria-label={toPrevTheme ? t('playbook.previousTheme', 'Previous theme') : t('playbook.previous', 'Previous step')}
          className={`${ROUND_BUTTON} ${big ? 'h-[64px] w-[64px] max-[419px]:h-[56px] max-[419px]:w-[56px]' : 'h-[56px] w-[56px]'}`}
        >
          <HiChevronLeft className={big ? 'h-[28px] w-[28px]' : 'h-[24px] w-[24px]'} aria-hidden="true" />
        </button>
        {inQuestion ? (
          // The end screen: "Alkuun" here when the primary moves on to the next theme.
          toNextTheme && (
            <button
              type="button"
              onClick={restart}
              data-testid="playbook-restart"
              className={`s1-ghost flex ${h} flex-shrink-0 items-center justify-center gap-[8px] rounded-full px-[20px] text-[16px] font-semibold text-ink ${FOCUS_RING}`}
            >
              <HiArrowPath className="h-[20px] w-[20px]" aria-hidden="true" />
              {t('playbook.restart', 'Start over')}
            </button>
          )
        ) : (
          <button
            type="button"
            onClick={onReplayClick}
            {...longPress.handlers}
            title={replayHint}
            data-testid="playbook-replay"
            // Under 400 px the label would squeeze the primary's: the round ↻ alone (its name stays for screen readers).
            className={`s1-ghost flex ${h} flex-shrink-0 select-none items-center justify-center gap-[8px] rounded-full px-[16px] font-semibold text-ink max-[399px]:w-[56px] max-[399px]:px-0 ${big ? 'text-[17px]' : 'text-[16px]'} ${FOCUS_RING}`}
            style={{ WebkitTouchCallout: 'none' }}
          >
            <HiArrowPath className="h-[20px] w-[20px]" aria-hidden="true" />
            <span className="max-[399px]:sr-only">{replayLabel}</span>
          </button>
        )}
        <button
          type="button"
          onClick={next}
          className={`s1-primary flex ${h} min-w-0 flex-1 items-center justify-center gap-[4px] rounded-full px-[16px] font-bold @max-[320px]:order-first @max-[320px]:basis-full ${big ? 'text-[18px]' : 'text-[16px]'} focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white`}
          data-testid="playbook-next"
        >
          <span className="truncate">{primaryLabel}</span>
          {primaryForward && <HiChevronRight className="h-[20px] w-[20px] flex-shrink-0" aria-hidden="true" />}
        </button>
      </div>
      </div>
    );
  };

  if (focus) {
    const titleSize = resolved.step.title.length > LONG_TITLE_CHARS ? PLAYERS_TITLE_SIZE_LONG : PLAYERS_TITLE_SIZE;
    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`${c.title} - ${t('playbook.showPlayers', 'Show the players')}`}
        data-testid="playbook-focus"
        className="fixed inset-0 z-[60] flex select-none flex-col overflow-hidden bg-carbon font-ui text-ink antialiased"
        style={{ paddingTop: 'max(8px, env(safe-area-inset-top))', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
      >
        <style>{MOTION_CSS}</style>
        {/* Top: ✕ Sulje, the step dots, the counter, slow motion. Sulje returns to where the presentation was
            opened from (owner 2026-12-25, option A: the coach view from the library; else out). On a narrow
            row (under 24rem: a 360 px phone, or large text) the dots take a row of their own under the pill,
            the counter and ×0.6, so the label is never cut. */}
        <div className="@container mx-auto w-full max-w-[1040px] flex-shrink-0">
        <div className="flex w-full flex-wrap items-center gap-x-3 gap-y-2 px-3 pb-2 sm:px-6" data-testid="playbook-focus-top">
          <button
            type="button"
            onClick={closePresentation}
            className={`s1-ghost flex h-11 flex-shrink-0 items-center gap-1 rounded-full pl-2.5 pr-4 text-[15px] font-semibold text-ink @max-[24rem]:mr-auto ${FOCUS_RING}`}
            data-testid="playbook-focus-exit"
          >
            <HiXMark className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
            <span className="whitespace-nowrap">{t('playbook.closePresentation', 'Close')}</span>
          </button>
          <div className="flex min-w-0 flex-1 @max-[24rem]:order-last @max-[24rem]:basis-full">{dots(true)}</div>
          <span
            className="flex-shrink-0 font-display text-[clamp(22px,3.6vw,32px)] font-extrabold tabular-nums text-action"
            data-testid="playbook-focus-counter"
          >
            {index + 1}/{steps.length}
          </span>
          <button
            type="button"
            onClick={toggleSlow}
            aria-pressed={slow}
            aria-label={t('playbook.slowMotion', 'Slow motion')}
            title={t('playbook.slowMotion', 'Slow motion')}
            data-testid="playbook-slow"
            className={`flex h-11 flex-shrink-0 items-center justify-center rounded-full px-3 text-[14px] font-bold tabular-nums ${FOCUS_RING} ${
              slow ? 'bg-action/15 text-action ring-1 ring-action/60' : 'border border-white/10 bg-surface-2 text-ink-2'
            }`}
          >
            ×{(0.6).toLocaleString(i18n?.language === 'fi' ? 'fi-FI' : 'en-GB')}
          </button>
        </div>
        </div>

        {/* The board and the step's one sentence: a tap on a half steps, a swipe too. */}
        <div
          className="relative flex min-h-0 flex-1 flex-col"
          style={{ touchAction: 'pan-y' }}
          onClick={onFocusTap}
          onPointerDown={onPointerDown}
          onPointerUp={onPointerUp}
          onPointerCancel={() => (swipeStart.current = null)}
          data-testid="playbook-focus-pitch"
        >
          <div ref={areaRef} role="group" aria-label={pitchLabel} className="flex min-h-0 flex-1 items-center justify-center">
            {pitch}
          </div>
          <div
            className="mx-auto flex w-full max-w-[1040px] flex-shrink-0 items-center justify-center px-5 sm:px-8"
            style={{ height: PLAYERS_TITLE_BOX }}
            aria-live="polite"
          >
            {!inQuestion && (
              <p
                key={index}
                className="pt-text line-clamp-2 text-center font-display font-extrabold leading-[1.08] text-balance"
                style={{ fontSize: titleSize }}
                data-testid="playbook-focus-title"
              >
                {resolved.step.title}
              </p>
            )}
          </div>

          {inQuestion && (
            <div
              key="q"
              className="pt-text absolute inset-0 flex flex-col justify-center bg-carbon/95 px-[8vw]"
              aria-live="polite"
            >
              <p className="text-[clamp(14px,2.4vw,20px)] font-bold uppercase tracking-[0.18em] text-action">
                {t('playbook.toQuestion', 'Think about it')}
              </p>
              <p
                className="mt-3 font-display text-[clamp(34px,7.2vw,72px)] font-extrabold leading-[1.08] text-balance"
                data-testid="playbook-focus-question"
              >
                {c.question}
              </p>
            </div>
          )}
        </div>

        <div className="mx-auto w-full max-w-[760px] flex-shrink-0 px-[12px] pt-[12px] sm:px-[24px]">{controls(true)}</div>
        {picker}
      </div>
    );
  }

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="playbook-title"
      data-testid="playbook-presentation"
      className="fixed inset-0 z-[60] flex flex-col items-center bg-carbon font-ui text-ink antialiased"
      style={{ paddingTop: 'max(12px, env(safe-area-inset-top))', paddingBottom: 'max(14px, env(safe-area-inset-bottom))' }}
    >
      <style>{MOTION_CSS}</style>

      {/* The board, the step's text under it, then Painopisteet (scrolls). */}
      <div ref={areaRef} onScroll={updateMoreBelow} className="relative min-h-0 w-full flex-1 overflow-y-auto overscroll-contain" data-testid="playbook-coach-scroll">
        {/* Header: inside the scroll area, so a drag that starts on the title scrolls too (owner 2026-12-25:
            the first try to scroll from the title or the pitch did nothing). */}
        {/* The title keeps at least 176 px; with less the Näytä pelaajille button wraps under it instead of
            cutting the title to "Perusmuoto …" (owner 2026-12-24). In px like the title's own size (final
            review D2): a large text size no longer wraps it and takes the pitch's room. */}
        <div ref={headerRef} className="mx-auto flex w-full flex-wrap items-center gap-x-[12px] gap-y-[8px] px-[16px] pb-[12px] sm:px-[28px]" style={{ maxWidth: PANEL_MAX_W }} data-testid="playbook-header">
          <div className="min-w-[176px] flex-1">
            <p className="line-clamp-2 break-words text-[11px] font-semibold uppercase tracking-[0.14em] text-ink-3" data-testid="playbook-eyebrow">
              {sequence && sequence.total > 1 && (
                <span className="text-action">
                  {t('playbook.themeOf', 'Theme {{n}}/{{total}}', { n: sequence.index + 1, total: sequence.total })} ·{' '}
                </span>
              )}
              {ownHost?.playbookId === OWN_PLAYBOOK_ID && <>{t('playbook.own.collection', 'Own')} · </>}
              {c.phase} · {formatLabel(c)}
            </p>
            <h2 id="playbook-title" className="line-clamp-2 break-words font-display text-[clamp(24px,4vw,32px)] font-extrabold leading-[1.05]">
              {c.title}
            </h2>
          </div>
          {/* Dark with an orange ▶ (owner 2026-12-25): Seuraava stays the screen's only orange button. */}
          <button
            type="button"
            onClick={enterFocus}
            className={`s1-ghost flex h-[44px] flex-shrink-0 items-center gap-[6px] rounded-full pl-[14px] pr-[16px] text-[15px] font-bold text-ink ${FOCUS_RING}`}
            data-testid="playbook-focus-enter"
          >
            <HiPlay className="h-[16px] w-[16px] text-action" aria-hidden="true" />
            {t('playbook.showPlayers', 'Show the players')}
          </button>
          {showClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close', 'Close')}
              title={t('common.close', 'Close')}
              className={`${ROUND_BUTTON} h-[44px] w-[44px]`}
              data-testid="playbook-close"
            >
              <HiXMark className="h-[20px] w-[20px]" aria-hidden="true" />
            </button>
          )}
        </div>

        <div ref={columnRef} className="mx-auto flex w-full flex-col px-[16px] sm:px-[28px]" style={{ maxWidth: PANEL_MAX_W }}>
          <div className="flex justify-center">
            {/* A tap opens the players' view, a sideways swipe changes the step, a vertical drag scrolls (pan-y). */}
            <div
              onPointerDown={onPointerDown}
              onPointerUp={onPointerUp}
              onPointerCancel={() => (swipeStart.current = null)}
              onClick={onCoachPitchTap}
              style={{ touchAction: 'pan-y' }}
              aria-label={pitchLabel}
              role="group"
              className="relative cursor-pointer"
              data-testid="playbook-coach-pitch"
            >
              {pitch}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  enterFocus();
                }}
                aria-label={t('playbook.fullScreen', 'Show full screen')}
                title={t('playbook.fullScreen', 'Show full screen')}
                data-testid="playbook-enlarge"
                // Beside the pitch's top right corner when there is room, else inside it (it must not hide a goal).
                className={`absolute ${area.w - boardW >= 92 ? '-right-[46px] top-0 bg-surface-2' : 'right-[6px] top-[6px] bg-carbon/75'} flex h-10 w-10 items-center justify-center rounded-[5px] border border-white/15 text-ink ${FOCUS_RING}`}
              >
                <HiArrowsPointingOut className="h-[18px] w-[18px]" aria-hidden="true" />
              </button>
            </div>
          </div>

          <div ref={belowRef} className="flex flex-col gap-[8px] pt-[12px]">
            <div className="flex">{dots(false)}</div>
            {/* The full box's height, measured: the pitch is sized against it (see the measure above). */}
            <div ref={textReserveRef} aria-hidden="true" className="pointer-events-none invisible absolute left-0 top-0" style={{ height: TEXT_PANEL_HEIGHT }} />
            <div
              key={inQuestion ? 'q' : index}
              ref={textRef}
              className="pt-text overflow-y-auto overscroll-contain"
              // At most TEXT_PANEL_HEIGHT: the pitch is sized as if the box were full, so a step with long
              // text must not take more room - otherwise the pitch shrank step by step (owner,
              // 2026-11-21). Long text scrolls inside this box instead; a short one leaves no gap (owner
              // 2026-12-24: the empty space read as the end of the screen).
              style={{ maxHeight: TEXT_PANEL_HEIGHT }}
              aria-live="polite"
            >
              {inQuestion ? (
                <>
                  <p className="text-[12px] font-bold uppercase tracking-[0.16em] text-action">
                    {t('playbook.toQuestion', 'Think about it')}
                  </p>
                  <p className="mt-1 font-display text-[clamp(26px,4.6vw,40px)] font-extrabold leading-[1.12]" data-testid="playbook-question">
                    {c.question}
                  </p>
                </>
              ) : (
                <>
                  <div className="flex items-baseline gap-2.5">
                    <span className="whitespace-nowrap text-[clamp(13px,1.9vw,16px)] font-bold tabular-nums text-action" data-testid="playbook-counter">
                      {index + 1} / {steps.length}
                    </span>
                    <h3 className="font-display text-[clamp(22px,3.6vw,30px)] font-extrabold leading-[1.15]" data-testid="playbook-step-title">
                      {resolved.step.title}
                    </h3>
                  </div>
                  <p className="mt-1 text-[clamp(16px,2.6vw,21px)] leading-[1.45] text-ink-2">{resolved.step.text}</p>
                </>
              )}
            </div>
          </div>

          {/* The actions right under the step text, before Painopisteet (owner 2026-12-24: below the fold they
              were never found). In the open, not behind a "⋯": one tap, and in a match's theme picking
              "Lisää seuraavaan otteluun" is the reason the view is open. */}
          {(addToGame || copyToDrill) && (
            <div className="pt-3" data-testid="playbook-actions">
              {addToGame && (
                <div>
                  {addToGame.added ? (
                    <p className="flex min-h-12 items-center gap-2 px-1 text-[15px] font-semibold text-ink-2" data-testid="playbook-in-next-game">
                      <HiCheck className="h-5 w-5 flex-shrink-0 text-win" aria-hidden="true" />
                      <span className="min-w-0">
                        {t('playbook.inNextGame', 'Added to the next match')}
                        <span className="block text-[13px] font-normal text-ink-3">{addToGame.label}</span>
                      </span>
                    </p>
                  ) : (
                    <button
                      type="button"
                      onClick={addToGame.onAdd}
                      data-testid="playbook-add-next-game"
                      className={`s1-ghost flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 py-2 text-left text-ink ${FOCUS_RING}`}
                    >
                      <HiPlus className="h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
                      <span className="min-w-0 flex-1">
                        <span className="block text-[15px] font-semibold">{t('playbook.addToNextGame', 'Add to the next match')}</span>
                        <span className="block truncate text-[13px] text-ink-3">{addToGame.label}</span>
                      </span>
                    </button>
                  )}
                </div>
              )}
              {copyToDrill &&
                (ownHost ? (
                  <OwnConceptActions concept={c} {...ownHost} onEditingChange={setDrillEditing} />
                ) : (
                  <CopyConceptToDrill concept={c} onEditingChange={setDrillEditing} />
                ))}
            </div>
          )}

          {/* Painopisteet, v1: the steps' titles (they read as cues). A tap plays that step. */}
          <section className="pt-4 pb-4" aria-labelledby="playbook-keypoints" data-testid="playbook-keypoints">
            <h3 id="playbook-keypoints" className="text-[12px] font-bold uppercase tracking-[0.16em] text-ink-3">
              {t('playbook.keyPoints', 'Key points')}
            </h3>
            <ol className="mt-2 flex flex-col">
              {steps.map((s, i) => {
                const on = !inQuestion && i === index;
                return (
                  <li key={i}>
                    <button
                      type="button"
                      onClick={() => playStep(i)}
                      aria-current={on ? 'step' : undefined}
                      className={`flex min-h-11 w-full items-center gap-3 rounded-xl px-1 text-left ${FOCUS_RING}`}
                    >
                      <span
                        className={`flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-full text-[14px] font-extrabold tabular-nums ${
                          on ? 'bg-action text-on-action' : 'bg-action/15 text-action'
                        }`}
                        aria-hidden="true"
                      >
                        {i + 1}
                      </span>
                      <span className={`min-w-0 flex-1 text-[16px] leading-snug ${on ? 'font-semibold text-ink' : 'text-ink-2'}`}>{s.title}</span>
                    </button>
                  </li>
                );
              })}
            </ol>
          </section>
        </div>
        {moreBelow && (
          <div
            aria-hidden="true"
            className="pointer-events-none sticky bottom-0 -mt-6 h-6 w-full bg-gradient-to-t from-carbon to-transparent"
            data-testid="playbook-more-below"
          />
        )}
      </div>

      {/* Controls */}
      <div className="w-full flex-shrink-0 px-[16px] pt-[12px] sm:px-[28px]" style={{ maxWidth: PANEL_MAX_W }}>
        {controls(false)}
      </div>

      {/* Player picker for one disc. */}
      {picker}
    </div>
  );
}
