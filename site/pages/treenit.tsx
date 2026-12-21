import Layout from '@/components/Layout';
import { PhoneMockup, GlowBg, MusicVideo, PlayBadge } from '@/components/marketing';
import Image from 'next/image';
import Link from 'next/link';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { serverSideTranslations } from 'next-i18next/serverSideTranslations';
import type { GetStaticProps } from 'next';
import type { ReactNode } from 'react';
import { FaCheck, FaChevronDown, FaYoutube } from 'react-icons/fa';
import { TbFileTypePdf, TbPlayerPlayFilled } from 'react-icons/tb';
import { absoluteUrl, ogImage, youtubeUrl, youtubeWatchUrl } from '@/lib/site';
import { SHARE_EXAMPLE, SHARE_PICTURE_SIZE, getScreenshots } from '@/lib/screenshots';

/**
 * The Treenit page (site review c30/c31): the home page's Treenit chapter as a page of its own, for
 * links from Google Play, social posts and clubs. Same pictures and approved texts as the chapter,
 * both Treenit videos, the training questions of the FAQ and the Google Play button.
 */

// The full Treenit video on YouTube (lib/site.ts `trainingPortrait`), its running time per language.
const FULL_VIDEO_LENGTH = { fi: '2:57', en: '3:00' } as const;
// The drawing video on YouTube (lib/site.ts `drawing`), its running time per language.
const DRAWING_VIDEO_LENGTH = { fi: '1:51', en: '1:50' } as const;

// The home FAQ's questions that are about training (by position in home.faq.items):
// planning practices, the price, and working without a connection on the pitch.
const TRAINING_FAQ = [1, 0, 5];

type FaqItem = { q: string; a: string };
type Highlight = { key: string; title: string; text: string; shot?: string; alt?: string; picture?: ReactNode; after?: ReactNode };

