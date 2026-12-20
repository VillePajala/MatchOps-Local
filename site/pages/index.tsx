import Layout from '@/components/Layout';
import { PhoneMockup, GlowBg, MusicVideo } from '@/components/marketing';
import Image from 'next/image';
import Link from 'next/link';
import { Fragment, useCallback, useEffect, useId, useRef, useState, type ReactNode } from 'react';
import { useRouter } from 'next/router';
import { useTranslation } from 'next-i18next';
import { serverSideTranslations } from 'next-i18next/serverSideTranslations';
import type { GetStaticProps } from 'next';
import { FaArrowUp, FaCheck, FaChevronDown, FaGlobeEurope, FaYoutube } from 'react-icons/fa';
import { TbArrowRight, TbFileTypePdf, TbPlayerPlayFilled } from 'react-icons/tb';
import {
  SITE_URL,
  absoluteUrl,
  ogImage,
  playBadge,
  playStoreUrl,
  youtubeUrl,
} from '@/lib/site';

// Language-aware screenshot paths (matches marketing-assets.tsx).
// All captured 2026-11 from the redesigned app with the fictional demo club
// (MatchOps_v3_<name>_<fi|en>.jpg, 1080x2340).
const getScreenshots = (locale: string | undefined) => {
  const lang = locale === 'en' ? 'en' : 'fi';
  const shot = (name: string) => `/screenshots/MatchOps_v3_${name}_${lang}.jpg`;
  const r38 = (name: string) => `/screenshots/MatchOps_v3c_${name}_${lang}.jpg`;
  return {
    timer: shot('timer'), // big match clock, Maali meille / Vastustaja +1, next sub
    planner: shot('planner'), // Ottelusuunnittelu: minutes per player, colour-coded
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
    trainingDraw: shot('trainingDraw'), // drawing a drill on a quarter, a pass in metres
    // Reshot 2026-12-21 on the release app (r38, 15a9f2ee2): new names, the old files stay.
    trainingLibrary: r38('trainingLibrary'), // Harjoitteet > Valmiit harjoitteet 45, cards
    trainingSession: r38('trainingSession'), // the timeline 60 / 60 with a rasti section 3 x 10 min
    trainingRun: r38('trainingRun'), // the run: drill 1/5, the timer, Tauko, active time
    trainingStations: r38('trainingStations'), // the rasti round 1/3, Kaikki rastit
    trainingActiveTime: r38('trainingActiveTime'), // Treeni pidetty: Aktiivinen aika
    trainingCalendar: shot('trainingCalendar'), // the month calendar with slots and the match
    trainingAttendance: shot('trainingAttendance'), // Läsnäolo
    trainingOwnDrills: shot('trainingOwnDrills'), // a drill of the coach's own, on the pitch
  };
};

// The real share output of the Treenit beta (local mode, fictional demo team): a chat with the
// practice sent as images, a PDF page behind it, and the PDF itself.
const SHARE_EXAMPLE = {
  fi: { picture: '/samples/share-example-fi.webp', pdf: '/samples/matchops-esimerkkitreeni.pdf', pages: 4 },
  en: { picture: '/samples/share-example-en.webp', pdf: '/samples/matchops-sample-practice.pdf', pages: 4 },
} as const;
const SHARE_PICTURE_SIZE = { width: 1200, height: 1280 };

