'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowDownTray, HiOutlineDevicePhoneMobile, HiOutlineDocumentText, HiOutlineShare, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import logger from '@/utils/logger';
import type { GameType } from '@/types/game';
import { buildShareModel } from './shareModel';
import type { ShareFiles, ShareKind } from './sharePractice';
import type { TrainingSession } from './types';

type State =
  | { step: 'choose' }
  | { step: 'making'; kind: ShareKind }
  | { step: 'ready'; result: ShareFiles; canShare: boolean }
  | { step: 'error'; kind: ShareKind };

/**
 * "Jaa" on the Practice Card (plan section 13 #8): the practice as a PDF
 * (A4 landscape, to print) or as phone-portrait images (to read on the field
 * without a PDF reader), made on the device. Once made, "Jaa" opens the
 * phone's share sheet (WhatsApp ...) where the device can share files, and
 * "Tallenna" saves them. Level tags never appear; there are no links.
 */
export default function PracticeShareSheet({
  session,
  ageGroup,
  gameType,
  playerName,
  coachName,
  poolIds,
  onClose,
}: {
  session: TrainingSession;
  ageGroup?: string;
  gameType: GameType;
  playerName: (id: string) => string;
  coachName: (id: string) => string | undefined;
  poolIds: readonly string[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  const [state, setState] = useState<State>({ step: 'choose' });
  const busy = state.step === 'making';
  useEscapeToClose(!busy, onClose);
  // Back while the files are being made keeps the sheet (and its entry) open.
  useModalHardwareBack(true, () => {
    if (busy) return true;
    onClose();
    return false;
  });

  const make = async (kind: ShareKind) => {
    setState({ step: 'making', kind });
    try {
      const share = await import('./sharePractice');
      const model = buildShareModel({ session, t, locale: i18n?.language, ageGroup, playerName, coachName, poolIds });
      const result = await share.makeShareFiles(model, kind, {
        gameType,
        date: session.date,
        filePrefix: t('training.share.filePrefix', 'practice'),
        pageLabel: (n, total) => t('training.share.page', 'Page {{n}} / {{total}}', { n, total }),
      });
      setState({ step: 'ready', result, canShare: share.canShareFiles(result.files) });
    } catch (error) {
      logger.error('[PracticeShareSheet] Could not make the files', error);
      setState({ step: 'error', kind });
    }
  };

  const shareNow = async (result: ShareFiles) => {
    const share = await import('./sharePractice');
    try {
      await share.shareFiles(result.files, session.theme?.trim() || t('training.sessions.untitled', 'Training session'));
    } catch (error) {
      // The share sheet failed (not a cancel): save the files instead.
      logger.warn('[PracticeShareSheet] Share failed, downloading instead', error);
      share.downloadFiles(result.files);
    }
  };

  const save = async (result: ShareFiles) => {
    const share = await import('./sharePractice');
    share.downloadFiles(result.files);
  };

  const sizeText = (bytes: number) =>
    bytes >= 1024 * 1024 ? `${(bytes / (1024 * 1024)).toFixed(1)} MB` : `${Math.max(1, Math.round(bytes / 1024))} kB`;

  const option = (kind: ShareKind) => {
    const Icon = kind === 'pdf' ? HiOutlineDocumentText : HiOutlineDevicePhoneMobile;
    return (
      <button
        key={kind}
        type="button"
        disabled={busy}
        onClick={() => void make(kind)}
        className="s1-raised flex min-h-[64px] w-full items-center gap-3 rounded-[16px] px-4 py-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-50"
        data-testid={`share-make-${kind}`}
      >
        <Icon className="h-7 w-7 flex-shrink-0 text-ink" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[17px] font-bold text-ink">
            {kind === 'pdf' ? t('training.share.pdf', 'PDF to print') : t('training.share.images', 'Images for phones')}
          </span>
          <span className="block text-[13px] leading-snug text-ink-3">
            {kind === 'pdf'
              ? t('training.share.pdfBody', 'A4 landscape: timeline, drills with pictures, who leads where, groups.')
              : t('training.share.imagesBody', 'Portrait pictures to read on the field, no PDF reader needed.')}
          </span>
        </span>
        {state.step === 'making' && state.kind === kind && (
          <span className="h-5 w-5 flex-shrink-0 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" aria-hidden="true" />
        )}
      </button>
    );
  };

  return (
    <div className="fixed inset-0 z-[80] flex items-end justify-center bg-black/60 font-ui text-ink sm:items-center" data-testid="practice-share">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="practice-share-title"
        aria-busy={busy}
        className="s1-canvas flex w-full max-w-[480px] flex-col gap-3 rounded-t-[24px] p-4 sm:rounded-[24px]"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center gap-3">
          <h2 id="practice-share-title" className="min-w-0 flex-1 font-display text-[24px] font-extrabold leading-tight">
            {t('training.share.title', 'Share the practice')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t('common.close', 'Close')}
            className="flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action disabled:opacity-50"
            data-testid="practice-share-close"
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {state.step === 'ready' ? (
          <>
            <p className="text-[15px] text-ink-2" role="status" data-testid="share-ready">
              {state.result.kind === 'pdf'
                ? t('training.share.readyPdf', 'PDF ready: {{count}} pages, {{size}}', {
                    count: state.result.pages,
                    size: sizeText(state.result.bytes),
                  })
                : t('training.share.readyImages', 'Images ready: {{count}}, {{size}}', {
                    count: state.result.pages,
                    size: sizeText(state.result.bytes),
                  })}
            </p>
            {state.canShare && (
              <button
                type="button"
                onClick={() => void shareNow(state.result)}
                className="s1-primary flex h-12 items-center justify-center gap-2 rounded-full px-5 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
                data-testid="share-send"
              >
                <HiOutlineShare className="h-5 w-5" aria-hidden="true" />
                {t('training.share.send', 'Share')}
              </button>
            )}
            <button
              type="button"
              onClick={() => void save(state.result)}
              className={`${state.canShare ? 's1-ghost' : 's1-primary'} flex h-12 items-center justify-center gap-2 rounded-full px-5 text-[16px] font-semibold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action`}
              data-testid="share-save"
            >
              <HiArrowDownTray className="h-5 w-5" aria-hidden="true" />
              {t('training.share.save', 'Save on this device')}
            </button>
            <button
              type="button"
              onClick={() => setState({ step: 'choose' })}
              className="h-11 rounded-full px-4 text-[15px] font-semibold text-ink-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="share-back"
            >
              {t('training.share.other', 'Make the other format')}
            </button>
          </>
        ) : (
          <>
            {option('pdf')}
            {option('images')}
            {state.step === 'error' && (
              <p role="alert" className="rounded-[12px] bg-loss/15 px-3 py-2 text-[15px] font-semibold text-loss" data-testid="share-error">
                {t('training.share.failed', 'Could not make the files. Try again.')}
              </p>
            )}
            <p className="text-[13px] leading-snug text-ink-3">
              {t('training.share.privacy', 'Made on this phone. Player levels are never shown, and there is no link: you choose who gets the files.')}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
