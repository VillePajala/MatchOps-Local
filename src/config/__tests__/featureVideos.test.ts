/**
 * r28 O2: the how-to videos, one place for every link, by the app's language.
 * @critical a wrong id sends a coach to the wrong video (or another channel's).
 */
import { FEATURE_VIDEOS, featureVideo, featureVideoEmbedUrl, featureVideoYouTubeId } from '../featureVideos';

describe('featureVideos', () => {
  it('holds the approved uploads and their lengths (portrait cuts, uploaded 2026-12-21)', () => {
    expect(FEATURE_VIDEOS.treenit.fi).toEqual({ url: 'https://www.youtube.com/watch?v=InOWiYa52iw', length: '2:57' });
    expect(FEATURE_VIDEOS.treenit.en).toEqual({ url: 'https://www.youtube.com/watch?v=41OXRZMVqdw', length: '3:00' });
    expect(FEATURE_VIDEOS.ottelupaiva.fi).toEqual({ url: 'https://www.youtube.com/watch?v=2goA18LvMos', length: '1:59' });
    expect(FEATURE_VIDEOS.ottelupaiva.en).toEqual({ url: 'https://www.youtube.com/watch?v=AnbLR-mnMbY', length: '2:00' });
    expect(FEATURE_VIDEOS.drawDrill.fi).toEqual({ url: 'https://www.youtube.com/watch?v=xD9BKzCA-As', length: '2:54' });
    expect(FEATURE_VIDEOS.drawDrill.en).toEqual({ url: 'https://www.youtube.com/watch?v=HD-IyPGdwbw', length: '2:55' });
  });

  it('picks the English video for any English locale and the Finnish one otherwise', () => {
    expect(featureVideo('drawDrill', 'en')).toBe(FEATURE_VIDEOS.drawDrill.en);
    expect(featureVideo('drawDrill', 'en-GB')).toBe(FEATURE_VIDEOS.drawDrill.en);
    expect(featureVideo('treenit', 'fi')).toBe(FEATURE_VIDEOS.treenit.fi);
    // Unknown / not loaded yet: the app's default language.
    expect(featureVideo('treenit', undefined)).toBe(FEATURE_VIDEOS.treenit.fi);
  });

  /** r33 T10: the in-app player embeds YouTube's privacy-enhanced host only (the CSP frames nothing else). */
  it('builds the youtube-nocookie embed for every video', () => {
    expect(featureVideoYouTubeId(FEATURE_VIDEOS.treenit.fi)).toBe('InOWiYa52iw');
    expect(featureVideoEmbedUrl(FEATURE_VIDEOS.drawDrill.en)).toBe(
      'https://www.youtube-nocookie.com/embed/HD-IyPGdwbw?autoplay=1&playsinline=1&rel=0',
    );
    for (const byLang of Object.values(FEATURE_VIDEOS)) {
      for (const v of Object.values(byLang)) expect(featureVideoEmbedUrl(v)).toMatch(/^https:\/\/www\.youtube-nocookie\.com\/embed\/[\w-]{11}\?/);
    }
  });
});
