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
export const YOUTUBE_VIDEOS: Record<'hero' | 'matchDay' | 'training' | 'trainingFull' | 'drawing', VideoIds> = {
  /** "MatchOps: suunnitelmasta otteluraporttiin" / "MatchOps: from game plan to match report" */
  hero: { fi: 'LdlFPWpYdTQ', en: 'mPytHzX4Sqg' },
  /** "Ottelupäivä MatchOpsilla..." / "Match day with MatchOps..." */
  matchDay: { fi: 'iIC5COidnwI', en: '6Itxy4bZ-y0' },
  /**
   * "Treenit" short (vertical, ~0:33), re-recorded on the r38 app (rastit, active time).
   * PLACEHOLDER: the owner uploads it; put the new ids here. (The 15 Dec ids were K02E4n9qhdU / lx3NWjKW8g4.)
   */
  training: { fi: null, en: null },
  /**
   * "MatchOps Treenit" full video (~2:41): planning, rastit, sharing, the run and active time.
   * PLACEHOLDER: the owner uploads it; put the new ids here. Linked under the Treenit chapter video.
   */
  trainingFull: { fi: null, en: null },
  /** "Piirrä harjoite" / "Draw a drill" (vertical): the drill editor. Linked under the drawing spotlight. */
  drawing: { fi: '5P5DokPMBV8', en: 'gTiKtH0BNyU' },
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
