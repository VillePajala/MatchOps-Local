'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineSparkles } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { ModalStickyPrimary, Z_LAYER, cardStyle, labelStyle, secondaryButtonStyle, subtextStyle, textareaStyle } from '@/styles/modalStyles';
import type { GameType } from '@/types/game';
import { DraftingError, TIMEOUT_MESSAGE, modelPrice, useResolvedAiModel, type DraftingFailure } from '@/utils/aiDrafting';
import { useAiProviderState } from '@/utils/aiProvider';
import { recordAiUsage } from '@/utils/aiUsage';
import logger from '@/utils/logger';
import { IdeaDictation } from './DrillSketchSheet';
import PhotoCropPicker, { type PhotoValue } from './PhotoCropPicker';
import TrainingModal from './TrainingModal';
import { SKETCH_CUT_OFF, SKETCH_IDEA_MAX, appendDictatedIdea } from './aiSketch';
import { PLAN_TIMEOUT_MS, buildDrillCatalogue, draftPracticeFromPhoto, estimatePlanUsd, type PlanInput, type PlanResult } from './aiPlan';
import { PhotoError, croppedOutputSize, exportCroppedPhoto, type PhotoFailure } from './photoImage';
import { localDate } from './sessionBuilder';
import { getStarterDrills } from './starterDrills';
import { useDrills } from './useDrills';
import type { Drill } from './types';

/**
 * "Harjoitustapahtuma kuvasta (AI)" (Treenit #35 step 2, owner 2026-12-10): take or
 * pick a photo of a written practice plan, crop it, optionally tell what it
 * is, and the coach's own AI provider returns the practice. The result opens
 * in the session editor, unsaved (TrainingHomePanel does that with
 * `onResult`). The photo stays in memory; only the crop goes.
 *
 * Shown only while the AI is connected (labs, consent, key) and only to
 * accounts with the training flag (the tab itself).
 */

type Failure = DraftingFailure | 'timeout' | 'cutOff' | 'photoTooLarge' | 'photoDecode';
type Phase = { kind: 'edit' } | { kind: 'sending'; started: number } | { kind: 'error'; failure: Failure };

interface PracticePhotoSheetProps {
  /** The coach's own drills (the catalogue's second half). */
  drills: readonly Drill[];
  starterDrills: readonly Drill[];
  gameType?: GameType;
  /**
   * The practice, and the cropped plan photo (in memory) for the editor's AI
   * funnel: the opener keeps it only while the editor is open, never stores it.
   */
  onResult: (result: PlanResult, photo: PhotoValue) => void;
  onClose: () => void;
}

