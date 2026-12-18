'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowUturnLeft, HiEllipsisHorizontal, HiOutlineShare, HiOutlineTrash } from 'react-icons/hi2';
import {
  Z_LAYER,
  chipSelectedStyle,
  iconButtonEditStyle,
  modalStickyBarStyle,
  popoverItemStyle,
  popoverMenuStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  sectionLabelStyle,
} from '@/styles/modalStyles';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { ActiveTimeCard } from './ActiveTimeViews';
import type { ActiveTimeRecord } from './activeTime';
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
 * opens full size. Share stays; the ⋯ menu has "Merkitse pitämättömäksi" (asks first, r25 wording),
 * which undoes a practice marked held by mistake, and "Poista harjoitustapahtuma" (r33 T4, asks
 * first; the practice and its note go, its Aktiivinen aika measurement stays in the measurements). Kept separate from the Tapahtumat page:
 * opened by the Practice Card for a session with status 'done'.
 */

export interface PastSessionViewProps {
  session: TrainingSession;
  /** The run's record, when the practice was run on the card. */
  run?: TrainingRunRecord;
  /** Only when attendance was marked. */
  here: { present: number; total: number } | null;
  onShare: () => void;
  /** Mark as not held (back to planned). Resolves false when the save failed. */
  onReopen?: () => Promise<boolean>;
  /** Delete the practice (r33 T4). Resolves false when it failed (the caller says so). */
  onDelete?: () => Promise<boolean>;
  onClose: () => void;
  covered?: boolean;
  /** The practice's Aktiivinen aika measurement (owner 2026-12-18). */
  activeRecord?: ActiveTimeRecord | null;
  /** The measured practices up to this one, oldest first: the trend. */
  activeHistory?: ActiveTimeRecord[];
}

