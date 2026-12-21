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
import { absoluteUrl, ogImage, youtubeUrl } from '@/lib/site';
import { SHARE_EXAMPLE, SHARE_PICTURE_SIZE, getScreenshots } from '@/lib/screenshots';

/**
 * The Treenit page (site review c30/c31): the home page's Treenit chapter as a page of its own, for
 * links from Google Play, social posts and clubs. Same pictures and approved texts as the chapter,
 * both Treenit videos, the training questions of the FAQ and the Google Play button.
 */

// The full Treenit video on YouTube (lib/site.ts `trainingFull`), its running time per language.
const FULL_VIDEO_LENGTH = { fi: '2:57', en: '3:00' } as const;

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
  const fullVideo = youtubeUrl('trainingFull', locale);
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
                poster={s.trainingDraw}
                title={t('home.hero.videoTitle')}
                youtubeUrl={youtubeUrl('training', locale)}
              />
            </div>
          </div>
        </div>
      </section>

      {/* ===== THE FULL VIDEO (16:9, on YouTube: a link, so the page loads nothing from YouTube) ===== */}
      {fullVideo && (
        <section className="section-divider bg-slate-800/40 py-10 md:py-16">
          <div className="container-custom">
            <a
              href={fullVideo}
              target="_blank"
              rel="noopener noreferrer"
              aria-label={`${t('home.hero.videoTitle')} (${FULL_VIDEO_LENGTH[locale]}): ${t('home.player.youtube')}`}
              className="group mx-auto block max-w-4xl overflow-hidden rounded-2xl border border-slate-700/60 bg-slate-950 hover:border-slate-500/70"
            >
              <div className="relative aspect-video" aria-hidden="true">
                <div className="absolute inset-0 flex items-center justify-center gap-[4%] px-[8%] pt-[6%]">
                  {[s.trainingSession, s.trainingRun, s.trainingActiveTime].map((shot, i) => (
                    <div key={shot} className={`w-[22%] ${i === 1 ? '' : 'translate-y-[6%] opacity-70'}`}>
                      <PhoneMockup screenshot={shot} alt="" size="lg" className="!w-full" sizes="(min-width: 896px) 200px, 22vw" />
                    </div>
                  ))}
                </div>
                <span className="absolute inset-0 bg-gradient-to-t from-slate-950/80 via-transparent to-transparent" />
                <span className="absolute left-1/2 top-1/2 flex h-14 w-14 md:h-20 md:w-20 -translate-x-1/2 -translate-y-1/2 items-center justify-center rounded-full bg-primary text-slate-950 shadow-xl transition-transform group-hover:scale-105 motion-reduce:transition-none">
                  <TbPlayerPlayFilled className="h-6 w-6 md:h-9 md:w-9 translate-x-[2px]" />
                </span>
              </div>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-t border-slate-800 px-4 py-3 md:px-6 md:py-4 text-left" aria-hidden="true">
                <span className="text-base md:text-2xl font-bold text-white">{t('home.hero.videoTitle')}</span>
                <span className="text-sm md:text-base text-slate-300">{FULL_VIDEO_LENGTH[locale]}</span>
                <span className="ml-auto inline-flex items-center gap-1.5 text-sm text-slate-200 underline underline-offset-4 group-hover:text-primary">
                  <FaYoutube className="h-4 w-4 text-red-500" />
                  {t('home.player.youtube')}
                </span>
              </div>
            </a>
          </div>
        </section>
      )}

      {/* ===== WHAT IT DOES: the chapter's cards, every text open ===== */}
      <section className="section-divider bg-slate-900 py-12 md:py-20">
        <div className="container-custom">
          <ul className="mx-auto grid max-w-6xl gap-4 md:grid-cols-2 lg:grid-cols-3 md:gap-6">
            {highlights.map((h) => (
              <li key={h.key} id={h.key} className="scroll-mt-20">
                <article className="flex h-full flex-col items-center rounded-xl border border-slate-700/50 bg-gradient-to-b from-slate-800/80 to-slate-900 p-5 text-center">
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
