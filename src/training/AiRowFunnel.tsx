'use client';

import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineSparkles } from 'react-icons/hi2';
import ConfirmationModal from '@/components/ConfirmationModal';
import { useToast } from '@/contexts/ToastProvider';
import { primaryButtonStyle, secondaryButtonStyle } from '@/styles/modalStyles';
import type { GameType } from '@/types/game';
import { modelPrice, useResolvedAiModel } from '@/utils/aiDrafting';
import { useAiProviderState } from '@/utils/aiProvider';
import { recordAiUsage } from '@/utils/aiUsage';
import logger from '@/utils/logger';
import {
  applyRowDrill,
  draftDrillForRow,
  estimateRowsUsd,
  isNoDrillRow,
  rowLibraryDrill,
  rowSketchInput,
  runRowsInOrder,
  type PlanPhotoMemory,
  type RowFailure,
  type RowPicture,
} from './aiFunnel';
import { SKETCH_TIMEOUT_MS, type SketchInput, type SketchResult } from './aiSketch';
import AiProgressOverlay from './AiProgressOverlay';
import AiCostInfo, { AiModelLine, aiCostWords } from './AiCostInfo';
import { applyPracticeSave } from './sessionBuilder';
import type { ActivityBlock, Drill, TrainingBlock } from './types';

/**
 * The practice editor's AI funnel (aiFunnel.ts): the state of "Luo harjoite
 * (AI)" per row and of "Luo kaikki (AI)", the band above the rows, and the
 * cost question before anything is sent. SessionEditor owns the blocks; this
 * hook only asks to change them. Everything is gated on the AI being
 * connected on this device (labs on, consent given, a key).
 */

/** A row's funnel state, for its BlockCard. */
export type RowFunnelState = { kind: 'idle' } | { kind: 'queued' } | { kind: 'working' } | { kind: 'failed'; failure: RowFailure };

export interface RowFunnelProps {
  /** "Ei harjoitetta": the row has no drill. */
  noDrill: boolean;
  state: RowFunnelState;
  /** "Luo harjoite (AI)" (asks the cost first); undefined when the AI is not available or a run is going. */
  onGenerate?: () => void;
  /** "Tallenna kirjastoon": on a row the funnel filled, while it is only this practice's. */
  onSaveToLibrary?: () => void;
}

interface Run {
  total: number;
  index: number;
  controller: AbortController;
}

