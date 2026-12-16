'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowUturnLeft, HiCheck, HiOutlineMicrophone, HiOutlinePencil, HiOutlineSparkles, HiOutlineStop, HiOutlineTrash } from 'react-icons/hi2';
import NumericInput from '@/components/NumericInput';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { SILENT_PEAK_LEVEL, useInMemoryRecorder, type MemoryClip, type MicFailure } from '@/hooks/useDictationCapture';
import {
  ModalStickyPrimary,
  Z_LAYER,
  cardStyle,
  chipSelectedStyle,
  chipStyle,
  dangerButtonStyle,
  inputBaseStyle,
  labelStyle,
  secondaryButtonStyle,
  segmentSelectedStyle,
  segmentStyle,
  segmentTrackStyle,
  subtextStyle,
  textareaStyle,
} from '@/styles/modalStyles';
import type { GameType } from '@/types/game';
import { DraftingError, TIMEOUT_MESSAGE, modelPrice, useResolvedAiModel, type DraftingFailure } from '@/utils/aiDrafting';
import { useAiProviderState } from '@/utils/aiProvider';
import { recordAiUsage } from '@/utils/aiUsage';
import logger from '@/utils/logger';
import {
  OPENAI_TRANSCRIBE_MODEL,
  TRANSCRIPTION_TIMEOUT_MESSAGE,
  TRANSCRIPTION_TIMEOUT_MS,
  TranscriptionError,
  estimateTranscriptionUsd,
  getTranscriptionEngine,
  type TranscriptionFailure,
} from '@/utils/transcription';
import DrillDiagramBoard, { DisplayBoard, type BoardPreview } from './DrillDiagramBoard';
import AiProgressOverlay from './AiProgressOverlay';
import AiCostInfo, { AiModelLine, aiCostWords } from './AiCostInfo';
import { PenPanel } from './DrillDiagramEditor';
import { FullscreenShell, boxToBoard, fitBoard, turnedBoardStyle, useElementSize } from './DiagramFullscreen';
import TrainingModal from './TrainingModal';
import { renderSketchImage } from './sketchImage';
import PhotoCropPicker, { type PhotoValue } from './PhotoCropPicker';
import { PhotoError, croppedOutputSize, exportCroppedPhoto, type PhotoFailure } from './photoImage';
import {
  SKETCH_AREAS,
  SKETCH_CUT_OFF,
  SKETCH_DICTATION_MAX_MS,
  SKETCH_IDEA_MAX,
  appendDictatedIdea,
  SKETCH_TIMEOUT_MS,
  draftDrillFromSketch,
  estimateSketchUsd,
  sketchDictationLanguage,
  sketchDictationPrompt,
  type SketchInput,
  type SketchResult,
} from './aiSketch';
import { emptyDiagram, hitTest, strokeFromPath, toDiagramPoint, type DiagramPoint } from './diagram';
import { TRAINING_LIMITS, areaOnCourt, areasFor, type DrillDiagram, type DrillDiagramArea, type DrillDiagramDrawing, type PenColor, type PenWidth } from './types';

/**
 * "Luonnostele (AI)" (Treenit #35): draw the idea with the pen, say it in
 * words (typed, or dictated with the mic button - see IdeaDictation below),
 * optionally give players /
 * minutes / age, and "Luo harjoite" asks the coach's own AI provider for a
 * drill. The answer opens in the drill editor as an unsaved draft (the
 * library does that with `onResult`); nothing is saved here.
 *
 * Shown only by the library, and only while the AI is connected (labs on,
 * consent for the current text, a key) - see aiProvider `connected`. The
 * library itself exists only for accounts with the `training` flag.
 *
 * Before sending: the model that will be used and a cost estimate. While
 * sending: a progress line with the seconds so far, and Cancel. After a
 * failure: a short, sanitized reason and one "Try again".
 *
 * The pen draws on the full screen (owner 2026-12-10, the same shell as the
 * drill editor): the sheet shows the sketch as a preview, a tap opens it.
 * There: the pen's colours and width, undo, an eraser (a stroke touched goes)
 * and clear; the pitch is shown like the editor's (a half pitch turned, goal on
 * the right), the strokes kept in the one stored orientation.
 *
 * "Piirrä | Kuva" (owner 2026-12-10, the app's segmented control): instead of the pen, a photo of a
 * whiteboard / paper / printed page / screenshot, cropped and turned on the
 * device (PhotoCropPicker). Only the cropped area goes, re-encoded as a JPEG
 * (no EXIF); the photo lives in this sheet's memory and is gone when it closes.
 */

export type SketchMode = 'draw' | 'photo';

export interface SketchState {
  /** Pen or photo; default the pen. */
  mode?: SketchMode;
  area: DrillDiagramArea;
  strokes: DrillDiagramDrawing[];
  idea: string;
  players?: number;
  minutes?: number;
  age?: number;
}

export const EMPTY_SKETCH: SketchState = { area: 'half', strokes: [], idea: '' };

interface DrillSketchSheetProps {
  gameType?: GameType;
  /** The last sketch (kept by the library, so a discarded draft can be sketched again). */
  initial?: SketchState;
  onChange?: (sketch: SketchState) => void;
  onResult: (result: SketchResult, sketch: SketchState) => void;
  onClose: () => void;
}

/** The pen keeps a point once the finger has moved this far (pixels). */
const PEN_STEP_PX = 3;
const AREA_FALLBACK: Record<DrillDiagramArea, string> = { full: 'Full pitch', half: 'Half', quarter: 'Quarter', eighth: 'Eighth', grid: 'Grid' };

