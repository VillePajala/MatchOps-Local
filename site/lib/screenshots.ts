// Shared by the home page and the Treenit page (/treenit).

// Language-aware screenshot paths (matches marketing-assets.tsx).
// All captured 2026-11 from the redesigned app with the fictional demo club
// (MatchOps_v3_<name>_<fi|en>.jpg, 1080x2340).
export const getScreenshots = (locale: string | undefined) => {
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
export const SHARE_EXAMPLE = {
  fi: { picture: '/samples/share-example-fi.webp', pdf: '/samples/matchops-esimerkkitreeni.pdf', pages: 7 },
  en: { picture: '/samples/share-example-en.webp', pdf: '/samples/matchops-sample-practice.pdf', pages: 7 },
} as const;
export const SHARE_PICTURE_SIZE = { width: 1200, height: 1280 };