export default function TreenitPage() {
  const { t } = useTranslation('common');
  const router = useRouter();
  const locale = router.locale === 'en' ? 'en' : 'fi';
  const s = getScreenshots(locale);
  const share = SHARE_EXAMPLE[locale];
  const playAlt = t('info.cta.googlePlayAlt');
  // Portrait cuts, so the cards look like the site's other videos (owner 2026-12-21).
  const fullVideo = youtubeWatchUrl('trainingPortrait', locale);
  const drawingVideo = youtubeWatchUrl('drawing', locale);
  const videoCards = [
    fullVideo && {
      key: 'full',
      href: fullVideo,
      title: t('home.hero.videoTitle'),
      length: FULL_VIDEO_LENGTH[locale],
      thumb: `/thumbs/treenit-full-${locale}.jpg`,
      alt: t('home.player.thumbAlt'),
    },
    drawingVideo && {
      key: 'drawing',
      href: drawingVideo,
      title: t('home.training.spotlights.draw.title'),
      length: DRAWING_VIDEO_LENGTH[locale],
      thumb: `/thumbs/drawing-${locale}.jpg`,
      alt: t('home.player.thumbAltDrawing'),
    },
  ].filter((v): v is Exclude<typeof v, null | false | ''> => Boolean(v));
  const faqAll = t('home.faq.items', { returnObjects: true }) as FaqItem[];
  const faqItems = TRAINING_FAQ.map((i) => faqAll[i]).filter(Boolean);
  const sp = (key: string) => ({ title: t(`home.training.spotlights.${key}.title`), text: t(`home.training.spotlights.${key}.desc`) });

  const highlights: Highlight[] = [
    { key: 'library', shot: s.trainingLibrary, alt: t('home.alt.trainingLibrary'), ...sp('library') },
    { key: 'build', shot: s.trainingSession, alt: t('home.alt.trainingSession'), ...sp('build') },
    {
      key: 'draw',
      shot: s.trainingDraw,
      alt: t('home.alt.trainingDraw'),
      ...sp('draw'),
      after: youtubeUrl('drawing', locale) ? (
        <a
          href={youtubeUrl('drawing', locale) ?? undefined}
          target="_blank"
          rel="noopener noreferrer"
          className="mt-3 inline-flex min-h-[44px] items-center gap-2 text-sm text-primary hover:text-primary-light underline underline-offset-4"
        >
          <FaYoutube className="h-4 w-4 text-red-500" aria-hidden="true" />
          {t('home.training.spotlights.draw.video')}
        </a>
      ) : null,
    },
    { key: 'run', shot: s.trainingRun, alt: t('home.alt.trainingRun'), ...sp('run') },
    { key: 'stations', shot: s.trainingStations, alt: t('home.alt.trainingStations'), ...sp('stations') },
    { key: 'activeTime', shot: s.trainingActiveTime, alt: t('home.alt.trainingActiveTime'), ...sp('activeTime') },
    {
      key: 'share',
      title: t('home.training.cards.share.title'),
      text: t('home.training.cards.share.desc'),
      picture: (
        <Image
          src={share.picture}
          alt={t('home.share.alt')}
          width={SHARE_PICTURE_SIZE.width}
          height={SHARE_PICTURE_SIZE.height}
          sizes="(min-width: 768px) 220px, 200px"
          className="h-auto w-full"
        />
      ),
      after: (
        <a
          href={share.pdf}
          target="_blank"
          rel="noopener"
          className="group mt-3 inline-flex min-h-[44px] flex-wrap items-center gap-x-1.5 text-sm font-semibold text-white"
        >
          <span className="inline-flex items-center gap-1.5 whitespace-nowrap underline underline-offset-4 group-hover:text-primary">
            <TbFileTypePdf className="h-5 w-5 text-emerald-300" aria-hidden="true" />
            {t('home.share.pdfLink')}
          </span>
          <span className="whitespace-nowrap font-normal text-slate-400">({t('home.share.pdfMeta', { pages: share.pages })})</span>
        </a>
      ),
    },
    { key: 'calendar', shot: s.trainingCalendar, alt: t('home.alt.trainingCalendar'), title: t('home.training.cards.calendar.title'), text: t('home.training.cards.calendar.desc') },
    { key: 'attendance', shot: s.trainingAttendance, alt: t('home.alt.trainingAttendance'), title: t('home.training.cards.attendance.title'), text: t('home.training.cards.attendance.desc') },
  ];

  const trust = ['free', 'noAds', 'drills'] as const;

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'WebPage',
      name: t('seo.training.title'),
      description: t('seo.training.description'),
      url: absoluteUrl('/treenit', locale),
      image: ogImage(locale),
      inLanguage: locale,
    },
    {
      '@context': 'https://schema.org',
      '@type': 'FAQPage',
      inLanguage: locale,
      mainEntity: faqItems.map((item) => ({
        '@type': 'Question',
        name: item.q,
        acceptedAnswer: { '@type': 'Answer', text: item.a },
      })),
    },
  ];

  return (
    <Layout title={t('seo.training.title')} description={t('seo.training.description')} jsonLd={jsonLd}>
      {/* ===== HERO: the promise and the short video ===== */}
      <section className="relative overflow-hidden bg-slate-900 pt-8 pb-12 md:pt-16 md:pb-20">
        <div className="hidden md:block">
          <GlowBg color="primary" position="top-right" size="md" blur={150} />
        </div>
        <div className="container-custom relative z-10">
          <div className="mx-auto grid max-w-5xl items-center gap-10 md:grid-cols-[minmax(0,1fr)_auto] md:gap-14">
            <div className="text-center md:text-left">
              <p className="mb-3 text-xs md:text-sm font-semibold uppercase tracking-[0.24em] text-emerald-300">
                {t('home.chapters.training.name')}
              </p>
              <h1 className="mb-4 text-[clamp(2rem,9vw,2.5rem)] md:text-5xl font-bold leading-[1.05] text-white text-balance">
                {t('home.training.title')}
              </h1>
              <p className="mx-auto mb-6 max-w-xl text-base sm:text-lg md:mx-0 md:text-xl text-slate-300 text-pretty">
                {t('home.chapters.training.promise')}
              </p>
              <PlayBadge placement="treenit_hero" locale={locale} alt={playAlt} className="mx-auto md:mx-0 w-48 md:w-56 h-auto" priority />
              <ul className="mt-5 flex flex-wrap justify-center md:justify-start gap-x-4 gap-y-2 text-sm text-slate-200">
                {trust.map((key) => (
                  <li key={key} className="flex items-center gap-1.5">
                    <FaCheck className="h-3 w-3 text-emerald-300" aria-hidden="true" />
                    {t(`home.hero.trust.${key}`)}
                  </li>
                ))}
              </ul>
            </div>
            <div className="mx-auto w-[240px] max-w-[72vw]">
              <MusicVideo
                src={`/videos/treenit-${locale}.mp4`}
                music={`/videos/treenit-${locale}-music.mp3`}
                poster={`/thumbs/treenit-short-${locale}.jpg`}
                title={t('home.hero.videoTitle')}
                youtubeUrl={youtubeUrl('training', locale)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* ===== THE VIDEOS ON YOUTUBE: vertical 9:16 cards like the site's own videos, links (nothing loads from YouTube) ===== */}
      {videoCards.length > 0 && (
        <section className="section-divider bg-slate-800/40 py-10 md:py-16">
          <div className="container-custom">
            <ul className="mx-auto grid max-w-[640px] grid-cols-2 gap-3 md:gap-8">
              {videoCards.map((v) => (
                <li key={v.key}>
                  <a
                    href={v.href}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`${v.title} (${v.length}): ${t('home.player.youtube')}`}
                    className="group relative block aspect-[9/16] w-full overflow-hidden rounded-card border border-slate-700/60 bg-black shadow-2xl shadow-black/50 hover:border-slate-500/70"
                  >
                    {/* The video's own YouTube thumbnail (owner 2026-12-21: the site's videos show the YouTube thumbnails). */}
                    <Image src={v.thumb} alt={v.alt} fill sizes="(min-width: 768px) 304px, 50vw" className="object-cover" />
                    {/* The same start overlay as MusicVideo's poster. */}
                    <span className="absolute inset-0 bg-gradient-to-t from-slate-950/90 via-slate-950/20 to-slate-950/10" aria-hidden="true" />
                    <span className="absolute inset-0 flex flex-col items-center justify-center gap-2 md:gap-3" aria-hidden="true">
                      <span className="flex h-12 w-12 md:h-16 md:w-16 items-center justify-center rounded-full bg-primary text-slate-900 shadow-lg transition-transform group-hover:scale-110 motion-reduce:transition-none">
                        <TbPlayerPlayFilled className="h-5 w-5 md:h-7 md:w-7 translate-x-[2px]" />
                      </span>
                      <span className="hidden md:inline-flex items-center gap-1.5 rounded-full bg-slate-950/70 px-2.5 py-1 text-sm font-semibold text-white">
                        <FaYoutube className="h-3.5 w-3.5 md:h-4 md:w-4 text-red-500" />
                        {t('home.player.youtube')}
                      </span>
                    </span>
                    <span className="absolute inset-x-0 bottom-0 p-3 md:p-4 text-left text-xs md:text-sm font-semibold text-white" aria-hidden="true">
                      <FaYoutube className="mr-1 inline h-3.5 w-3.5 align-[-2px] text-red-500 md:hidden" />
                      {v.title} <span className="font-normal text-slate-300">{v.length}</span>
                    </span>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </section>
      )}

      {/* ===== WHAT IT DOES: the chapter's cards, every text open ===== */}
      <section className="section-divider bg-slate-900 py-12 md:py-20">
        <div className="container-custom">
          <ul className="mx-auto grid max-w-6xl gap-4 md:grid-cols-2 lg:grid-cols-3 md:gap-6">
            {highlights.map((h) => (
              <li key={h.key} id={h.key} className="scroll-mt-20">
                <article className="flex h-full flex-col items-center rounded-card border border-slate-700/50 bg-gradient-to-b from-slate-800/80 to-slate-900 p-5 text-center">
                  <div className={h.picture ? 'w-full max-w-[220px]' : 'w-[150px] md:w-[170px]'}>
                    {h.picture ?? (
                      <PhoneMockup screenshot={h.shot ?? ''} alt={h.alt ?? ''} size="lg" className="!w-full" sizes="170px" />
                    )}
                  </div>
                  <h2 className="mt-4 text-lg md:text-xl font-bold text-white text-balance">{h.title}</h2>
                  <p className="mt-2 text-sm leading-relaxed text-slate-300 text-pretty">{h.text}</p>
                  {h.after}
                </article>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* ===== FAQ: the training questions ===== */}
      <section className="section section-divider bg-slate-800/40">
        <div className="container-custom">
          <div className="mx-auto max-w-3xl">
            <h2 className="mb-8 text-center text-3xl md:text-4xl font-bold text-white">{t('home.faq.title')}</h2>
            <div className="divide-y divide-slate-700/60 rounded-lg border border-slate-700/60 bg-slate-800/40">
              {faqItems.map((item) => (
                <details key={item.q} className="group px-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 font-semibold text-white [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <FaChevronDown
                      className="h-3 w-3 flex-shrink-0 text-primary transition-transform group-open:rotate-180 motion-reduce:transition-none"
                      aria-hidden="true"
                    />
                  </summary>
                  <p className="pb-4 text-slate-300">{item.a}</p>
                </details>
              ))}
            </div>
            <p className="mt-6 text-center">
              <Link href="/guide/faq" className="text-primary underline underline-offset-4 hover:text-primary-light">
                {t('home.faq.more')}
              </Link>
            </p>
          </div>
        </div>
      </section>

      {/* ===== CTA ===== */}
      <section className="section section-divider relative overflow-hidden bg-slate-900">
        <div className="hidden md:block">
          <GlowBg color="primary" position="center" size="sm" blur={160} />
        </div>
        <div className="container-custom relative z-10">
          <div className="mx-auto max-w-2xl text-center">
            <h2 className="mb-3 text-3xl md:text-4xl font-bold text-white">{t('home.cta.title')}</h2>
            <p className="mb-6 text-slate-300">{t('home.cta.subtitle')}</p>
            <PlayBadge placement="treenit_cta" locale={locale} alt={playAlt} className="mx-auto w-56 md:w-64 h-auto" />
          </div>
        </div>
      </section>
    </Layout>
  );
}

export const getStaticProps: GetStaticProps = async ({ locale }) => {
  return {
    props: {
      ...(await serverSideTranslations(locale || 'fi', ['common'])),
    },
  };
};
