'use client';

import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiCheck, HiXMark } from 'react-icons/hi2';
import { errorBoxStyle, secondaryButtonStyle } from '@/styles/modalStyles';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useAiProviderState } from '@/utils/aiProvider';
import DrillPicture from './DrillPicture';
import { IdeaDictation } from './DrillSketchSheet';
import { BREAK_BLUE, BreakDropIcon, RunShell, runItem } from './PracticeRun';
import { clockOf, isBreakBlock, runSummary, type RunFinish } from './practiceRun';
import { TRAINING_LIMITS, TRAINING_RUN_RATINGS, type TrainingRunRating, type TrainingSession } from './types';
import { ActiveTimeCard } from './ActiveTimeViews';
import type { ActiveTimeRecord } from './activeTime';

/**
 * The end of a practice (r5, owner-approved design 2026-12-11): a green
 * check, the day, theme and the real times; three figures (how long it took
 * against the plan, harjoitteet done, and - only when attendance was marked -
 * who was here); the drills with checks; "Mitä seuraavaksi?" (a note the
 * session editor shows when the next practice is planned; dictated when the
 * AI is on); "Miten treeni meni?" (optional). Ohita and Tallenna both mark
 * the practice held; Escape and the device back are Ohita (owner 2026-12-11).
 */

type T = ReturnType<typeof useTranslation>['t'];

/** "Ti 15.12." in the app's language. */
export function shortDay(date: string, locale?: string): string {
  const d = new Date(`${date}T12:00:00`);
  const weekday = new Intl.DateTimeFormat(locale || undefined, { weekday: 'short' }).format(d).replace(/\.$/, '');
  return `${weekday.charAt(0).toUpperCase()}${weekday.slice(1)} ${d.getDate()}.${d.getMonth() + 1}.`;
}

export const ratingLabel = (t: T, rating: TrainingRunRating): string =>
  ({
    rough: t('training.summary.rating.rough', 'Rough'),
    ok: t('training.summary.rating.ok', 'Okay'),
    good: t('training.summary.rating.good', 'Went well'),
  })[rating];

/** A green check disc ("done"). */
export function DoneDisc({ size = 'lg' }: { size?: 'lg' | 'sm' }) {
  const lg = size === 'lg';
  const disc = (
    <span
      className={`flex flex-shrink-0 items-center justify-center rounded-full bg-gradient-to-b from-[#5ef0a3] to-win text-carbon ${lg ? 'h-[68px] w-[68px] shadow-[0_6px_24px_rgb(63_224_140/0.35)]' : 'h-5 w-5'}`}
      aria-hidden="true"
    >
      <HiCheck className={lg ? 'h-10 w-10' : 'h-3.5 w-3.5'} strokeWidth={lg ? 1.2 : 2} />
    </span>
  );
  return lg ? (
    <span className="flex h-20 w-20 flex-shrink-0 items-center justify-center rounded-full bg-win/15" aria-hidden="true">
      {disc}
    </span>
  ) : (
    disc
  );
}

function Tile({ value, unit, label, testId }: { value: string; unit: string; label: string; testId: string }) {
  return (
    <div className="flex min-w-0 flex-1 flex-col gap-3 rounded-[18px] border border-white/10 bg-surface/80 px-3 py-3" data-testid={testId}>
      <span className="whitespace-nowrap font-display leading-none tabular-nums text-ink">
        <span className="text-[34px] font-extrabold">{value}</span>
        <span className="text-[18px] font-bold text-ink-2">{unit}</span>
      </span>
      <span className="text-[13px] font-semibold leading-tight text-ink-2">{label}</span>
    </div>
  );
}

/** The figures of a run: shared by the summary and a held practice's read-only view. */
export function RunTiles({
  t,
  session,
  run,
  here,
}: {
  t: T;
  session: TrainingSession;
  run: Pick<RunFinish, 'startedAt' | 'endedAt' | 'done'>;
  /** Only when attendance was marked. */
  here: { present: number; total: number } | null;
}) {
  const s = runSummary(session.blocks, run);
  return (
    <div className="flex gap-2" data-testid="summary-tiles">
      <Tile value={String(s.actualMinutes)} unit={t('training.summary.minUnit', 'min')} label={t('training.summary.planned', 'planned {{n}}', { n: s.plannedMinutes })} testId="summary-minutes" />
      <Tile value={String(s.drillsDone)} unit={`/${s.drillsTotal}`} label={t('training.summary.drillsDone', 'drills done')} testId="summary-drills" />
      {here && <Tile value={String(here.present)} unit={`/${here.total}`} label={t('training.summary.here', 'here')} testId="summary-here" />}
    </div>
  );
}