/** The sketch's picture, or null when it cannot be drawn (the strokes still go as coordinates). */
function renderSketchImageSafe(area: DrillDiagramArea, strokes: DrillDiagramDrawing[], court: GameType): string | null {
  try {
    return renderSketchImage(area, strokes, court);
  } catch {
    return null;
  }
}

/** 'timeout': the time limit ran out; 'cutOff': the answer hit its token budget mid-drill. */
type SketchFailure = DraftingFailure | 'timeout' | 'cutOff' | 'photoTooLarge' | 'photoDecode';
type Phase = { kind: 'edit' } | { kind: 'sending'; started: number } | { kind: 'error'; failure: SketchFailure };

export default function DrillSketchSheet({ gameType = 'soccer', initial = EMPTY_SKETCH, onChange, onResult, onClose }: DrillSketchSheetProps) {
  const { t, i18n } = useTranslation();
  const ai = useAiProviderState();
  // On a futsal court the sketch is on its areas (owner r18): a kept quarter / eighth reads as the half court.
  const [sketch, setSketch] = useState<SketchState>(() => ({ ...initial, area: areaOnCourt(initial.area, gameType) }));
  const courtSpec = (area: DrillDiagramArea) => (gameType === 'futsal' ? { area, court: 'futsal' as const } : { area });
  const [pen, setPen] = useState<{ color: PenColor; w: PenWidth }>({ color: 'white', w: 2 });
  const [phase, setPhase] = useState<Phase>({ kind: 'edit' });
  /** The pen's full-screen canvas is open. */
  const [canvasOpen, setCanvasOpen] = useState(false);
  // The photo: memory only, never handed to the library (it closes with the sheet).
  const [photo, setPhoto] = useState<PhotoValue | null>(null);
  const mode: SketchMode = sketch.mode ?? 'draw';
  const abortRef = useRef<AbortController | null>(null);
  const language = i18n?.language ?? 'fi';

  const update = useCallback((patch: Partial<SketchState>) => setSketch((s) => ({ ...s, ...patch })), []);
  // The library keeps the latest sketch (told after the render, never during it).
  const onChangeRef = useRef(onChange);
  useLayoutEffect(() => {
    onChangeRef.current = onChange;
  });
  useEffect(() => {
    onChangeRef.current?.(sketch);
  }, [sketch]);

  // Leaving cancels a request in flight: the coach is not billed for an answer nobody will see.
  useEffect(() => () => abortRef.current?.abort(), []);

  const cancel = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setPhase({ kind: 'edit' });
  }, []);
  /** X / Escape: a request in flight is cancelled first (the sheet stays). */
  const requestClose = useCallback(() => {
    if (phase.kind === 'sending') cancel();
    else onClose();
  }, [phase.kind, cancel, onClose]);
  // The full-screen canvas owns Escape while it is open (it returns to this sheet).
  useEscapeToClose(true, requestClose, !canvasOpen);
  // Device back: the sheet's own entry closes it; while sending, a pre-pushed
  // step cancels the request first (Treenit back fix: nothing re-pushed after a back).
  useModalHardwareBack(true, onClose);
  useHardwareBackSubLevel(phase.kind === 'sending', cancel);

  // The model named on screen is the one sent (resolved from the account's list).
  const resolved = useResolvedAiModel('sketch');
  const { model } = resolved;
  const photoSize = useMemo(() => (photo ? croppedOutputSize(photo.photo, photo.crop) : undefined), [photo]);
  const input: SketchInput = useMemo(
    () =>
      mode === 'photo'
        ? { ...sketch, strokes: [], source: 'photo' as const, photoSize, language, gameType }
        : { ...sketch, source: 'sketch' as const, language, gameType },
    [sketch, mode, photoSize, language, gameType],
  );
  const estimate = useMemo(() => estimateSketchUsd(input, model), [input, model]);

  // The seconds so far while sending: a long wait that visibly moves is not a hang.
  const [elapsed, setElapsed] = useState(0);
  const sendingSince = phase.kind === 'sending' ? phase.started : null;
  useEffect(() => {
    if (sendingSince === null) return;
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - sendingSince) / 1000)), 1000);
    return () => clearInterval(id);
  }, [sendingSince]);
  // While the idea is being spoken or written out, Create waits: the text is not there yet.
  const [dictating, setDictating] = useState(false);
  const hasContent = mode === 'photo' ? !!photo : sketch.strokes.length > 0 || sketch.idea.trim().length > 0;
  const canSend = ai.connected && resolved.settled && !dictating && hasContent;

  const send = useCallback(async () => {
    if (!canSend || phase.kind === 'sending') return;
    const started = Date.now();
    setElapsed(0);
    setPhase({ kind: 'sending', started });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      // Photo: only the cropped area, re-encoded on the device. Pen: a
      // plain-background picture (sketchImage.ts); the board on screen is unchanged.
      let imageDataUrl: string | null;
      if (mode === 'photo') {
        if (!photo) return;
        try {
          imageDataUrl = exportCroppedPhoto(photo.photo, photo.crop).dataUrl;
        } catch (error) {
          const kind: PhotoFailure = error instanceof PhotoError ? error.kind : 'decode';
          logger.warn('[drillSketch] photo could not be prepared', { kind });
          setPhase({ kind: 'error', failure: kind === 'tooLarge' ? 'photoTooLarge' : 'photoDecode' });
          return;
        }
      } else {
        imageDataUrl = renderSketchImageSafe(sketch.area, sketch.strokes, gameType);
      }
      if (controller.signal.aborted) return;
      const result = await draftDrillFromSketch({ input, imageDataUrl, model, signal: controller.signal });
      if (controller.signal.aborted) return;
      recordAiUsage('sketch', result.usd);
      setPhase({ kind: 'edit' });
      onResult(result, sketch);
    } catch (error) {
      if (controller.signal.aborted) return;
      const kind = error instanceof DraftingError ? error.kind : 'network';
      const billed = error instanceof DraftingError ? error.billedUsd : undefined;
      if (billed) recordAiUsage('sketch', billed);
      // A request that ran to the time limit failed as "network"; say what it was
      // (the TimeoutError itself, or the elapsed time where the browser lost it).
      const timedOut =
        kind === 'network' &&
        ((error instanceof DraftingError && error.message === TIMEOUT_MESSAGE) || Date.now() - started >= SKETCH_TIMEOUT_MS * 0.95);
      const cutOff = kind === 'noOutput' && error instanceof DraftingError && error.message === SKETCH_CUT_OFF;
      const failure: SketchFailure = timedOut ? 'timeout' : cutOff ? 'cutOff' : kind;
      logger.warn('[drillSketch] sketch request failed', { kind: failure });
      setPhase({ kind: 'error', failure });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [canSend, phase.kind, sketch, input, model, onResult, mode, photo, gameType]);

  // ---- the pen: a preview here, the drawing on the full screen ----
  const [wrapRef, wrap] = useElementSize<HTMLDivElement>();
  const [viewportH, setViewportH] = useState(typeof window !== 'undefined' ? window.innerHeight : 800);
  useEffect(() => {
    const measure = () => setViewportH(window.innerHeight);
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  // The preview is shown the one way every surface shows it (a half pitch turned, goal on the right).
  const previewFit = fitBoard({ w: wrap.w > 0 ? wrap.w : 340, h: Math.max(200, viewportH * 0.4) }, courtSpec(sketch.area), 340);
  const sending = phase.kind === 'sending';
  /** Earlier stroke lists: undo steps back through strokes drawn, erased and cleared. */
  const [past, setPast] = useState<DrillDiagramDrawing[][]>([]);
  // The strokes as last set (an eraser sweep sets several times before the next render).
  const strokesNow = useRef(sketch.strokes);
  useLayoutEffect(() => {
    strokesNow.current = sketch.strokes;
  }, [sketch.strokes]);
  const setStrokes = useCallback(
    (next: DrillDiagramDrawing[]) => {
      const before = strokesNow.current;
      strokesNow.current = next;
      setPast((p) => [...p, before].slice(-50));
      update({ strokes: next });
    },
    [update],
  );
  const undo = () => {
    if (past.length === 0) {
      update({ strokes: sketch.strokes.slice(0, -1) });
      return;
    }
    update({ strokes: past[past.length - 1] });
    setPast((p) => p.slice(0, -1));
  };
  const board = useMemo<DrillDiagram>(() => ({ ...emptyDiagram(sketch.area, gameType), drawings: sketch.strokes }), [sketch.area, sketch.strokes, gameType]);

  const failureText = (failure: SketchFailure): string =>
    ({
      unauthorized: t('training.ai.errorUnauthorized', 'Connect an AI provider in Settings first.'),
      rateLimited: t('training.ai.errorQuota', 'Your AI provider is limiting requests or your quota is used up. Try again later.'),
      network: t('training.ai.errorNetwork', 'Could not reach your AI provider. Check the connection.'),
      timeout: t(
        'training.ai.errorTimeout',
        'Your AI provider did not answer within {{seconds}} seconds. The request was sent, so your provider may still charge for it. Try again, or pick a faster sketch model in Settings.',
        { seconds: SKETCH_TIMEOUT_MS / 1000 },
      ),
      cutOff: t(
        'training.ai.errorCutOff',
        'The answer was cut off before the drill was complete, and your provider charges for it. Try again with a simpler drill, or pick another sketch model in Settings.',
      ),
      rejected: t('training.ai.errorRejected', 'Your AI provider refused this request.'),
      tooLarge: t('training.ai.errorRejected', 'Your AI provider refused this request.'),
      noOutput: t('training.ai.errorInvalid', 'The answer could not be read as a drill.'),
      invalidResponse: t('training.ai.errorInvalid', 'The answer could not be read as a drill.'),
      photoTooLarge: t('training.ai.photo.errorTooLarge', 'The picture is too large. Crop it smaller or pick a smaller picture.'),
      photoDecode: t('training.ai.photo.errorDecode', 'The picture could not be opened. Try another one.'),
    })[failure];

  const chip = (on: boolean) => `${on ? chipSelectedStyle : chipStyle} min-h-11!`;
  const areaName = (a: DrillDiagramArea) => t(`training.diagram.areaName.${a}`, AREA_FALLBACK[a]);

  return (
    <TrainingModal
      // Polish #9: the photo mode is "Kuvasta (AI)" (the menu's word), not "Luonnostele".
      title={mode === 'photo' ? t('training.newDrill.photo', 'From a photo (AI)') : t('training.ai.sketch', 'Sketch (AI)')}
      onClose={() => void requestClose()}
      closeLabel={t('common.cancel', 'Cancel')}
      closeTestId="drill-sketch-close"
      zClass={Z_LAYER.modalNested}
      testId="drill-sketch"
      footer={
        <ModalStickyPrimary onClick={() => void send()} disabled={!canSend || sending} dataTestId="drill-sketch-send">
          <span className="inline-flex items-center justify-center gap-2">
            <HiOutlineSparkles className="h-5 w-5" aria-hidden="true" />
            {t('training.ai.create', 'Create with AI')}
          </span>
        </ModalStickyPrimary>
      }
    >
      {/* Pen or photo */}
      <div role="group" aria-label={t('training.ai.mode', 'Draw or photo')} className={segmentTrackStyle} data-testid="sketch-mode">
        {(
          [
            ['draw', t('training.ai.modeDraw', 'Draw')],
            ['photo', t('training.ai.modePhoto', 'Photo')],
          ] as const
        ).map(([m, label]) => (
          <button
            key={m}
            type="button"
            aria-pressed={mode === m}
            disabled={sending}
            onClick={() => {
              update({ mode: m });
              if (phase.kind === 'error') setPhase({ kind: 'edit' });
            }}
            className={`${mode === m ? segmentSelectedStyle : segmentStyle} text-center`}
            data-testid={`sketch-mode-${m}`}
          >
            {label}
          </button>
        ))}
      </div>

      <p className={`${subtextStyle} px-1`}>
        {mode === 'photo'
          ? t(
              'training.ai.photoIntro',
              'Photograph a whiteboard, a paper sketch or a page, or pick a screenshot. Crop it to the drill; AI turns it into a drill you can edit before saving.',
            )
          : t('training.ai.sketchIntro', 'Draw the idea on the pitch and tell it in words. AI turns it into a drill you can edit before saving.')}
      </p>

      {mode === 'photo' && (
        <section className="s1-list flex flex-col gap-3 p-3 sm:p-4" aria-label={t('training.ai.modePhoto', 'Photo')}>
          <PhotoCropPicker value={photo} onChange={setPhoto} disabled={sending} testId="sketch-photo" />
        </section>
      )}

      {/* The board: pen only */}
      {mode === 'draw' && (
        <section className="s1-list flex flex-col gap-3 p-3 sm:p-4" aria-label={t('training.ai.sketchBoard', 'Sketch')}>
          <div role="group" aria-label={t('training.diagram.area', 'Area')} className="flex flex-wrap gap-1.5">
            {SKETCH_AREAS.filter((a) => areasFor(gameType).includes(a)).map((a) => (
              <button key={a} type="button" aria-pressed={sketch.area === a} onClick={() => update({ area: a })} className={chip(sketch.area === a)} data-testid={`sketch-area-${a}`}>
                {areaName(a)}
              </button>
            ))}
          </div>
          <div ref={wrapRef} className="flex w-full justify-center">
            {canvasOpen ? (
              <p className="w-full bg-surface px-4 py-6 text-center text-[14px] text-ink-3">{t('training.ai.sketchOpen', 'The sketch is open on the full screen.')}</p>
            ) : (
              <button
                type="button"
                onClick={() => setCanvasOpen(true)}
                disabled={sending}
                aria-label={t('training.ai.sketchDraw', 'Draw on the full screen')}
                className="relative block flex-shrink-0 overflow-hidden focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-60"
                style={{ width: previewFit.boxW, height: previewFit.boxH }}
                data-testid="sketch-open"
              >
                <DisplayBoard diagram={board} boxWidth={previewFit.boxW} still />
                {sketch.strokes.length === 0 ? (
                  <span className="absolute inset-0 flex items-center justify-center bg-black/35 px-4">
                    <span className="flex items-center gap-2 rounded-full bg-black/70 px-4 py-2 text-[15px] font-bold text-white shadow-lg">
                      <HiOutlinePencil className="h-5 w-5" aria-hidden="true" />
                      {t('training.ai.sketchDrawShort', 'Draw the idea')}
                    </span>
                  </span>
                ) : (
                  // Owner r24: one small pencil (was "⤢ Muokkaa"); the whole picture is the button, its label says what it does.
                  <span
                    className="absolute right-2 top-2 grid h-9 w-9 place-items-center rounded-full bg-black/70 text-white shadow-lg"
                    aria-hidden="true"
                    title={t('training.diagram.previewEditShort', 'Edit')}
                    data-testid="diagram-preview-edit"
                  >
                    <HiOutlinePencil className="h-[18px] w-[18px]" />
                  </span>
                )}
              </button>
            )}
          </div>
          {!canvasOpen && sketch.strokes.length > 0 && (
            <div className="flex justify-end gap-1.5">
              <button
                type="button"
                onClick={undo}
                disabled={sending}
                aria-label={t('training.diagram.undo', 'Undo')}
                className={`${secondaryButtonStyle} min-h-11! px-3!`}
                data-testid="sketch-undo"
              >
                <HiArrowUturnLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => setStrokes([])}
                disabled={sending}
                aria-label={t('training.diagram.clear', 'Clear')}
                className={`${secondaryButtonStyle} min-h-11! px-3!`}
                data-testid="sketch-clear"
              >
                <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          )}
          {canvasOpen && (
            <SketchCanvas
              area={sketch.area}
              strokes={sketch.strokes}
              gameType={gameType}
              pen={pen}
              onPen={(patch) => setPen((p) => ({ ...p, ...patch }))}
              onStrokes={setStrokes}
              onUndo={undo}
              canUndo={past.length > 0 || sketch.strokes.length > 0}
              onClose={() => setCanvasOpen(false)}
            />
          )}
        </section>
      )}

      {/* The idea, and the optional hints */}
      <div className={`${cardStyle} flex flex-col gap-4`}>
        <div className="flex flex-col">
          <label htmlFor="sketch-idea" className={labelStyle}>
            {t('training.ai.idea', 'Tell the idea')}
          </label>
          <textarea
            id="sketch-idea"
            rows={4}
            value={sketch.idea}
            maxLength={SKETCH_IDEA_MAX}
            onChange={(e) => update({ idea: e.target.value })}
            placeholder={t('training.ai.ideaPlaceholder', 'e.g. 4v2 in a box, two touches; when the defenders win the ball they counter to two small goals')}
            className={textareaStyle}
            data-testid="sketch-idea"
          />
          <IdeaDictation
            language={language}
            disabled={sending}
            onText={(spoken) => setSketch((s) => ({ ...s, idea: appendDictatedIdea(s.idea, spoken) }))}
            onBusyChange={setDictating}
            fallback={<p className={`${subtextStyle} mt-1`}>{t('training.ai.ideaHint', 'You can dictate with your keyboard\'s microphone.')}</p>}
          />
        </div>
        <div className="grid grid-cols-3 gap-3" data-testid="sketch-hints">
          {(
            [
              ['players', t('training.ai.hintPlayers', 'Players'), TRAINING_LIMITS.PLAYERS_MAX],
              ['minutes', t('training.ai.hintMinutes', 'Minutes'), TRAINING_LIMITS.MINUTES_MAX],
              ['age', t('training.ai.hintAge', 'Age'), TRAINING_LIMITS.AGE_MAX],
            ] as const
          ).map(([key, label, max]) => (
            <div key={key} className="flex min-w-0 flex-col">
              <label htmlFor={`sketch-${key}`} className={labelStyle}>
                {label}
              </label>
              <NumericInput
                id={`sketch-${key}`}
                min={1}
                max={max}
                value={sketch[key]}
                allowEmpty
                onValueChange={(v) => update({ [key]: v } as Partial<SketchState>)}
                placeholder="–"
                className={`${inputBaseStyle} text-center`}
                data-testid={`sketch-${key}`}
              />
            </div>
          ))}
        </div>
      </div>

      {/* What goes where and roughly what it costs; the model and the exact figure behind "Tiedot" (polish #9). */}
      <div className="flex flex-col gap-1 px-1" data-testid="sketch-send-info">
        <AiCostInfo
          t={t}
          usd={estimate}
          known={modelPrice(model).known}
          testId="sketch-cost"
          details={<AiModelLine t={t} resolved={resolved} usd={estimate} testId="sketch-model" />}
        />
        <p className={subtextStyle} data-testid="sketch-privacy">
          {mode === 'photo'
            ? t(
                'training.ai.privacyPhoto',
                'Only the cropped picture, your text and (when you dictate) your voice go to your own AI provider, on your key. Nothing is stored.',
              )
            : t(
                'training.ai.privacy',
                'Only the drawing, your text and (when you dictate) your voice go to your own AI provider, on your key. No players, no names.',
              )}
        </p>
      </div>

      {/* Owner round 2: the progress is a centred card over the screen, never below the fold. */}
      {phase.kind === 'sending' && (
        <AiProgressOverlay
          title={t('training.ai.sendingTitle', 'AI is drawing the drill')}
          detail={t('training.ai.elapsed', '{{seconds}} s (can take up to {{max}} s)', { seconds: elapsed, max: SKETCH_TIMEOUT_MS / 1000 })}
          cancelLabel={t('common.cancel', 'Cancel')}
          onCancel={cancel}
          testId="sketch-sending"
          textTestId="sketch-elapsed"
          cancelTestId="sketch-cancel"
        />
      )}

      {phase.kind === 'error' && (
        <div className={`${cardStyle} flex flex-col gap-3`} role="alert" data-testid="sketch-error" data-failure={phase.failure}>
          <p className="text-[15px] leading-snug text-ink">{failureText(phase.failure)}</p>
          {phase.failure !== 'unauthorized' && (
            <button
              type="button"
              onClick={() => void send()}
              className={`${secondaryButtonStyle} min-h-11! self-start px-4! text-sm!`}
              data-testid="sketch-retry"
            >
              {t('training.ai.retry', 'Try again')}
            </button>
          )}
        </div>
      )}
    </TrainingModal>
  );
}

/** How near (pixels) the eraser has to touch a stroke to take it away. */
const ERASER_REACH_PX = 18;

/**
 * The sketch on the full screen (owner 2026-12-10): the pitch as large as the
 * screen allows, shown like the drill editor's (fitBoard /
 * boxToBoard: the strokes are stored in the one orientation), the pen's
 * colours and width and the eraser at the bottom, Undo, Clear and Done at the
 * top. Done, Escape and the phone's back return to the sheet, keeping the
 * strokes. Every change goes up at once (the sheet owns the strokes and undo).
 */
function SketchCanvas({
  area,
  strokes,
  gameType,
  pen,
  onPen,
  onStrokes,
  onUndo,
  canUndo,
  onClose,
}: {
  area: DrillDiagramArea;
  strokes: DrillDiagramDrawing[];
  gameType: GameType;
  pen: { color: PenColor; w: PenWidth };
  onPen: (patch: { color?: PenColor; w?: PenWidth }) => void;
  onStrokes: (next: DrillDiagramDrawing[]) => void;
  onUndo: () => void;
  canUndo: boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [slotRef, slot] = useElementSize<HTMLDivElement>();
  const spec = gameType === 'futsal' ? { area, court: 'futsal' as const } : { area };
  const fit = fitBoard(slot, spec, 320);
  const [erasing, setErasing] = useState(false);
  const [preview, setPreview] = useState<BoardPreview | null>(null);
  const boardRef = useRef<HTMLDivElement>(null);
  const stroke = useRef<{ pointerId: number; points: DiagramPoint[]; lastPx: DiagramPoint } | null>(null);
  const erasingPointer = useRef<number | null>(null);
  // The latest strokes for a gesture that erases several in one sweep.
  const strokesRef = useRef(strokes);
  useLayoutEffect(() => {
    strokesRef.current = strokes;
  });
  const board = useMemo<DrillDiagram>(() => ({ ...emptyDiagram(area, gameType), drawings: strokes }), [area, strokes, gameType]);

  /** The finger in the board's own pixels (a turned display maps back). */
  const local = (e: React.PointerEvent): { px: DiagramPoint; at: DiagramPoint; w: number; h: number } => {
    const rect = boardRef.current?.getBoundingClientRect();
    const p = boxToBoard(e.clientX - (rect?.left ?? 0), e.clientY - (rect?.top ?? 0), rect?.width || fit.boxW, rect?.height || fit.boxH, fit.turned);
    return { px: [p.x, p.y], at: toDiagramPoint(p.x, p.y, p.w, p.h), w: p.w, h: p.h };
  };
  const eraseAt = (e: React.PointerEvent) => {
    const { at, w, h } = local(e);
    const current = strokesRef.current;
    const hit = hitTest({ ...emptyDiagram(area, gameType), drawings: current }, at, w, h, ERASER_REACH_PX);
    if (hit?.list !== 'drawings') return;
    const next = current.filter((_, i) => i !== hit.index);
    strokesRef.current = next;
    onStrokes(next);
  };
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Capture is a nicety; the stroke still works on the board.
    }
    if (erasing) {
      erasingPointer.current = e.pointerId;
      eraseAt(e);
      return;
    }
    const { px, at } = local(e);
    stroke.current = { pointerId: e.pointerId, points: [at], lastPx: px };
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (erasingPointer.current === e.pointerId) {
      eraseAt(e);
      return;
    }
    const s = stroke.current;
    if (!s || s.pointerId !== e.pointerId) return;
    const { px, at } = local(e);
    if (Math.hypot(px[0] - s.lastPx[0], px[1] - s.lastPx[1]) < PEN_STEP_PX) return;
    s.points.push(at);
    s.lastPx = px;
    setPreview({ kind: 'stroke', points: [...s.points], color: pen.color, w: pen.w });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (erasingPointer.current === e.pointerId) {
      erasingPointer.current = null;
      return;
    }
    const s = stroke.current;
    if (!s || s.pointerId !== e.pointerId) return;
    stroke.current = null;
    setPreview(null);
    s.points.push(local(e).at);
    const points = strokeFromPath(s.points, spec);
    if (!points || strokes.length >= TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX) return;
    onStrokes([...strokes, { points, color: pen.color, ...(pen.w === 2 ? { w: 2 as const } : {}) }]);
  };
  const onPointerCancel = () => {
    stroke.current = null;
    erasingPointer.current = null;
    setPreview(null);
  };

  const round = 'flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink disabled:opacity-35 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
  const sketchLabel = t('training.ai.sketchBoard', 'Sketch');
  return (
    <FullscreenShell label={t('training.ai.sketchFullscreen', 'Sketch, full screen')} onClose={onClose} testId="sketch-fullscreen">
      <div className="flex w-full flex-shrink-0 items-center gap-1.5 pb-1.5" data-testid="sketch-bar">
        <button type="button" onClick={onUndo} disabled={!canUndo} aria-label={t('training.diagram.undo', 'Undo')} title={t('training.diagram.undo', 'Undo')} className={round} data-testid="sketch-undo">
          <HiArrowUturnLeft className="h-5 w-5" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={() => onStrokes([])}
          disabled={strokes.length === 0}
          aria-label={t('training.diagram.clear', 'Clear')}
          title={t('training.diagram.clear', 'Clear')}
          className={round}
          data-testid="sketch-clear"
        >
          <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
        </button>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onClose}
          className="s1-primary flex h-11 flex-shrink-0 items-center justify-center gap-1 whitespace-nowrap rounded-full px-3.5 text-[15px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="sketch-fullscreen-done"
        >
          <HiCheck className="h-5 w-5" aria-hidden="true" />
          {t('training.diagram.fullscreenDone', 'Done')}
        </button>
      </div>
      <div ref={slotRef} className="flex min-h-0 w-full flex-1 items-center justify-center" data-testid="sketch-fullscreen-slot">
        <div className="relative flex-shrink-0" style={{ width: fit.boxW, height: fit.boxH }} data-testid="sketch-box" data-turned={fit.turned ? 'true' : undefined}>
          <div
            ref={boardRef}
            role="application"
            aria-label={sketchLabel}
            className="select-none"
            style={{ width: fit.width, height: fit.height, touchAction: 'none', ...(fit.turned ? turnedBoardStyle(fit.height) : {}) }}
            onPointerDown={onPointerDown}
            onPointerMove={onPointerMove}
            onPointerUp={onPointerUp}
            onPointerCancel={onPointerCancel}
            data-testid="sketch-surface"
            data-erasing={erasing ? 'true' : undefined}
          >
            <DrillDiagramBoard diagram={board} width={fit.width} preview={preview} ariaLabel={sketchLabel} turn={fit.turned ? 90 : 0} />
          </div>
        </div>
      </div>
      <div className="flex w-full flex-shrink-0 flex-wrap items-center justify-center gap-x-3 gap-y-2 pt-1.5" data-testid="sketch-tools">
        <PenPanel
          t={t}
          value={erasing ? {} : pen}
          onPick={(patch) => {
            setErasing(false);
            onPen(patch);
          }}
          testId="sketch-pen"
          bare
        />
        <button
          type="button"
          aria-pressed={erasing}
          onClick={() => setErasing((on) => !on)}
          className={`${erasing ? chipSelectedStyle : chipStyle} min-h-11! gap-1.5`}
          data-testid="sketch-eraser"
        >
          <EraserIcon />
          {t('training.ai.eraser', 'Eraser')}
        </button>
      </div>
    </FullscreenShell>
  );
}

