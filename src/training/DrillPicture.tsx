'use client';

import React from 'react';
import type { GameType } from '@/types/game';
import { DRILL_CARD_ASPECT, DrillDiagramThumb, FramedDrillThumb, NoDiagramThumb, type BoardTeaching, type ThumbKind } from './DrillDiagramBoard';
import { isDiagramEmpty } from './diagram';
import type { DrillDiagram } from './types';

/**
 * How the picture fills its box:
 * - `box`: a fixed box sized by `className` (the Home strip, the agenda, the
 *   held card's and the summary's rows): the picture fills the box's width,
 *   centred; no picture shows the navy "no picture" tile over the whole box.
 * - `square`: the whole picture centred in a square on its grass (list rows:
 *   the editor, the picker, the theme sheet). Size it with a width class.
 * - `pitch`: the picture at its own pitch shape, as wide as the box (the
 *   practice card's pictures).
 * - `frame`: the library card's fixed 2:3 frame (r33 E1), the pitch fitted whole.
 */
export type DrillPictureShape = 'box' | 'square' | 'pitch' | 'frame';

/** A `rounded*` utility (any variant prefix, e.g. `sm:rounded-lg`); `rounded-none` is harmless but dropped too. */
const ROUNDED = /^(?:[a-z0-9-[\]]+:)*!?rounded(?:-|$)/;

/** `className` with every rounding utility removed: a drill picture is always sharp (T24). */
export function sharpClassName(className: string | undefined): string {
  if (!className) return '';
  return className
    .split(/\s+/)
    .filter((c) => c && !ROUNDED.test(c))
    .join(' ');
}

export interface DrillPictureProps {
  diagram: DrillDiagram | null | undefined;
  shape?: DrillPictureShape;
  /** Size and layout only (width, height, margins). Rounding utilities are removed: drill pictures are sharp. */
  className?: string;
  style?: React.CSSProperties;
  /** No picture: the short text on the tile (leave out where the name is already beside it). */
  label?: string;
  /** No picture: the drill's type or the practice part, for the tile's glyph. */
  kind?: ThumbKind;
  /** `frame` only: the drill's sport, for the empty frame's surface. */
  court?: GameType;
  /** `frame` only: the frame's width / height (default the drill card's 2:3). */
  aspect?: number;
  /** The width used before the box is measured. */
  fallbackWidth?: number;
  /** The phased-drill badge (▶ N). Hidden on pictures too small for it. */
  phaseBadge?: boolean;
  testId?: string;
  /** `frame` only: the Pelikirja's marks on a concept card's picture (BoardTeaching); absent for every drill. */
  teaching?: BoardTeaching;
}

/**
 * THE drill picture (r35 T24, owner 2026-12-18): every small drill picture in
 * the app goes through this one component, so every one has the same sharp
 * corners (`.drill-pic`, owner r29 O13), backing and fit. A ratchet test
 * (`drillPictureRatchet.test.ts`) fails when a drill picture is drawn outside it
 * or gets a rounded corner. A card round it may keep its own small corner
 * (`.drill-card`); the picture never has one of its own.
 */
export default function DrillPicture({
  diagram,
  shape = 'box',
  className,
  style,
  label,
  kind,
  court,
  aspect = DRILL_CARD_ASPECT,
  fallbackWidth,
  phaseBadge = true,
  testId,
  teaching,
}: DrillPictureProps) {
  const sizing = sharpClassName(className);
  const hideBadge = phaseBadge ? '' : '[&_[data-testid=diagram-phases-badge]]:hidden';
  let inner: React.ReactNode;
  let box = 'block';
  if (shape === 'frame') {
    inner = <FramedDrillThumb diagram={diagram} court={court} label={label} kind={kind} aspect={aspect} fallbackWidth={fallbackWidth ?? 160} teaching={teaching} />;
  } else if (shape === 'square') {
    inner = <DrillDiagramThumb diagram={diagram} fallbackWidth={fallbackWidth ?? 84} square label={label} kind={kind} />;
  } else if (shape === 'pitch') {
    inner = <DrillDiagramThumb diagram={diagram} fallbackWidth={fallbackWidth ?? 120} label={label} kind={kind} />;
  } else {
    const width = fallbackWidth ?? 72;
    // The backing: the match view's navy frame, as the Home strip had it.
    box = 'flex items-center justify-center bg-carbon ring-1 ring-inset ring-white/10';
    inner =
      diagram && !isDiagramEmpty(diagram) ? (
        <span className="block w-full">
          <DrillDiagramThumb diagram={diagram} fallbackWidth={width} />
        </span>
      ) : (
        <NoDiagramThumb label={label} kind={kind} width={width} />
      );
  }
  return (
    <span
      className={`drill-pic relative flex-shrink-0 overflow-hidden ${box} ${hideBadge} ${sizing}`}
      style={style}
      aria-hidden="true"
      data-drill-picture={shape}
      data-testid={testId}
    >
      {inner}
    </span>
  );
}
