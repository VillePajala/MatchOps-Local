'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowUturnLeft, HiOutlineShare } from 'react-icons/hi2';
import { Z_LAYER, chipSelectedStyle, modalStickyBarStyle, secondaryButtonStyle, sectionLabelStyle } from '@/styles/modalStyles';
import type { GameType } from '@/types/game';
import TrainingModal from './TrainingModal';
import ConfirmationModal from '@/components/ConfirmationModal';
import { DrillDiagramThumb, NoDiagramThumb } from './DrillDiagramBoard';
import { isDiagramEmpty } from './diagram';
import { DrillView } from './CardDrillView';
import { BREAK_BLUE, BreakDropIcon, runItem } from './PracticeRun';
import { DoneDisc, RunStrip, RunTiles, ratingLabel, shortDay } from './PracticeSummary';
import { clockOf, isBreakBlock } from './practiceRun';
import { minutesToClock, clockToMinutes, sessionTimeline } from './practiceCard';
import type { DrillCopy, TrainingRunRecord, TrainingSession } from './types';

/**
 * A held practice, read-only (r5): green "Pidetty", the day and the real
 * times, the run's figures and drills (when it was run on the card), the
 * "Mitä seuraavaksi?" note and how it went, then the plan as it was. A drill
 * opens full size. Share stays; "Palauta suunnitelluksi" (asks first) undoes
 * a practice marked held by mistake. Kept separate from the Tapahtumat page:
 * opened by the Practice Card for a session with status 'done'.
 */

export interface PastSessionViewProps {
  session: TrainingSession;
  /** The run's record, when the practice was run on the card. */
  run?: TrainingRunRecord;
  gameType: GameType;
  /** Only when attendance was marked. */
  here: { present: number; total: number } | null;
  onShare: () => void;
  /** Back to planned. Resolves false when the save failed. */
  onReopen?: () => Promise<boolean>;
  onClose: () => void;
  covered?: boolean;
}