function EraserIcon() {
  return (
    <svg width={20} height={20} viewBox="0 0 24 24" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinejoin="round" strokeLinecap="round">
      <path d="M15.5 4.5 L20.5 9.5 L11 19 H6.5 L3.5 16 Z" />
      <path d="M9 11 L14 16" />
      <path d="M11 19 H20.5" />
    </svg>
  );
}

/**
 * The mic for the idea text (Treenit #35, Kirjuri principles): push to talk,
 * Stop sends the take from this device straight to the coach's own provider
 * (same engine, model and key as match dictation), and the words are APPENDED
 * to the idea - editable, never sent on. The audio lives only in memory for
 * the one request and is dropped whatever the outcome: nothing is stored on
 * the device and nothing reaches MatchOps. The transcription hint carries
 * coaching terms only - a drill has no players, so no names or roster go.
 *
 * Hidden (the keyboard-mic hint instead) where the browser cannot record.
 */
type DictationFailure = MicFailure | TranscriptionFailure | 'noKey' | 'timeout' | 'empty' | 'tooShort' | 'silent';
type DictationStatus =
  | { kind: 'idle' }
  | { kind: 'starting' }
  | { kind: 'transcribing' }
  | { kind: 'done' }
  | { kind: 'error'; failure: DictationFailure };