// The collapsed "all features" cards: one screenshot per item (same naming as above).
const allFeatureShot = (locale: string | undefined, item: string) => {
  const name = ALL_FEATURE_SHOTS[item];
  const version = name.startsWith('v3c:') ? 'v3c' : 'v3';
  return `/screenshots/MatchOps_${version}_${name.replace('v3c:', '')}_${locale === 'en' ? 'en' : 'fi'}.jpg`;
};
const ALL_FEATURE_SHOTS: Record<string, string> = {
  ownDrills: 'trainingOwnDrills', // Harjoitteet > Omat: the coach's own drills
  nextNote: 'v3c:trainingNextNote', // the summary (r38): Mitä seuraavalla kerralla? with a note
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

const ALL_FEATURE_GROUPS = [
  { group: 'training', items: ['ownDrills', 'nextNote', 'futsalTraining'] },
  { group: 'gameDay', items: ['goalTimeline', 'overtime', 'formations'] },
  { group: 'afterGame', items: ['positions', 'excelExport', 'archive'] },
  {
    group: 'teamSeason',
    items: ['roster', 'teams', 'personnel', 'seasons', 'tournaments', 'friendlies', 'cloudSync'],
  },
];

type FaqItem = { q: string; a: string };
type Accent = 'emerald' | 'sky';
type ChapterId = 'treenit' | 'ottelupaiva';

// Treenit = emerald, Ottelupäivä = sky; amber stays for the brand and the calls to action.
const ACCENT = {
  emerald: { text: 'text-emerald-300', bg: 'bg-emerald-400' },
  sky: { text: 'text-sky-300', bg: 'bg-sky-400' },
} as const;

/** One card of a chapter: a picture, a title, a one-line benefit and (optionally) the full text. */
type Slide = {
  key: string;
  title: string;
  line: string;
  /** The full approved text, opened in place with "Read more". */
  full?: string;
  /** Under the full text (e.g. a video link). */
  extra?: ReactNode;
  /** Under the line, always visible (e.g. the sample PDF link). */
  after?: ReactNode;
  shot?: string;
  alt?: string;
  /** Replaces the phone picture. */
  picture?: ReactNode;
  /** Stable in-page anchor kept from earlier versions of the page. */
  anchor?: string;
};

type Chapter = {
  id: ChapterId;
  n: number;
  name: string;
  accent: Accent;
  title: string;
  promise: string;
  /** `yt` is null while the video is a placeholder (not on YouTube yet): no link is shown. */
  video: { src: string; music: string; poster: string; title: string; yt: string | null };
  /** The first slide is the large row on wider screens. */
  slides: Slide[];
};

const prefersReducedMotion = () =>
  typeof window !== 'undefined' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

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

/** The A2 numeral: a solid rounded square in the chapter colour with a navy number. */
function NumBadge({ n, accent, size, active = true }: { n: number; accent: Accent; size: 'fork' | 'eyebrow' | 'bar'; active?: boolean }) {
  const box = {
    fork: 'h-[30px] w-[30px] md:h-8 md:w-8 rounded-lg text-lg md:text-xl',
    eyebrow: 'h-6 w-6 rounded-md text-sm',
    bar: 'h-[18px] w-[18px] rounded text-[11px]',
  }[size];
  return (
    <span
      aria-hidden="true"
      className={`flex flex-shrink-0 items-center justify-center font-rajdhani font-bold leading-none text-slate-950 ${box} ${
        active ? ACCENT[accent].bg : 'bg-slate-600'
      }`}
    >
      {n}
    </span>
  );
}

function SlideCard({ slide, accent, lead = false }: { slide: Slide; accent: Accent; lead?: boolean }) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const fullId = useId();
  return (
    <article
      className={`h-full rounded-xl border border-slate-700/50 bg-gradient-to-b from-slate-800/80 to-slate-900 p-4 flex flex-col items-center text-center ${
        lead ? 'md:flex-row md:items-center md:gap-10 md:p-8 md:text-left lg:gap-14 lg:px-14' : ''
      }`}
    >
      {slide.picture ?? (
        <div className={`w-[150px] md:w-[170px] flex-shrink-0 ${lead ? 'md:w-[220px] lg:w-[240px]' : ''}`}>
          <PhoneMockup
            screenshot={slide.shot ?? ''}
            alt={slide.alt ?? ''}
            size="lg"
            className="!w-full"
            sizes={lead ? '(min-width: 768px) 240px, 170px' : '170px'}
          />
        </div>
      )}
      <div className={`min-w-0 ${lead ? 'md:flex-1' : ''}`}>
        <h3 className={`mt-4 text-white text-lg font-bold text-balance ${lead ? 'md:mt-0 md:text-3xl' : ''}`}>{slide.title}</h3>
        <p
          className={`mt-1 text-slate-300 text-sm leading-relaxed text-pretty ${open && slide.full ? 'hidden' : ''} ${
            lead ? 'md:hidden' : ''
          }`}
        >
          {slide.line}
        </p>
        {slide.full && (
          <div
            id={fullId}
            className={`mt-1 text-slate-300 text-sm leading-relaxed text-pretty ${open ? 'block' : 'hidden'} ${
              lead ? 'md:mt-4 md:block md:text-lg' : ''
            }`}
          >
            <p>{slide.full}</p>
            {slide.extra}
          </div>
        )}
        {slide.after}
        {slide.full && (
          <button
            type="button"
            aria-expanded={open}
            aria-controls={fullId}
            onClick={() => setOpen((o) => !o)}
            className={`mt-2 inline-flex min-h-[44px] items-center gap-1 px-2 text-sm font-semibold ${ACCENT[accent].text} hover:underline underline-offset-4 ${
              lead ? 'md:hidden' : ''
            }`}
          >
            {open ? t('home.carousel.readLess') : t('home.carousel.readMore')}
            <FaChevronDown className={`h-2.5 w-2.5 transition-transform motion-reduce:transition-none ${open ? 'rotate-180' : ''}`} aria-hidden="true" />
          </button>
        )}
      </div>
    </article>
  );
}

/**
 * A chapter's cards. Phones: a swipeable scroll-snap carousel with dots. Wider screens: the first
 * card as one large row, then a grid with the chapter video as its first (tall) cell.
 */
