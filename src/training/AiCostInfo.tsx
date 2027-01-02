'use client';

import React from 'react';
import type { useTranslation } from 'react-i18next';
import { HiChevronRight } from 'react-icons/hi2';
import { subtextStyle } from '@/styles/modalStyles';
import { modelPrice, type ResolvedModel } from '@/utils/aiDrafting';

type T = ReturnType<typeof useTranslation>['t'];

/**
 * A cost estimate in plain words (polish #9): "alle 1 snt", "noin 7 snt",
 * "enintään 7 snt" when the model has no list price (the estimate is a high
 * guess). A cent here is a cent of the provider's currency (USD); the exact
 * figure and the model stay behind "Tiedot".
 */
export function aiCostWords(t: T, usd: number, known: boolean): string {
  const cents = Math.max(0, usd) * 100;
  if (cents < 1) return t('training.ai.costUnderCent', 'under 1 cent');
  if (cents >= 100) return t('training.aiFunnel.about', 'about ${{usd}}', { usd: usd.toFixed(2) });
  // Floating point: 0.07 * 100 is 7.000000000000001, not a reason to say 8.
  const count = Math.ceil(cents - 1e-9);
  return known
    ? t('training.ai.costCents', 'about {{count}} cents', { count })
    : t('training.ai.costCentsMax', 'up to {{count}} cents', { count });
}

/**
 * "Arvioitu hinta: alle 1 snt" and a closed "Tiedot" holding the model and the
 * exact estimate (polish #9: no model ids on the AI sheets' face).
 */
export default function AiCostInfo({
  t,
  usd,
  known,
  details,
  testId,
}: {
  t: T;
  usd: number;
  /** The model has a list price (else the estimate is a high guess). */
  known: boolean;
  /** What "Tiedot" opens to: the model line, the exact figure. */
  details: React.ReactNode;
  testId: string;
}) {
  return (
    <div className="flex flex-col gap-0.5" data-testid={testId}>
      <p className="text-[14px] font-medium text-ink-2" data-testid={`${testId}-cost`}>
        {t('training.ai.costLine', 'Estimated price: {{cost}}', { cost: aiCostWords(t, usd, known) })}
      </p>
      <AiDetails t={t} testId={`${testId}-details`}>
        {details}
      </AiDetails>
    </div>
  );
}

/**
 * What "Tiedot" says: the model a request goes to (and why, when it is not the
 * coach's choice) and the exact estimate on the account.
 */
export function AiModelLine({ t, resolved, usd, testId }: { t: T; resolved: Pick<ResolvedModel, 'model' | 'reason' | 'replaced'>; usd?: number; testId?: string }) {
  const { model } = resolved;
  return (
    <span className="block" data-testid={testId}>
      {resolved.reason === 'noVision'
        ? t('training.ai.modelFallback', 'Model: {{model}} (your chosen model cannot read pictures)', { model })
        : resolved.reason === 'retired'
          ? t('training.ai.modelRetired', 'Model: {{model}} (your chosen {{chosen}} is no longer on your account)', { model, chosen: resolved.replaced })
          : t('training.ai.model', 'Model: {{model}}', { model })}
      {usd !== undefined && (
        <>
          {' · '}
          {modelPrice(model).known
            ? t('training.ai.cost', 'about ${{usd}} on your account', { usd: usd.toFixed(2) })
            : t('training.ai.costUnknown', '≈ ${{usd}} on your account (no list price for this model, so a high guess)', { usd: usd.toFixed(2) })}
        </>
      )}
    </span>
  );
}

/** A closed "Tiedot" (Details): the technical facts of an AI request, out of the way (polish #9). */
export function AiDetails({ t, testId, children }: { t: T; testId?: string; children: React.ReactNode }) {
  return (
    <details className="group" data-testid={testId}>
      <summary className="inline-flex min-h-11 -my-1 cursor-pointer list-none items-center gap-1 text-[13px] font-semibold text-ink-3 hover:text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action [&::-webkit-details-marker]:hidden">
        <HiChevronRight className="h-4 w-4 flex-shrink-0 transition-transform group-open:rotate-90" aria-hidden="true" />
        {t('training.ai.details', 'Details')}
      </summary>
      <div className={`${subtextStyle} flex flex-col gap-1 pb-1`}>{children}</div>
    </details>
  );
}