export function useAiRowFunnel({
  blocks,
  setBlocks,
  photo,
  breaks,
  theme,
  age,
  gameType,
  saveDrill,
}: {
  blocks: TrainingBlock[];
  setBlocks: (update: (blocks: TrainingBlock[]) => TrainingBlock[]) => void;
  /** The plan photo after a from-photo import (in memory only), else undefined. */
  photo?: PlanPhotoMemory;
  /** The breaks a from-photo import named (no drill wanted). */
  breaks?: readonly string[];
  theme?: string;
  age?: number;
  gameType: GameType;
  /** The library save (useDrills). Resolves the saved drill or null. */
  saveDrill: (drill: Drill) => Promise<Drill | null>;
}) {
  const { t, i18n } = useTranslation();
  const language = i18n?.language ?? 'fi';
  const { showToast } = useToast();
  const ai = useAiProviderState();
  const resolved = useResolvedAiModel('sketch');
  const model = resolved.model;

  const [unfilled, setUnfilled] = useState<ReadonlySet<string>>(() => new Set(photo?.unfilledIds() ?? []));
  const [generated, setGenerated] = useState<ReadonlyMap<string, Drill>>(() => new Map());
  const [states, setStates] = useState<Record<string, RowFunnelState>>({});
  const [run, setRun] = useState<Run | null>(null);
  const [asking, setAsking] = useState<string[] | null>(null);
  const blocksRef = useRef(blocks);
  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);
  const runRef = useRef<Run | null>(null);
  useEffect(() => () => runRef.current?.controller.abort(), []);

  const available = ai.connected;
  const breakSet = useMemo(() => new Set(breaks ?? []), [breaks]);
  const noDrillIds = useMemo(() => blocks.filter((b) => isNoDrillRow(b, unfilled, breakSet)).map((b) => b.id), [blocks, unfilled, breakSet]);

  /** A row's request input (and the picture's size when the plan photo is held). */
  const inputFor = useCallback(
    (block: ActivityBlock, picture?: RowPicture | null): SketchInput => {
      const planRow = photo?.row(block.id);
      const size = picture ? { w: picture.w, h: picture.h } : (photo?.pictureSize(block.id) ?? undefined);
      return rowSketchInput(block, {
        n: planRow?.row ?? blocksRef.current.findIndex((b) => b.id === block.id) + 1,
        theme: theme ?? '',
        age,
        language,
        gameType,
        photoSize: size,
        wholePlan: picture ? picture.wholePlan : !planRow?.bbox,
      });
    },
    [photo, theme, age, language, gameType],
  );

  const estimateFor = useCallback(
    (ids: readonly string[]) =>
      estimateRowsUsd(
        ids.flatMap((id) => {
          const b = blocks.find((x) => x.id === id);
          return b && b.type === 'activity' ? [inputFor(b)] : [];
        }),
        model,
      ),
    [blocks, inputFor, model],
  );

  const setState = (id: string, state: RowFunnelState | null) =>
    setStates((s) => {
      const { [id]: _old, ...rest } = s;
      return state ? { ...rest, [id]: state } : rest;
    });

  /** One row's request: the current row, its picture when the photo is held (text only if the picture fails). */
  const generate = useCallback(
    async (id: string, signal: AbortSignal): Promise<SketchResult | null> => {
      const block = blocksRef.current.find((b) => b.id === id);
      if (!block || !isNoDrillRow(block, unfilled, breakSet)) return null;
      let picture: RowPicture | null = null;
      try {
        picture = photo?.picture(id) ?? null;
      } catch {
        logger.warn('[aiFunnel] the row picture could not be prepared; sending the text only');
      }
      return draftDrillForRow({ input: inputFor(block, picture), imageDataUrl: picture?.dataUrl ?? null, model, signal });
    },
    [photo, unfilled, breakSet, inputFor, model],
  );

  const start = useCallback(
    async (ids: string[]) => {
      if (runRef.current || ids.length === 0) return;
      const controller = new AbortController();
      const first: Run = { total: ids.length, index: 0, controller };
      runRef.current = first;
      setRun(first);
      setStates((s) => ({ ...s, ...Object.fromEntries(ids.map((id) => [id, { kind: 'queued' } as RowFunnelState])) }));
      let made = 0;
      let failed = 0;
      await runRowsInOrder(ids, generate, {
        signal: controller.signal,
        onStart: (id, index) => {
          setState(id, { kind: 'working' });
          setRun((r) => (r && r.controller === controller ? { ...r, index } : r));
        },
        onDone: (outcome) => {
          if (!outcome.ok) {
            failed += 1;
            if (outcome.billedUsd) recordAiUsage('sketch', outcome.billedUsd);
            logger.warn('[aiFunnel] a row failed', { kind: outcome.failure });
            setState(outcome.id, { kind: 'failed', failure: outcome.failure });
            return;
          }
          made += 1;
          const { drill, usd } = outcome.result;
          recordAiUsage('sketch', usd);
          // A row the coach gave a drill or a picture meanwhile is left as it is.
          setBlocks((bs) => bs.map((b) => (b.id === outcome.id && b.type === 'activity' && !b.drillId && !b.diagram ? applyRowDrill(b, drill) : b)));
          setGenerated((g) => new Map(g).set(outcome.id, drill));
          setUnfilled((u) => {
            const next = new Set(u);
            next.delete(outcome.id);
            return next;
          });
          setState(outcome.id, null);
        },
      });
      const cancelled = controller.signal.aborted;
      // Rows still waiting (cancelled, or skipped as no longer empty) go back to idle.
      setStates((s) => Object.fromEntries(Object.entries(s).filter(([, v]) => v.kind === 'failed')));
      runRef.current = null;
      setRun(null);
      if (ids.length > 1 || cancelled) {
        const text = cancelled
          ? t('training.aiFunnel.cancelled', 'Stopped. Drills made: {{made}}', { made })
          : failed > 0
            ? t('training.aiFunnel.doneSome', 'Drills made: {{made}} · not made: {{failed}}', { made, failed })
            : t('training.aiFunnel.doneAll', 'Drills made: {{made}}', { made });
        showToast(text, failed > 0 && !cancelled ? 'error' : 'info');
      }
    },
    [generate, setBlocks, showToast, t],
  );

  const cancel = useCallback(() => runRef.current?.controller.abort(), []);

  const saveToLibrary = useCallback(
    async (id: string) => {
      const block = blocksRef.current.find((b) => b.id === id);
      const drill = generated.get(id);
      if (!block || block.type !== 'activity' || block.drillId || !drill) return;
      // The existing practice-only -> library path ("Tallenna kirjastoon" of the save question).
      const result = applyPracticeSave(block, rowLibraryDrill(block, drill), 'version');
      const saved = result.libraryDrill ? await saveDrill(result.libraryDrill) : null;
      if (!saved) {
        showToast(t('training.drills.saveFailed', 'Could not save the drill. Try again.'), 'error');
        return;
      }
      setBlocks((bs) => bs.map((b) => (b.id === id && b.type === 'activity' ? { ...result.item, drillId: saved.id } : b)));
      setGenerated((g) => {
        const next = new Map(g);
        next.delete(id);
        return next;
      });
      showToast(t('training.aiFunnel.savedToLibrary', 'Saved to the library: {{name}}', { name: saved.name }), 'success');
    },
    [generated, saveDrill, setBlocks, showToast, t],
  );

  const rowProps = (block: TrainingBlock): RowFunnelProps | undefined => {
    if (!available || block.type !== 'activity') return undefined;
    const noDrill = noDrillIds.includes(block.id);
    const canSave = !block.drillId && generated.has(block.id);
    if (!noDrill && !canSave) return undefined;
    return {
      noDrill,
      state: states[block.id] ?? { kind: 'idle' },
      onGenerate: noDrill && !run ? () => setAsking([block.id]) : undefined,
      onSaveToLibrary: canSave ? () => void saveToLibrary(block.id) : undefined,
    };
  };

  const failureText = (failure: RowFailure): string =>
    ({
      unauthorized: t('training.ai.errorUnauthorized', 'Connect an AI provider in Settings first.'),
      rateLimited: t('training.ai.errorQuota', 'Your AI provider is limiting requests or your quota is used up. Try again later.'),
      network: t('training.ai.errorNetwork', 'Could not reach your AI provider. Check the connection.'),
      timeout: t('training.aiFunnel.errorTimeout', 'No answer within {{seconds}} s. Try again.', { seconds: SKETCH_TIMEOUT_MS / 1000 }),
      cutOff: t('training.aiFunnel.errorCutOff', 'The answer was cut off. Try again.'),
      rejected: t('training.ai.errorRejected', 'Your AI provider refused this request.'),
      tooLarge: t('training.ai.errorRejected', 'Your AI provider refused this request.'),
      noOutput: t('training.aiFunnel.errorInvalid', 'The answer could not be read as a drill. Try again.'),
      invalidResponse: t('training.aiFunnel.errorInvalid', 'The answer could not be read as a drill. Try again.'),
    })[failure];

  // Polish #9: the cost in plain words ("alle 1 snt"); the model and the exact figure behind "Tiedot".
  const usdText = (usd: number) => aiCostWords(t, usd, modelPrice(model).known);

  const band =
    !available ? null : run ? (
      // Owner round 2: the progress is a centred card over the screen, never below the fold.
      <AiProgressOverlay
        title={t('training.aiFunnel.progressTitle', 'AI is making drills')}
        detail={t('training.aiFunnel.progress', 'Drill {{n}} / {{total}}', { n: run.index + 1, total: run.total })}
        progress={run.index / run.total}
        cancelLabel={t('common.cancel', 'Cancel')}
        onCancel={cancel}
        testId="ai-funnel-progress"
        textTestId="ai-funnel-progress-text"
        cancelTestId="ai-funnel-cancel"
      />
    ) : noDrillIds.length >= 2 ? (
      // Polish #10: the band reads as the amber "Ei harjoitetta" rows it fills, and its button is the
      // orange action (the grey one looked disabled); the price sits under the count, not on the button.
      <div
        className="flex items-center gap-3 rounded-[16px] border-[1.5px] border-dashed border-action/45 bg-action/[0.06] px-4 py-3"
        data-testid="ai-funnel-band"
      >
        <div className="min-w-0 flex-1">
          <p className="text-[15px] font-semibold leading-snug text-ink" data-testid="ai-funnel-band-text">
            {t('training.aiFunnel.band', '{{count}} rows without a drill', { count: noDrillIds.length })}
          </p>
          <p className="text-[13px] leading-snug text-ink-3" data-testid="ai-funnel-band-cost">
            {t('training.ai.costLine', 'Estimated price: {{cost}}', { cost: usdText(estimateFor(noDrillIds)) })}
          </p>
        </div>
        <button
          type="button"
          onClick={() => setAsking(noDrillIds)}
          disabled={!resolved.settled}
          className={`${primaryButtonStyle} min-h-11! flex-shrink-0 px-4! text-sm!`}
          data-testid="ai-funnel-all"
        >
          <HiOutlineSparkles className="h-4 w-4" aria-hidden="true" />
          {t('training.aiFunnel.createAll', 'Create all (AI)')}
        </button>
      </div>
    ) : null;

  const askingUsd = asking ? estimateFor(asking) : 0;
  const confirm = (
    <ConfirmationModal
      isOpen={!!asking}
      title={
        asking && asking.length > 1
          ? t('training.aiFunnel.confirmAllTitle', 'Create {{n}} drills with AI?', { n: asking.length })
          : t('training.aiFunnel.confirmOneTitle', 'Create the drill with AI?')
      }
      message={
        <div className="flex flex-col gap-2" data-testid="ai-funnel-confirm-body">
          <AiCostInfo
            t={t}
            usd={askingUsd}
            known={modelPrice(model).known}
            testId="ai-funnel-confirm-cost"
            details={<AiModelLine t={t} resolved={resolved} usd={askingUsd} testId="ai-funnel-confirm-model" />}
          />
          <span>
            {photo?.held
              ? t(
                  'training.aiFunnel.privacyPhoto',
                  "The row's name and text, the theme, the age, the minutes and the part of your plan photo by the row go to your own AI provider, on your key. No players. Nothing is stored.",
                )
              : t(
                  'training.aiFunnel.privacy',
                  "The row's name and text, the theme, the age and the minutes go to your own AI provider, on your key. No players. Nothing is stored.",
                )}
          </span>
          <span>{t('training.aiFunnel.onlyHere', 'The drill is only for this practice session. "Save to the library" adds it to your drills.')}</span>
        </div>
      }
      confirmLabel={t('training.aiFunnel.confirm', 'Create')}
      cancelLabel={t('common.cancel', 'Cancel')}
      variant="primary"
      confirmDisabled={!resolved.settled}
      onConfirm={() => {
        const ids = asking ?? [];
        setAsking(null);
        void start(ids);
      }}
      onCancel={() => setAsking(null)}
      hardwareBack
    />
  );

  const isNoDrill = (id: string) => noDrillIds.includes(id);

  return {
    band,
    confirm,
    rowProps,
    failureText,
    asking: !!asking,
    running: !!run,
    noDrillCount: noDrillIds.length,
    isNoDrill,
  };
}

