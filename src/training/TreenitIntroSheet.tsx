'use client';

import React, { useCallback, useEffect, useId, useState, useSyncExternalStore } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowRight, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { MODAL_BACKDROP_BLOCKING, Z_LAYER } from '@/styles/modalStyles';
import { isSafeToApplyUpdate } from '@/components/ServiceWorkerRegistration';
import BodyLayer from './BodyLayer';
import { markTreenitIntroSeen, readTreenitIntro, subscribeTreenitIntro } from './treenitIntro';

/** How often Home looks for a calm moment to show the intro (ms). */
export const TREENIT_INTRO_CHECK_MS = 1500;

/**
 * When the intro shows (Home): it is due on this device, Treenit is on, and
 * nothing else is going on - Home in front (no match view), no live match or
 * recording, no other dialog, sheet or modal, nothing being typed (the same
 * "calm moment" as an app update, isSafeToApplyUpdate). Checked every
 * TREENIT_INTRO_CHECK_MS, so it waits for a modal to close. The update note
 * never shows for that update (ServiceWorkerRegistration), so they never stack.
 * `answer` puts it away for good.
 */
export function useTreenitIntro(enabled: boolean): { open: boolean; answer: () => void } {
  const state = useSyncExternalStore(subscribeTreenitIntro, readTreenitIntro, () => 'seen' as const);
  const [open, setOpen] = useState(false);
  const due = enabled && state === 'due';
  useEffect(() => {
    if (!due || open) return;
    const id = window.setInterval(() => {
      if (isSafeToApplyUpdate()) setOpen(true);
    }, TREENIT_INTRO_CHECK_MS);
    return () => window.clearInterval(id);
  }, [due, open]);
  const answer = useCallback(() => {
    markTreenitIntroSeen();
    setOpen(false);
  }, []);
  return { open: open && state === 'due', answer };
}

/** The Treenit video on the MatchOps channel, per language (length checked 2026-12-17: FI 1:45, EN 1:46). */
export const TREENIT_VIDEO: Record<'fi' | 'en', { url: string; length: string }> = {
  fi: { url: 'https://www.youtube.com/watch?v=K02E4n9qhdU', length: '1:45' },
  en: { url: 'https://www.youtube.com/watch?v=lx3NWjKW8g4', length: '1:46' },
};

/** The picture strip: real app screenshots (optimised, public/images/treenit-intro). */
const SHOTS = ['library', 'draw', 'run'] as const;

const NUM =
  'flex flex-none items-center justify-center rounded-full bg-action font-display font-extrabold text-on-action';

/**
 * "Uutta: Treenit" (r25, owner option A; mock ~/matchops-design/treenit-intro):
 * a bottom sheet on Home for existing coaches, once per device (treenitIntro.ts
 * decides who and when). "Avaa Treenit" goes to the Treenit tab, where "Näin
 * aloitat" continues; "Myöhemmin", X, a tap outside, Escape and the phone's back
 * put it away for good. "Katso video" opens the Treenit video in a new tab.
 */
