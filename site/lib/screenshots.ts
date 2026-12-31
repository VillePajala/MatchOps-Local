// Shared by the home page and the Treenit page (/treenit).

// Language-aware screenshot paths (matches marketing-assets.tsx).
// Fictional demo club, 1080x2340: MatchOps_<version>_<name>_<fi|en>.jpg. v3c = 2026-12-21 (r38, still
// identical to the released app), v3d = 2026-12-31 (the released app).
export const getScreenshots = (locale: string | undefined) => {
  const lang = locale === 'en' ? 'en' : 'fi';
  const r38 = (name: string) => `/screenshots/MatchOps_v3c_${name}_${lang}.jpg`;
  const rel = (name: string) => `/screenshots/MatchOps_v3d_${name}_${lang}.jpg`;
  return {
    timer: rel('timer'), // big match clock, Maali meille / Vastustaja +1, next sub
    planner: rel('planner'), // Ottelusuunnittelu: minutes per player, colour-coded
    matchview: rel('matchview'), // match view with players in position
    quickgoal: rel('quickgoal'), // Kuka teki? sheet after Maali meille, Seuraavaksi: kuka syötti?
    finish: rel('finish'), // Viimeistele ottelu
    attendance: rel('attendance'), // Ketkä ovat paikalla?
    nextMatch: rel('nextmatch'),
    tacticalBoard: rel('tacticalboard'),
    matchReport: rel('matchreport'),
    positionBalance: rel('positionbalance'),
    officialRules: rel('rules'),
    futsal: rel('futsal'),
    playerStats: rel('playerstats'),
    // Treenit (2026-12, the Treenit beta, demo club)
    trainingDraw: rel('trainingDraw'), // drawing a drill on a quarter, a pass in metres
    trainingLibrary: r38('trainingLibrary'), // Harjoitteet > Valmiit harjoitteet 45, cards
    trainingSession: r38('trainingSession'), // the timeline 60 / 60 with a rasti section 3 x 10 min
    trainingRun: r38('trainingRun'), // the run: drill 1/5, the timer, Tauko, active time
    trainingStations: r38('trainingStations'), // the rasti round 1/3, Kaikki rastit
    trainingActiveTime: r38('trainingActiveTime'), // Treeni pidetty: Aktiivinen aika
    trainingCalendar: rel('trainingCalendar'), // the month calendar with slots and the match
    trainingAttendance: rel('trainingAttendance'), // Läsnäolo
    trainingOwnDrills: rel('trainingOwnDrills'), // a drill of the coach's own, on the pitch
  };
};

// The real share output of the Treenit beta (local mode, fictional demo team): a chat with the
// practice sent as images, a PDF page behind it, and the PDF itself.
export const SHARE_EXAMPLE = {
  fi: { picture: '/samples/share-example-fi.webp', pdf: '/samples/matchops-esimerkkitreeni.pdf', pages: 7 },
  en: { picture: '/samples/share-example-en.webp', pdf: '/samples/matchops-sample-practice.pdf', pages: 7 },
} as const;
export const SHARE_PICTURE_SIZE = { width: 1200, height: 1280 };
