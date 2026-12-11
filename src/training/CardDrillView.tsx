'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineArrowsPointingOut, HiXMark } from 'react-icons/hi2';
import { Z_LAYER, sectionLabelStyle, wizardCloseButtonStyle } from '@/styles/modalStyles';
import type { GameType } from '@/types/game';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import TrainingModal from './TrainingModal';
import { DisplayBoard, PhaseControls, usePhasePlayback } from './DrillDiagramBoard';
import { DiagramFullscreenViewer, fitBoard } from './DiagramFullscreen';
import { DrillAdaptations, TextParagraphs, pointsHeadingLabel } from './DrillEditor';
import type { DrillCopy, DrillDiagram } from './types';

/**
 * A harjoite opened full size from the Practice Card and from a held
 * practice's read-only view (r5): the picture across the screen (a tap: the
 * full screen), the goals list and the instructions.
 */

type T = ReturnType<typeof useTranslation>['t'];

/**
 * The drill view's picture: a tap opens it on the full screen. A phased drill
 * (#33) plays here, its controls under the picture.
 */
function DrillViewPicture({
  t,
  title,
  diagram,
  gameType,
  width,
  onBig,
}: {
  t: T;
  title: string;
  diagram: DrillDiagram;
  gameType: GameType;
  width: number;
  onBig: () => void;
}) {
  const playback = usePhasePlayback(diagram);
  // A turned half pitch is taller than wide: never taller than about 60 % of the screen.
  const maxHeight = typeof window !== 'undefined' ? Math.max(240, window.innerHeight * 0.6) : 520;
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        onClick={onBig}
        aria-label={t('training.card.openDiagram', 'Show the picture on the full screen: {{name}}', { name: title })}
        // As wide as the picture and centred (owner 2026-12-11: a full-width button left the picture's right
        // corners square and the expand mark beside the picture); the rounded corners clip the picture itself.
        className="relative mx-auto block w-fit max-w-full overflow-hidden rounded-[14px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid="card-drill-diagram"
        data-frame={playback.count > 1 ? playback.frame + 1 : undefined}
      >
        <DisplayBoard
          diagram={playback.diagram}
          boxWidth={fitBoard({ w: Math.max(200, Math.floor(width)), h: maxHeight }, diagram.area, 340).boxW}
          gameType={gameType}
          still
          runoff
          ariaLabel={title}
          arrowOpacity={playback.arrowOpacity}
        />
        {/* Owner round 2: the expand mark sits bottom right - top right is where the X is expected. */}
        <span aria-hidden="true" className="absolute bottom-2 right-2 flex h-9 w-9 items-center justify-center rounded-full bg-black/60 text-white" data-testid="card-drill-diagram-expand">
          <HiOutlineArrowsPointingOut className="h-5 w-5" />
        </span>
      </button>
      <PhaseControls playback={playback} testId="card-phase-controls" />
    </div>
  );
}

/** A harjoite full size: the picture across the screen, the instructions and the goals list. */
export function DrillView({
  t,
  title,
  item,
  gameType,
  big,
  onBig,
  onClose,
}: {
  t: T;
  title: string;
  item: DrillCopy;
  gameType: GameType;
  /** The picture on the full screen (#21: tap it; read-only, one orientation). */
  big: boolean;
  onBig: (big: boolean) => void;
  onClose: () => void;
}) {
  const { diagram, coachingPoints: points, description, pointsHeading, easier, harder } = item;
  // Its own layer over the card (Treenit back fix): back closes only this view.
  useModalHardwareBack(true, onClose);
  const [width, setWidth] = useState(() => (typeof window !== 'undefined' ? Math.min(window.innerWidth - 24, 616) : 340));
  useEffect(() => {
    const measure = () => setWidth(Math.min(window.innerWidth - 24, 616));
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  return (
    <TrainingModal
      title={title}
      onClose={onClose}
      closeLabel={t('common.close', 'Close')}
      closeTestId="card-drill-close"
      zClass={Z_LAYER.modalNested}
      testId="card-drill-view"
      // Owner round 2: a clear X top right (where it is looked for); back and a tap on the empty
      // space close it too.
      actions={
        <button type="button" onClick={onClose} aria-label={t('common.close', 'Close')} className={wizardCloseButtonStyle} data-testid="card-drill-x">
          <HiXMark className="h-6 w-6" aria-hidden="true" />
        </button>
      }
      onBackdropClick={onClose}
      hideClose
    >
      {diagram && <DrillViewPicture t={t} title={title} diagram={diagram} gameType={gameType} width={width} onBig={() => onBig(true)} />}
      {diagram && big && (
        <DiagramFullscreenViewer
          diagram={diagram}
          gameType={gameType}
          title={title}
          points={points}
          pointsHeading={pointsHeadingLabel(t, pointsHeading)}
          onClose={() => onBig(false)}
        />
      )}
      {/* The points first, the instructions under them: the same order as on the card (C5). */}
      {points && points.length > 0 && (
        <section aria-labelledby="card-drill-points" className="flex flex-col gap-1.5">
          <h3 id="card-drill-points" className={sectionLabelStyle}>
            {pointsHeadingLabel(t, pointsHeading)}
          </h3>
          <ul className="flex flex-col gap-1.5">
            {points.map((p, i) => (
              <li key={i} className="flex gap-2 text-[18px] leading-snug text-ink">
                <span aria-hidden="true" className="text-ink-3">
                  •
                </span>
                <span>{p}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      <TextParagraphs text={description} className="text-[17px] leading-relaxed text-ink" testId="card-drill-description" />
      <DrillAdaptations t={t} easier={easier} harder={harder} testId="card-drill-adaptations" />
    </TrainingModal>
  );
}

