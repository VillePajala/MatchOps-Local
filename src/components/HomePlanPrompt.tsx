'use client';

/**
 * Home's pointer from a plan to its matches, in both layouts
 * (useHomePlanPrompt holds the rule):
 *
 * - HomePlanCard: no match under way and no next game - the plan is the
 *   thing to do next, so it takes the card's place: "Luo ottelut", then
 *   "Muokkaa suunnitelmaa", and a quiet "Piilota".
 * - HomePlanRow: a match under way or booked keeps the card; the plan gets one
 *   row under it, "Talviturnaus · 3 ottelua vasta suunnitelmassa".
 *
 * The plan is what the coach makes; the MATCH is where it is used (the field
 * shows the lineup and the substitutions), so the one amber action is
 * "Luo ottelut".
 */

import React from 'react';
import type { TFunction } from 'i18next';
import { HOME_FOCUS } from '@/components/HomeDashboard';
import { daysSinceEdit, type HomePlanPrompt } from '@/utils/playtimePlanner/planGamesStatus';

const PRIMARY_BTN = `s1-primary flex min-h-14 w-full items-center justify-center gap-2.5 rounded-full px-5 py-2 text-center text-base font-bold leading-tight transition-[filter] ${HOME_FOCUS}`;
const GHOST_FULL = `s1-ghost flex min-h-12 w-full items-center justify-center gap-2 rounded-full px-4 py-2 text-center text-[15px] leading-tight font-semibold text-ink transition-colors ${HOME_FOCUS}`;

/** "tänään" / "eilen" / "3 päivää sitten" - lower case, the label is set in capitals. */
function editedWhen(updatedAt: string, t: TFunction): string {
  const days = daysSinceEdit(updatedAt, Date.now());
  if (days === 0) return t('basicHome.planEditedToday', 'today');
  if (days === 1) return t('basicHome.planEditedYesterday', 'yesterday');
  return t('basicHome.planEditedDaysAgo', '{{count}} days ago', { count: days });
}

export function HomePlanCard({ prompt, onCreate, onEdit, onHide, t }: {
  prompt: HomePlanPrompt;
  /** "Luo ottelut": the planner on this plan, Pelit tab, the create sheet open. */
  onCreate: () => void;
  /** "Muokkaa suunnitelmaa": the planner on this plan. */
  onEdit: () => void;
  /** "Piilota": this plan's card goes away for good. */
  onHide: () => void;
  t: TFunction;
}) {
  return (
    <div className="s1-hero p-5 text-ink" data-testid="home-plan-card">
      <span
        className="inline-flex items-center gap-2.5 pl-[3px] text-xs font-bold uppercase tracking-[0.16em] text-action"
        data-testid="home-plan-card-label"
      >
        <i className="s1-live-dot" aria-hidden="true" />
        {t('basicHome.planCardLabel', 'Plan · edited {{when}}', { when: editedWhen(prompt.updatedAt, t) })}
      </span>
      <h2 className="mt-3 break-words font-display text-[28px] font-bold leading-[1.1] tracking-[0.005em] text-ink">
        {prompt.planName}
      </h2>
      <p className="mt-1.5 text-[15px] text-ink-2" data-testid="home-plan-card-facts">
        {t('basicHome.planCardFacts', '{{count}} matches · {{players}} players', {
          count: prompt.gameCount,
          players: prompt.playerCount,
        })}
      </p>
      <p
        className="mt-3.5 rounded-2xl bg-action/[0.07] px-4 py-3 text-[15px] leading-snug text-ink ring-1 ring-inset ring-action/30"
        data-testid="home-plan-card-note"
      >
        {t(
          'basicHome.planCardNote',
          'The matches are not made yet. Create them and the lineup and substitutions show on the field.',
        )}
      </p>
      <div className="mt-4">
        <button type="button" onClick={onCreate} className={PRIMARY_BTN} data-testid="home-plan-create">
          {t('basicHome.createMatches', 'Create matches')}
        </button>
      </div>
      <div className="mt-2.5 flex">
        <button type="button" onClick={onEdit} className={GHOST_FULL} data-testid="home-plan-edit">
          {t('basicHome.showPlan', 'Edit the plan')}
        </button>
      </div>
      <div className="mt-1.5 flex justify-center">
        <button
          type="button"
          onClick={onHide}
          className={`min-h-11 rounded-full px-4 text-[15px] font-semibold text-ink-2 underline underline-offset-4 hover:text-ink ${HOME_FOCUS}`}
          data-testid="home-plan-hide"
        >
          {t('basicHome.hidePlan', 'Hide')}
        </button>
      </div>
    </div>
  );
}

export function HomePlanRow({ prompt, onCreate, t }: {
  prompt: HomePlanPrompt;
  onCreate: () => void;
  t: TFunction;
}) {
  return (
    <div
      className="flex min-h-14 w-full items-center gap-3 rounded-[22px] py-2.5 pl-4 pr-3 ring-1 ring-inset ring-action/40"
      data-testid="home-plan-row"
    >
      <span className="min-w-0 flex-1">
        <b className="block break-words text-base font-semibold leading-snug text-ink">{prompt.planName}</b>
        <span className="flex items-start gap-2 text-[15px] leading-snug text-ink-2">
          <span aria-hidden="true" className="mt-[6px] h-2 w-2 flex-shrink-0 rounded-full bg-action" />
          <span className="break-words">
            {t('basicHome.planRow', '{{count}} matches only in the plan', { count: prompt.missingCount })}
          </span>
        </span>
      </span>
      <button
        type="button"
        onClick={onCreate}
        className={`s1-ghost flex min-h-12 flex-shrink-0 items-center justify-center rounded-full px-4 text-[15px] font-semibold text-ink ${HOME_FOCUS}`}
        data-testid="home-plan-row-create"
      >
        {t('basicHome.createMatches', 'Create matches')}
      </button>
    </div>
  );
}
