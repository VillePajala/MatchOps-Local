'use client';

import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowUturnLeft, HiOutlineMicrophone, HiOutlineSparkles, HiOutlineStop, HiOutlineTrash } from 'react-icons/hi2';
import NumericInput from '@/components/NumericInput';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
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
import DrillDiagramBoard, { type BoardPreview } from './DrillDiagramBoard';
import { PenPanel } from './DrillDiagramEditor';
import { useElementSize } from './DiagramFullscreen';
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
import { diagramAspect, emptyDiagram, strokeFromPath, toDiagramPoint, type DiagramPoint } from './diagram';
import { TRAINING_LIMITS, type DrillDiagram, type DrillDiagramArea, type DrillDiagramDrawing, type PenColor, type PenWidth } from './types';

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
 * "Piirrä | Kuva" (owner 2026-12-10): instead of the pen, a photo of a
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
const AREA_FALLBACK: Record<DrillDiagramArea, string> = { full: 'Full pitch', half: 'Half', quarter: 'Quarter', grid: 'Grid' };

/** The sketch's picture, or null when it cannot be drawn (the strokes still go as coordinates). */
function renderSketchImageSafe(area: DrillDiagramArea, strokes: DrillDiagramDrawing[]): string | null {
  try {
    return renderSketchImage(area, strokes);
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
  const [sketch, setSketch] = useState<SketchState>(initial);
  const [pen, setPen] = useState<{ color: PenColor; w: PenWidth }>({ color: 'white', w: 2 });
  const [phase, setPhase] = useState<Phase>({ kind: 'edit' });
  const [preview, setPreview] = useState<BoardPreview | null>(null);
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
  const requestClose = useCallback(() => {
    if (phase.kind === 'sending') {
      cancel();
      return true;
    }
    onClose();
    return false;
  }, [phase.kind, cancel, onClose]);
  useEscapeToClose(true, () => void requestClose());
  useModalHardwareBack(true, requestClose);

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
        imageDataUrl = renderSketchImageSafe(sketch.area, sketch.strokes);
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
  }, [canSend, phase.kind, sketch, input, model, onResult, mode, photo]);

  // ---- the pen ----
  const [wrapRef, wrap] = useElementSize<HTMLDivElement>();
  const [viewportH, setViewportH] = useState(typeof window !== 'undefined' ? window.innerHeight : 800);
  useEffect(() => {
    const measure = () => setViewportH(window.innerHeight);
    window.addEventListener('resize', measure);
    return () => window.removeEventListener('resize', measure);
  }, []);
  const aspect = diagramAspect(sketch.area);
  const width = Math.max(200, Math.floor(Math.min(wrap.w > 0 ? wrap.w : 340, viewportH * 0.5 * aspect)));
  const height = Math.round(width / aspect);
  const boardRef = useRef<HTMLDivElement>(null);
  const stroke = useRef<{ pointerId: number; points: DiagramPoint[]; lastPx: DiagramPoint } | null>(null);
  const local = (e: React.PointerEvent): { px: DiagramPoint; at: DiagramPoint } => {
    const rect = boardRef.current?.getBoundingClientRect();
    const w = rect?.width || width;
    const h = rect?.height || height;
    const x = e.clientX - (rect?.left ?? 0);
    const y = e.clientY - (rect?.top ?? 0);
    return { px: [x, y], at: toDiagramPoint(x, y, w, h) };
  };
  const sending = phase.kind === 'sending';
  const onPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (sending || !e.isPrimary || (e.pointerType === 'mouse' && e.button !== 0)) return;
    const { px, at } = local(e);
    stroke.current = { pointerId: e.pointerId, points: [at], lastPx: px };
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      // Capture is a nicety; the stroke still works on the board.
    }
  };
  const onPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = stroke.current;
    if (!s || s.pointerId !== e.pointerId) return;
    const { px, at } = local(e);
    if (Math.hypot(px[0] - s.lastPx[0], px[1] - s.lastPx[1]) < PEN_STEP_PX) return;
    s.points.push(at);
    s.lastPx = px;
    setPreview({ kind: 'stroke', points: [...s.points], color: pen.color, w: pen.w });
  };
  const onPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    const s = stroke.current;
    if (!s || s.pointerId !== e.pointerId) return;
    stroke.current = null;
    setPreview(null);
    s.points.push(local(e).at);
    const points = strokeFromPath(s.points, sketch.area);
    if (!points || sketch.strokes.length >= TRAINING_LIMITS.DIAGRAM_DRAWINGS_MAX) return;
    update({ strokes: [...sketch.strokes, { points, color: pen.color, ...(pen.w === 2 ? { w: 2 as const } : {}) }] });
  };
  const board = useMemo<DrillDiagram>(() => ({ ...emptyDiagram(sketch.area), drawings: sketch.strokes }), [sketch.area, sketch.strokes]);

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
      title={t('training.ai.sketch', 'Sketch (AI)')}
      onClose={() => void requestClose()}
      closeLabel={t('common.cancel', 'Cancel')}
      closeTestId="drill-sketch-close"
      zClass={Z_LAYER.modalNested}
      testId="drill-sketch"
      footer={
        <ModalStickyPrimary onClick={() => void send()} disabled={!canSend || sending} dataTestId="drill-sketch-send">
          {t('training.ai.create', 'Create drill')}
        </ModalStickyPrimary>
      }
    >
      {/* Pen or photo */}
      <div role="group" aria-label={t('training.ai.mode', 'Draw or photo')} className="grid grid-cols-2 gap-1.5" data-testid="sketch-mode">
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
            className={chip(mode === m)}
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
            {SKETCH_AREAS.map((a) => (
              <button key={a} type="button" aria-pressed={sketch.area === a} onClick={() => update({ area: a })} className={chip(sketch.area === a)} data-testid={`sketch-area-${a}`}>
                {areaName(a)}
              </button>
            ))}
          </div>
          <div ref={wrapRef} className="w-full">
            <div
              ref={boardRef}
              className="relative mx-auto"
              style={{ width, height, touchAction: 'none' }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => {
                stroke.current = null;
                setPreview(null);
              }}
              data-testid="sketch-surface"
            >
              <DrillDiagramBoard diagram={board} width={width} gameType={gameType} preview={preview} ariaLabel={t('training.ai.sketchBoard', 'Sketch')} />
            </div>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            <PenPanel t={t} value={pen} onPick={(patch) => setPen((p) => ({ ...p, ...patch }))} testId="sketch-pen" bare />
            <div className="ml-auto flex gap-1.5">
              <button
                type="button"
                onClick={() => update({ strokes: sketch.strokes.slice(0, -1) })}
                disabled={sketch.strokes.length === 0 || sending}
                aria-label={t('training.diagram.undo', 'Undo')}
                className={`${secondaryButtonStyle} min-h-11! px-3!`}
                data-testid="sketch-undo"
              >
                <HiArrowUturnLeft className="h-5 w-5" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => update({ strokes: [] })}
                disabled={sketch.strokes.length === 0 || sending}
                aria-label={t('training.diagram.clear', 'Clear')}
                className={`${secondaryButtonStyle} min-h-11! px-3!`}
                data-testid="sketch-clear"
              >
                <HiOutlineTrash className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>
          </div>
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

      {/* What goes where, which model, roughly what it costs */}
      <div className="flex flex-col gap-1 px-1" data-testid="sketch-send-info">
        <p className={subtextStyle} data-testid="sketch-model">
          {resolved.reason === 'noVision'
            ? t('training.ai.modelFallback', 'Model: {{model}} (your chosen model cannot read pictures)', { model })
            : resolved.reason === 'retired'
              ? t('training.ai.modelRetired', 'Model: {{model}} (your chosen {{chosen}} is no longer on your account)', { model, chosen: resolved.replaced })
              : t('training.ai.model', 'Model: {{model}}', { model })}
          {' · '}
          {modelPrice(model).known
            ? t('training.ai.cost', 'about ${{usd}} on your account', { usd: estimate.toFixed(2) })
            : t('training.ai.costUnknown', '≈ ${{usd}} on your account (no list price for this model, so a high guess)', { usd: estimate.toFixed(2) })}
        </p>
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

      {phase.kind === 'sending' && (
        <div className={`${cardStyle} flex items-center gap-3`} role="status" data-testid="sketch-sending">
          <HiOutlineSparkles className="h-6 w-6 flex-none animate-pulse text-action" aria-hidden="true" />
          <p className="flex-1 text-[15px] text-ink" data-testid="sketch-elapsed">
            {t('training.ai.sending', 'AI is drawing the drill... {{seconds}} s (can take up to {{max}} s)', {
              seconds: elapsed,
              max: SKETCH_TIMEOUT_MS / 1000,
            })}
          </p>
          <button type="button" onClick={cancel} className={`${secondaryButtonStyle} min-h-11! px-4! text-sm!`} data-testid="sketch-cancel">
            {t('common.cancel', 'Cancel')}
          </button>
        </div>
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
  /** After a take is in: what to press next (default: Create drill). */
  doneText?: string;
}

export function IdeaDictation({ language, disabled, onText, onBusyChange, fallback, doneText }: IdeaDictationProps) {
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
      tooShort: t('training.ai.dictateTooShort', 'The recording was under a second, so nothing was sent. Keep recording while you tell the idea.'),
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
        <p className={`${subtextStyle} min-w-0 flex-1`} data-testid="sketch-dictate-cost">
          {t('training.ai.dictateCost', 'Up to {{minutes}} min · about ${{usd}} · {{model}}', {
            minutes: SKETCH_DICTATION_MAX_MS / 60_000,
            usd: estimateTranscriptionUsd(SKETCH_DICTATION_MAX_MS).toFixed(2),
            model: OPENAI_TRANSCRIBE_MODEL,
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
          {doneText ?? t('training.ai.dictateDone', 'Check the text and press Create drill.')}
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