/** The drills in a row, a green check on each one done; a break is a blue drop. */
export function RunStrip({ t, session, done }: { t: T; session: TrainingSession; done: readonly number[] }) {
  const doneSet = new Set(done);
  return (
    <ol className="no-scrollbar -mx-1 flex items-start justify-between gap-1 overflow-x-auto px-1 pb-1" aria-label={t('training.session.blocks', 'Drills')} data-testid="summary-strip">
      {session.blocks.map((b, i) => {
        const { name, item } = runItem(t, b, 0);
        const isDone = doneSet.has(i);
        const brk = isBreakBlock(b);
        return (
          <li key={b.id} className={`flex flex-shrink-0 flex-col gap-1 pt-2 pr-2 ${brk ? 'w-[44px]' : 'w-[72px]'}`} data-testid="summary-strip-item" data-done={isDone ? 'true' : undefined}>
            <span className="relative block h-[48px]">
              {brk ? (
                <span className="drill-pic flex h-full w-full items-center justify-center border border-sky-400/30" style={{ color: BREAK_BLUE, background: 'rgb(56 189 248 / 0.12)' }}>
                  <BreakDropIcon className="h-5 w-5" />
                </span>
              ) : (
                // No picture: the no-picture tile with the name (the strip has no names beside it).
                <DrillPicture diagram={item?.diagram} label={name} kind={b.phase} fallbackWidth={64} className="h-full w-full" phaseBadge={false} />
              )}
              {isDone && !brk && (
                <span className="absolute -right-2 -top-2 rounded-full ring-2 ring-carbon">
                  <DoneDisc size="sm" />
                </span>
              )}
            </span>
            <span className="sr-only">
              {isDone && !brk ? `${t('training.summary.doneMark', 'Done')}: ` : ''}
              {name}
            </span>
          </li>
        );
      })}
    </ol>
  );
}

export interface PracticeSummaryProps {
  session: TrainingSession;
  run: RunFinish;
  here: { present: number; total: number } | null;
  /** Ohita / Tallenna: the practice is held. Resolves false when the save failed. */
  onSave: (result: { note?: string; rating?: TrainingRunRating }) => Promise<boolean>;
  covered?: boolean;
  /** The run's Aktiivinen aika measurement (owner 2026-12-18). */
  activeRecord?: ActiveTimeRecord | null;
  /** "Muokkaa mittausta" on the measurement's card (the Practice Card opens the editor). */
  onEditActive?: () => void;
  /**
   * r38 A26: the note and rating typed so far, for the device back (handled by the Practice Card):
   * back saves them with the held practice instead of dropping them silently.
   */
  inputRef?: React.MutableRefObject<{ note?: string; rating?: TrainingRunRating }>;
}

const RATING_DOT: Record<TrainingRunRating, string> = { rough: 'bg-loss', ok: 'bg-action', good: 'bg-win' };