export default function PracticePhotoSheet({ drills, starterDrills, gameType = 'soccer', onResult, onClose }: PracticePhotoSheetProps) {
  const { t, i18n } = useTranslation();
  const ai = useAiProviderState();
  const language = i18n?.language ?? 'fi';
  const [photo, setPhoto] = useState<PhotoValue | null>(null);
  const [idea, setIdea] = useState('');
  const [phase, setPhase] = useState<Phase>({ kind: 'edit' });
  const [dictating, setDictating] = useState(false);
  const abortRef = useRef<AbortController | null>(null);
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

  const resolved = useResolvedAiModel('sketch');
  const { model } = resolved;
  const catalogue = useMemo(() => buildDrillCatalogue(drills, starterDrills), [drills, starterDrills]);
  const photoSize = useMemo(() => (photo ? croppedOutputSize(photo.photo, photo.crop) : undefined), [photo]);
  const input: PlanInput = useMemo(() => ({ idea, language, gameType, photoSize }), [idea, language, gameType, photoSize]);
  const estimate = useMemo(() => estimatePlanUsd(input, catalogue, model), [input, catalogue, model]);

  const [elapsed, setElapsed] = useState(0);
  const sendingSince = phase.kind === 'sending' ? phase.started : null;
  useEffect(() => {
    if (sendingSince === null) return;
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - sendingSince) / 1000)), 1000);
    return () => clearInterval(id);
  }, [sendingSince]);

  const sending = phase.kind === 'sending';
  const canSend = ai.connected && resolved.settled && !dictating && !!photo;

  const send = useCallback(async () => {
    if (!canSend || !photo || phase.kind === 'sending') return;
    let imageDataUrl: string;
    try {
      imageDataUrl = exportCroppedPhoto(photo.photo, photo.crop).dataUrl;
    } catch (error) {
      const kind: PhotoFailure = error instanceof PhotoError ? error.kind : 'decode';
      logger.warn('[practicePhoto] photo could not be prepared', { kind });
      setPhase({ kind: 'error', failure: kind === 'tooLarge' ? 'photoTooLarge' : 'photoDecode' });
      return;
    }
    const started = Date.now();
    setElapsed(0);
    setPhase({ kind: 'sending', started });
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const result = await draftPracticeFromPhoto({ input, imageDataUrl, catalogue, today: localDate(), model, signal: controller.signal });
      if (controller.signal.aborted) return;
      recordAiUsage('sketch', result.usd);
      setPhase({ kind: 'edit' });
      onResult(result, photo);
    } catch (error) {
      if (controller.signal.aborted) return;
      const kind = error instanceof DraftingError ? error.kind : 'network';
      const billed = error instanceof DraftingError ? error.billedUsd : undefined;
      if (billed) recordAiUsage('sketch', billed);
      const timedOut =
        kind === 'network' &&
        ((error instanceof DraftingError && error.message === TIMEOUT_MESSAGE) || Date.now() - started >= PLAN_TIMEOUT_MS * 0.95);
      const cutOff = kind === 'noOutput' && error instanceof DraftingError && error.message === SKETCH_CUT_OFF;
      const failure: Failure = timedOut ? 'timeout' : cutOff ? 'cutOff' : kind;
      logger.warn('[practicePhoto] request failed', { kind: failure });
      setPhase({ kind: 'error', failure });
    } finally {
      if (abortRef.current === controller) abortRef.current = null;
    }
  }, [canSend, photo, phase.kind, input, catalogue, model, onResult]);

  const failureText = (failure: Failure): string =>
    ({
      unauthorized: t('training.ai.errorUnauthorized', 'Connect an AI provider in Settings first.'),
      rateLimited: t('training.ai.errorQuota', 'Your AI provider is limiting requests or your quota is used up. Try again later.'),
      network: t('training.ai.errorNetwork', 'Could not reach your AI provider. Check the connection.'),
      timeout: t(
        'training.ai.errorTimeout',
        'Your AI provider did not answer within {{seconds}} seconds. The request was sent, so your provider may still charge for it. Try again, or pick a faster sketch model in Settings.',
        { seconds: PLAN_TIMEOUT_MS / 1000 },
      ),
      cutOff: t(
        'training.aiPlan.errorCutOff',
        'The answer was cut off before the practice session was complete, and your provider charges for it. Crop to fewer parts of the plan, or pick another sketch model in Settings.',
      ),
      rejected: t('training.ai.errorRejected', 'Your AI provider refused this request.'),
      tooLarge: t('training.ai.errorRejected', 'Your AI provider refused this request.'),
      noOutput: t('training.aiPlan.errorInvalid', 'The answer could not be read as a practice session.'),
      invalidResponse: t('training.aiPlan.errorInvalid', 'The answer could not be read as a practice session.'),
      photoTooLarge: t('training.ai.photo.errorTooLarge', 'The picture is too large. Crop it smaller or pick a smaller picture.'),
      photoDecode: t('training.ai.photo.errorDecode', 'The picture could not be opened. Try another one.'),
    })[failure];

  return (
    <TrainingModal
      title={t('training.aiPlan.title', 'Practice session from a photo (AI)')}
      onClose={() => void requestClose()}
      closeLabel={t('common.cancel', 'Cancel')}
      closeTestId="practice-photo-close"
      zClass={Z_LAYER.modalNested}
      testId="practice-photo"
      footer={
        <ModalStickyPrimary onClick={() => void send()} disabled={!canSend || sending} dataTestId="practice-photo-send">
          {t('training.aiPlan.create', 'Create practice session')}
        </ModalStickyPrimary>
      }
    >
      <p className={`${subtextStyle} px-1`}>
        {t(
          'training.aiPlan.intro',
          'Photograph your written practice plan (whiteboard, paper or a page) or pick a screenshot, and crop it. AI fills in the practice session with your drills where they match; you check it before saving.',
        )}
      </p>

      <section className="s1-list flex flex-col gap-3 p-3 sm:p-4" aria-label={t('training.ai.modePhoto', 'Photo')}>
        <PhotoCropPicker value={photo} onChange={setPhoto} disabled={sending} testId="practice-photo-picker" />
      </section>

      <div className={`${cardStyle} flex flex-col`}>
        <label htmlFor="practice-photo-idea" className={labelStyle}>
          {t('training.aiPlan.idea', 'Anything to add (optional)')}
        </label>
        <textarea
          id="practice-photo-idea"
          rows={3}
          value={idea}
          maxLength={SKETCH_IDEA_MAX}
          onChange={(e) => setIdea(e.target.value)}
          placeholder={t('training.aiPlan.ideaPlaceholder', 'e.g. U11, 75 minutes; the third part is a 4v4 game')}
          className={textareaStyle}
          data-testid="practice-photo-idea"
        />
        <IdeaDictation
          language={language}
          disabled={sending}
          onText={(spoken) => setIdea((s) => appendDictatedIdea(s, spoken))}
          onBusyChange={setDictating}
          doneText={t('training.aiPlan.dictateDone', 'Check the text and press Create practice session.')}
          fallback={<p className={`${subtextStyle} mt-1`}>{t('training.ai.ideaHint', "You can dictate with your keyboard's microphone.")}</p>}
        />
      </div>

      <div className="flex flex-col gap-1 px-1" data-testid="practice-photo-send-info">
        <p className={subtextStyle} data-testid="practice-photo-model">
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
        <p className={subtextStyle} data-testid="practice-photo-privacy">
          {t(
            'training.aiPlan.privacy',
            'Only the cropped picture, your text and the names of your drills go to your own AI provider, on your key. No players. Nothing is stored.',
          )}
        </p>
      </div>

      {phase.kind === 'sending' && (
        <div className={`${cardStyle} flex items-center gap-3`} role="status" data-testid="practice-photo-sending">
          <HiOutlineSparkles className="h-6 w-6 flex-none animate-pulse text-action" aria-hidden="true" />
          <p className="flex-1 text-[15px] text-ink" data-testid="practice-photo-elapsed">
            {t('training.aiPlan.sending', 'AI is reading the plan... {{seconds}} s (can take up to {{max}} s)', {
              seconds: elapsed,
              max: PLAN_TIMEOUT_MS / 1000,
            })}
          </p>
          <button type="button" onClick={cancel} className={`${secondaryButtonStyle} min-h-11! px-4! text-sm!`} data-testid="practice-photo-cancel">
            {t('common.cancel', 'Cancel')}
          </button>
        </div>
      )}

      {phase.kind === 'error' && (
        <div className={`${cardStyle} flex flex-col gap-3`} role="alert" data-testid="practice-photo-error" data-failure={phase.failure}>
          <p className="text-[15px] leading-snug text-ink">{failureText(phase.failure)}</p>
          {phase.failure !== 'unauthorized' && (
            <button type="button" onClick={() => void send()} className={`${secondaryButtonStyle} min-h-11! self-start px-4! text-sm!`} data-testid="practice-photo-retry">
              {t('training.ai.retry', 'Try again')}
            </button>
          )}
        </div>
      )}
    </TrainingModal>
  );
}

/**
 * The sheet with the coach's library and the starter drills (the catalogue).
 * Lazy-loaded by the Home panel, so the starters load with this chunk only when it opens.
 */
export function PracticePhotoFromLibrary({
  locale,
  ...props
}: { locale?: string } & Omit<PracticePhotoSheetProps, 'drills' | 'starterDrills'>) {
  const { drills } = useDrills();
  const starterDrills = useMemo(() => getStarterDrills(locale), [locale]);
  return <PracticePhotoSheet {...props} drills={drills} starterDrills={starterDrills} />;
}