/** The "Ei harjoitetta" mark, the row's AI button and its state (inside a BlockCard). */
export function RowFunnelControls({
  funnel,
  failureText,
  extra,
}: {
  funnel: RowFunnelProps;
  failureText: (f: RowFailure) => string;
  /** More buttons in the same row, after the AI's ("Kirjastosta" on a row with no drill). */
  extra?: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { state } = funnel;
  return (
    <div className="flex flex-col gap-2" data-testid="row-funnel">
      {funnel.noDrill && (
        <div className="flex flex-wrap items-center gap-2">
          {/* r5: the row itself reads "Ei harjoitetta" (amber, dashed); the mark stays for screen readers. */}
          <span className="sr-only" data-testid="row-no-drill">
            {t('training.aiFunnel.noDrill', 'No drill')}
          </span>
          {state.kind === 'working' && (
            <span className="inline-flex items-center gap-1.5 text-[13px] text-ink-2" role="status" data-testid="row-funnel-working">
              <HiOutlineSparkles className="h-4 w-4 animate-pulse text-action" aria-hidden="true" />
              {t('training.aiFunnel.working', 'AI is making the drill…')}
            </span>
          )}
          {state.kind === 'queued' && (
            <span className="text-[13px] text-ink-3" data-testid="row-funnel-queued">
              {t('training.aiFunnel.queued', 'Waiting')}
            </span>
          )}
        </div>
      )}
      {state.kind === 'failed' && (
        <p className="text-[13px] leading-snug text-loss" role="alert" data-testid="row-funnel-failed" data-failure={state.failure}>
          {failureText(state.failure)}
        </p>
      )}
      {(funnel.onGenerate || funnel.onSaveToLibrary || extra) && (
        <div className="flex flex-wrap gap-2">
          {funnel.onGenerate && (
            <button
              type="button"
              onClick={funnel.onGenerate}
              // r5 (owner 2026-12-11): the row's own action is orange; "Kirjastosta" beside it is secondary.
              className={`${primaryButtonStyle} min-h-11! flex-shrink-0 px-4! text-sm!`}
              data-testid="row-funnel-generate"
            >
              <HiOutlineSparkles className="h-4 w-4" aria-hidden="true" />
              {state.kind === 'failed' ? t('training.ai.retry', 'Try again') : t('training.aiFunnel.create', 'Create drill (AI)')}
            </button>
          )}
          {funnel.onSaveToLibrary && (
            <button
              type="button"
              onClick={funnel.onSaveToLibrary}
              className={`${secondaryButtonStyle} min-h-11! flex-shrink-0 px-4! text-sm!`}
              data-testid="row-funnel-save"
            >
              {t('training.aiFunnel.saveToLibrary', 'Save to the library')}
            </button>
          )}
          {extra}
        </div>
      )}
    </div>
  );
}
