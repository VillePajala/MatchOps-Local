'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';
import { featureVideo, type FeatureVideoId } from '@/config/featureVideos';

/**
 * The quiet "Katso video (1:45)" link (r25 intro sheet style, r28 O2): a small
 * ringed play mark and one line of text, no button weight. The video opens
 * outside the app (a new tab / the YouTube app), in the app's language.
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
  return (
    <a
      href={video.url}
      target="_blank"
      rel="noopener noreferrer"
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
  );
}
