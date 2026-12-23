'use client';

import React, { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import DrillDiagramBoard from '@/training/DrillDiagramBoard';
import { resolveStep } from './resolveStep';
import { easeStandard, type StepMotion } from './motion';
import { conceptBoard, conceptDiscRadius, motionTrack, stepPlaces, type ConceptPlaces } from './conceptDiagram';
import type { Concept } from './types';

/**
 * A concept's step on the drill board (DrillDiagramBoard through conceptBoard: one look with the
 * Treenit drills, owner 2026-12-22). Replaces the Pelikirja's own board (PlaybookPitch).
 *
 * Moving between steps (`transition`, a new object per step change): the players and the ball travel
 * frame by frame (requestAnimationFrame) along the planned paths (planMotion: along the arrow that
 * announced the move, the time growing with the distance), then the new step's arrows and zones fade
 * in. A move over a `cut` step (`motion: null`) jumps, its marks fading in. A step change in mid-move
 * carries on from where everyone is drawn. Under prefers-reduced-motion everything jumps.
 */

/** How long the new step's arrows and zones take to fade in; they start at this share of the move. */
export const MARKS_FADE_MS = 320;
const MARKS_START = 0.7;

/** One step change: how everyone moves into it (null = they jump: a new variation). */
export interface ConceptTransition {
  motion: StepMotion | null;
  /**
   * Start the move from these places instead of where everyone is drawn now: replaying a step
   * (↻, a step dot) puts the players back where its move begins first.
   */
  startAt?: ConceptPlaces;
}

interface ConceptBoardProps {
  concept: Concept;
  /** The step shown (clamped). */
  index: number;
  width: number;
  transition?: ConceptTransition | null;
  /** Names on our discs, by concept player id. */
  names?: Record<string, string>;
  onDiscTap?: (conceptPlayerId: string) => void;
  discTapLabel?: (conceptPlayerId: string) => string;
  /** Focus mode: discs at DISC_RADIUS_RATIO of the (larger) board, no clamp. */
  focus?: boolean;
  /** Playback speed of the moves (1 = as planned, 0.6 = the players' view's slow motion). */
  speed?: number;
  /** The arrows' line this much thicker (the players' view, for glare). */
  arrowScale?: number;
  ariaLabel?: string;
}

function prefersReducedMotion(): boolean {
  return typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function ConceptBoard({
  concept,
  index,
  width,
  transition,
  names,
  onDiscTap,
  discTapLabel,
  focus = false,
  speed = 1,
  arrowScale,
  ariaLabel,
}: ConceptBoardProps) {
  const resolved = useMemo(() => resolveStep(concept, index), [concept, index]);
  const target = useMemo(() => stepPlaces(resolved), [resolved]);
  /** A move or a fade in progress; null = the step as it stands. */
  const [shown, setShown] = useState<{ places: ConceptPlaces; marks: number } | null>(null);
  /** Where everyone is drawn right now (a step change in mid-move starts from here). */
  const live = useRef<ConceptPlaces>(target);
  const frame = useRef<number | null>(null);
  const stop = () => {
    if (frame.current !== null && typeof cancelAnimationFrame === 'function') cancelAnimationFrame(frame.current);
    frame.current = null;
  };
  useEffect(() => () => stop(), []);
  /** The transition the board was mounted with is already over (a remount: focus mode on or off). */
  const seen = useRef(transition);

  useLayoutEffect(() => {
    // No step change (the first picture, the last step -> the question): a move in flight goes on.
    if (!transition || transition === seen.current) return;
    seen.current = transition;
    stop();
    if (prefersReducedMotion() || typeof requestAnimationFrame !== 'function') {
      live.current = target;
      setShown(null);
      return;
    }
    if (transition.startAt) live.current = transition.startAt;
    const motion = transition.motion;
    const track = motion && motion.durationMs > 0 ? motionTrack(motion, live.current, target) : null;
    const moveMs = track && motion ? motion.durationMs / (speed > 0 ? speed : 1) : 0;
    const marksAt = moveMs * MARKS_START;
    let t0: number | null = null;
    const tick = (now: number) => {
      if (t0 === null) t0 = now;
      const elapsed = now - t0;
      const k = moveMs > 0 ? Math.min(1, elapsed / moveMs) : 1;
      const places = track ? track(easeStandard(k)) : target;
      const marks = Math.min(1, Math.max(0, (elapsed - marksAt) / MARKS_FADE_MS));
      live.current = places;
      if (k >= 1 && marks >= 1) {
        live.current = target;
        frame.current = null;
        setShown(null);
        return;
      }
      setShown({ places, marks });
      frame.current = requestAnimationFrame(tick);
    };
    const first = track ? track(0) : target;
    live.current = first;
    setShown({ places: first, marks: 0 });
    frame.current = requestAnimationFrame(tick);
    // Only a new step change restarts this; the target is read with it.
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `target` belongs to the transition's step
  }, [transition]);

  const board = useMemo(() => conceptBoard(concept, resolved, shown?.places ?? target), [concept, resolved, shown, target]);
  const teaching = useMemo(
    () => ({
      ...board.teaching,
      names,
      marksOpacity: shown ? shown.marks : 1,
      discRadius: (w: number) => conceptDiscRadius(w, { focus }),
      onPlayerTap: onDiscTap,
      playerTapLabel: discTapLabel,
      ...(arrowScale && arrowScale !== 1 ? { arrowScale } : {}),
    }),
    [board, names, shown, focus, onDiscTap, discTapLabel, arrowScale],
  );
  return (
    <div
      data-testid="playbook-board"
      data-step={resolved.index}
      data-moving={shown ? 'true' : undefined}
      data-move-ms={transition ? Math.round((transition.motion?.durationMs ?? 0) / (speed > 0 ? speed : 1)) : undefined}
    >
      <DrillDiagramBoard diagram={board.diagram} width={width} teaching={teaching} ariaLabel={ariaLabel} />
    </div>
  );
}

export default memo(ConceptBoard);
