'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { featureVideo, type FeatureVideoId } from '@/config/featureVideos';
import VideoPlayerSheet from '@/components/VideoPlayerSheet';

/**
 * The quiet "Katso video (1:45)" link (r25 intro sheet style, r28 O2): a small
 * ringed play mark and one line of text, no button weight. The video plays
 * inside the app (r33 T10: VideoPlayerSheet), in the app's language; the link
 * keeps the watch page's address for a long press.
 */
export default function FeatureVideoLink({
  id,
  text,
  testId,
  className = '',
}: {
  id: FeatureVideoId;
  /** The link text, given the video's length ("Katso video (1:45)"). */
  text: (length: string) => string;
  testId?: string;
  className?: string;
}) {
  const { i18n } = useTranslation();
  const video = featureVideo(id, i18n?.language);
  const [playing, setPlaying] = useState(false);
  return (
    <>
      <a
        href={video.url}
        onClick={(e) => {
          e.preventDefault();
          setPlaying(true);
        }}
        className={`inline-flex min-h-11 items-center gap-2 rounded-full px-2 text-[14px] font-medium text-ink-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action ${className}`}
        data-testid={testId}
      >
        <span aria-hidden="true" className="flex h-6 w-6 flex-shrink-0 items-center justify-center rounded-full shadow-[inset_0_0_0_1px_rgb(255_255_255/0.25)]">
          <svg width="10" height="10" viewBox="0 0 10 10">
            <path d="M2 1l7 4-7 4z" fill="currentColor" />
          </svg>
        </span>
        {text(video.length)}
      </a>
      {playing && <VideoPlayerSheet id={id} onClose={() => setPlaying(false)} />}
    </>
  );
}