function ChapterSlides({ ch, isPhone }: { ch: Chapter; isPhone: boolean }) {
  const { t } = useTranslation('common');
  const trackRef = useRef<HTMLUListElement>(null);
  const [active, setActive] = useState(0);
  const slideCount = ch.slides.length;
  // Large screens: the lead row, then the video beside two rows of three, then rows of four.
  // A last row of two is centred (starts in the second column).
  const afterVideo = slideCount - 1 - 6;
  const lastRowStart = afterVideo > 0 && afterVideo % 4 === 2 ? slideCount - 2 : -1;

  const onScroll = useCallback(() => {
    const track = trackRef.current;
    if (!track) return;
    const items = Array.from(track.querySelectorAll<HTMLElement>('[data-slide]'));
    const centre = track.scrollLeft + track.clientWidth / 2;
    let best = 0;
    let bestDist = Infinity;
    items.forEach((el, i) => {
      const d = Math.abs(el.offsetLeft + el.offsetWidth / 2 - centre);
      if (d < bestDist) {
        bestDist = d;
        best = i;
      }
    });
    setActive(best);
  }, []);

  const goTo = (i: number) => {
    const track = trackRef.current;
    const el = track?.querySelectorAll<HTMLElement>('[data-slide]')[i];
    if (!track || !el) return;
    track.scrollTo({
      left: el.offsetLeft - (track.clientWidth - el.offsetWidth) / 2,
      behavior: prefersReducedMotion() ? 'auto' : 'smooth',
    });
  };

  const carousel = isPhone
    ? { role: 'region', 'aria-roledescription': t('home.carousel.roleCarousel'), 'aria-label': ch.name }
    : {};

  return (
    <div className="mt-6 md:mt-12 -mx-5 md:mx-0" {...carousel}>
      <ul
        ref={trackRef}
        onScroll={onScroll}
        className="flex gap-3 overflow-x-auto snap-x snap-mandatory scroll-px-5 px-5 pb-2 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden motion-safe:scroll-smooth md:grid md:grid-cols-2 lg:grid-cols-4 md:gap-5 md:overflow-visible md:px-0 md:pb-0"
      >
        {ch.slides.map((sl, i) => (
          <Fragment key={sl.key}>
            <li
              data-slide
              id={sl.anchor}
              className={`snap-center shrink-0 w-[78%] max-w-[320px] md:w-auto md:max-w-none scroll-mt-20 ${
                i === 0 ? 'md:col-span-2 lg:col-span-4' : ''
              } ${i === lastRowStart ? 'lg:col-start-2' : ''}`}
              {...(isPhone
                ? {
                    role: 'group',
                    'aria-roledescription': t('home.carousel.roleSlide'),
                    'aria-label': `${t('home.carousel.slide', { n: i + 1, total: slideCount })}: ${sl.title}`,
                  }
                : {})}
            >
              <SlideCard slide={sl} accent={ch.accent} lead={i === 0} />
            </li>
            {i === 0 && (
              // Wider screens: the chapter video heads the grid (phones get it behind a button).
              <li className="hidden md:flex md:row-span-2 flex-col items-center justify-center rounded-xl border border-slate-700/50 bg-slate-900/60 p-4">
                <div className="w-full max-w-[240px]">
                  <MusicVideo
                    src={ch.video.src}
                    music={ch.video.music}
                    poster={ch.video.poster}
                    title={ch.video.title}
                    youtubeUrl={ch.video.yt}
                  />
                </div>
              </li>
            )}
          </Fragment>
        ))}
      </ul>
      <div className="md:hidden mt-3 flex justify-center gap-1">
        {ch.slides.map((sl, i) => (
          <button
            key={sl.key}
            type="button"
            onClick={() => goTo(i)}
            aria-label={t('home.carousel.dot', { n: i + 1 })}
            aria-current={i === active ? 'true' : undefined}
            className="flex h-8 min-w-[24px] items-center justify-center"
          >
            <span
              aria-hidden="true"
              className={`block h-2 rounded-full transition-all motion-reduce:transition-none ${
                i === active ? `w-5 ${ACCENT[ch.accent].bg}` : 'w-2 bg-slate-600'
              }`}
            />
          </button>
        ))}
      </div>
    </div>
  );
}

/** Phones: the chapter video opens under its heading from a "Watch the video" button. */
function ChapterVideoToggle({ ch }: { ch: Chapter }) {
  const { t } = useTranslation('common');
  const [open, setOpen] = useState(false);
  const panelId = useId();
  return (
    <div className="md:hidden">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen((o) => !o)}
        className="relative mt-4 inline-flex min-h-[44px] items-center gap-2.5 text-sm font-semibold text-white"
      >
        <span className="flex h-8 w-8 items-center justify-center rounded-full border border-slate-500">
          <TbPlayerPlayFilled className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
        {open ? t('home.chapters.hideVideo') : t('home.video.play')}
      </button>
      <div id={panelId} className={open ? 'mt-4 flex justify-center' : 'hidden'}>
        {open && (
          <div className="w-[260px] max-w-[76vw]">
            <MusicVideo
              src={ch.video.src}
              music={ch.video.music}
              poster={ch.video.poster}
              title={ch.video.title}
              youtubeUrl={ch.video.yt}
              autoStart
            />
          </div>
        )}
      </div>
    </div>
  );
}

