'use client';

import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowDownTray, HiCheckCircle, HiOutlineDevicePhoneMobile, HiOutlineDocumentText, HiOutlineShare, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import logger from '@/utils/logger';
import type { GameType } from '@/types/game';
import {
  MODAL_BACKDROP_BLOCKING,
  Z_LAYER,
  dialogTitleStyle,
  errorBoxStyle,
  primaryButtonStyle,
  secondaryButtonStyle,
  subtextStyle,
  wizardCloseButtonStyle,
} from '@/styles/modalStyles';
import { buildShareModel } from './shareModel';
import { getStarterDrills } from './starterDrills';
import { useDrills } from './useDrills';
import { TRAINING_GROUPS_ENABLED } from './feature';
import type { ShareFiles, ShareKind } from './sharePractice';
import type { TrainingSession } from './types';

type State =
  | { step: 'choose' }
  | { step: 'making'; kind: ShareKind }
  | { step: 'ready'; result: ShareFiles; canShare: boolean }
  | { step: 'error'; kind: ShareKind };

/**
 * "Jaa" on the Practice Card (plan section 13 #8): the practice as a PDF
 * (portrait pages, read on a phone) or as phone-portrait images (to read on the field
 * without a PDF reader), made on the device. One tap on a format makes the
 * files AND saves them on the device (polish #6: no second "Tallenna" step);
 * then "Jaa" opens the phone's share sheet (WhatsApp ...) where the device can
 * share files, and "Tallenna uudelleen" saves again (a browser that blocked
 * the download). Level tags never appear; there are no links.
 */