export default function TreenitIntroSheet({ onOpen, onLater }: { onOpen: () => void; onLater: () => void }) {
  const { t, i18n } = useTranslation();
  const titleId = useId();
  useEscapeToClose(true, onLater);
  useModalHardwareBack(true, () => {
    onLater();
    return false;
  });
  const video = TREENIT_VIDEO[i18n?.language?.startsWith('en') ? 'en' : 'fi'];
  const points = [
    { title: t('treenitIntro.point1Title', 'Ready-made drills'), body: t('treenitIntro.point1Body', 'Pick from 45 drills, copy and edit.') },
    { title: t('treenitIntro.point2Title', 'Your own drills'), body: t('treenitIntro.point2Body', 'Draw players, equipment and passes step by step.') },
    { title: t('treenitIntro.point3Title', 'Practice on the pitch'), body: t('treenitIntro.point3Body', 'Run the practice one drill at a time with the clock.') },
  ];
  return (
    <BodyLayer>
      <div
        className={`${MODAL_BACKDROP_BLOCKING} ${Z_LAYER.modal} items-end! font-ui text-ink sm:items-center!`}
        onClick={(e) => {
          if (e.target === e.currentTarget) onLater();
        }}
        data-testid="treenit-intro"
      >
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby={titleId}
          className="s1-sheet relative flex max-h-[100dvh] w-full max-w-[480px] flex-col overflow-y-auto rounded-t-[28px] px-5 pt-2.5 sm:rounded-[28px]"
          style={{ paddingBottom: 'max(18px, env(safe-area-inset-bottom))' }}
        >
          <span aria-hidden="true" className="mx-auto mb-3.5 block h-1 w-10 flex-none rounded-full bg-white/[0.18]" />
          <button
            type="button"
            onClick={onLater}
            aria-label={t('common.close', 'Close')}
            className="absolute right-3 top-3.5 flex h-11 w-11 items-center justify-center rounded-full text-ink-3 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="treenit-intro-close"
          >
            <HiXMark className="h-5 w-5" aria-hidden="true" />
          </button>
          <p className="flex items-center gap-2 text-[12px] font-bold uppercase tracking-[0.22em] text-action">
            <span aria-hidden="true" className="h-[7px] w-[7px] rounded-full bg-action shadow-[0_0_0_4px_rgb(255_178_36/0.18)]" />
            {t('treenitIntro.eyebrow', 'New')}
          </p>
          <h2 id={titleId} className="mt-1.5 font-display text-[40px] font-extrabold leading-[40px] tracking-[0.005em] text-ink">
            {t('treenitIntro.title', 'Training')}
          </h2>
          <p className="mt-1 text-[14.5px] text-ink-2">{t('treenitIntro.subline', 'Practices and games in the same app.')}</p>

          <div className="mb-[18px] mt-4 grid grid-cols-3 gap-2" aria-hidden="true" data-testid="treenit-intro-shots">
            {SHOTS.map((shot, i) => (
              <div
                key={shot}
                className="relative h-[158px] overflow-hidden rounded-[14px] bg-carbon shadow-[inset_0_0_0_1px_rgb(255_255_255/0.08),0_14px_24px_-14px_rgb(2_6_23/0.9)]"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- a small static webp; next/image adds nothing here */}
                <img src={`/images/treenit-intro/${shot}.webp`} alt="" width={118} height={158} loading="lazy" decoding="async" className="block h-full w-full object-cover" />
                <span className={`${NUM} absolute left-1.5 top-1.5 h-5 w-5 text-[13px] shadow-[0_2px_6px_rgb(2_6_23/0.6)]`}>{i + 1}</span>
              </div>
            ))}
          </div>

          <ol className="flex flex-col gap-3" data-testid="treenit-intro-points">
            {points.map((p, i) => (
              <li key={i} className="flex items-start gap-3">
                <span aria-hidden="true" className={`${NUM} mt-px h-[26px] w-[26px] text-[17px]`}>
                  {i + 1}
                </span>
                <span className="min-w-0">
                  <span className="block text-[15px] font-semibold leading-5 text-ink">{p.title}</span>
                  <span className="block text-[13.5px] leading-[19px] text-ink-2">{p.body}</span>
                </span>
              </li>
            ))}
          </ol>

          <div className="mt-5 grid grid-cols-[1fr_1.5fr] gap-2.5">
            <button
              type="button"
              onClick={onLater}
              className="s1-ghost flex h-[52px] items-center justify-center rounded-full px-3 text-[16px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="treenit-intro-later"
            >
              {t('treenitIntro.later', 'Later')}
            </button>
            <button
              type="button"
              onClick={onOpen}
              className="s1-primary flex h-[52px] items-center justify-center gap-2 rounded-full px-3 text-[16px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              data-testid="treenit-intro-open"
            >
              {t('treenitIntro.open', 'Open Training')}
              <HiArrowRight className="h-[18px] w-[18px]" aria-hidden="true" />
            </button>
          </div>
          <div className="mt-3.5 flex justify-center">
            <a
              href={video.url}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-[14px] font-medium text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
              data-testid="treenit-intro-video"
            >
              <span aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded-full shadow-[inset_0_0_0_1px_rgb(255_255_255/0.25)]">
                <svg width="10" height="10" viewBox="0 0 10 10">
                  <path d="M2 1l7 4-7 4z" fill="currentColor" />
                </svg>
              </span>
              {t('treenitIntro.video', 'Watch the video ({{length}})', { length: video.length })}
            </a>
          </div>
        </div>
      </div>
    </BodyLayer>
  );
}
