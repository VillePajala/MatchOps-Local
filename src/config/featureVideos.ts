/**
 * The how-to videos on the MatchOps YouTube channel, one per feature and app
 * language. The single place for their links: the Treenit intro sheet, the
 * Treenit tab, the Pelit tab, the drill form, the drawing editor's "…" menu and
 * the guide ("Näin se toimii") all read them from here (r28 O2, owner 2026-12-17).
 *
 * The app plays them in a phone sheet, so `treenit` and `ottelupaiva` are the
 * PORTRAIT (9:16) uploads; the wide and short cuts are for the site and the channel.
 *
 * `length` is the video's running time as YouTube shows it (checked 2026-12-21).
 * A new upload means a new id here AND a new length.
 *
 * The videos play inside the app (r33 T10, VideoPlayerSheet) in YouTube's
 * privacy-enhanced player (youtube-nocookie.com, the only host the CSP lets the
 * app frame); `url` stays the watch page.
 *
 * @module featureVideos
 * @category Config
 */

export type FeatureVideoId = 'treenit' | 'ottelupaiva' | 'drawDrill';

export interface FeatureVideo {
  url: string;
  length: string;
}

export const FEATURE_VIDEOS: Record<FeatureVideoId, Record<'fi' | 'en', FeatureVideo>> = {
  /** Treenit: plan and run practices (r38 remake, uploaded 2026-12-21). */
  treenit: {
    fi: { url: 'https://www.youtube.com/watch?v=InOWiYa52iw', length: '2:57' },
    en: { url: 'https://www.youtube.com/watch?v=41OXRZMVqdw', length: '3:00' },
  },
  /** Ottelupäivä: plan the match, run it and finish it (uploaded 2026-12-21). */
  ottelupaiva: {
    fi: { url: 'https://www.youtube.com/watch?v=2goA18LvMos', length: '1:59' },
    en: { url: 'https://www.youtube.com/watch?v=AnbLR-mnMbY', length: '2:00' },
  },
  /**
   * Piirrä harjoite: the drill drawing editor (v4 remake, portrait mains, uploaded and
   * checked 2026-12-22). Wide cuts: FI mL3NNF-BHEo / EN zNi_Fz4wIhI; Shorts: FI pUA426IEhYI / EN IKHlYKbym4A.
   */
  drawDrill: {
    fi: { url: 'https://www.youtube.com/watch?v=xD9BKzCA-As', length: '2:54' },
    en: { url: 'https://www.youtube.com/watch?v=HD-IyPGdwbw', length: '2:55' },
  },
};

/** The video in the app's language: English for any `en*`, Finnish otherwise (the app's default). */
export function featureVideo(id: FeatureVideoId, language: string | undefined): FeatureVideo {
  return FEATURE_VIDEOS[id][language?.startsWith('en') ? 'en' : 'fi'];
}

/** The video's YouTube id, read from its watch URL (`?v=`); null when the URL has none. */
export function featureVideoYouTubeId(video: FeatureVideo): string | null {
  try {
    const id = new URL(video.url).searchParams.get('v');
    return id && /^[\w-]{6,20}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

/**
 * The privacy-enhanced embed that plays the video in the app: starts at once (the coach pressed
 * play), inline on a phone, no other channels' videos at the end. Null when the id is unreadable.
 */
export function featureVideoEmbedUrl(video: FeatureVideo): string | null {
  const id = featureVideoYouTubeId(video);
  return id ? `https://www.youtube-nocookie.com/embed/${id}?autoplay=1&playsinline=1&rel=0` : null;
}