export default function PracticeShareSheet({
  session,
  ageGroup,
  teamName,
  gameType,
  playerName,
  coachName,
  poolIds,
  onClose,
}: {
  session: TrainingSession;
  ageGroup?: string;
  teamName?: string;
  gameType: GameType;
  playerName: (id: string) => string;
  coachName: (id: string) => string | undefined;
  poolIds: readonly string[];
  onClose: () => void;
}) {
  const { t, i18n } = useTranslation();
  // The library drills (own and starter): a harjoite's type, player count and equipment come from there.
  const { drills } = useDrills();
  const drillInfo = useMemo(() => {
    const byId = new Map([...getStarterDrills(i18n?.language), ...drills].map((d) => [d.id, d]));
    return (id: string) => byId.get(id);
  }, [drills, i18n?.language]);
  const [state, setState] = useState<State>({ step: 'choose' });
  const busy = state.step === 'making';
  useEscapeToClose(!busy, onClose);
  // Device back: the sheet's own entry closes it. While the files are being made
  // a pre-pushed step takes the first back and keeps the sheet open.
  useModalHardwareBack(true, onClose);
  useHardwareBackSubLevel(busy, () => {});

  const make = async (kind: ShareKind) => {
    setState({ step: 'making', kind });
    try {
      const share = await import('./sharePractice');
      const model = buildShareModel({ session, t, locale: i18n?.language, ageGroup, teamName, playerName, coachName, poolIds, drillInfo });
      const result = await share.makeShareFiles(model, kind, {
        gameType,
        date: session.date,
        time: session.startTime,
        theme: session.theme,
        pageLabel: (n, total) => t('training.share.page', 'Page {{n}} / {{total}}', { n, total }),
        phasesLabel: (n) => t('training.share.phases', '{{n}} phases', { n }),
      });
      // Saved straight away: a download needs no fresh tap, unlike the share sheet.
      share.downloadFiles(result.files);
      setState({ step: 'ready', result, canShare: share.canShareFiles(result.files) });
    } catch (error) {
      logger.error('[PracticeShareSheet] Could not make the files', error);
      setState({ step: 'error', kind });
    }
  };

  const shareNow = async (result: ShareFiles) => {
    const share = await import('./sharePractice');
    try {
      await share.shareFiles(result.files, session.theme?.trim() || t('training.sessions.untitled', 'Practice session'));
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
            {kind === 'pdf' ? t('training.share.pdf', 'PDF file') : t('training.share.images', 'Images for phones')}
          </span>
          <span className="block text-[13px] leading-snug text-ink-3">
            {kind === 'images'
              ? t('training.share.imagesBody', 'An overview, then one picture per drill: to read on the field, no PDF reader needed.')
              : TRAINING_GROUPS_ENABLED
                ? t('training.share.pdfBody', 'A4 pages: the whole practice session on page 1 (running order, every drill as a picture, equipment), then who leads where, the groups and each drill on its own page.')
                : t('training.share.pdfBodyPlain', 'A4 pages: the whole practice session on page 1 (running order, every drill as a picture, equipment), then each drill on its own page.')}
          </span>
        </span>
        {state.step === 'making' && state.kind === kind && (
          <span className="h-5 w-5 flex-shrink-0 animate-spin rounded-full border-2 border-ink-3 border-t-transparent" aria-hidden="true" />
        )}
      </button>
    );
  };

  return (
    <div className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.takeover} items-end! font-ui text-ink sm:items-center!`} data-testid="practice-share">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="practice-share-title"
        aria-busy={busy}
        className="s1-sheet flex w-full max-w-[480px] flex-col gap-3 rounded-t-[24px] p-4 sm:rounded-[24px]"
        style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}
      >
        <div className="flex items-center gap-3">
          <h2 id="practice-share-title" className={`${dialogTitleStyle} min-w-0 flex-1`}>
            {t('training.share.title', 'Share the practice session')}
          </h2>
          <button
            type="button"
            onClick={onClose}
            disabled={busy}
            aria-label={t('common.close', 'Close')}
            className={wizardCloseButtonStyle}
            data-testid="practice-share-close"
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>

        {state.step === 'ready' ? (
          <>
            <p className="flex items-start gap-2 text-[15px] text-ink-2" role="status" data-testid="share-ready">
              <HiCheckCircle className="mt-0.5 h-5 w-5 flex-shrink-0 text-win" aria-hidden="true" />
              <span className="min-w-0">
                {state.result.kind === 'pdf'
                  ? t('training.share.savedPdf', 'PDF saved on this device: {{count}} pages, {{size}}', {
                      count: state.result.pages,
                      size: sizeText(state.result.bytes),
                    })
                  : t('training.share.savedImages', 'Images saved on this device: {{count}}, {{size}}', {
                      count: state.result.pages,
                      size: sizeText(state.result.bytes),
                    })}
              </span>
            </p>
            {state.canShare && (
              <button
                type="button"
                onClick={() => void shareNow(state.result)}
                className={`${primaryButtonStyle} min-h-12`}
                data-testid="share-send"
              >
                <HiOutlineShare className="h-5 w-5" aria-hidden="true" />
                {t('training.share.send', 'Share')}
              </button>
            )}
            <button
              type="button"
              onClick={() => void save(state.result)}
              className={`${secondaryButtonStyle} min-h-12`}
              data-testid="share-save"
            >
              <HiArrowDownTray className="h-5 w-5" aria-hidden="true" />
              {t('training.share.saveAgain', 'Save again')}
            </button>
            {/* T17: several images download one by one, and the browser may stop at the first to ask. */}
            {state.result.kind === 'images' && state.result.pages > 1 && (
              <p className={`${subtextStyle} text-[13px]!`} data-testid="share-save-several">
                {t('training.share.saveSeveral', 'Several images: the browser may ask you to allow saving them all. The PDF is one file.')}
              </p>
            )}
            <button
              type="button"
              onClick={() => setState({ step: 'choose' })}
              className={`${secondaryButtonStyle} border-0 shadow-none! text-ink-2`}
              data-testid="share-back"
            >
              {t('training.share.other', 'Make the other format')}
            </button>
          </>
        ) : (
          <>
            <p className={`${subtextStyle} text-[14px]!`} data-testid="share-hint">
              {t('training.share.oneTap', 'Tap a format: the files are made and saved on this device.')}
            </p>
            {option('pdf')}
            {option('images')}
            {state.step === 'error' && (
              <p role="alert" className={`${errorBoxStyle} font-ui text-[15px] text-ink`} data-testid="share-error">
                {t('training.share.failed', 'Could not make the files. Try again.')}
              </p>
            )}
            <p className={`${subtextStyle} text-[13px]!`}>
              {TRAINING_GROUPS_ENABLED
                ? t('training.share.privacy', 'Made on this phone. Player levels are never shown, and there is no link: you choose who gets the files.')
                : t('training.share.privacyPlain', 'Made on this phone. There is no link: you choose who gets the files.')}
            </p>
          </>
        )}
      </div>
    </div>
  );
}