export default function HomePage() {
  const { t } = useTranslation('common');
  const router = useRouter();
  const locale = router.locale === 'en' ? 'en' : 'fi';
  const s = getScreenshots(locale);
  const share = SHARE_EXAMPLE[locale];
  const [showBackToTop, setShowBackToTop] = useState(false);
  // Mobile sticky bar: after the hero has left the screen, until the closing CTA comes into view.
  const [stickyOn, setStickyOn] = useState(false);
  const [inChapter, setInChapter] = useState<ChapterId | null>(null);
  const [isPhone, setIsPhone] = useState(false);
  // The all-features cards render only once opened, so their screenshots never load with the page.
  const [allFeaturesOpen, setAllFeaturesOpen] = useState(false);
  const heroRef = useRef<HTMLElement>(null);
  const ctaRef = useRef<HTMLElement>(null);
  const allFeaturesId = useId();

  useEffect(() => {
    const mq = window.matchMedia('(max-width: 767px)');
    const update = () => setIsPhone(mq.matches);
    update();
    mq.addEventListener('change', update);
    return () => mq.removeEventListener('change', update);
  }, []);

  useEffect(() => {
    let frame = 0;
    const measure = () => {
      frame = 0;
      const vh = window.innerHeight;
      setShowBackToTop(window.scrollY > 800);
      const heroGone = (heroRef.current?.getBoundingClientRect().bottom ?? 1) < 0;
      const ctaInView = (ctaRef.current?.getBoundingClientRect().top ?? Infinity) < vh;
      setStickyOn(heroGone && !ctaInView);
      let cur: ChapterId | null = null;
      for (const id of ['treenit', 'ottelupaiva'] as const) {
        const r = document.getElementById(id)?.getBoundingClientRect();
        if (r && r.top < vh * 0.5 && r.bottom > vh * 0.5) cur = id;
      }
      setInChapter(cur);
    };
    const onScroll = () => {
      if (!frame) frame = requestAnimationFrame(measure);
    };
    measure();
    window.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll);
    return () => {
      if (frame) cancelAnimationFrame(frame);
      window.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
    };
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

  const tr = (key: string) => t(`home.training.spotlights.${key}.title`);
  const sl = (chapter: 'training' | 'matchDay', key: string) => t(`home.slides.${chapter}.${key}.line`);

  const chapters: Chapter[] = [
    {
      id: 'treenit',
      n: 1,
      name: t('home.chapters.training.name'),
      accent: 'emerald',
      title: t('home.training.title'),
      promise: t('home.chapters.training.promise'),
      video: {
        src: `/videos/treenit-${locale}.mp4`,
        music: `/videos/treenit-${locale}-music.mp3`,
        poster: s.trainingDraw,
        title: t('home.hero.videoTitle'),
        // The 15 Dec short stays as the site's own copy until the r38 cut is final (lib/site.ts).
        yt: youtubeUrl('trainingFull', locale) ?? youtubeUrl('training', locale),
      },
      slides: [
        { key: 'library', shot: s.trainingLibrary, alt: t('home.alt.trainingLibrary'), title: tr('library'), line: sl('training', 'library'), full: t('home.training.spotlights.library.desc') },
        { key: 'build', shot: s.trainingSession, alt: t('home.alt.trainingSession'), title: tr('build'), line: sl('training', 'build'), full: t('home.training.spotlights.build.desc') },
        {
          key: 'draw',
          shot: s.trainingDraw,
          alt: t('home.alt.trainingDraw'),
          title: tr('draw'),
          line: sl('training', 'draw'),
          full: t('home.training.spotlights.draw.desc'),
          extra: (
            <a
              href={youtubeUrl('drawing', locale) ?? undefined}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-2 inline-flex items-center gap-2 text-primary hover:text-primary-light underline underline-offset-4"
            >
              <FaYoutube className="h-4 w-4 text-red-500" aria-hidden="true" />
              {t('home.training.spotlights.draw.video')}
            </a>
          ),
        },
        { key: 'run', shot: s.trainingRun, alt: t('home.alt.trainingRun'), title: tr('run'), line: sl('training', 'run'), full: t('home.training.spotlights.run.desc') },
        { key: 'stations', shot: s.trainingStations, alt: t('home.alt.trainingStations'), title: tr('stations'), line: sl('training', 'stations'), full: t('home.training.spotlights.stations.desc') },
        { key: 'activeTime', shot: s.trainingActiveTime, alt: t('home.alt.trainingActiveTime'), title: tr('activeTime'), line: sl('training', 'activeTime'), full: t('home.training.spotlights.activeTime.desc') },
        {
          key: 'share',
          title: t('home.training.cards.share.title'),
          line: sl('training', 'share'),
          full: t('home.training.cards.share.desc'),
          picture: (
            <div className="w-full max-w-[260px] flex-shrink-0">
              <Image
                src={share.picture}
                alt={t('home.share.alt')}
                width={SHARE_PICTURE_SIZE.width}
                height={SHARE_PICTURE_SIZE.height}
                sizes="260px"
                className="h-auto w-full"
              />
            </div>
          ),
          after: (
            <a
              href={share.pdf}
              target="_blank"
              rel="noopener"
              className="group mt-2 inline-flex min-h-[44px] flex-wrap items-center justify-center gap-x-1.5 text-sm font-semibold text-white"
            >
              <span className="inline-flex items-center gap-1.5 whitespace-nowrap underline underline-offset-4 group-hover:text-primary">
                <TbFileTypePdf className="h-5 w-5 text-emerald-300" aria-hidden="true" />
                {t('home.share.pdfLink')}
              </span>
              <span className="whitespace-nowrap font-normal text-slate-400">({t('home.share.pdfMeta', { pages: share.pages })})</span>
            </a>
          ),
        },
        { key: 'calendar', shot: s.trainingCalendar, alt: t('home.alt.trainingCalendar'), title: t('home.training.cards.calendar.title'), line: t('home.training.cards.calendar.desc') },
        { key: 'attendance', shot: s.trainingAttendance, alt: t('home.alt.trainingAttendance'), title: t('home.slides.training.attendance.title'), line: sl('training', 'attendance'), full: t('home.training.cards.attendance.desc') },
      ],
    },
    {
      id: 'ottelupaiva',
      n: 2,
      name: t('home.chapters.matchDay.name'),
      accent: 'sky',
      title: t('home.chapters.matchDay.title'),
      promise: t('home.chapters.matchDay.promise'),
      video: {
        src: `/videos/match-${locale}.mp4`,
        music: `/videos/match-${locale}-music.mp3`,
        poster: s.nextMatch,
        title: t('home.video.heroTitle'),
        yt: youtubeUrl('hero', locale),
      },
      slides: [
        { key: 'planner', shot: s.planner, alt: t('home.alt.planner'), title: t('home.spotlights.planner.title'), line: sl('matchDay', 'planner'), full: t('home.spotlights.planner.desc') },
        { key: 'rotate', shot: s.timer, alt: t('home.alt.timer'), title: t('home.slides.matchDay.rotate.title'), line: sl('matchDay', 'rotate'), full: t('home.slides.matchDay.rotate.desc') },
        { key: 'goals', shot: s.quickgoal, alt: t('home.alt.quickgoal'), title: t('home.spotlights.goals.title'), line: sl('matchDay', 'goals'), full: t('home.spotlights.goals.desc') },
        { key: 'lineup', shot: s.matchview, alt: t('home.alt.matchview'), title: t('home.spotlights.lineup.title'), line: sl('matchDay', 'lineup'), full: t('home.spotlights.lineup.desc') },
        { key: 'attendance', shot: s.attendance, alt: t('home.alt.attendance'), title: t('home.slides.matchDay.attendance.title'), line: sl('matchDay', 'attendance'), full: t('home.spotlights.attendance.desc') },
        { key: 'taso', anchor: 'taso', shot: s.finish, alt: t('home.alt.finish'), title: t('home.spotlights.taso.title'), line: sl('matchDay', 'taso'), full: t('home.spotlights.taso.desc') },
        { key: 'report', shot: s.matchReport, alt: t('home.alt.matchReport'), title: t('home.features.matchReport.title'), line: sl('matchDay', 'report'), full: t('home.features.matchReport.desc') },
      ],
    },
  ];

  const forkCards = [
    { ch: chapters[0], shot: s.trainingOwnDrills, alt: t('home.alt.trainingDraw'), points: t('home.fork.training', { returnObjects: true }) as string[] },
    { ch: chapters[1], shot: s.nextMatch, alt: t('home.alt.nextMatch'), points: t('home.fork.matchDay', { returnObjects: true }) as string[] },
  ];

  const moreTools = [
    { key: 'tacticalBoard', screenshot: s.tacticalBoard },
    { key: 'positionBalance', screenshot: s.positionBalance },
    { key: 'nextMatch', screenshot: s.nextMatch },
    { key: 'officialRules', screenshot: s.officialRules },
  ];
  // The quiet tool line on phones: the four tools above plus three of the all-features items.
  const toolLine = [
    ...moreTools.map((f) => t(`home.features.${f.key}.title`)),
    t('home.allFeatures.items.formations.title'),
    t('home.moreTools.overtime'),
    t('home.moreTools.excel'),
  ];
  const allFeatureCount = ALL_FEATURE_GROUPS.reduce((n, g) => n + g.items.length, 0);
  const restCount = allFeatureCount - 3; // formations, overtime and Excel are named in the line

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

  const featureCard = (key: string, screenshot: string, title: string, desc: string, alt: string) => (
    <div
      key={key}
      className="w-full sm:w-[calc(50%-0.5rem)] md:w-[calc(50%-0.75rem)] lg:w-[calc(25%-1.125rem)] bg-gradient-to-br from-slate-800/80 to-slate-900 rounded-lg p-4 md:p-5 border border-slate-700/40 flex flex-col sm:flex-row lg:flex-col items-center lg:justify-start gap-4 text-center sm:text-left lg:text-center"
    >
      <div className="flex-shrink-0 w-[70px] sm:w-[96px] lg:w-[160px]">
        <PhoneMockup screenshot={screenshot} alt={alt} size="lg" />
      </div>
      <div>
        <h4 className="text-white text-lg font-bold mb-1 hyphens-auto break-words">{title}</h4>
        <p className="text-slate-400 text-sm">{desc}</p>
      </div>
    </div>
  );

  return (
    <Layout title={t('seo.home.title')} description={t('seo.home.description')} jsonLd={jsonLd}>
      {/* ===== HERO ===== */}
      <section id="hero" ref={heroRef} className="relative overflow-hidden bg-slate-900 pt-6 pb-10 md:pt-16 md:pb-20">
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
                <PlayBadge placement="hero" locale={locale} alt={playAlt} className="w-48 md:w-56 h-auto" priority />
              </div>
              {/* Large screens: the trust points under the badge; on phones after the picture. */}
              <div className="hidden lg:block">{trustList}</div>
            </div>

            {/* The app: on small screens one phone under the text; on large ones a five-phone fan. */}
            <div className="relative flex flex-col items-center">
              <div className="lg:hidden w-[190px] max-w-[56vw]">{heroCentre('190px')}</div>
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
              <div className="lg:hidden mt-5">{trustList}</div>
            </div>
          </div>
        </div>
      </section>

      {/* ===== TWO PATHS: Treenit | Ottelupäivä ===== */}
      <section id="fork" className="py-10 md:py-16 section-divider bg-slate-800/50" aria-labelledby="two-paths">
        <div className="container-custom">
          <div className="max-w-5xl mx-auto">
            <h2 id="two-paths" className="text-2xl md:text-3xl font-bold text-white mb-6 md:mb-10 text-center text-balance">
              {t('home.fork.title')}
            </h2>
            <ul className="grid grid-cols-1 md:grid-cols-2 gap-4 md:gap-6">
              {forkCards.map(({ ch, shot, alt, points }) => (
                <li key={ch.id}>
                  <a
                    href={`#${ch.id}`}
                    className="group h-full relative overflow-hidden flex items-center gap-4 md:gap-6 rounded-2xl border border-slate-700/60 bg-slate-900/70 p-4 md:p-6 hover:border-slate-500/70 hover:bg-slate-900 transition-colors"
                  >
                    <div className="w-[92px] md:w-[150px] flex-shrink-0">
                      <PhoneMockup screenshot={shot} alt={alt} size="lg" className="!w-full" sizes="150px" />
                    </div>
                    <div className="relative min-w-0">
                      <div className="mb-3 flex items-center gap-3">
                        <NumBadge n={ch.n} accent={ch.accent} size="fork" />
                        <span className="text-2xl md:text-3xl font-bold text-white">{ch.name}</span>
                      </div>
                      <ul className="space-y-1.5 mb-3">
                        {points.map((p) => (
                          <li key={p} className="flex items-start gap-2 text-sm md:text-base text-slate-300 leading-snug">
                            <FaCheck className={`mt-1 h-3 w-3 flex-shrink-0 ${ACCENT[ch.accent].text}`} aria-hidden="true" />
                            {p}
                          </li>
                        ))}
                      </ul>
                      <span className="inline-flex items-center gap-1 text-sm md:text-base font-semibold text-white">
                        {t('home.fork.seeHow')}
                        <TbArrowRight
                          className={`h-4 w-4 ${ACCENT[ch.accent].text} transition-transform group-hover:translate-x-0.5 motion-reduce:transition-none`}
                          aria-hidden="true"
                        />
                      </span>
                    </div>
                  </a>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* ===== CHAPTERS: identical openers; phone carousel / wide large row + grid ===== */}
      {chapters.map((ch, ci) => (
        <section
          key={ch.id}
          id={ch.id}
          aria-labelledby={`${ch.id}-title`}
          className={`py-12 md:py-20 section-divider scroll-mt-4 ${ci === 0 ? 'bg-slate-900' : 'bg-slate-800/40'}`}
        >
          <div className="container-custom">
            <div className="max-w-6xl mx-auto">
              <div className="relative max-w-3xl mx-auto text-center">
                <div className="flex items-center justify-center gap-3">
                  <span className="h-px w-10 md:w-16 bg-slate-600" aria-hidden="true" />
                  <NumBadge n={ch.n} accent={ch.accent} size="eyebrow" />
                  <span className="text-xs md:text-sm font-semibold uppercase tracking-[0.24em] text-slate-300">{ch.name}</span>
                  <span className="h-px w-10 md:w-16 bg-slate-600" aria-hidden="true" />
                </div>
                <h2 id={`${ch.id}-title`} className="mt-3 text-3xl md:text-4xl font-bold text-white text-balance">
                  {ch.title}
                </h2>
                <p className="mt-3 text-slate-300 text-base md:text-lg text-pretty">{ch.promise}</p>
                <ChapterVideoToggle ch={ch} />
              </div>
              <ChapterSlides ch={ch} isPhone={isPhone} />
            </div>
          </div>
        </section>
      ))}

      {/* ===== SHARED: both paths ===== */}
      <section className="section section-divider bg-slate-900" aria-labelledby="shared-title">
        <div className="container-custom">
          <div className="max-w-6xl mx-auto">
            <h2 id="shared-title" className="text-3xl md:text-4xl font-bold text-white mb-3 text-center text-balance">
              {t('home.shared.title')}
            </h2>
            <p className="text-slate-300 text-center mb-8 md:mb-10 text-pretty">{t('home.shared.subtitle')}</p>
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 md:gap-5">
              {[
                { key: 'stats', shot: s.playerStats, alt: t('home.alt.playerStats'), title: t('home.features.stats.title'), desc: t('home.shared.stats') },
                { key: 'futsal', shot: s.futsal, alt: t('home.alt.futsal'), title: t('home.features.futsal.title'), desc: t('home.shared.futsal') },
              ].map((c) => (
                <div
                  key={c.key}
                  className="col-span-2 lg:col-span-1 rounded-xl border border-slate-700/50 bg-gradient-to-b from-slate-800/80 to-slate-900 p-4 flex lg:flex-col items-center gap-4 text-left lg:text-center"
                >
                  <div className="w-[80px] lg:w-[150px] flex-shrink-0">
                    <PhoneMockup screenshot={c.shot} alt={c.alt} size="lg" className="!w-full" sizes="150px" />
                  </div>
                  <div>
                    <h3 className="text-white text-lg font-bold mb-1">{c.title}</h3>
                    <p className="text-slate-400 text-sm text-pretty">{c.desc}</p>
                  </div>
                </div>
              ))}
              <div className="rounded-xl border border-slate-700/50 bg-slate-800/50 p-4 flex flex-col justify-center text-center">
                <FaGlobeEurope className="mx-auto h-8 w-8 text-primary mb-2" aria-hidden="true" />
                <h3 className="text-white text-base md:text-lg font-bold mb-1">{t('home.shared.eu.title')}</h3>
                <p className="text-slate-400 text-sm text-pretty">{t('home.shared.eu.desc')}</p>
              </div>
              <div className="rounded-xl border border-slate-700/50 bg-slate-800/50 p-4 flex flex-col justify-center text-center">
                <div className="text-3xl font-black text-primary mb-2" aria-hidden="true">
                  0 €
                </div>
                <h3 className="text-white text-base md:text-lg font-bold mb-1">{t('home.shared.free.title')}</h3>
                <p className="text-slate-400 text-sm text-pretty">{t('home.shared.free.desc')}</p>
              </div>
            </div>

            {/* Wider screens: the more-tools row stays visible */}
            <div className="hidden md:block mt-14">
              <h3 className="text-2xl font-bold text-white mb-6 text-center">{t('home.features.title')}</h3>
              <div className="grid grid-cols-4 gap-5">
                {moreTools.map((f) => (
                  <div
                    key={f.key}
                    className="rounded-lg border border-slate-700/40 bg-gradient-to-br from-slate-800/80 to-slate-900 p-4 flex flex-col items-center gap-3 text-center"
                  >
                    <div className="w-[120px]">
                      <PhoneMockup screenshot={f.screenshot} alt={t(`home.alt.${f.key}`)} size="lg" className="!w-full" sizes="120px" />
                    </div>
                    <h4 className="text-white text-lg font-bold text-balance">{t(`home.features.${f.key}.title`)}</h4>
                    <p className="text-slate-400 text-sm text-pretty">{t(`home.features.${f.key}.desc`)}</p>
                  </div>
                ))}
              </div>
            </div>

            {/* One accordion. On phones it also holds the more-tools cards; a quiet line previews them. */}
            <div className="mt-8 md:mt-10 rounded-lg border border-slate-700/50 bg-slate-800/40">
              <div className="md:hidden px-5 pt-5">
                <p className="sr-only">{t('home.moreTools.alsoInApp')}</p>
                <ul className="flex flex-wrap justify-center gap-x-2 gap-y-1 text-sm leading-relaxed text-slate-400">
                  {toolLine.map((label) => (
                    <li key={label} className="whitespace-nowrap">
                      {label}
                      <span className="ml-2 text-slate-600" aria-hidden="true">
                        ·
                      </span>
                    </li>
                  ))}
                  <li className="whitespace-nowrap text-slate-200">{t('home.moreTools.more', { count: restCount })}</li>
                </ul>
              </div>
              <h3>
                <button
                  type="button"
                  aria-expanded={allFeaturesOpen}
                  aria-controls={allFeaturesId}
                  onClick={() => setAllFeaturesOpen((o) => !o)}
                  className="flex w-full items-center justify-center gap-2 px-4 py-4 text-primary font-semibold"
                >
                  <span className="md:hidden">{t('home.moreTools.summaryMobile')}</span>
                  <span className="hidden md:inline">{t('home.allFeatures.summary')}</span>
                  <FaChevronDown
                    className={`h-3 w-3 transition-transform motion-reduce:transition-none ${allFeaturesOpen ? 'rotate-180' : ''}`}
                    aria-hidden="true"
                  />
                </button>
              </h3>
              <div id={allFeaturesId} hidden={!allFeaturesOpen}>
                {allFeaturesOpen && (
                  <div className="space-y-10 px-4 pb-6 md:px-5">
                    <div className="md:hidden">
                      <h4 className="text-xl font-bold text-white mb-4 text-center">{t('home.features.title')}</h4>
                      <div className="flex flex-wrap justify-center gap-4">
                        {moreTools.map((f) =>
                          featureCard(
                            f.key,
                            f.screenshot,
                            t(`home.features.${f.key}.title`),
                            t(`home.features.${f.key}.desc`),
                            t(`home.alt.${f.key}`),
                          ),
                        )}
                      </div>
                    </div>
                    {ALL_FEATURE_GROUPS.map((g) => (
                      <div key={g.group}>
                        <h4 className="text-xl font-bold text-white mb-4 text-center">{t(`home.allFeatures.groups.${g.group}`)}</h4>
                        <div className="flex flex-wrap justify-center gap-4 md:gap-6">
                          {g.items.map((item) =>
                            featureCard(
                              item,
                              allFeatureShot(locale, item),
                              t(`home.allFeatures.items.${item}.title`),
                              t(`home.allFeatures.items.${item}.desc`),
                              t(`home.allFeatures.items.${item}.title`),
                            ),
                          )}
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
              </div>
            </div>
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
                      className="h-3 w-3 flex-shrink-0 text-primary transition-transform group-open:rotate-180 motion-reduce:transition-none"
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
      <section ref={ctaRef} className="section section-divider bg-slate-800/50 relative overflow-hidden">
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

      {/* ===== PHONES: sticky bar after the hero (Google Play + the two chapters) ===== */}
      <div
        inert={!stickyOn}
        aria-hidden={!stickyOn}
        className={`md:hidden fixed inset-x-0 bottom-0 z-50 border-t border-slate-700/70 bg-slate-950/95 backdrop-blur px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] transition-transform duration-300 motion-reduce:transition-none ${
          stickyOn ? 'translate-y-0' : 'translate-y-full'
        }`}
      >
        <div className="flex items-center gap-2">
          <a href={playStoreUrl('sticky', locale)} target="_blank" rel="noopener noreferrer" className="flex-shrink-0">
            <Image src={playBadge(locale)} alt={playAlt} width={646} height={250} className="h-10 w-auto" />
          </a>
          <nav aria-label={t('home.chapters.nav')} className="ml-auto min-w-0">
            <ul className="flex rounded-lg border border-slate-700 bg-slate-900 p-0.5">
              {chapters.map((ch) => {
                const on = inChapter === ch.id;
                return (
                  <li key={ch.id}>
                    <a
                      href={`#${ch.id}`}
                      aria-current={on ? 'true' : undefined}
                      className={`flex min-h-[40px] items-center gap-1.5 rounded-md px-2 min-[380px]:px-2.5 text-sm font-semibold ${
                        on ? 'bg-slate-700/80 text-white' : 'text-slate-400'
                      }`}
                    >
                      <NumBadge n={ch.n} accent={ch.accent} size="bar" active={on} />
                      {ch.name}
                    </a>
                  </li>
                );
              })}
            </ul>
          </nav>
        </div>
      </div>

      {showBackToTop && (
        <button
          type="button"
          onClick={() => window.scrollTo({ top: 0, behavior: prefersReducedMotion() ? 'auto' : 'smooth' })}
          className={`fixed right-4 z-50 p-3 rounded-full bg-primary/90 text-slate-900 shadow-lg hover:bg-amber-400 transition-all motion-reduce:transition-none md:bottom-4 ${
            stickyOn ? 'bottom-[calc(4.75rem+env(safe-area-inset-bottom))]' : 'bottom-4'
          }`}
          aria-label={t('nav.backToTop')}
        >
          <FaArrowUp aria-hidden="true" />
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