export default function PastSessionView({ session, run, gameType, here, onShare, onReopen, onClose, covered }: PastSessionViewProps) {
  const { t, i18n } = useTranslation();
  const [drill, setDrill] = useState<{ title: string; item: DrillCopy; big?: boolean } | null>(null);
  const [reopenAsk, setReopenAsk] = useState(false);
  const timeline = sessionTimeline(session.blocks, session.startTime);
  const planned = timeline.length > 0 ? timeline[timeline.length - 1].endMinute : 0;
  const start = clockToMinutes(session.startTime);
  const times = run
    ? `${clockOf(run.startedAt)}–${clockOf(run.endedAt)}`
    : start !== null
      ? `${session.startTime}–${minutesToClock(start + planned)}`
      : null;
  const line = [shortDay(session.date, i18n?.language), times, session.location].filter(Boolean).join(' · ');

  return (
    <>
      <TrainingModal
        title={session.theme || t('training.sessions.untitled', 'Practice session')}
        onClose={onClose}
        closeLabel={t('common.close', 'Close')}
        closeTestId="card-close"
        zClass={Z_LAYER.modal}
        testId="practice-card"
        bodyTestId="past-session"
        covered={covered || !!drill || reopenAsk}
        header={
          <div className="mx-auto flex w-full max-w-[640px] gap-2 px-4 pt-1 pb-3">
            <button type="button" onClick={onShare} className={`${secondaryButtonStyle} min-w-0 flex-1`} data-testid="card-share">
              <HiOutlineShare className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              {t('training.share.open', 'Share')}
            </button>
          </div>
        }
        footer={
          onReopen ? (
            <div className={modalStickyBarStyle}>
              <button type="button" onClick={() => setReopenAsk(true)} className={`${secondaryButtonStyle} min-h-12 w-full`} data-testid="past-reopen">
                <HiArrowUturnLeft className="h-5 w-5" aria-hidden="true" />
                {t('training.past.reopen', 'Back to planned')}
              </button>
            </div>
          ) : undefined
        }
      >
        <div className="flex flex-col items-center gap-1.5 text-center" data-testid="past-head">
          <span className="inline-flex items-center gap-1.5 rounded-full bg-win/15 px-3 py-1 text-[13px] font-bold uppercase tracking-[0.08em] text-win" data-testid="past-held">
            <DoneDisc size="sm" />
            {t('training.past.held', 'Held')}
          </span>
          <p className="text-[15px] font-semibold text-ink-2" data-testid="past-line">
            {line}
          </p>
        </div>

        {run && (
          <>
            <RunTiles t={t} session={session} run={run} here={here} />
            <RunStrip t={t} session={session} done={run.done} gameType={gameType} />
          </>
        )}
        {!run && here && (
          <p className="text-center text-[15px] font-semibold text-ink-2" data-testid="past-here">
            {t('training.past.here', '{{here}}/{{total}} here', { here: here.present, total: here.total })}
          </p>
        )}

        {(session.nextNote?.trim() || run?.rating) && (
          <section className="flex flex-col gap-2 rounded-[18px] s1-list p-4" data-testid="past-note">
            {session.nextNote?.trim() && (
              <>
                <h3 className={sectionLabelStyle}>{t('training.summary.nextTitle', 'What next?')}</h3>
                <p className="whitespace-pre-line text-[16px] leading-snug text-ink">{session.nextNote.trim()}</p>
              </>
            )}
            {run?.rating && (
              <p className="flex items-center gap-2 text-[14px] text-ink-2">
                {t('training.summary.ratingTitle', 'How did it go?')}
                <span className={`${chipSelectedStyle} pointer-events-none`} data-testid="past-rating">
                  {ratingLabel(t, run.rating)}
                </span>
              </p>
            )}
          </section>
        )}

        <section className="flex flex-col gap-2" aria-labelledby="past-plan">
          <h3 id="past-plan" className={sectionLabelStyle}>
            {t('training.past.plan', 'The plan')}
          </h3>
          <ol className="flex flex-col gap-2">
            {timeline.map((entry) => {
              const { name, item } = runItem(t, entry.block, 0);
              const brk = isBreakBlock(entry.block);
              const openable = !brk && entry.block.type === 'activity' && !!item;
              const body = (
                <>
                  <span className="relative block h-[44px] w-[64px] flex-shrink-0 overflow-hidden rounded-[8px] bg-white/[0.05]">
                    {brk ? (
                      <span className="flex h-full w-full items-center justify-center" style={{ color: BREAK_BLUE }}>
                        <BreakDropIcon />
                      </span>
                    ) : !isDiagramEmpty(item?.diagram) ? (
                      <DrillDiagramThumb diagram={item?.diagram} gameType={gameType} fallbackWidth={64} />
                    ) : (
                      <NoDiagramThumb kind={entry.block.phase} width={64} />
                    )}
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[13px] font-semibold tabular-nums text-ink-3">
                      {entry.startClock ?? `${entry.startMinute}′`} · {t('training.drills.minutesShort', '{{n}} min', { n: entry.endMinute - entry.startMinute })}
                    </span>
                    <span className="line-clamp-2 text-[16px] font-bold leading-snug text-ink">{name}</span>
                  </span>
                </>
              );
              return (
                <li
                  key={entry.block.id}
                  className={`rounded-[14px] ${brk ? 'border-l-4 bg-sky-400/10' : 's1-list'}`}
                  style={brk ? { borderColor: BREAK_BLUE } : undefined}
                  data-testid="past-block"
                >
                  {openable ? (
                    <button
                      type="button"
                      onClick={() => setDrill({ title: name, item: item! })}
                      className="flex w-full items-center gap-3 px-3 py-2.5 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action rounded-[14px]"
                      data-testid="past-block-open"
                    >
                      {body}
                    </button>
                  ) : (
                    <span className="flex items-center gap-3 px-3 py-2.5">{body}</span>
                  )}
                </li>
              );
            })}
          </ol>
        </section>
      </TrainingModal>

      {drill && (
        <DrillView
          t={t}
          title={drill.title}
          item={drill.item}
          gameType={gameType}
          big={!!drill.big}
          onBig={(big) => setDrill({ ...drill, big })}
          onClose={() => setDrill(null)}
        />
      )}
      {onReopen && (
        <ConfirmationModal
          isOpen={reopenAsk}
          title={t('training.past.reopenTitle', 'Move back to planned?')}
          message={t('training.past.reopenBody', 'The practice goes back to planned. Its note stays.')}
          confirmLabel={t('training.past.reopenConfirm', 'Back to planned')}
          cancelLabel={t('common.cancel', 'Cancel')}
          onConfirm={() => {
            setReopenAsk(false);
            void onReopen();
          }}
          onCancel={() => setReopenAsk(false)}
          hardwareBack
        />
      )}
    </>
  );
}
