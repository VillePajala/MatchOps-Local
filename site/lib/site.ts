// Site-wide constants: canonical origin, Play Store links, YouTube videos.
// One place, so every page and the sitemap agree.

export const SITE_URL = 'https://www.match-ops.com';

export const CONTACT_EMAIL = 'hello@match-ops.com';

const PLAY_APP_ID = 'com.matchops.local';

/**
 * Google Play link for one placement on the site (hero, final_cta, footer...).
 * utm_source/utm_medium are readable in our own links; Play Console only
 * attributes installs through the `referrer` parameter, so it carries the
 * same values URL-encoded. `hl` opens the listing in the page's language.
 */
export function playStoreUrl(placement: string, locale: string | undefined): string {
  const hl = locale === 'en' ? 'en' : 'fi';
  const utm = `utm_source=site&utm_medium=${placement}`;
  return (
    `https://play.google.com/store/apps/details?id=${PLAY_APP_ID}` +
    `&hl=${hl}&${utm}&referrer=${encodeURIComponent(utm)}`
  );
}

/** Official Google Play badge in the page's language (646x250 PNG). */
export function playBadge(locale: string | undefined): string {
  return locale === 'en' ? '/badges/google-play-badge-en.png' : '/badges/google-play-badge-fi.png';
}

export const YOUTUBE_CHANNEL_URL = 'https://www.youtube.com/@MatchOps-soccer';

// The videos on YouTube. Shorts are vertical (9:16); `trainingFull` is a normal video.
// `null` = a placeholder: the video is not on YouTube yet, so the site shows no link to it.
type VideoIds = { fi: string | null; en: string | null };
export const YOUTUBE_VIDEOS: Record<'hero' | 'matchDay' | 'training' | 'trainingFull' | 'trainingPortrait' | 'drawing', VideoIds> = {
  /**
   * "Ottelupäivä" / "Match day" (uploaded 2026-12-21), the PORTRAIT cut (FI 1:59, EN 2:00): it is a
   * Short, so youtubeUrl links it as /shorts/. Linked under the Ottelupäivä chapter video.
   * (Wide: cePH6Id851U / MW-8NXjdHmI; 30 s clip: C-1AbK6hrn0 / w1D65RJrvNg.)
   */
  hero: { fi: '2goA18LvMos', en: 'AnbLR-mnMbY' },
  /** The same Ottelupäivä portrait cut (no page renders this key at present). */
  matchDay: { fi: '2goA18LvMos', en: 'AnbLR-mnMbY' },
  /** "Treenit" short clip (vertical, 0:37), recorded on the r38 app (rastit, active time). Uploaded 2026-12-21. */
  training: { fi: 'vcon8Z6SY8U', en: '0EMsU9micDg' },
  /**
   * "MatchOps Treenit" full video, WIDE 16:9 (FI 2:57, EN 3:00): planning, rastit, sharing, the run and
   * active time. Uploaded 2026-12-21; opens as a watch page. Linked under the Treenit chapter video.
   * (Portrait cut, used in the app: InOWiYa52iw / 41OXRZMVqdw.)
   */
  trainingFull: { fi: 'uStu_bc8qZo', en: 'NNEYztJKfSE' },
  /** The same full Treenit video, PORTRAIT cut (FI 2:57, EN 3:00): the /treenit video card links it. */
  trainingPortrait: { fi: 'InOWiYa52iw', en: '41OXRZMVqdw' },
  /**
   * "Piirrä harjoite" / "Draw a drill" v4, PORTRAIT main (FI 2:54, EN 2:55): the drill editor. Uploaded
   * 2026-12-22; the /treenit drawing card links it. (Wide cut: mL3NNF-BHEo / zNi_Fz4wIhI;
   * Short: pUA426IEhYI / IKHlYKbym4A.)
   */
  drawing: { fi: 'xD9BKzCA-As', en: 'HD-IyPGdwbw' },
};

export type YouTubeVideo = keyof typeof YOUTUBE_VIDEOS;

export function youtubeId(video: YouTubeVideo, locale: string | undefined): string | null {
  return YOUTUBE_VIDEOS[video][locale === 'en' ? 'en' : 'fi'];
}

/** The video's YouTube link, or null while it is a placeholder. Shorts open in the Shorts player. */
export function youtubeUrl(video: YouTubeVideo, locale: string | undefined): string | null {
  const id = youtubeId(video, locale);
  if (!id) return null;
  return video === 'trainingFull' ? `https://www.youtube.com/watch?v=${id}` : `https://www.youtube.com/shorts/${id}`;
}

/** The video's normal YouTube watch page (any format), or null while it is a placeholder. */
export function youtubeWatchUrl(video: YouTubeVideo, locale: string | undefined): string | null {
  const id = youtubeId(video, locale);
  return id ? `https://www.youtube.com/watch?v=${id}` : null;
}

/** Absolute URL of a page path ('/' or '/guide/faq') in a locale (fi is the default, unprefixed). */
export function absoluteUrl(path: string, locale: string | undefined): string {
  const clean = path.split(/[?#]/)[0] || '/';
  const prefix = locale === 'en' ? '/en' : '';
  if (clean === '/') return `${SITE_URL}${prefix || '/'}`;
  return `${SITE_URL}${prefix}${clean}`;
}

export function ogImage(locale: string | undefined): string {
  // ?v= changes when the image changes, so link previews fetch the new one.
  return `${SITE_URL}/og/og-${locale === 'en' ? 'en' : 'fi'}.png?v=2`;
}
