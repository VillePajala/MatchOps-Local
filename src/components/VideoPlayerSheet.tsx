'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiXMark } from 'react-icons/hi2';
import { FailedCard } from '@/components/StateCards';
import ModalPortal from '@/components/ModalPortal';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { featureVideo, featureVideoEmbedUrl, type FeatureVideoId } from '@/config/featureVideos';

/** Whether the phone is online now, following the change while mounted. */
function useOnline(): boolean {
  const [online, setOnline] = useState(() => (typeof navigator === 'undefined' ? true : navigator.onLine !== false));
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/**
 * A how-to video inside the app (owner r33 T10): a black full-screen view with
 * YouTube's privacy-enhanced player (youtube-nocookie.com) filling it, so a
 * portrait video fills the phone upright with no turning. It starts at once.
 * ✕, the phone's back and Escape return to the same spot. Offline it says the
 * video needs a connection instead of showing a broken frame.
 */
export default function VideoPlayerSheet({ id, onClose }: { id: FeatureVideoId; onClose: () => void }) {
  const { t, i18n } = useTranslation();
  const online = useOnline();
  const video = featureVideo(id, i18n?.language);
  const src = featureVideoEmbedUrl(video);
  const closeRef = useRef(onClose);
  const closeButtonRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useModalHardwareBack(true, onClose);
  // Escape closes the video only, not the sheet or menu it was opened from.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    closeButtonRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const title = t('videoPlayer.title', 'Video');

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-0 z-[90] flex flex-col bg-black"
        data-testid="video-player"
        data-video={id}
        // Portalled, but React events still bubble to where the link sits (a menu, a sheet): they stop here.
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex flex-shrink-0 justify-end px-2 pt-[env(safe-area-inset-top)]">
          <button
            ref={closeButtonRef}
            type="button"
            onClick={onClose}
            aria-label={t('common.close', 'Close')}
            className="flex h-12 w-12 items-center justify-center rounded-full text-white/90 hover:text-white focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="video-player-close"
          >
            <HiXMark className="h-7 w-7" aria-hidden="true" />
          </button>
        </div>
        <div className="relative min-h-0 flex-1 pb-[env(safe-area-inset-bottom)]">
          {online && src ? (
            <iframe
              src={src}
              title={title}
              className="absolute inset-0 h-full w-full border-0"
              allow="autoplay; encrypted-media; fullscreen; picture-in-picture"
              allowFullScreen
              referrerPolicy="strict-origin-when-cross-origin"
              data-testid="video-player-frame"
            />
          ) : (
            <div className="absolute inset-0 flex items-center justify-center px-4">
              <div className="w-full max-w-sm">
                <FailedCard
                  title={t('videoPlayer.offline', 'The video needs an internet connection')}
                  body={t('videoPlayer.offlineHint', 'The video starts when you are back online.')}
                  testId="video-player-offline"
                />
              </div>
            </div>
          )}
        </div>
      </div>
    </ModalPortal>
  );
}