export default function PracticeSummary({ session, run, here, onSave, covered, activeRecord, onEditActive, inputRef }: PracticeSummaryProps) {
  const { t, i18n } = useTranslation();
  const ai = useAiProviderState();
  const [note, setNote] = useState('');
  const [rating, setRating] = useState<TrainingRunRating | null>(null);
  const [busy, setBusy] = useState(false);
  const [dictating, setDictating] = useState(false);
  const [failed, setFailed] = useState(false);

  const input = { ...(note.trim() ? { note: note.trim() } : {}), ...(rating ? { rating } : {}) };
  const trimmed = note.trim();
  useEffect(() => {
    if (inputRef) inputRef.current = { ...(trimmed ? { note: trimmed } : {}), ...(rating ? { rating } : {}) };
  }, [inputRef, trimmed, rating]);
  const finish = async (withInput: boolean) => {
    if (busy) return;
    setBusy(true);
    const ok = await onSave(withInput ? input : {});
    setBusy(false);
    setFailed(!ok);
  };

  // Escape and ✕, like the device back on the card: the practice is saved as held (owner
  // 2026-12-11), never dropped. r38 A26: a note or rating already given is saved with it, not lost
  // silently; only "Tallenna ilman arviota" leaves them out on purpose.
  useEscapeToClose(!covered && !busy && !dictating, () => void finish(true));

  const line = [shortDay(session.date, i18n?.language), session.theme?.trim() || null, `${clockOf(run.startedAt)}–${clockOf(run.endedAt)}`]
    .filter(Boolean)
    .join(' · ');
  const title = t('training.summary.title', 'Practice over');

  return (
    <RunShell
      label={title}
      testId="practice-summary"
      covered={covered}
      footer={
        // Stacked (r38 owner video): "Tallenna ilman arviota" wrapped onto three lines beside the
        // primary. The primary takes the full width, the secondary sits below it on one line.
        <div className="flex flex-col gap-2">
          <button
            type="button"
            onClick={() => void finish(true)}
            disabled={busy || dictating}
            className="s1-primary flex h-14 w-full items-center justify-center rounded-full font-display text-[22px] font-extrabold disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            data-testid="summary-save"
          >
            {t('training.summary.save', 'Save')}
          </button>
          <button
            type="button"
            onClick={() => void finish(false)}
            disabled={busy || dictating}
            className={`${secondaryButtonStyle} min-h-12 w-full text-center leading-tight`}
            data-testid="summary-skip"
          >
            {t('training.summary.skip', 'Save without a rating')}
          </button>
        </div>
      }
    >
      <div className="relative flex flex-col gap-4 px-4 pt-4 pb-4">
        <button
          type="button"
          // X (owner 2026-12-11): the practice is saved as held, never dropped; r38 A26: with what was typed.
          onClick={() => void finish(true)}
          disabled={busy || dictating}
          aria-label={t('common.close', 'Close')}
          className="absolute right-3 top-3 flex h-11 w-11 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          data-testid="summary-close"
        >
          <HiXMark className="h-6 w-6" aria-hidden="true" />
        </button>
        <div className="flex flex-col items-center gap-1 pt-2 text-center">
          <DoneDisc />
          <h2 className="mt-2 font-display text-[32px] font-extrabold leading-tight text-ink">{title}</h2>
          <p className="text-[16px] font-medium text-ink-2" data-testid="summary-line">
            {line}
          </p>
        </div>

        <RunTiles t={t} session={session} run={run} here={here} />
        <RunStrip t={t} session={session} done={run.done} />
        {activeRecord && <ActiveTimeCard t={t} record={activeRecord} onEdit={onEditActive} />}

        <section className="flex flex-col gap-1 rounded-[22px] border border-white/10 bg-surface/80 p-4" aria-labelledby="summary-next-title" data-testid="summary-next">
          <h3 id="summary-next-title" className="font-display text-[22px] font-extrabold leading-tight text-ink">
            {t('training.summary.nextTitle', 'What next time?')}
          </h3>
          <p className="text-[15px] text-ink-2">{t('training.summary.nextHint', 'The comment shows next time you plan a practice.')}</p>
          <div className="relative mt-2 rounded-[16px] border border-white/10 bg-carbon/70">
            <textarea
              rows={3}
              value={note}
              maxLength={TRAINING_LIMITS.TEXT_MAX}
              onChange={(e) => setNote(e.target.value)}
              placeholder={t('training.summary.nextPlaceholder', 'e.g. first touch with the weaker foot…')}
              aria-labelledby="summary-next-title"
              className={`block min-h-[104px] w-full resize-none rounded-[16px] bg-transparent px-3.5 py-3 text-[17px] leading-snug text-ink placeholder:text-ink-3 focus:outline-none focus-visible:ring-2 focus-visible:ring-action ${ai.connected ? 'pr-16' : ''}`}
              data-testid="summary-note"
            />
            {ai.connected && (
              // One element either way (a remount would drop the take): over the text's corner while idle, under it while recording.
              <div className={dictating ? 'px-2.5 pb-2.5' : 'absolute bottom-2.5 right-2.5 max-w-[70%]'}>
                <IdeaDictation
                  language={i18n?.language ?? 'fi'}
                  disabled={busy}
                  onText={(spoken) => setNote((n) => (n.trim() ? `${n.trimEnd()} ${spoken.trim()}` : spoken.trim()).slice(0, TRAINING_LIMITS.TEXT_MAX))}
                  onBusyChange={setDictating}
                  fallback={null}
                  round={{ label: t('training.summary.dictate', 'Dictate the note'), testId: 'summary-dictate' }}
                />
              </div>
            )}
          </div>
        </section>

        <section className="flex flex-col gap-2.5" aria-labelledby="summary-rating-title" data-testid="summary-rating">
          <h3 id="summary-rating-title" className="flex items-baseline gap-2.5">
            <span className="font-display text-[22px] font-extrabold text-ink">{t('training.summary.ratingTitle', 'How did the practice go?')}</span>
            <span className="text-[15px] font-medium text-ink-3">({t('training.summary.optional', 'optional')})</span>
          </h3>
          {/* Equal widths while the three fit; with large text a chip that no longer fits moves to the next row rather than clipping. */}
          <div className="flex flex-wrap gap-2">
            {TRAINING_RUN_RATINGS.map((r) => {
              const on = rating === r;
              return (
                <button
                  key={r}
                  type="button"
                  aria-pressed={on}
                  onClick={() => setRating(on ? null : r)}
                  className={`flex min-h-12 min-w-fit flex-1 items-center justify-center gap-2 whitespace-nowrap rounded-full border px-2.5 text-[16px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${
                    on ? 'border-action bg-action/15 text-ink' : 'border-white/10 bg-surface/80 text-ink'
                  }`}
                  data-testid={`summary-rating-${r}`}
                >
                  <span className={`h-2.5 w-2.5 flex-shrink-0 rounded-full ${RATING_DOT[r]}`} aria-hidden="true" />
                  <span>{ratingLabel(t, r)}</span>
                </button>
              );
            })}
          </div>
        </section>

        {failed && (
          <p role="alert" className={`${errorBoxStyle} font-ui text-[15px] text-ink`} data-testid="summary-save-failed">
            {t('training.card.saveFailed', 'Could not save the change. Try again.')}
          </p>
        )}
      </div>
    </RunShell>
  );
}