export default function PastSessionView({ session, run, here, onShare, onReopen, onDelete, onClose, covered, activeRecord, activeHistory }: PastSessionViewProps) {
  const { t, i18n } = useTranslation();
  const [drill, setDrill] = useState<{ title: string; item: DrillCopy; big?: boolean } | null>(null);
  const [reopenAsk, setReopenAsk] = useState(false);
  const [deleteAsk, setDeleteAsk] = useState(false);
  // "Merkitse pitämättömäksi" lives in the ⋯ menu (owner 2026-12-18, p13-05); Sulje is the bottom button.
  const [menuOpen, setMenuOpen] = useState(false);
  useEscapeToClose(menuOpen, () => setMenuOpen(false));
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
        covered={covered || !!drill || reopenAsk || deleteAsk}
        actions={
          onReopen || onDelete ? (
            <div className="relative flex items-center">
              <button
                type="button"
                onClick={() => setMenuOpen((v) => !v)}
                aria-label={t('training.session.menu', 'More')}
                aria-haspopup="menu"
                aria-expanded={menuOpen}
                className={`${iconButtonEditStyle} s1-raised h-11 w-11 text-ink!`}
                data-testid="past-menu"
              >
                <HiEllipsisHorizontal className="h-6 w-6" aria-hidden="true" />
              </button>
              {menuOpen && (
                <>
                  <div className="fixed inset-0 z-40" aria-hidden="true" onClick={() => setMenuOpen(false)} />
                  <div role="menu" className={`${popoverMenuStyle} top-12 w-[min(300px,calc(100vw-32px))]`} data-testid="past-menu-list">
                    {onReopen && (
                      <button
                        type="button"
                        role="menuitem"
                        className={`${popoverItemStyle} min-h-14! py-2`}
                        onClick={() => {
                          setMenuOpen(false);
                          setReopenAsk(true);
                        }}
                        data-testid="past-reopen"
                      >
                        <HiArrowUturnLeft className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block">{t('training.past.reopen', 'Mark as not held')}</span>
                          <span className="block text-[13px] font-normal leading-snug text-ink-3">{t('training.session.menuDeleteHint', 'Asks you first')}</span>
                        </span>
                      </button>
                    )}
                    {onDelete && (
                      <button
                        type="button"
                        role="menuitem"
                        className={`${popoverItemStyle} min-h-14! py-2 text-red-400!`}
                        onClick={() => {
                          setMenuOpen(false);
                          setDeleteAsk(true);
                        }}
                        data-testid="past-delete"
                      >
                        <HiOutlineTrash className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
                        <span className="min-w-0">
                          <span className="block">{t('training.session.delete', 'Delete practice session')}</span>
                          <span className="block text-[13px] font-normal leading-snug text-ink-3">{t('training.session.menuDeleteHint', 'Asks you first')}</span>
                        </span>
                      </button>
                    )}
                  </div>
                </>
              )}
            </div>
          ) : undefined
        }
        header={
          <div className="mx-auto flex w-full max-w-[640px] gap-2 px-4 pt-1 pb-3">
            <button type="button" onClick={onShare} className={`${secondaryButtonStyle} min-w-0 flex-1`} data-testid="card-share">
              <HiOutlineShare className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              {t('training.share.open', 'Share')}
            </button>
          </div>
        }
        footer={
          <div className={modalStickyBarStyle}>
            <button type="button" onClick={onClose} className={`${primaryButtonStyle} min-h-12 w-full`} data-testid="past-close">
              {t('common.close', 'Close')}
            </button>
          </div>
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
            <RunStrip t={t} session={session} done={run.done} />
          </>
        )}
        {activeRecord && <ActiveTimeCard t={t} record={activeRecord} history={activeHistory} locale={i18n?.language} />}
        {!run && here && (
          <p className="text-center text-[15px] font-semibold text-ink-2" data-testid="past-here">
            {t('training.past.here', '{{here}}/{{total}} here', { here: here.present, total: here.total })}
          </p>
        )}

        {(session.nextNote?.trim() || run?.rating) && (
          <section className="flex flex-col gap-2 rounded-[18px] s1-list p-4" data-testid="past-note">
            {session.nextNote?.trim() && (
              <>
                <h3 className={sectionLabelStyle}>{t('training.summary.nextTitle', 'What next time?')}</h3>
                <p className="whitespace-pre-line text-[16px] leading-snug text-ink">{session.nextNote.trim()}</p>
              </>
            )}
            {run?.rating && (
              <p className="flex items-center gap-2 text-[14px] text-ink-2">
                {t('training.summary.ratingTitle', 'How did the practice go?')}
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
                      <DrillDiagramThumb diagram={item?.diagram} fallbackWidth={64} />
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
          big={!!drill.big}
          onBig={(big) => setDrill({ ...drill, big })}
          onClose={() => setDrill(null)}
        />
      )}
      {onReopen && (
        <ConfirmationModal
          isOpen={reopenAsk}
          title={t('training.past.reopenTitle', 'Mark the practice as not held?')}
          message={t('training.past.reopenBody', 'It shows as planned again. Its note and active-time measurement stay.')}
          confirmLabel={t('training.past.reopenConfirm', 'Mark')}
          cancelLabel={t('common.cancel', 'Cancel')}
          onConfirm={() => {
            setReopenAsk(false);
            void onReopen();
          }}
          onCancel={() => setReopenAsk(false)}
          hardwareBack
        />
      )}
      {onDelete && (
        <ConfirmationModal
          isOpen={deleteAsk}
          title={t('training.session.deleteTitle', 'Delete practice session?')}
          message={
            activeRecord
              ? t('training.past.deleteBodyMeasured', 'The practice session and its note are removed. Its active-time measurement stays in the measurements.')
              : t('training.past.deleteBody', 'The practice session and its note are removed.')
          }
          confirmLabel={t('training.drills.delete', 'Delete')}
          cancelLabel={t('common.cancel', 'Cancel')}
          variant="danger"
          onConfirm={() => {
            setDeleteAsk(false);
            void onDelete();
          }}
          onCancel={() => setDeleteAsk(false)}
          hardwareBack
        />
      )}
    </>
  );
}
