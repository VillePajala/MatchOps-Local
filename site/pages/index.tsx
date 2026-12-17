import Layout from '@/components/Layout';
import { PhoneMockup, GlowBg, MusicVideo } from '@/components/marketing';
import Image from 'next/image';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { serverSideTranslations } from 'next-i18next/serverSideTranslations';
import type { GetStaticProps } from 'next';
import { FaArrowUp, FaCheck, FaChevronDown, FaYoutube } from 'react-icons/fa';
import {
  SITE_URL,
  YOUTUBE_CHANNEL_URL,
  absoluteUrl,
  ogImage,
  playBadge,
  playStoreUrl,
  youtubeId,
  type YouTubeVideo,
} from '@/lib/site';

// Language-aware screenshot paths (matches marketing-assets.tsx).
// All captured 2026-11 from the redesigned app with the fictional demo club
// (MatchOps_v3_<name>_<fi|en>.jpg, 1080x2340).
const getScreenshots = (locale: string | undefined) => {
  const lang = locale === 'en' ? 'en' : 'fi';
  const shot = (name: string) => `/screenshots/MatchOps_v3_${name}_${lang}.jpg`;
  return {
    timer: shot('timer'), // big match clock, Maali meille / Vastustaja +1, next sub
    planner: shot('planner'), // Ottelusuunnittelu: minutes per player, colour-coded
    poytakirja: shot('poytakirja'), // Pöytäkirja text with the Kopioi button
    matchview: shot('matchview'), // match view with players in position
    quickgoal: shot('quickgoal'), // Kuka teki? sheet after Maali meille, Seuraavaksi: kuka syötti?
    finish: shot('finish'), // Viimeistele ottelu
    attendance: `/screenshots/MatchOps_v3b_attendance_${lang}.jpg`, // Ketkä ovat paikalla?
    // Reshot 2026-12 on the Treenit beta (five Home tabs), new names so the old files stay.
    nextMatch: `/screenshots/MatchOps_v3b_nextmatch_${lang}.jpg`,
    tacticalBoard: shot('tacticalboard'),
    matchReport: shot('matchreport'),
    positionBalance: shot('positionbalance'),
    officialRules: shot('rules'),
    futsal: shot('futsal'),
    playerStats: shot('playerstats'),
    // Treenit (2026-12, the Treenit beta, demo club)
    trainingLibrary: shot('trainingLibrary'), // Harjoitteet > Valmiit
    trainingSession: shot('trainingSession'), // the practice's timeline, 45 / 45 min
    trainingDraw: shot('trainingDraw'), // drawing a drill on a quarter, a pass in metres
    trainingRun: shot('trainingRun'), // the practice running: drill 1/3, time left, next
    trainingShare: shot('trainingShare'), // Jaa harjoitustapahtuma: PDF / images
    trainingCalendar: shot('trainingCalendar'), // the month calendar with slots and the match
    trainingAttendance: shot('trainingAttendance'), // Läsnäolo
  };
};

// The collapsed "all features" cards: one screenshot per item (same naming as above).
const allFeatureShot = (locale: string | undefined, item: string) =>
  `/screenshots/MatchOps_v3_${ALL_FEATURE_SHOTS[item]}_${locale === 'en' ? 'en' : 'fi'}.jpg`;
const ALL_FEATURE_SHOTS: Record<string, string> = {
  ownDrills: 'trainingOwnDrills', // Harjoitteet > Omat: the coach's own drills
  nextNote: 'trainingNextNote', // the practice summary: Mitä seuraavaksi? with a note
  futsalTraining: 'trainingFutsal', // starter drills filtered to futsal, on the futsal court
  goalTimeline: 'goallog', // Ottelutapahtumat on Viimeistele ottelu
  overtime: 'overtime', // full time level: the Jatkoaika panel with Rangaistuspotkut
  formations: 'formations', // Pelimuodostelmat
  positions: 'positions', // Toteutuneet pelipaikat on Viimeistele ottelu
  excelExport: 'excelexport', // Sarjatilastot with Vie Excel
  archive: 'archive', // Tallennetut pelit: search, sort, filter
  roster: 'roster', // Pelaajan tiedot: name, nickname, shirt number
  teams: 'teams',
  personnel: 'personnel',
  seasons: 'seasons', // Sarjat
  tournaments: 'tournaments', // Turnaukset with levels
  friendlies: 'friendlies', // Harjoitusottelu switch in the new-game form
  cloudSync: 'cloudsync', // Asetukset > Tili: cloud sync on, last synced
};