interface IdeaDictationProps {
  language: string;
  disabled: boolean;
  onText: (spoken: string) => void;
  onBusyChange: (busy: boolean) => void;
  fallback: React.ReactNode;
  /** After a take is in: what to press next (default: Create with AI). */
  doneText?: string;
  /** r5 end-of-practice note: the idle mic as one round orange button (its label says what it does). */
  round?: { label: string; testId?: string };
}

export function IdeaDictation({ language, disabled, onText, onBusyChange, fallback, doneText, round }: IdeaDictationProps) {
  const { t } = useTranslation();
  const [status, setStatus] = useState<DictationStatus>({ kind: 'idle' });
  const abortRef = useRef<AbortController | null>(null);
  const onTextRef = useRef(onText);
  useLayoutEffect(() => {
    onTextRef.current = onText;
  });
  const lang = sketchDictationLanguage(language);

  const transcribe = useCallback(
    async (clip: MemoryClip | null) => {
      // Not sent (no cost): a take under a second, or one the level meter
      // heard no speech in. Silent audio is what makes the model hand the
      // hint back as the "transcript".
      if (!clip) {
        setStatus({ kind: 'error', failure: 'tooShort' });
        return;
      }
      if (clip.peakLevel !== null && clip.peakLevel < SILENT_PEAK_LEVEL) {
        setStatus({ kind: 'error', failure: 'silent' });
        return;
      }
      const engine = getTranscriptionEngine();
      if (!engine) {
        setStatus({ kind: 'error', failure: 'noKey' });
        return;
      }
      const controller = new AbortController();
      abortRef.current = controller;
      setStatus({ kind: 'transcribing' });
      try {
        const spoken = await engine.transcribe(clip.blob, {
          language: lang,
          vocabulary: [],
          prompt: sketchDictationPrompt(lang),
          signal: controller.signal,
        });
        // Billed whether or not words came back.
        recordAiUsage('transcription', estimateTranscriptionUsd(clip.durationMs));
        if (controller.signal.aborted) return;
        // Empty also covers a reply that only repeated the hint (the engine drops it).
        if (!spoken.trim()) {
          setStatus({ kind: 'error', failure: 'empty' });
          return;
        }
        onTextRef.current(spoken);
        setStatus({ kind: 'done' });
      } catch (error) {
        if (controller.signal.aborted) return;
        const kind: TranscriptionFailure = error instanceof TranscriptionError ? error.kind : 'network';
        const failure: DictationFailure =
          kind === 'network' && error instanceof TranscriptionError && error.message === TRANSCRIPTION_TIMEOUT_MESSAGE ? 'timeout' : kind;
        logger.warn('[drillSketch] idea transcription failed', { kind: failure });
        setStatus({ kind: 'error', failure });
      } finally {
        if (abortRef.current === controller) abortRef.current = null;
      }
    },
    [lang],
  );

  const recorder = useInMemoryRecorder({ maxMs: SKETCH_DICTATION_MAX_MS, onClip: (clip) => void transcribe(clip) });
  const busy = status.kind === 'starting' || status.kind === 'transcribing' || recorder.isRecording;
  useEffect(() => {
    onBusyChange(busy);
  }, [busy, onBusyChange]);
  // Leaving stops a transcription in flight (the recorder drops its own take).
  useEffect(() => () => abortRef.current?.abort(), []);

  const startRecording = async () => {
    setStatus({ kind: 'starting' });
    const failure = await recorder.start();
    setStatus(failure ? { kind: 'error', failure } : { kind: 'idle' });
  };
  const cancelTranscription = () => {
    abortRef.current?.abort();
    abortRef.current = null;
    setStatus({ kind: 'idle' });
  };

  if (!recorder.isSupported) return <>{fallback}</>;

  const failureText = (failure: DictationFailure): string =>
    ({
      unsupported: t('dictation.unsupported', 'Voice notes are not supported on this device.'),
      denied: t('dictation.permissionDenied', "Microphone access was denied. Allow it in your phone's app settings to dictate notes."),
      noMicrophone: t('dictation.noMicrophone', 'No microphone found.'),
      startFailed: t('dictation.startFailed', 'Could not start recording.'),
      noKey: t('training.ai.errorUnauthorized', 'Connect an AI provider in Settings first.'),
      unauthorized: t('dictation.transcribeUnauthorized', 'The provider rejected your key. Check it in Settings.'),
      rateLimited: t('dictation.transcribeRateLimited', 'The provider is rate-limiting requests. Try again in a minute.'),
      network: t('dictation.transcribeNetwork', 'Could not reach the provider. Check your connection and try again.'),
      timeout: t('training.ai.dictateTimeout', 'The transcription did not finish within {{seconds}} seconds. Try again, or type the idea.', {
        seconds: TRANSCRIPTION_TIMEOUT_MS / 1000,
      }),
      rejected: t('training.ai.dictateRejected', 'Your AI provider could not transcribe that. Try again, or type the idea.'),
      empty: t('training.ai.dictateEmpty', 'The speech did not come through clearly. Try again closer to the phone.'),
      tooShort: t('training.ai.dictateTooShort', 'The recording was under a second, so nothing was sent.'),
      silent: t('training.ai.dictateSilent', 'The microphone heard no speech, so nothing was sent. Try again closer to the phone.'),
    })[failure];

  const maxSeconds = SKETCH_DICTATION_MAX_MS / 1000;
  const seconds = Math.floor(recorder.elapsedMs / 1000);

  if (recorder.isRecording) {
    return (
      <div className="mt-2 flex flex-col gap-2 rounded-lg border border-red-500/40 bg-red-500/10 p-2.5" role="status" data-testid="sketch-dictate-recording">
        <div className="flex items-center gap-2.5">
          <span className="relative flex h-3 w-3 flex-none" aria-hidden="true">
            <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-red-500 opacity-60" />
            <span className="relative inline-flex h-3 w-3 rounded-full bg-red-500" />
          </span>
          <p className="flex-1 text-[15px] tabular-nums text-ink" data-testid="sketch-dictate-elapsed">
            {t('training.ai.dictateRecording', 'Recording {{seconds}} s / {{max}} s', { seconds, max: maxSeconds })}
          </p>
        </div>
        <div className="h-1.5 w-full overflow-hidden rounded-full bg-ink/10" aria-hidden="true">
          <div
            className="h-full rounded-full bg-red-500 transition-[width] duration-100"
            style={{ width: `${Math.max(6, Math.round(recorder.level * 100))}%` }}
            data-testid="sketch-dictate-level"
          />
        </div>
        <div className="flex gap-2">
          <button type="button" onClick={recorder.stop} className={`${dangerButtonStyle} min-h-11! flex-1 gap-2`} data-testid="sketch-dictate-stop">
            <HiOutlineStop className="h-5 w-5" aria-hidden="true" />
            {t('training.ai.dictateStop', 'Stop')}
          </button>
          <button
            type="button"
            onClick={() => {
              recorder.cancel();
              setStatus({ kind: 'idle' });
            }}
            className={`${secondaryButtonStyle} min-h-11! px-4!`}
            data-testid="sketch-dictate-cancel"
          >
            {t('common.cancel', 'Cancel')}
          </button>
        </div>
      </div>
    );
  }

  if (status.kind === 'transcribing') {
    return (
      <div className={`mt-2 flex items-center gap-3 rounded-lg bg-ink/5 p-2.5`} role="status" data-testid="sketch-dictate-transcribing">
        <HiOutlineSparkles className="h-5 w-5 flex-none animate-pulse text-action" aria-hidden="true" />
        <p className="flex-1 text-[15px] text-ink">{t('training.ai.dictateTranscribing', 'Transcribing…')}</p>
        <button type="button" onClick={cancelTranscription} className={`${secondaryButtonStyle} min-h-11! px-4! text-sm!`} data-testid="sketch-dictate-transcribe-cancel">
          {t('common.cancel', 'Cancel')}
        </button>
      </div>
    );
  }

  if (round) {
    return (
      <div className="flex flex-col items-end gap-1.5">
        <button
          type="button"
          onClick={() => void startRecording()}
          disabled={disabled || status.kind === 'starting'}
          aria-label={round.label}
          className="flex h-12 w-12 flex-shrink-0 items-center justify-center rounded-full bg-action text-on-action shadow-[inset_0_-3px_0_rgba(0,0,0,0.25)] disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          data-testid={round.testId ?? 'sketch-dictate'}
        >
          <HiOutlineMicrophone className="h-6 w-6" aria-hidden="true" />
        </button>
        {status.kind === 'error' && (
          <p className="text-sm leading-snug text-ink" role="alert" data-testid="sketch-dictate-error" data-failure={status.failure}>
            {failureText(status.failure)}
          </p>
        )}
      </div>
    );
  }

  return (
    <div className="mt-2 flex flex-col gap-2">
      <div className="flex items-center gap-2.5">
        <button
          type="button"
          onClick={() => void startRecording()}
          disabled={disabled || status.kind === 'starting'}
          aria-label={t('training.ai.dictate', 'Dictate the idea')}
          className={`${secondaryButtonStyle} min-h-11! min-w-11! flex-none gap-2 px-3!`}
          data-testid="sketch-dictate"
        >
          <HiOutlineMicrophone className="h-5 w-5 text-action" aria-hidden="true" />
          <span>{t('training.ai.dictateShort', 'Dictate')}</span>
        </button>
        <p className={`${subtextStyle} min-w-0 flex-1`} data-testid="sketch-dictate-cost" title={OPENAI_TRANSCRIBE_MODEL}>
          {t('training.ai.dictateCostShort', 'Up to {{minutes}} min · {{cost}}', {
            minutes: SKETCH_DICTATION_MAX_MS / 60_000,
            cost: aiCostWords(t, estimateTranscriptionUsd(SKETCH_DICTATION_MAX_MS), true),
          })}
        </p>
      </div>
      {status.kind === 'starting' && (
        <p className={subtextStyle} role="status">
          {t('training.ai.dictateStarting', 'Opening the microphone…')}
        </p>
      )}
      {status.kind === 'done' && (
        <p className={subtextStyle} role="status" data-testid="sketch-dictate-done">
          {doneText ?? t('training.ai.dictateDone', 'Check the text and press Create with AI.')}
        </p>
      )}
      {status.kind === 'error' && (
        <p className="text-sm leading-snug text-ink" role="alert" data-testid="sketch-dictate-error" data-failure={status.failure}>
          {failureText(status.failure)}
        </p>
      )}
    </div>
  );
}