type FaqItem = { q: string; a: string };

function PlayBadge({
  placement,
  locale,
  alt,
  className,
  priority = false,
}: {
  placement: string;
  locale: string;
  alt: string;
  className: string;
  priority?: boolean;
}) {
  return (
    <a
      href={playStoreUrl(placement, locale)}
      target="_blank"
      rel="noopener noreferrer"
      className="inline-block hover:scale-105 transition-transform drop-shadow-lg"
    >
      <Image src={playBadge(locale)} alt={alt} width={646} height={250} className={className} priority={priority} />
    </a>
  );
}

export default function HomePage() {
  const { t } = useTranslation('common');
  const router = useRouter();
  const locale = router.locale === 'en' ? 'en' : 'fi';
  const s = getScreenshots(locale);
  const [showBackToTop, setShowBackToTop] = useState(false);
  // The all-features cards render only once opened, so their screenshots never load with the page.
  const [allFeaturesOpen, setAllFeaturesOpen] = useState(false);

  useEffect(() => {
    const onScroll = () => setShowBackToTop(window.scrollY > 800);
    window.addEventListener('scroll', onScroll, { passive: true });
    return () => window.removeEventListener('scroll', onScroll);
  }, []);

  const faqItems = t('home.faq.items', { returnObjects: true }) as FaqItem[];
  const playAlt = t('info.cta.googlePlayAlt');

  const jsonLd = [
    {
      '@context': 'https://schema.org',
      '@type': 'SoftwareApplication',
      name: 'MatchOps',
      description: t('seo.home.description'),
      url: absoluteUrl('/', locale),
      image: ogImage(locale),
      applicationCategory: 'SportsApplication',
      operatingSystem: 'Android',
      inLanguage: ['fi', 'en'],
      downloadUrl: 'https://play.google.com/store/apps/details?id=com.matchops.local',
      installUrl: 'https://play.google.com/store/apps/details?id=com.matchops.local',
      featureList: t('seo.home.featureList'),
      offers: { '@type': 'Offer', price: '0', priceCurrency: 'EUR' },
      author: { '@type': 'Person', name: 'Ville Pajala' },
      publisher: { '@type': 'Organization', name: 'MatchOps', url: SITE_URL },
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

  const trust = ['free', 'noAds', 'eu', 'taso', 'drills'] as const;

  const steps = [
    { key: 'plan', screenshot: s.planner, alt: 'planner' },
    { key: 'rotate', screenshot: s.timer, alt: 'timer' },
    { key: 'record', screenshot: s.poytakirja, alt: 'poytakirja' },
  ] as const;

  // Match-day order: plan, goals during the game, the line-up on the pitch, the
  // match sheet afterwards, then the attendance re-plan.
  const spotlights = [
    { key: 'planner', screenshot: s.planner, alt: 'planner' },
    { key: 'goals', screenshot: s.quickgoal, alt: 'quickgoal' },
    { key: 'lineup', screenshot: s.matchview, alt: 'matchview' },
    { key: 'taso', screenshot: s.finish, alt: 'finish' },
    { key: 'attendance', screenshot: s.attendance, alt: 'attendance' },
  ] as const;

  // Training-tab spotlights under the Treenit section. A spotlight without a
  // screenshot renders as a centred text block.
  const trainingSpotlights: ReadonlyArray<{
    key: string;
    screenshot?: string;
    alt?: string;
    /** A YouTube video about this spotlight, linked under its text. */
    video?: YouTubeVideo;
  }> = [
    { key: 'library', screenshot: s.trainingLibrary, alt: 'trainingLibrary' },
    { key: 'build', screenshot: s.trainingSession, alt: 'trainingSession' },
    { key: 'draw', screenshot: s.trainingDraw, alt: 'trainingDraw', video: 'drawing' },
    { key: 'run', screenshot: s.trainingRun, alt: 'trainingRun' },
  ];

  // The small cards under the training spotlights (text only when a card has no screenshot).
  const trainingCards: ReadonlyArray<{ key: string; screenshot?: string; alt?: string }> = [
    { key: 'share', screenshot: s.trainingShare, alt: 'trainingShare' },
    { key: 'calendar', screenshot: s.trainingCalendar, alt: 'trainingCalendar' },
    { key: 'attendance', screenshot: s.trainingAttendance, alt: 'trainingAttendance' },
  ];

  const features = [
    { key: 'tacticalBoard', screenshot: s.tacticalBoard },
    { key: 'matchReport', screenshot: s.matchReport },
    { key: 'positionBalance', screenshot: s.positionBalance },
    { key: 'nextMatch', screenshot: s.nextMatch },
    { key: 'officialRules', screenshot: s.officialRules },
    { key: 'futsal', screenshot: s.futsal },
    { key: 'stats', screenshot: s.playerStats, alt: 'playerStats' },
  ];

  const allFeatureGroups = [
    { group: 'training', items: ['ownDrills', 'nextNote', 'futsalTraining'] },
    { group: 'gameDay', items: ['goalTimeline', 'overtime', 'formations'] },
    { group: 'afterGame', items: ['positions', 'excelExport', 'archive'] },
    {
      group: 'teamSeason',
      items: ['roster', 'teams', 'personnel', 'seasons', 'tournaments', 'friendlies', 'cloudSync'],
    },
  ];

  // Hero: a drill on a pitch (trainingDraw) in a phone frame, alone on phones and as the centre of
  // the desktop fan. Fan phones: position of the centre (cx) and width as % of the fan box, tilt
  // in degrees, drop (dy) as % of the phone's own height, stacking order.
  const heroCentre = (sizes: string) => (
    <PhoneMockup
      screenshot={s.trainingDraw}
      alt={t('home.alt.trainingDraw')}
      size="3xl"
      className="!w-full"
      sizes={sizes}
      priority
    />
  );
  const heroFan = [
    { screenshot: s.planner, alt: 'planner', cx: 13, width: 18, deg: -13, dy: 13, z: 1 },
    { screenshot: s.matchview, alt: 'matchview', cx: 30, width: 24, deg: -6, dy: 3, z: 2 },
    { screenshot: s.trainingCalendar, alt: 'trainingCalendar', cx: 70, width: 24, deg: 6, dy: 3, z: 2 },
    { screenshot: s.timer, alt: 'timer', cx: 87, width: 18, deg: 13, dy: 13, z: 1 },
  ];

  const trustList = (
    <ul className="flex flex-wrap justify-center xl:justify-start gap-x-4 gap-y-2 text-sm text-slate-200">
      {trust.map((key) => (
        <li key={key} className="flex items-center gap-1.5">
          <FaCheck className="h-3 w-3 text-primary" aria-hidden="true" />
          {t(`home.hero.trust.${key}`)}
        </li>
      ))}
    </ul>
  );

  return (
    <Layout title={t('seo.home.title')} description={t('seo.home.description')} jsonLd={jsonLd}>
      {/* ===== HERO ===== */}
      <section className="relative overflow-hidden bg-slate-900 pt-8 pb-14 md:pt-16 md:pb-20">
        <div className="hidden md:block">
          <GlowBg color="primary" position="top-right" size="md" blur={150} />
          <GlowBg color="amber" position="bottom-left" size="sm" blur={130} />
        </div>
        <div className="container-custom relative z-10">
          <div className="grid items-center gap-6 md:gap-10 xl:grid-cols-[minmax(0,4.5fr)_minmax(0,6.5fr)] xl:gap-12 max-w-7xl mx-auto">
            <div className="relative z-20 min-w-0 text-center xl:text-left max-w-2xl mx-auto xl:max-w-none">
              <p className="text-xs md:text-sm font-semibold text-primary uppercase tracking-wider mb-3">
                {t('home.hero.eyebrow')}
              </p>
              <h1 className="text-[clamp(1.75rem,8.4vw,2.25rem)] md:text-5xl xl:text-[2.75rem] font-bold text-white leading-[1.05] mb-4 text-balance">
                {t('home.hero.title')}
              </h1>
              <p className="text-base sm:text-lg md:text-xl text-slate-300 mb-6 max-w-xl mx-auto xl:mx-0 text-pretty">
                {t('home.hero.subtitle')}
              </p>
              <div className="flex flex-col items-center xl:items-start gap-2 lg:mb-6">
                <PlayBadge
                  placement="hero"
                  locale={locale}
                  alt={playAlt}
                  className="w-48 md:w-56 h-auto"
                  priority
                />
              </div>
              {/* Large screens: the trust points under the badge. On phones they come after the
                  video, so the video's top shows on the first screen. */}
              <div className="hidden lg:block">{trustList}</div>
            </div>

            {/* The app: on small screens one phone under the text; on large ones a five-phone fan. */}
            <div className="relative flex flex-col items-center">
              <div className="lg:hidden w-[230px] max-w-[66vw]">{heroCentre('230px')}</div>
              <div className="hidden lg:block relative w-full max-w-[800px] aspect-[800/620]">
                {heroFan.map((p) => (
                  <div
                    key={p.alt}
                    className="absolute top-1/2"
                    style={{
                      left: `${p.cx - p.width / 2}%`,
                      width: `${p.width}%`,
                      zIndex: p.z,
                      transform: `translateY(calc(-50% + ${p.dy}%)) rotate(${p.deg}deg)`,
                    }}
                  >
                    <PhoneMockup
                      screenshot={p.screenshot}
                      alt={t(`home.alt.${p.alt}`)}
                      size="3xl"
                      className="!w-full"
                      // The fan box is at most 800 px wide; the phone is p.width % of it.
                      sizes={`${Math.round(p.width * 8)}px`}
                    />
                  </div>
                ))}
                <div className="absolute left-1/2 top-1/2 z-10 w-[31%] -translate-x-1/2 -translate-y-1/2">
                  {heroCentre('248px')}
                </div>
              </div>
              <div className="lg:hidden mt-6">{trustList}</div>
            </div>
          </div>
        </div>
      </section>

      {/* ===== HOW IT WORKS: practices, match day, after the final whistle ===== */}
      <section className="py-12 md:py-16 section-divider bg-slate-800/50" aria-labelledby="how-it-works">
        <div className="container-custom">
          <div className="max-w-5xl mx-auto">
            <h2 id="how-it-works" className="text-2xl md:text-3xl font-bold text-white mb-8 text-center">
              {t('home.howItWorks.title')}
            </h2>
            <ol className="grid grid-cols-1 md:grid-cols-3 gap-6 md:gap-8">
              {(['practices', 'matchDay', 'after'] as const).map((key, i) => (
                <li key={key} className="flex flex-col items-center gap-3 text-center">
                  <span
                    className="flex h-10 w-10 flex-shrink-0 items-center justify-center rounded-full bg-primary/15 border border-primary/40 font-bold text-primary text-lg"
                    aria-hidden="true"
                  >
                    {i + 1}
                  </span>
                  <div>
                    <h3 className="text-xl font-bold text-white mb-1">{t(`home.howItWorks.${key}.title`)}</h3>
                    <p className="text-slate-300 text-base leading-relaxed">{t(`home.howItWorks.${key}.desc`)}</p>
                  </div>
                </li>
              ))}
            </ol>
          </div>
        </div>
      </section>

      {/* ===== TRAINING ===== */}
      <section className="section section-divider bg-slate-900">
        <div className="container-custom">
          <div className="max-w-3xl mx-auto text-center">
            <div className="text-primary text-sm font-semibold uppercase tracking-wider mb-2">
              {t('home.training.eyebrow')}
            </div>
            <h2 className="text-3xl md:text-4xl font-bold text-white mb-4 text-balance">{t('home.training.title')}</h2>
            <p className="text-slate-300 text-lg text-pretty">{t('home.training.intro')}</p>
          </div>
          {/* The Treenit video, self-hosted, with its music as a separate track. */}
          <div className="mx-auto mt-10 md:mt-12 flex w-[260px] max-w-[76vw] justify-center md:w-[290px]">
            <MusicVideo
              src={`/videos/treenit-${locale}.mp4`}
              music={`/videos/treenit-${locale}-music.mp3`}
              poster={s.trainingDraw}
              title={t('home.hero.videoTitle')}
              youtubeUrl={`https://www.youtube.com/shorts/${youtubeId('training', locale)}`}
            />
          </div>
          <div className="max-w-6xl mx-auto mt-16 md:mt-24 space-y-16 md:space-y-24">
            {trainingSpotlights.map((spot, i) => (
              <div
                key={spot.key}
                className={`flex flex-col items-center gap-8 md:gap-16 ${
                  i % 2 === 1 ? 'md:flex-row-reverse' : 'md:flex-row'
                }`}
              >
                <div
                  className={
                    spot.screenshot ? 'md:w-1/2 text-center md:text-left' : 'max-w-2xl mx-auto text-center'
                  }
                >
                  <div className="text-primary text-sm font-semibold uppercase tracking-wider mb-2">
                    {t(`home.training.spotlights.${spot.key}.eyebrow`)}
                  </div>
                  <h3 className="text-2xl md:text-3xl font-bold text-white mb-4 text-balance">
                    {t(`home.training.spotlights.${spot.key}.title`)}
                  </h3>
                  <p className="text-slate-300 text-base md:text-lg leading-relaxed text-pretty">
                    {t(`home.training.spotlights.${spot.key}.desc`)}
                  </p>
                  {spot.video && (
                    <a
                      href={`https://www.youtube.com/shorts/${youtubeId(spot.video, locale)}`}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="mt-4 inline-flex items-center gap-2 text-primary hover:text-primary-light underline underline-offset-4"
                    >
                      <FaYoutube className="h-5 w-5 text-red-500" aria-hidden="true" />
                      {t(`home.training.spotlights.${spot.key}.video`)}
                    </a>
                  )}
                </div>
                {spot.screenshot && (
                  <div className="md:w-1/2 flex justify-center max-w-[230px] md:max-w-none">
                    <PhoneMockup
                      screenshot={spot.screenshot}
                      alt={t(`home.alt.${spot.alt}`)}
                      size="3xl"
                      zIndex={10}
                    />
                  </div>
                )}
              </div>
            ))}
          </div>
          <div className="max-w-6xl mx-auto mt-16 md:mt-24 flex flex-wrap justify-center gap-4 md:gap-6">
            {trainingCards.map((c) => (
              <div
                key={c.key}
                className={`w-full md:w-[calc(33.333%-1rem)] bg-gradient-to-br from-slate-800/80 to-slate-900 rounded-lg p-4 md:p-5 border border-slate-700/40 flex flex-col sm:flex-row lg:flex-col items-center gap-4 ${
                  c.screenshot ? 'text-center sm:text-left lg:text-center' : 'text-center'
                }`}
              >
                {c.screenshot && (
                  <div className="flex-shrink-0 w-[70px] sm:w-[96px] lg:w-[160px]">
                    <PhoneMockup screenshot={c.screenshot} alt={t(`home.alt.${c.alt ?? c.key}`)} size="lg" />
                  </div>
                )}
                <div className={c.screenshot ? undefined : 'w-full'}>
                  <h3 className="text-white text-lg font-bold mb-1 text-balance">{t(`home.training.cards.${c.key}.title`)}</h3>
                  <p className="text-slate-400 text-sm text-pretty">{t(`home.training.cards.${c.key}.desc`)}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== PLAN • ROTATE • RECORD ===== */}
      <section className="section section-divider bg-slate-800/50">
        <div className="container-custom">
          <div className="max-w-6xl mx-auto">
            <h2 className="text-3xl md:text-4xl font-bold text-white mb-10 text-center">{t('home.steps.title')}</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-10 md:gap-8">
              {steps.map((step, i) => (
                <div key={step.key} className="text-center">
                  <div className="flex justify-center mb-5 max-w-[170px] md:max-w-none mx-auto">
                    <PhoneMockup screenshot={step.screenshot} alt={t(`home.alt.${step.alt}`)} size="2xl" />
                  </div>
                  <h3 className="text-2xl font-bold text-primary mb-2">
                    <span className="text-slate-500 mr-2">{i + 1}.</span>
                    {t(`home.steps.${step.key}.title`)}
                  </h3>
                  <p className="text-slate-300 max-w-sm mx-auto">{t(`home.steps.${step.key}.desc`)}</p>
                </div>
              ))}
            </div>
          </div>
        </div>
      </section>

      {/* ===== VIDEO ===== */}
      <section className="section section-divider bg-slate-900">
        <div className="container-custom">
          <div className="max-w-4xl mx-auto flex flex-col md:flex-row items-center gap-10 md:gap-16">
            <div className="md:w-1/2 text-center md:text-left">
              <div className="text-primary text-sm font-semibold uppercase tracking-wider mb-2">
                {t('home.video.eyebrow')}
              </div>
              <h2 className="text-3xl md:text-4xl font-bold text-white mb-4">{t('home.video.title')}</h2>
              <p className="text-slate-300 text-lg mb-6">{t('home.video.desc')}</p>
              <ul className="space-y-3 text-slate-300">
                <li>
                  <a
                    href={`https://www.youtube.com/shorts/${youtubeId('matchDay', locale)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-primary hover:text-primary-light underline underline-offset-4"
                  >
                    {t('home.video.matchDay')}
                  </a>
                </li>
                <li>
                  <a
                    href={YOUTUBE_CHANNEL_URL}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 text-slate-200 hover:text-primary"
                  >
                    <FaYoutube className="h-5 w-5 text-red-500" aria-hidden="true" />
                    {t('home.video.channel')}
                  </a>
                </li>
              </ul>
            </div>
            <div className="md:w-1/2 flex justify-center w-full">
              <MusicVideo
                src={`/videos/match-${locale}.mp4`}
                music={`/videos/match-${locale}-music.mp3`}
                poster={s.nextMatch}
                title={t('home.video.heroTitle')}
                youtubeUrl={`https://www.youtube.com/shorts/${youtubeId('hero', locale)}`}
              />
            </div>
          </div>
        </div>
      </section>

      {/* ===== SPOTLIGHTS: planner, goals, line-up, match sheet, absences ===== */}
      <section className="section section-divider bg-slate-800/40">
        <div className="container-custom">
          <div className="max-w-6xl mx-auto space-y-16 md:space-y-24">
            {spotlights.map((spot, i) => (
              <div
                key={spot.key}
                id={spot.key === 'taso' ? 'taso' : undefined}
                className={`flex flex-col items-center gap-8 md:gap-16 ${
                  i % 2 === 1 ? 'md:flex-row-reverse' : 'md:flex-row'
                }`}
              >
                <div className="md:w-1/2 text-center md:text-left">
                  <div className="text-primary text-sm font-semibold uppercase tracking-wider mb-2">
                    {t(`home.spotlights.${spot.key}.eyebrow`)}
                  </div>
                  <h2 className="text-3xl md:text-4xl font-bold text-white mb-4">
                    {t(`home.spotlights.${spot.key}.title`)}
                  </h2>
                  <p className="text-slate-300 text-base md:text-lg leading-relaxed">
                    {t(`home.spotlights.${spot.key}.desc`)}
                  </p>
                </div>
                <div className="md:w-1/2 flex justify-center max-w-[230px] md:max-w-none">
                  <PhoneMockup screenshot={spot.screenshot} alt={t(`home.alt.${spot.alt}`)} size="3xl" zIndex={10} />
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* ===== KEY FEATURES + ALL FEATURES ===== */}
      <section className="section section-divider bg-slate-900">
        <div className="container-custom">
          <div className="max-w-6xl mx-auto">
            <h2 className="text-3xl md:text-4xl font-bold text-white mb-10 text-center">{t('home.features.title')}</h2>
            <div className="flex flex-wrap justify-center gap-4 md:gap-6">
              {features.map((f) => (
                <div
                  key={f.key}
                  className="w-full sm:w-[calc(50%-0.5rem)] md:w-[calc(50%-0.75rem)] lg:w-[calc(25%-1.125rem)] bg-gradient-to-br from-slate-800/80 to-slate-900 rounded-lg p-4 md:p-5 border border-slate-700/40 flex flex-col sm:flex-row lg:flex-col items-center lg:justify-start gap-4 text-center sm:text-left lg:text-center"
                >
                  <div className="flex-shrink-0 w-[70px] sm:w-[96px] lg:w-[160px]">
                    <PhoneMockup
                      screenshot={f.screenshot}
                      alt={t(`home.alt.${f.alt ?? f.key}`)}
                      size="lg"
                    />
                  </div>
                  <div>
                    <h3 className="text-white text-lg font-bold mb-1">{t(`home.features.${f.key}.title`)}</h3>
                    <p className="text-slate-400 text-sm">{t(`home.features.${f.key}.desc`)}</p>
                  </div>
                </div>
              ))}
            </div>

            <details
              className="group mt-10 rounded-lg border border-slate-700/50 bg-slate-800/40"
              onToggle={(e) => setAllFeaturesOpen((e.currentTarget as HTMLDetailsElement).open)}
            >
              <summary className="flex cursor-pointer list-none items-center justify-center gap-2 px-4 py-4 text-primary font-semibold [&::-webkit-details-marker]:hidden">
                {t('home.allFeatures.summary')}
                <FaChevronDown className="h-3 w-3 transition-transform group-open:rotate-180" aria-hidden="true" />
              </summary>
              {allFeaturesOpen && (
                <div className="space-y-10 px-4 pb-6 md:px-5">
                  {allFeatureGroups.map((g) => (
                    <div key={g.group}>
                      <h3 className="text-xl font-bold text-white mb-4 text-center">{t(`home.allFeatures.groups.${g.group}`)}</h3>
                      <div className="flex flex-wrap justify-center gap-4 md:gap-6">
                        {g.items.map((item) => (
                          <div
                            key={item}
                            className="w-full sm:w-[calc(50%-0.5rem)] md:w-[calc(50%-0.75rem)] lg:w-[calc(25%-1.125rem)] bg-gradient-to-br from-slate-800/80 to-slate-900 rounded-lg p-4 md:p-5 border border-slate-700/40 flex flex-col sm:flex-row lg:flex-col items-center lg:justify-start gap-4 text-center sm:text-left lg:text-center"
                          >
                            <div className="flex-shrink-0 w-[70px] sm:w-[96px] lg:w-[160px]">
                              <PhoneMockup
                                screenshot={allFeatureShot(locale, item)}
                                alt={t(`home.allFeatures.items.${item}.title`)}
                                size="lg"
                              />
                            </div>
                            <div>
                              <h4 className="text-white text-lg font-bold mb-1 hyphens-auto break-words">
                                {t(`home.allFeatures.items.${item}.title`)}
                              </h4>
                              <p className="text-slate-400 text-sm">{t(`home.allFeatures.items.${item}.desc`)}</p>
                            </div>
                          </div>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
              <p className="px-5 pb-6 text-center">
                <Link href="/guide" className="text-primary hover:text-primary-light underline underline-offset-4">
                  {t('home.allFeatures.guideLink')}
                </Link>
              </p>
            </details>
          </div>
        </div>
      </section>

      {/* ===== FAQ ===== */}
      <section id="faq" className="section section-divider bg-slate-900 scroll-mt-4">
        <div className="container-custom">
          <div className="max-w-3xl mx-auto">
            <h2 className="text-3xl md:text-4xl font-bold text-white mb-8 text-center">{t('home.faq.title')}</h2>
            <div className="divide-y divide-slate-700/60 rounded-lg border border-slate-700/60 bg-slate-800/40">
              {faqItems.map((item) => (
                <details key={item.q} className="group px-5">
                  <summary className="flex cursor-pointer list-none items-center justify-between gap-4 py-4 text-white font-semibold [&::-webkit-details-marker]:hidden">
                    {item.q}
                    <FaChevronDown
                      className="h-3 w-3 flex-shrink-0 text-primary transition-transform group-open:rotate-180"
                      aria-hidden="true"
                    />
                  </summary>
                  <p className="pb-4 text-slate-300">{item.a}</p>
                </details>
              ))}
            </div>
            <p className="mt-6 text-center">
              <Link href="/guide/faq" className="text-primary hover:text-primary-light underline underline-offset-4">
                {t('home.faq.more')}
              </Link>
            </p>
          </div>
        </div>
      </section>

      {/* ===== CTA ===== */}
      <section className="section section-divider bg-slate-800/50 relative overflow-hidden">
        <div className="hidden md:block">
          <GlowBg color="primary" position="center" size="sm" blur={160} />
        </div>
        <div className="container-custom relative z-10">
          <div className="max-w-2xl mx-auto text-center">
            <h2 className="text-3xl md:text-4xl font-bold text-white mb-3">{t('home.cta.title')}</h2>
            <p className="text-slate-300 mb-6">{t('home.cta.subtitle')}</p>
            <PlayBadge placement="final_cta" locale={locale} alt={playAlt} className="mx-auto w-56 md:w-64 h-auto" />
          </div>
        </div>
      </section>

      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: 'smooth' })}
          className="fixed bottom-4 right-4 z-50 p-3 rounded-full bg-primary/90 text-slate-900 shadow-lg hover:bg-amber-400 transition-all"
          aria-label={t('nav.backToTop')}
        >
          <FaArrowUp />
        </button>
      )}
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
