/**
 * MatchOps-perusharjoitteet: our own basic starter drills, shipped with the app
 * (plan Q5 / A6c, training-planner-plan.md section 4.1). Written by us - no club
 * or Palloliitto material - and each one approved by the owner before it ships
 * (review list: perusharjoitteet-tarkistettavaksi.md, made from this file).
 *
 * They are content, not UI strings, so both languages live here next to each
 * other (one drill = one entry) instead of in the locale files. They are never
 * stored per user and need no sync: read-only in the library, "Kopioi omaksi"
 * saves an editable own copy (`copyStarterDrill`).
 *
 * Only type imports here (erased at build), so the review script can read this
 * file with plain Node.
 */

import type {
  DiagramColor,
  Drill,
  DrillCategory,
  DrillDiagram,
  DrillDiagramArea,
  DrillDiagramArrow,
  DrillDiagramDrawing,
  DrillDiagramFrame,
  DrillDiagramObject,
  DrillDiagramPlayer,
  DrillFocusTag,
  PitchLinesStyle,
} from './types';

/** Fixed timestamps: the drills are the same for everyone. */
const STARTER_TIME = '2026-12-04T00:00:00.000Z';

type P = [number, number];
type Lang = 'fi' | 'en';

interface StarterText {
  name: string;
  description: string;
  coachingPoints: string[];
  /** "Helpota" / "Vaikeuta" (#31): one short line each. */
  easier: string;
  harder: string;
}

export interface StarterDrillDef {
  /** Stable: sessions keep it as `drillId`. Never reuse or rename one. */
  id: string;
  category: DrillCategory;
  minutes: number;
  players: [number, number];
  /** The ages the drill suits, in years: [youngest, oldest] (#31). */
  ages: [number, number];
  focus: DrillFocusTag[];
  /** quantity, Finnish name, English name */
  equipment: [number, string, string][];
  diagram: DrillDiagram;
  fi: StarterText;
  en: StarterText;
}

// ---------------------------------------------------------------------------
// Diagram shorthand. Coordinates: x 0..68 across, y 0..100 along (top = the
// goal on a half pitch). Player ids are numbered in the order given. Every
// starter drawing uses the r16 default sizes (`sizes: 2`, owner 2026-12-14).
// ---------------------------------------------------------------------------

/**
 * An arrow: from, to, and optionally its bend (-1..1) and order number; or a
 * route through waypoints (a slalom between cones), with an optional number.
 */
type Arrow = [P, P] | [P, P, number] | [P, P, number, number] | { from: P; via: P[]; to: P; n?: number };

interface Parts {
  a?: P[];
  b?: P[];
  n?: P[];
  /** Goalkeepers of team A / B. */
  gkA?: P[];
  gkB?: P[];
  cones?: P[];
  goals?: P[];
  balls?: P[];
  /** Version 2 things (plan section 13 #17). */
  markers?: P[];
  pins?: P[];
  /** Cones of a given colour ([x, y, colour]), e.g. the gates of "Väriportit". */
  colorCones?: [number, number, DiagramColor][];
  /** Full-size goals: [x, y, degrees]. */
  bigGoals?: [number, number, number][];
  /** Shirt numbers / letters of team A and B, in the order of `a` / `b` (up to 3 characters). */
  aLabels?: string[];
  bLabels?: string[];
  /** [x, y, degrees]: a ladder lies along the pitch at 0. */
  ladders?: [number, number, number][];
  /** [x, y, degrees]: a hurdle lies across the pitch at 0. */
  hurdles?: [number, number, number][];
  coaches?: P[];
  /** Ball piles (Pallot, owner r16): where balls are served or restarted from. */
  pile?: P[];
  /**
   * Players added after the a / b / n / gkA / gkB groups (owner r16): a phased drill's new players go
   * last, so the ids the phases use (p1 ...) stay the same. [x, y, side, gk?, label?]
   */
  extra?: [number, number, DrillDiagramPlayer['side'], boolean?, string?][];
  /** Ruutu's size in metres [across, along] (absent = 20 x 20 m). */
  gridSize?: [number, number];
  /** "Kentän viivat" (absent = every marking). */
  pitchLines?: PitchLinesStyle;
  pass?: Arrow[];
  run?: Arrow[];
  drib?: Arrow[];
  zones?: [number, number, number, number][];
  circles?: [number, number, number, number][];
  /** Dividing lines: [x, y, x2, y2]. */
  lines?: [number, number, number, number][];
  texts?: [number, number, string][];
  /** The teams' colours when the text names them (absent = A white, B navy). */
  teams?: DrillDiagram['teams'];
  /** Short pen strokes (e.g. the tails of "Hännänryöstö"): points, colour. */
  strokes?: [[number, number][], DrillDiagramDrawing['color']][];
  /**
   * Phases (#33): frames 2-4. `at` moves players by id (`p1` ... in the order
   * above) and balls by their order (`ball1`, `ball2`); anything not listed
   * stays where it was in the frame before. Each frame has its own arrows.
   */
  phases?: PhaseParts[];
}

interface PhaseParts {
  at: Record<string, P>;
  pass?: Arrow[];
  run?: Arrow[];
  drib?: Arrow[];
}

function diagram(area: DrillDiagramArea, parts: Parts): DrillDiagram {
  const players: DrillDiagramPlayer[] = [];
  const add = (side: DrillDiagramPlayer['side'], gk = false, labels: string[] = []) => (point: P, i: number) =>
    players.push({
      id: `p${players.length + 1}`,
      x: point[0],
      y: point[1],
      side,
      ...(labels[i] ? { label: labels[i] } : {}),
      ...(gk ? { gk: true as const } : {}),
    });
  (parts.a ?? []).forEach(add('A', false, parts.aLabels));
  (parts.b ?? []).forEach(add('B', false, parts.bLabels));
  (parts.n ?? []).forEach(add('N'));
  (parts.gkA ?? []).forEach(add('A', true));
  (parts.gkB ?? []).forEach(add('B', true));
  (parts.extra ?? []).forEach(([x, y, side, gk, label]) => add(side, !!gk, label ? [label] : [])([x, y], 0));
  const at = (type: DrillDiagramObject['type']) => ([x, y]: P): DrillDiagramObject => ({ type, x, y });
  const turned = (type: DrillDiagramObject['type']) => ([x, y, rot]: [number, number, number]): DrillDiagramObject =>
    rot ? { type, x, y, rot } : { type, x, y };
  const objects: DrillDiagramObject[] = [
    ...(parts.cones ?? []).map(at('cone')),
    ...(parts.colorCones ?? []).map(([x, y, color]): DrillDiagramObject => ({ type: 'cone', x, y, color })),
    ...(parts.goals ?? []).map(at('goal_small')),
    ...(parts.bigGoals ?? []).map(turned('goal')),
    ...(parts.balls ?? []).map(at('ball')),
    ...(parts.markers ?? []).map(at('marker')),
    ...(parts.pins ?? []).map(at('pin')),
    ...(parts.ladders ?? []).map(turned('ladder')),
    ...(parts.hurdles ?? []).map(turned('hurdle')),
    ...(parts.coaches ?? []).map(at('coach')),
    ...(parts.pile ?? []).map(at('balls')),
  ];
  const arrow = (kind: DrillDiagramArrow['kind']) => (a: Arrow): DrillDiagramArrow => {
    if (!Array.isArray(a)) return { kind, from: a.from, to: a.to, via: a.via, ...(a.n ? { n: a.n } : {}) };
    const [from, to, bend, n] = a;
    return { kind, from, to, ...(bend ? { bend } : {}), ...(n ? { n } : {}) };
  };
  const arrowsOf = (p: Pick<Parts, 'pass' | 'run' | 'drib'>): DrillDiagramArrow[] => [
    ...(p.pass ?? []).map(arrow('pass')),
    ...(p.run ?? []).map(arrow('run')),
    ...(p.drib ?? []).map(arrow('drib')),
  ];
  const arrows = arrowsOf(parts);
  // A phased drill: every thing gets an id (o1, o2 ... in order); `ballN` names the Nth ball.
  let phases: DrillDiagramFrame[] | undefined;
  if (parts.phases?.length) {
    objects.forEach((o, i) => (o.id = `o${i + 1}`));
    const balls = objects.filter((o) => o.type === 'ball');
    phases = parts.phases.map((f) => ({
      at: Object.fromEntries(
        Object.entries(f.at).map(([key, [x, y]]) => {
          const ball = /^ball(\d+)$/.exec(key);
          const id = ball ? balls[Number(ball[1]) - 1]?.id : key;
          if (!id) throw new Error(`Starter diagram: no ${key}`);
          return [id, { x, y }];
        }),
      ),
      arrows: arrowsOf(f),
    }));
  }
  return {
    v: 2,
    area,
    players,
    objects,
    arrows,
    zones: [
      ...(parts.zones ?? []).map(([x, y, w, h]) => ({ kind: 'rect' as const, x, y, w, h })),
      ...(parts.circles ?? []).map(([x, y, w, h]) => ({ kind: 'circle' as const, x, y, w, h })),
      ...(parts.lines ?? []).map(([x, y, x2, y2]) => ({ kind: 'line' as const, x, y, x2, y2 })),
    ],
    texts: (parts.texts ?? []).map(([x, y, text]) => ({ x, y, text })),
    ...(parts.teams ? { teams: parts.teams } : {}),
    ...(phases ? { phases } : {}),
    ...(parts.strokes ? { drawings: parts.strokes.map(([points, color]) => ({ points, color, w: 2 as const })) } : {}),
    ...(parts.pitchLines && parts.pitchLines !== 'all' ? { lines: parts.pitchLines } : {}),
    ...(parts.gridSize ? { gridSize: { w: parts.gridSize[0], h: parts.gridSize[1] } } : {}),
    sizes: 2,
  };
}

// ---------------------------------------------------------------------------
// The drills (45). Ages 6-14. The first 25 are reviewed; the last 20 (batch 1 of the bigger
// catalogue, plan section 13.12 #32: warm-ups and small-sided games / rondos) wait for the
// owner's review.
// ---------------------------------------------------------------------------

export const STARTER_DRILL_DEFS: StarterDrillDef[] = [
  {
    id: 'starter_gate_tag',
    category: 'warmup',
    minutes: 10,
    players: [6, 16],
    ages: [6, 8],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [10, 'kartiota', 'cones'], [2, 'kiinniottajien liiviä', 'bibs for the taggers']],
    diagram: diagram('grid', {
      zones: [[6, 10, 56, 80]],
      cones: [[17, 30], [25, 30], [43, 30], [51, 30], [30, 52], [38, 52], [17, 72], [25, 72], [43, 72], [51, 72]],
      balls: [[14, 42], [32, 17], [54, 57], [38, 79], [18, 83]],
      coaches: [[34, 95]],
      a: [[12, 46], [30, 20], [56, 60], [36, 82], [16, 86]],
      b: [[34, 60], [56, 20]],
      run: [[[34, 63], [36, 78]], [[53, 20], [36, 20]]],
      drib: [[[14, 44], [21, 26]], [[54, 58], [47, 76]]],
    }),
    fi: {
      name: 'Porttihippa',
      description:
        'Jokaisella on pallo, ja kentällä on kartioista tehtyjä portteja. Pelaajat yrittävät kuljettaa pallon mahdollisimman monen portin läpi. Kaksi kiinniottajaa (liivit, ei palloa) jahtaa heitä ja yrittää koskettaa. Kiinni jäänyt jää seisomaan jalat haarallaan ja pallo käsissä. Vapaa pelaaja vapauttaa hänet kuljettamalla pallon jalkojen välistä. Vaihda kiinniottajat minuutin välein.',
      coachingPoints: ['Pidä pallo lähellä, pienet kosketukset', 'Katse ylös: missä on vapaa portti ja missä kiinniottaja', 'Suunnanmuutos heti portin jälkeen'],
      easier: 'Yksi kiinniottaja ja enemmän portteja. Kiinniottajat kävelevät.',
      harder: 'Kolme kiinniottajaa ja vähemmän portteja. Portin läpi vain heikommalla jalalla.',
    },
    en: {
      name: 'Gate tag',
      description:
        'Everyone has a ball, and the area has gates made of cones. Players try to dribble the ball through as many gates as they can. Two taggers (bibs, no ball) chase them and try to touch them. A tagged player stays standing with legs apart, holding the ball. A free player sets them free by dribbling the ball between their legs. Change the taggers every minute.',
      coachingPoints: ['Keep the ball close, small touches', 'Eyes up: where is a free gate, where is a tagger', 'Change direction right after the gate'],
      easier: 'One tagger and more gates. The taggers walk.',
      harder: 'Three taggers and fewer gates. Through a gate with the weaker foot only.',
    },
  },
  {
    id: 'starter_traffic_lights',
    category: 'warmup',
    minutes: 10,
    players: [4, 20],
    ages: [6, 8],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones'], [3, 'kartiota (punainen, keltainen, vihreä)', 'cones (red, yellow, green)']],
    diagram: diagram('grid', {
      zones: [[8, 12, 52, 72]],
      cones: [[8, 12], [60, 12], [8, 84], [60, 84]],
      colorCones: [[42, 95, 'red'], [46.5, 95, 'gold'], [51, 95, 'green']],
      balls: [[20, 23], [46, 19], [32, 43], [50, 49], [18, 61], [42, 69]],
      coaches: [[34, 94]],
      a: [[18, 26], [44, 22], [30, 46], [52, 52], [16, 64], [40, 72]],
      drib: [[[20, 25], [28, 34]], [[50, 51], [44, 40]], [[18, 63], [26, 54]]],
    }),
    fi: {
      name: 'Liikennevalot',
      description:
        'Kaikki kuljettavat omaa palloaan alueella. Valmentaja huutaa värin: vihreä = kuljeta reippaasti, keltainen = hidasta ja kuljeta varovasti, punainen = pysäytä pallo jalkapohjalla ja seiso paikallasi. Valmentaja voi samalla nostaa samanvärisen kartion. Lisää värejä, kun homma sujuu, esim. sininen = vaihda suuntaa, violetti = kuljeta heikommalla jalalla.',
      coachingPoints: ['Pallon pysäytys jalkapohjalla', 'Vauhdin hidastuessa pienempiä kosketuksia', 'Kuuntele ja katse ylös'],
      easier: 'Vain kolme väriä ja isompi alue. Näytä väri myös kädellä.',
      harder: 'Lisää värejä ja vaihda nopeammin. Punaisella pysäytys heikommalla jalalla.',
    },
    en: {
      name: 'Traffic lights',
      description:
        'Everyone dribbles their own ball in the area. The coach calls a colour: green = dribble fast, yellow = slow down and dribble carefully, red = stop the ball with the sole and stand still. The coach can hold up a cone of the same colour at the same time. Add colours once it goes well, e.g. blue = change direction, purple = dribble with the weaker foot.',
      coachingPoints: ['Stop the ball with the sole', 'Smaller touches as the speed drops', 'Listen, eyes up'],
      easier: 'Only three colours and a bigger area. Show the colour with your hand too.',
      harder: 'More colours, called faster. On red, stop the ball with the weaker foot.',
    },
  },
  {
    id: 'starter_king_of_the_box',
    category: 'technical',
    minutes: 10,
    players: [6, 16],
    ages: [6, 11],
    focus: ['dribbling', 'defending'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[14, 20, 40, 60]],
      cones: [[14, 20], [54, 20], [14, 80], [54, 80]],
      balls: [[24, 27], [42, 29], [34, 47], [22, 63], [44, 65], [38, 33]],
      coaches: [[34, 92]],
      a: [[22, 30], [44, 32], [32, 50], [20, 66], [46, 68], [36, 36]],
      drib: [[[24, 29], [30, 40]], [[44, 66], [36, 58]]],
    }),
    fi: {
      name: 'Laatikon kuningas',
      description:
        'Kaikki kuljettavat palloa pienellä alueella. Samalla suojataan omaa palloa ja yritetään potkaista muiden palloja ulos alueelta. Jos oma pallo menee ulos, se haetaan ja tehdään jokin pieni tehtävä (esim. 5 pomputusta) ennen paluuta. Kierros kestää esimerkiksi 60–90 sekuntia. Kenen pallo ei käynyt kertaakaan ulkona?',
      coachingPoints: ['Vartalo pallon ja vastustajan väliin', 'Pallo vastustajasta kauempana olevalla jalalla', 'Pidä katse ylhäällä, etsi tilaa'],
      easier: 'Isompi alue. Ulos mennyt palaa heti ilman tehtävää.',
      harder: 'Pienempi alue ja pidempi kierros. Vain heikompi jalka.',
    },
    en: {
      name: 'King of the box',
      description:
        'Everyone dribbles a ball in a small area, protecting their own ball and trying to knock the others\' balls out of the area. If your ball goes out, fetch it and do a small task (e.g. 5 juggles) before coming back. A round lasts, for example, 60–90 seconds. Whose ball never went out?',
      coachingPoints: ['Body between the ball and the opponent', 'Keep the ball on the foot away from the opponent', 'Head up, look for space'],
      easier: 'A bigger area. A player whose ball went out comes straight back, no task.',
      harder: 'A smaller area and a longer round. Weaker foot only.',
    },
  },
  {
    id: 'starter_sharks_and_fish',
    category: 'technical',
    minutes: 10,
    players: [6, 16],
    ages: [6, 8],
    focus: ['dribbling', 'defending'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones'], [2, 'liiviä', 'bibs']],
    // Theme: the Finnish playground game "Kuka pelkää mustaa miestä?", as "Kuka pelkää puolustajaa?".
    // The id keeps its first name (ids never change).
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[14, 36.2, 40, 57.1]],
      cones: [[14, 36.2], [54, 36.2], [14, 93.3], [54, 93.3]],
      balls: [[20.5, 86], [27, 86], [33.5, 86], [40, 86], [46.5, 86], [53, 86]],
      coaches: [[6, 65]],
      a: [[18, 89], [24.5, 89], [31, 89], [37.5, 89], [44, 89], [50.5, 89]],
      b: [[27, 66], [43, 62]],
      run: [[[27, 64], [22, 58]], [[43, 60], [41, 54]]],
      drib: [[[20.5, 84], [17, 41]], [[40, 84], [45, 41]]],
    }),
    fi: {
      name: 'Kuka pelkää puolustajaa?',
      description:
        'Pelaajat seisovat alueen toisessa päädyssä, jokaisella pallo. Puolustajat (liivit, ei palloa) ovat keskellä ja huutavat: "Kuka pelkää puolustajaa?" Pelaajat lähtevät liikkeelle ja pyrkivät kuljettamaan pallon alueen toiseen päätyyn. Puolustajat yrittävät voittaa pallon tai potkaista sen ulos. Pallon menettänyt vie pallonsa sivuun ja on seuraavalla kierroksella puolustaja. Viimeinen pallon kanssa perille päässyt voittaa ja aloittaa uuden pelin puolustajana.',
      coachingPoints: ['Kuljeta tilaan, pois puolustajista', 'Hämäys ja rytminvaihdos', 'Puolustaja: mene lähelle ja odota hetki, älä pelaa itseäsi ulos'],
      easier: 'Yksi puolustaja ja leveämpi alue. Kiinnijäämiseen riittää puolustajan kosketus palloon.',
      harder: 'Enemmän puolustajia alussa tai kapeampi alue. Pallo pysäytetään päätyrajalle.',
    },
    en: {
      name: 'Who\'s afraid of the defender?',
      description:
        'The players stand at one end of the area, each with a ball. The defenders (bibs, no ball) are in the middle and call out: "Who\'s afraid of the defender?" The players set off and try to dribble the ball to the other end of the area. The defenders try to win a ball or kick it out. A player who loses the ball puts it aside and is a defender in the next round. The last player to get across with the ball wins and starts the new game as the defender.',
      coachingPoints: ['Dribble into space, away from the defenders', 'A feint and a change of rhythm', 'Defender: get close and wait a moment, do not take yourself out of the play'],
      easier: 'One defender and a wider area. A touch on the ball by the defender is enough to catch a player.',
      harder: 'More defenders at the start or a narrower area. The ball must be stopped on the end line.',
    },
  },
  {
    id: 'starter_dribble_and_shoot',
    category: 'finishing',
    minutes: 10,
    players: [4, 12],
    ages: [6, 11],
    focus: ['shooting', 'dribbling'],
    equipment: [[1, 'maali', 'goal'], [6, 'kartiota', 'cones'], [6, 'palloa', 'balls']],
    diagram: diagram('half', {
      lines: [[10, 40, 58, 40]],
      cones: [[16, 66], [16, 54], [52, 66], [52, 54], [10, 40], [58, 40]],
      balls: [[22, 79], [50, 79]],
      coaches: [[62, 45]],
      pile: [[34, 86]],
      a: [[20, 82], [16.5, 89], [48, 82], [51.5, 89]],
      b: [[34, 4]],
      extra: [[20, 96, 'A'], [48, 96, 'A']],
      drib: [[[22, 77], [27, 47]]],
      phases: [
        { at: { p1: [25, 48], ball1: [27, 45] }, pass: [[[27, 44], [32, 7]]] },
        { at: { ball1: [31, 3], p5: [29, 5], p2: [20, 82] }, drib: [[[50, 77], [41, 47]]] },
      ],
    }),
    fi: {
      name: 'Kuljetus ja laukaus',
      description:
        'Kaksi jonoa maalin edessä. Pelaaja kuljettaa vuorollaan ripeästi kartioiden sisäpuolelta ja laukaisee maaliin ennen merkittyä rajaa. Hae pallo ja mene toisen jonon perään. Jonot vuorottelevat, jotta maalivahti ehtii mukaan.',
      coachingPoints: ['Katse ylös ennen laukausta: havainnoi maalivahdin sijainti', 'Tukijalka pallon viereen', 'Laukaus sisäsyrjällä tai jalkapöydällä, ei varpailla'],
      easier: 'Raja lähemmäs maalia. Aluksi ilman maalivahtia.',
      harder: 'Laukaus heikommalla jalalla. Puolustaja lähtee perään viimeiseltä kartiolta.',
    },
    en: {
      name: 'Dribble and shoot',
      description:
        'Two lines in front of the goal. In turn a player dribbles briskly inside the cones and shoots before the marked line. Fetch your ball and join the other line. The lines take turns so the goalkeeper has time to get set.',
      coachingPoints: ['Look up before the shot: see where the goalkeeper is', 'Standing foot next to the ball', 'Strike with the inside or the laces, not the toes'],
      easier: 'Move the line closer to the goal. No goalkeeper at first.',
      harder: 'Shoot with the weaker foot. A defender chases from the last cone.',
    },
  },
  {
    id: 'starter_1v1_small_goals',
    category: 'small_sided_game',
    minutes: 10,
    players: [4, 12],
    ages: [6, 11],
    focus: ['attacking', 'defending'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[19, 41.9, 30, 38.1]],
      cones: [[19, 41.9], [49, 41.9], [19, 80], [49, 80]],
      goals: [[34, 41.9], [34, 80]],
      balls: [[29.5, 61.5]],
      coaches: [[11, 60]],
      pile: [[5.5, 60]],
      a: [[27, 64], [12, 71], [12, 76], [12, 81]],
      b: [[40, 56], [56, 47], [56, 52], [56, 57]],
      pass: [[[13.5, 61], [25, 63]]],
      run: [[[40, 58], [33, 57]]],
      drib: [[[29, 62], [33, 46]]],
    }),
    fi: {
      name: '1v1 pikkumaaleihin',
      description:
        'Kaksi joukkuetta jonoissa kentän sivuilla, kumpikin puolustaa omaa pikkumaaliaan. Valmentaja syöttää pallon kentälle, ja kummastakin jonosta lähtee yksi pelaaja. Pallon saanut hyökkää, toinen puolustaa. Peli päättyy maaliin tai kun pallo menee ulos. Seuraava pari lähtee heti liikkeelle.',
      coachingPoints: ['Ensimmäinen kosketus eteenpäin, kohti maalia', 'Hyökkääjä: hämää ja mene ohi rytminvaihdoksella', 'Puolustaja: mene nopeasti lähelle, sitten hidasta ja odota'],
      easier: 'Syötä pallo selvästi lähemmäs hyökkääjää. Isommat maalit.',
      harder: 'Pallo keskelle, jolloin siitä kamppaillaan. Aikaraja 6 sekuntia.',
    },
    en: {
      name: '1v1 to small goals',
      description:
        'Two teams in lines on the sides, each defending its own small goal. The coach plays a ball in, and one player from each line goes. Whoever gets the ball attacks, the other defends. It ends with a goal or when the ball goes out. The next pair sets off at once.',
      coachingPoints: ['First touch forward, towards the goal', 'Attacker: feint and go past with a change of rhythm', 'Defender: close down fast, then slow down and wait'],
      easier: 'Play the ball clearly to the attacker, ahead of the defender. Bigger goals.',
      harder: 'Play the ball into the middle so both fight for it. A 6-second limit.',
    },
  },
  {
    id: 'starter_3v3_four_goals',
    category: 'small_sided_game',
    minutes: 15,
    players: [6, 12],
    ages: [6, 11],
    focus: ['small_sided', 'attacking'],
    equipment: [[4, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [4, 'liiviä', 'bibs'], [4, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[9, 41.9, 50, 38.1]],
      cones: [[9, 41.9], [59, 41.9], [9, 80], [59, 80]],
      goals: [[21, 41.9], [47, 41.9], [21, 80], [47, 80]],
      balls: [[35.6, 65.2]],
      coaches: [[4, 61]],
      pile: [[4, 69]],
      a: [[20, 72], [38, 66], [50, 74]],
      b: [[24, 52], [44, 50], [34, 58]],
      pass: [[[35, 65.6], [23, 71], 0, 1]],
      drib: [[[20, 69], [20, 46], 0, 2]],
    }),
    fi: {
      name: '3v3 neljään pikkumaaliin',
      description:
        'Kaksi joukkuetta, kummallakin kaksi pikkumaalia puolustettavana. Maalin saa tehdä kumpaan tahansa vastustajan maaliin. Kun toinen maali on tukossa, peli käännetään toiseen maaliin. Leveä alue houkuttelee kääntämään pelin toiselle laidalle. Pelit 3–4 minuuttia. Kentän ulkopuolella on varapalloja, jotta peli jatkuu nopeasti.',
      coachingPoints: ['Katso, kumpi maali on vapaa, ja käännä peli sinne', 'Leveys: yksi pelaaja kummallakin laidalla', 'Pallon menetyksen jälkeen kohti omia maaleja'],
      easier: 'Isompi kenttä ja leveämmät maalit.',
      harder: 'Pienempi kenttä. Maali kelpaa vasta kolmen syötön jälkeen. Maalit väärinpäin.',
    },
    en: {
      name: '3v3 to four goals',
      description:
        'Two teams, each defending two small goals. You can score in either of the opponents\' goals. When one goal is blocked, switch the play to the other one. The wide area invites switching the play to the other side. Games of 3–4 minutes. Spare balls outside the area keep the game going.',
      coachingPoints: ['See which goal is free, and switch the play there', 'Width: one player on each side', 'After losing the ball, get back towards your own goals'],
      easier: 'A bigger pitch and wider goals.',
      harder: 'A smaller pitch. A goal counts only after three passes. Goals turned to face away from the pitch.',
    },
  },
  {
    id: 'starter_dribble_slalom',
    category: 'technical',
    minutes: 10,
    players: [4, 16],
    ages: [6, 11],
    focus: ['dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [12, 'kartiota', 'cones']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      cones: [[22, 41.9], [22, 46.7], [22, 51.4], [22, 56.2], [22, 61], [46, 41.9], [46, 46.7], [46, 51.4], [46, 56.2], [46, 61]],
      balls: [[24.5, 67.5], [48.5, 67.5]],
      coaches: [[34, 52]],
      pile: [[34, 75]],
      a: [[22, 70], [22, 74.5], [22, 79], [46, 70], [46, 74.5], [46, 79]],
      drib: [{ from: [22, 66.5], via: [[26.5, 61], [17.5, 56.2], [26.5, 51.4], [17.5, 46.7], [26.5, 41.9], [24, 35.5]], to: [17, 36.5], n: 1 }, [[11, 41], [11, 68], 0, 2], { from: [46, 66.5], via: [[41.5, 61], [50.5, 56.2], [41.5, 51.4], [50.5, 46.7], [41.5, 41.9], [44, 35.5]], to: [51, 36.5] }, [[57, 41], [57, 68]]],
    }),
    fi: {
      name: 'Pujottelu ja käännös',
      description:
        'Vähintään kaksi kartiorataa. Pelaaja pujottelee kartioiden välistä, kääntyy viimeisen kartion jälkeen ja kuljettaa suoraan takaisin jonon perään. Vaihda välillä kuljetustapaa: vain oikea jalka, vain vasen, vain ulkosyrjä, jalkapohjavedot. Lopuksi rata kilpailuna jonojen kesken.',
      coachingPoints: ['Kosketus joka kartion välissä', 'Käytä jalan sisä- ja ulkosyrjää', 'Käännöksessä pallo mukaan yhdellä kosketuksella'],
      easier: 'Kartiot harvemmassa tai pujottelu kävellen. Jalan saa valita itse.',
      harder: 'Kartiot tiheämmin ja aika otetaan. Sovittu käännös, esim. Cruyff.',
    },
    en: {
      name: 'Slalom and turn',
      description:
        'Two or more cone lanes. A player dribbles through the cones, turns after the last one and dribbles straight back to the end of the line. Change the way now and then: right foot only, left foot only, outside of the foot, sole rolls. Finish with a race between the lines.',
      coachingPoints: ['A touch between every pair of cones', 'Use the inside and the outside of the foot', 'Take the ball with you in one touch when turning'],
      easier: 'Cones further apart, or walk the slalom. Players choose the foot.',
      harder: 'Cones closer together, timed. A set turn, e.g. a Cruyff.',
    },
  },
  {
    id: 'starter_throw_and_control',
    category: 'technical',
    minutes: 10,
    players: [2, 20],
    ages: [6, 8],
    focus: ['passing'],
    equipment: [[1, 'pallo / pari', 'ball per pair']],
    diagram: diagram('grid', {
      balls: [[22, 25], [50, 25], [22, 63]],
      coaches: [[62, 52]],
      a: [[20, 22], [48, 22], [20, 60]],
      b: [[20, 46], [48, 46], [20, 84]],
      pass: [[[20, 26], [20, 42], 0.25], [[48, 26], [48, 42], 0.25], [[20, 64], [20, 80], 0.25]],
    }),
    fi: {
      name: 'Heitä ja ota haltuun',
      description:
        'Parit seisovat paikallaan noin 5 metrin päässä toisistaan. Toinen heittää pallon, toinen ottaa sen haltuun ja syöttää takaisin maata pitkin. 10 heiton jälkeen vaihto. Haltuunotto ensin jalan sisäsyrjällä, sitten reidellä ja jalkapöydällä. Etäisyyttä voi kasvattaa. (Liikkeessä tehtävä versio: Heitot ja haltuunotot liikkeessä.)',
      coachingPoints: ['Liiku ajoissa pallon tulolinjalle', 'Pehmeä kosketus: jalka "antaa periksi"', 'Pallo pysähtyy lähelle, sitten heti syöttö'],
      easier: 'Lyhyempi matka ja heitto alakautta. Haltuunotto sisäsyrjällä.',
      harder: 'Pidempi matka ja korkeampi heitto. Haltuunotto ja syöttö heikommalla jalalla.',
    },
    en: {
      name: 'Throw and control',
      description:
        'Pairs stand still about 5 metres apart. One throws the ball, the other controls it and passes it back along the ground. Swap after 10 throws. Control first with the inside of the foot, then with the thigh and the laces. The distance can be made longer. (On the move: Throw and control on the move.)',
      coachingPoints: ['Get in line with the ball in time', 'Soft touch: the foot "gives"', 'Ball stops close, then pass at once'],
      easier: 'A shorter distance and an underarm throw. Control with the inside of the foot.',
      harder: 'A longer distance and a higher throw. Control and pass with the weaker foot.',
    },
  },
  {
    id: 'starter_passing_gates',
    category: 'technical',
    minutes: 10,
    players: [4, 20],
    ages: [9, 11],
    focus: ['passing'],
    equipment: [[1, 'pallo / pari', 'ball per pair'], [10, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[6, 10, 56, 80]],
      cones: [[20, 30], [26, 30], [42, 26], [48, 26], [32, 52], [38, 52], [18, 72], [24, 72], [44, 74], [50, 74]],
      balls: [[25, 37.5], [37, 59.5], [49, 81.5]],
      coaches: [[34, 95]],
      a: [[23, 40], [23, 18], [35, 62], [35, 42], [47, 84], [47, 64]],
      pass: [[[23, 38], [23, 22]], [[35, 60], [35, 45]], [[47, 82], [47, 68]]],
    }),
    fi: {
      name: 'Syöttöportit',
      description:
        'Parit liikkuvat alueella, jossa on kartioportteja. Pari syöttää pallon portin läpi toisilleen ja siirtyy sitten seuraavalle vapaalle portille. Laske, montako porttia pari ehtii minuutissa.',
      coachingPoints: ['Syöttö maata pitkin, nilkka lukittuna', 'Vastaanotto suuntaan, jossa on seuraava portti', 'Puhu parille: "tänne!"'],
      easier: 'Isommat portit ja vapaa kosketusmäärä.',
      harder: 'Syöttö portin läpi yhdellä kosketuksella tai heikommalla jalalla. Pari passiivista puolustajaa porttien väliin.',
    },
    en: {
      name: 'Passing gates',
      description:
        'Pairs move around an area with cone gates. The pair passes the ball through a gate to each other, then moves on to the next free gate. Count how many gates the pair manages in a minute.',
      coachingPoints: ['Pass along the ground, ankle locked', 'Receive towards the next gate', 'Talk to your partner: "here!"'],
      easier: 'Bigger gates and free touches.',
      harder: 'Pass through a gate first time or with the weaker foot. A couple of passive defenders between the gates.',
    },
  },
  {
    id: 'starter_passing_triangle',
    category: 'technical',
    minutes: 10,
    players: [4, 12],
    ages: [9, 14],
    focus: ['passing'],
    equipment: [[3, 'kartiota / kolmio', 'cones per triangle'], [1, 'pallo / kolmio', 'ball per triangle']],
    diagram: diagram('grid', {
      cones: [[34, 25], [17, 72], [51, 72]],
      balls: [[36.5, 21]],
      coaches: [[62, 8]],
      a: [[34, 18], [34, 10], [12, 78], [56, 78]],
      pass: [[[33, 22], [14, 74.5]]],
      run: [[[30, 17], [7, 82], 0.25]],
      phases: [
        { at: { ball1: [14.5, 75], p1: [8, 85], p2: [34, 18] }, pass: [[[16, 79], [52, 79]]], run: [[[12, 82], [59, 85], 0.3]] },
        { at: { ball1: [53.5, 76], p3: [61, 85], p1: [12, 78] }, pass: [[[54, 75], [36, 22]]], run: [[[60, 77], [38, 12], 0.25]] },
      ],
    }),
    fi: {
      name: 'Syöttökolmio',
      description:
        'Kolme kartiota kolmioksi noin 10 metrin välein, yhdellä kartiolla kaksi pelaajaa. Syötä seuraavalle kartiolle ja juokse syöttösi perään. Vaihda suuntaa parin minuutin välein.',
      coachingPoints: ['Avaa vartalo, ennen kuin vastaanotat syötön', 'Ensimmäinen kosketus valmiiksi oikeaan suuntaan', 'Syötön jälkeen heti liikkeelle'],
      easier: 'Lyhyemmät välit ja vapaa kosketusmäärä.',
      harder: 'Kaksi kosketusta: vastaanotto kauemmalla jalalla suuntaan, sitten syöttö. Toinen pallo samaan kolmioon.',
    },
    en: {
      name: 'Passing triangle',
      description:
        'Three cones in a triangle about 10 metres apart, two players at one cone. Pass to the next cone and follow your pass. Change direction every couple of minutes.',
      coachingPoints: ['Open your body before you receive the pass', 'First touch already in the right direction', 'Move right after your pass'],
      easier: 'Shorter distances and free touches.',
      harder: 'Two touches: receive on the far foot towards the next cone, then pass. A second ball in the same triangle.',
    },
  },
  {
    id: 'starter_rondo_4v1',
    category: 'rondo',
    minutes: 10,
    players: [5, 15],
    ages: [9, 14],
    focus: ['passing'],
    equipment: [[4, 'kartiota / ruutu', 'cones per square'], [1, 'liivi / ruutu', 'bib per square'], [2, 'palloa / ruutu', 'balls per square']],
    diagram: diagram('grid', {
      gridSize: [12, 12],
      zones: [[11.3, 16.7, 45.3, 66.7]],
      cones: [[11.3, 16.7], [56.6, 16.7], [11.3, 83.4], [56.6, 83.4]],
      balls: [[14.7, 46.6]],
      coaches: [[60, 92]],
      pile: [[52, 93]],
      a: [[11.3, 50], [56.6, 50], [34, 16.7], [34, 83.4]],
      b: [[34, 50]],
      pass: [[[13.6, 45.9], [30.6, 19.5]]],
      run: [[[34, 47.3], [40.7, 36.2]]],
      phases: [
        { at: { ball1: [34, 20.9], p5: [38.5, 37.5] }, pass: [[[37.3, 19.5], [54.3, 45.9]]], run: [[[39.6, 38.9], [46.4, 45.9]]] },
        { at: { ball1: [53.2, 50], p5: [45.3, 44.5] }, pass: [[[54.3, 54.2], [37.3, 80.6]]] },
      ],
    }),
    fi: {
      name: 'Rondo 4v1',
      description:
        'Neljä pelaajaa ruudun reunoilla, yksi keskellä. Reunapelaajat pitävät palloa, keskimmäinen yrittää riistää. Kun keskimmäinen koskee palloon, virheen tehnyt menee keskelle. Ruutu noin 8 x 8 metriä; pienennä, kun sujuu.',
      coachingPoints: ['Liiku reunalla niin, että sinulle on syöttölinja', 'Syötä kaverin kauempaan jalkaan', 'Pallo liikkeessä, vähän kosketuksia'],
      easier: 'Isompi ruutu (10 x 10 m) tai 5v1. Kolme kosketusta.',
      harder: 'Pienempi ruutu ja kaksi kosketusta. Syöttö ei saa kulkea ruudun yli ilmassa.',
    },
    en: {
      name: 'Rondo 4v1',
      description:
        'Four players on the sides of a square, one in the middle. The outside players keep the ball, the middle one tries to win it. When the middle player touches the ball, whoever made the mistake goes in. Square about 8 x 8 metres; make it smaller as it gets easier.',
      coachingPoints: ['Move along your side so there is a passing line to you', 'Pass to your team-mate\'s far foot', 'Keep the ball moving, few touches'],
      easier: 'A bigger box (10 x 10 m) or 5v1. Three touches.',
      harder: 'A smaller box and two touches. No passes in the air.',
    },
  },
  {
    id: 'starter_1v1_end_line',
    category: 'technical',
    minutes: 10,
    players: [4, 12],
    ages: [9, 14],
    focus: ['dribbling', 'defending', 'attacking'],
    equipment: [[6, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[22, 38.1, 24, 38.1]],
      cones: [[22, 38.1], [46, 38.1], [22, 76.2], [46, 76.2]],
      balls: [[34, 41.9]],
      coaches: [[10, 57]],
      pile: [[44, 34]],
      a: [[34, 68.6], [29.6, 79.1], [38.4, 79.1]],
      b: [[34, 40]],
      extra: [[34, 83.5, 'A']],
      pass: [[[34, 42.6], [34, 66.7]]],
      run: [[[36.2, 41], [36.2, 52.4]]],
      phases: [
        { at: { p4: [35.1, 53.3], ball1: [34.5, 67.2] }, run: [[[36.2, 54.8], [37.8, 58.1]]], drib: [{ from: [35.1, 66.2], via: [[41.1, 58.1]], to: [41.6, 41.9] }] },
        { at: { p1: [41.6, 41], ball1: [42.7, 38.6], p4: [38.4, 47.6] } },
      ],
    }),
    fi: {
      name: '1v1 päätyrajan yli',
      description:
        'Puolustaja syöttää pallon hyökkääjälle ja lähtee heti vastaan. Hyökkääjä yrittää kuljettaa pallon hallitusti puolustajan päätyrajan yli. Puolustaja voittaa, jos saa riistettyä pallon tai potkaisee sen ulos. Roolit vaihtuvat: hyökkääjästä tulee seuraava puolustaja. Painopiste on hyökkääjän ohituksessa (puolustajan työhön keskittyy Puolustaminen 1v1 kaistalla).',
      coachingPoints: ['Hyökkääjä: kuljeta vauhdilla kohti puolustajaa ja ohita rytminvaihdoksin, kun puolustaja pysähtyy', 'Hyökkääjä: ohituksen jälkeen kiihdytys, pallo mukana', 'Puolustaja: älä pelaa itseäsi ulos syöksymällä'],
      easier: 'Leveämpi alue. Puolustaja lähtee vasta hyökkääjän ensimmäisestä kosketuksesta.',
      harder: 'Kapeampi alue ja aikaraja 5 sekuntia. Pallo pysäytetään päätyrajalle.',
    },
    en: {
      name: '1v1 over the end line',
      description:
        'The defender passes to the attacker and closes down at once. The attacker tries to dribble the ball under control over the defender\'s end line. The defender wins by winning the ball or kicking it out. Roles change: the attacker becomes the next defender. The focus is on the attacker beating the defender (1v1 defending in a lane focuses on the defender).',
      coachingPoints: ['Attacker: dribble at speed towards the defender and go past with a change of rhythm when they stop', 'Attacker: accelerate after beating the defender, ball with you', 'Defender: do not take yourself out of the play by diving in'],
      easier: 'A wider area. The defender goes only on the attacker\'s first touch.',
      harder: 'A narrower area and a 5-second limit. The ball must be stopped on the end line.',
    },
  },
  {
    id: 'starter_2v1_to_goal',
    category: 'finishing',
    minutes: 10,
    players: [6, 12],
    ages: [9, 14],
    focus: ['attacking', 'shooting'],
    equipment: [[1, 'maali', 'goal'], [4, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('half', {
      balls: [[26, 67]],
      coaches: [[62, 45]],
      pile: [[35, 79]],
      a: [[24, 70], [46, 70]],
      b: [[34, 4], [34, 30]],
      extra: [[20.5, 77, 'A'], [49.5, 77, 'A'], [24, 84, 'A'], [46, 84, 'A']],
      run: [[[46, 66], [46, 52]], [[33, 33], [30, 37]]],
      drib: [[[24, 66], [26, 50]]],
      phases: [
        { at: { p1: [25, 50], ball1: [27.5, 46.5], p2: [46, 52], p4: [30, 36] }, pass: [[[28, 45.5], [45, 37]]], run: [[[46, 48], [46, 40]]] },
        { at: { ball1: [45, 35], p2: [46, 39], p1: [27, 44], p4: [37, 34] }, pass: [[[45, 34], [37, 7]]] },
        { at: { ball1: [38, 3], p3: [30, 5], p2: [45, 32] } },
      ],
    }),
    fi: {
      name: '2v1 maalille',
      description:
        'Kaksi hyökkääjää ja yksi puolustaja, maalissa maalivahti. Hyökkääjät lähtevät keskiympyrän tasolta. Pallollinen kuljettaa kohti puolustajaa. Jos puolustaja lähtee kohti pallollista, syöttö kaverille → laukaus kohti maalia. Jos puolustaja jää peittämään syöttöä, pallollinen jatkaa itse ja laukoo.',
      coachingPoints: ['Kuljeta suoraan puolustajaa kohti, jotta hän joutuu valitsemaan', 'Pallottoman hyökkääjän sijoittuminen leveälle ja vapaaseen tilaan', 'Syötä oikealla hetkellä: kun puolustaja sitoutuu / tekee aloitteen'],
      easier: 'Puolustaja lähtee myöhemmin tai on ensin passiivinen.',
      harder: 'Toinen puolustaja tulee perään (2v1+1). Laukaus 8 sekunnin sisällä.',
    },
    en: {
      name: '2v1 to goal',
      description:
        'Two attackers and one defender, a goalkeeper in goal. The attackers start from the level of the centre circle. The player on the ball dribbles at the defender. If the defender goes to the ball carrier, pass to the partner, who shoots. If the defender stays to cover the pass, the ball carrier keeps going and shoots.',
      coachingPoints: ['Dribble straight at the defender so they must choose', 'The attacker without the ball takes a wide position in free space', 'Pass at the right moment: when the defender commits / makes the first move'],
      easier: 'The defender starts later or is passive at first.',
      harder: 'A second defender chases from behind (2v1+1). Shoot within 8 seconds.',
    },
  },
  {
    id: 'starter_one_two_and_shoot',
    category: 'finishing',
    minutes: 10,
    players: [5, 12],
    ages: [9, 14],
    focus: ['shooting', 'passing'],
    equipment: [[1, 'maali', 'goal'], [3, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('half', {
      cones: [[34, 66], [22, 44]],
      balls: [[36, 71]],
      coaches: [[58, 40]],
      pile: [[40, 77]],
      a: [[34, 74], [30.5, 81], [34, 88]],
      b: [[34, 4]],
      n: [[22, 38]],
      extra: [[30.5, 95, 'A']],
      pass: [[[33, 70], [24, 42]]],
      run: [[[37, 70], [37, 52]]],
      phases: [
        { at: { ball1: [24, 41], p1: [37, 52] }, pass: [[[24, 39], [35, 33]]], run: [[[37, 50], [37, 36]]] },
        { at: { ball1: [36, 33], p1: [37, 36] }, pass: [[[36, 32], [31.5, 5]]] },
        { at: { ball1: [31, 2], p4: [36, 5], p1: [38, 30], p2: [34, 74], p3: [30.5, 81] } },
      ],
    }),
    fi: {
      name: 'Seinäsyöttö ja laukaus',
      description:
        'Jono maalin edessä ja yksi seinäpelaaja sivussa. Pelaaja syöttää seinälle ja juoksee ohi. Seinä syöttää pallon hyökkääjälle eteen, ja hyökkääjä pyrkii laukomaan suoraan tai mahdollisimman vähin kosketuksin. Seinäpelaajaa vaihdetaan muutaman vuoron jälkeen tai kierrätetään. Tee sama myös toiselta puolelta (vasen ja oikea jalka).',
      coachingPoints: ['Syötä ja lähde heti liikkeelle', 'Seinä: palauta pallo juoksijan eteen', 'Laukaus sijoittamalla alakulmiin, ei kohti maalivahtia'],
      easier: 'Seinä ottaa pallon ensin haltuun. Laukaus vapailla kosketuksilla.',
      harder: 'Seinäsyöttö ja laukaus suoraan. Passiivinen puolustaja seinäsyöttäjän selkäpuolella.',
    },
    en: {
      name: 'One-two and shoot',
      description:
        'A line in front of the goal and one wall player to the side. The player passes to the wall and runs past. The wall plays the ball into the attacker\'s path, and the attacker tries to shoot first time or with as few touches as possible. Change the wall player after a few turns, or rotate the role. Do the same from the other side too (left and right foot).',
      coachingPoints: ['Pass and move at once', 'Wall: play the ball back into the runner\'s path', 'Place the shot in the bottom corners, not at the goalkeeper'],
      easier: 'The wall player controls the ball first. Free touches before the shot.',
      harder: 'First-time wall pass and first-time shot. A passive defender behind the wall player.',
    },
  },
  {
    id: 'starter_receive_and_turn',
    category: 'technical',
    minutes: 10,
    players: [3, 12],
    ages: [12, 14],
    focus: ['passing', 'dribbling'],
    equipment: [[8, 'kartiota', 'cones'], [4, 'palloa', 'balls']],
    diagram: diagram('grid', {
      cones: [[18, 14], [26, 14], [42, 14], [50, 14]],
      balls: [[36, 83]],
      coaches: [[60, 60]],
      pile: [[42, 90]],
      a: [[34, 86], [34, 52]],
      b: [[34, 42]],
      pass: [[[34, 82], [34, 56]]],
      drib: [[[36, 53], [46, 18]]],
    }),
    fi: {
      name: 'Vastaanotto ja käännös',
      description:
        'Syöttäjä, vastaanottaja ja vastaanottajan takana puolustaja (aluksi passiivinen). Vastaanottaja katsoo olan yli, ottaa pallon vastaan ja kääntyy puolustajan ohi kuljettaen jommankumman portin läpi. Roolit kiertävät. Kun käännös sujuu, puolustaja pyrkii riistämään pallon.',
      coachingPoints: ['Katso olan yli, ennen kuin vastaanotat syötön', 'Vastaanotto kauemmalla jalalla suhteessa puolustajaan, vartalo pallon ja puolustajan välissä', 'Käänny sille puolelle, jossa on tilaa'],
      easier: 'Puolustaja pysyy passiivisena ja kauempana. Syöttö hitaammin.',
      harder: 'Puolustaja yrittää täysillä alusta asti. Käännös yhdellä kosketuksella.',
    },
    en: {
      name: 'Receive and turn',
      description:
        'A passer, a receiver and a defender behind the receiver (passive at first). The receiver checks over the shoulder, receives and turns past the defender, dribbling through either gate. Roles rotate. Once the turn goes well, the defender tries to win the ball.',
      coachingPoints: ['Check over your shoulder before you receive the pass', 'Receive on the foot further from the defender, body between the ball and the defender', 'Turn to the side where there is space'],
      easier: 'The defender stays passive and further away. A slower pass.',
      harder: 'The defender goes all out from the start. Turn with one touch.',
    },
  },
  {
    id: 'starter_4v4_with_keepers',
    category: 'game',
    minutes: 20,
    players: [8, 12],
    ages: [9, 14],
    focus: ['small_sided', 'attacking', 'defending'],
    equipment: [[2, 'maalia', 'goals'], [4, 'kartiota', 'cones'], [5, 'liiviä', 'bibs'], [6, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[9, 34.3, 50, 57.1]],
      goals: [[34, 34.3], [34, 91.4]],
      balls: [[36.7, 64.8]],
      coaches: [[4, 62]],
      pile: [[44, 30.5], [44, 95.5]],
      a: [[17.9, 74.5], [50.1, 75.8], [34, 66.7], [26.9, 53.8]],
      b: [[21.5, 49.9], [46.5, 49.9], [35.8, 57.7], [42.9, 70.6]],
      gkA: [[34, 87]],
      gkB: [[34, 38.8]],
      pass: [[[34, 65.4], [27.8, 55.7]]],
      run: [[[17.9, 73.2], [14.4, 56.4]]],
    }),
    fi: {
      name: '4v4 + maalivahdit',
      description:
        '4v4 pienpeli maalivahdeilla. Pelit 4–5 minuuttia. Pelien välissä käydään läpi yksi asia, johon keskitytään seuraavassa pelissä (esim. leveys tai vastapainostus heti menetyksen jälkeen). Varapallot maalien vierellä, jotta peli jatkuu nopeasti. Maalivahti aloittaa pelin heittämällä tai syöttämällä.',
      coachingPoints: ['Leveys ja syvyys: yksi kummallakin laidalla, yksi edessä', 'Lauo, kun on paikka', 'Menetyksen jälkeen lähin pelaaja prässää välittömästi'],
      easier: 'Isompi kenttä tai jokeri, joka pelaa aina pallollisen joukkueen puolella (5v4).',
      harder: 'Pienempi kenttä tai korkeintaan kolme kosketusta.',
    },
    en: {
      name: '4v4 with goalkeepers',
      description:
        'A 4v4 small-sided game with goalkeepers. Games of 4–5 minutes. Between games, go through one thing to focus on in the next game (e.g. width, or winning the ball straight back after losing it). Spare balls next to the goals keep the game going. The goalkeeper restarts with a throw or a pass.',
      coachingPoints: ['Width and depth: one on each side, one up front', 'Shoot when you have the chance', 'After losing the ball the nearest player presses immediately'],
      easier: 'A bigger pitch or a joker who always plays on the side of the team in possession (5v4).',
      harder: 'A smaller pitch or at most three touches.',
    },
  },
  {
    id: 'starter_three_team_transition',
    category: 'game',
    minutes: 15,
    players: [9, 12],
    ages: [12, 14],
    focus: ['transitions', 'small_sided'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'liiviä (2 väriä)', 'bibs (2 colours)'], [8, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[14, 36.2, 40, 53.3]],
      goals: [[34, 36.2], [34, 89.5]],
      balls: [[35.4, 54.7]],
      coaches: [[6, 62]],
      pile: [[50, 95]],
      a: [[24, 63.5], [45.4, 59.4], [34, 56.7]],
      b: [[29.7, 49.9], [39.7, 48.5], [34, 41.7]],
      n: [[26.9, 95], [34, 95], [41.1, 95]],
      pass: [[[36.1, 56], [43.3, 58.8]]],
      run: [[[26, 92], [23, 80]]],
    }),
    fi: {
      name: 'Kolmen joukkueen siirtymäpeli',
      description:
        'Kolme kolmen hengen joukkuetta. Kaksi pelaa 3v3, kolmas odottaa päätyrajan takana. Kun maali syntyy tai pallo menee ulos, maalin päästänyt tai pallon ulos pelannut joukkue poistuu päädyn taakse. Odottava joukkue tulee heti sisään pallon kanssa ja hyökkää kentälle jäänyttä joukkuetta vastaan. Pitkä alue antaa tilaa nopeille siirtymille. Kierros 6–8 minuuttia. Laske maalit.',
      coachingPoints: ['Siirtymät nopeasti', 'Pallon riistänyt joukkue pyrkii löytämään nopeasti ajatuksen etenemiseen', 'Pallon menettänyt joukkue pyrkii heti suojelemaan maalia'],
      easier: 'Isompi kenttä. Uusi joukkue tulee sisään valmentajan syötöstä.',
      harder: 'Pienempi kenttä. Sisään tulevalla joukkueella 6 sekuntia aikaa laukaista.',
    },
    en: {
      name: 'Three-team transition game',
      description:
        'Three teams of three. Two play 3v3, the third waits behind the end line. When a goal is scored or the ball goes out, the team that conceded or put the ball out goes behind the end line. The waiting team comes straight on with the ball and attacks the team that stayed on. The long area gives room for quick transitions. Rounds of 6–8 minutes. Count the goals.',
      coachingPoints: ['Quick transitions', 'The team that wins the ball quickly looks for a way forward', 'The team that loses the ball protects its goal at once'],
      easier: 'A bigger pitch. The new team comes on with a pass from the coach.',
      harder: 'A smaller pitch. The team coming on has 6 seconds to shoot.',
    },
  },
  {
    id: 'starter_rondo_5v2',
    category: 'rondo',
    minutes: 10,
    players: [7, 14],
    ages: [12, 14],
    focus: ['passing', 'defending'],
    equipment: [[4, 'kartiota / ruutu', 'cones per square'], [2, 'liiviä / ruutu', 'bibs per square'], [2, 'palloa / ruutu', 'balls per square']],
    diagram: diagram('grid', {
      gridSize: [16, 16],
      zones: [[8.5, 12.5, 51, 75]],
      cones: [[8.5, 12.5], [59.5, 12.5], [8.5, 87.5], [59.5, 87.5]],
      balls: [[11.7, 41.2]],
      coaches: [[60, 93]],
      pile: [[52, 94]],
      a: [[8.5, 37.5], [8.5, 70], [34, 12.5], [59.5, 47.5], [40.4, 87.5]],
      b: [[29.8, 42.5], [40.4, 57.5]],
      pass: [[[10.6, 36.2], [30.8, 15]], [[37.2, 15], [56.3, 43.8]], [[57.4, 51.2], [42.5, 83.8]]],
      run: [[[29.8, 45], [38.2, 32.5]]],
    }),
    fi: {
      name: 'Rondo 5v2',
      description:
        'Viisi pelaajaa ruudun reunoilla, kaksi keskellä. Reunapelaajat pitävät palloa enintään kahdella kosketuksella. Kun keskimmäiset onnistuvat riistämään pallon, virheen tehnyt ja se, joka on ollut keskellä pisimpään, vaihtuvat. Laske syöttöjä: 10 peräkkäistä = piste. Alue noin 12 x 12 metriä.',
      coachingPoints: ['Syötä kahden puolustajan välistä, kun linja aukeaa', 'Puolustajat: toinen painaa, toinen sulkee syöttölinjan puolustajien välistä', 'Ensimmäinen kosketus pois paineesta'],
      easier: 'Isompi alue tai kolme kosketusta. Jokeri ruudun keskelle pallollisten avuksi (6v2).',
      harder: 'Pienempi alue tai yksi kosketus. Keskimmäisille piste pallon voitosta.',
    },
    en: {
      name: 'Rondo 5v2',
      description:
        'Five players on the sides of a square, two in the middle. The outside players keep the ball with two touches at most. When the middle pair manage to win the ball, the player who made the mistake and the one who has been in the middle longest swap. Count the passes: 10 in a row = a point. Area about 12 x 12 metres.',
      coachingPoints: ['Split the two defenders when the line opens', 'Defenders: one presses, the other closes the pass between them', 'First touch away from pressure'],
      easier: 'A bigger area or three touches. A joker in the middle helps the team on the ball (6v2).',
      harder: 'A smaller area or one touch. The defenders score a point for every ball won.',
    },
  },
  {
    id: 'starter_1v1_defending_channel',
    category: 'tactical',
    minutes: 10,
    players: [4, 12],
    ages: [12, 14],
    focus: ['defending'],
    equipment: [[6, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[24, 38.1, 20, 38.1]],
      cones: [[24, 38.1], [44, 38.1], [24, 76.2], [44, 76.2], [24, 57.1], [44, 57.1]],
      balls: [[34, 41.9]],
      coaches: [[12, 57]],
      pile: [[42, 33]],
      a: [[34, 69.5], [34, 81], [34, 88]],
      b: [[34, 40], [34, 32.5], [34, 25.5]],
      pass: [[[34, 42.1], [34, 67.6], 0, 1]],
      run: [[[36.9, 41], [36.9, 57.1], 0, 2]],
      drib: [[[35.4, 67.2], [39.7, 61.9], 0, 3]],
    }),
    fi: {
      name: 'Puolustaminen 1v1 kaistalla',
      description:
        'Kapea kaista (noin 10 m leveä). Puolustaja syöttää pallon hyökkääjälle ja lähtee vastaan. Hyökkääjä yrittää kuljettaa päätyrajan yli. Puolustaja onnistuu, jos voittaa pallon tai pysäyttää hyökkääjän etenemisen kahdeksi sekunniksi. Painopiste on puolustajassa: lähestyminen, asento, ajoitus.',
      coachingPoints: ['Nopea lähestyminen, viimeiset metrit lyhyin askelin', 'Matala ja sivuttainen asento, ohjaa hyökkääjä heikommalle jalalle', 'Taklaa vasta, kun pallo karkaa hyökkääjältä'],
      easier: 'Kapeampi kaista. Hyökkääjä etenee ensin puolivauhtia.',
      harder: 'Leveämpi kaista tai hyökkääjälle tukipelaaja (2v1). Pallo pitää voittaa.',
    },
    en: {
      name: '1v1 defending in a lane',
      description:
        'A narrow lane (about 10 m wide). The defender passes to the attacker and closes down. The attacker tries to dribble over the end line. The defender succeeds by winning the ball or stopping the attacker going forward for two seconds. The focus is on the defender: approach, body shape, timing.',
      coachingPoints: ['Fast approach, short steps for the last metres', 'Low and side-on, show the attacker onto the weaker foot', 'Tackle only when the ball gets away from the attacker'],
      easier: 'A narrower lane. The attacker goes at half speed at first.',
      harder: 'A wider lane or a support player for the attacker (2v1). The ball must be won.',
    },
  },
  {
    id: 'starter_dynamic_warmup_lanes',
    category: 'warmup',
    minutes: 10,
    players: [4, 24],
    ages: [9, 14],
    focus: ['warmup', 'physical'],
    equipment: [[8, 'kartiota', 'cones'], [1, 'pallo / pelaaja', 'ball per player']],
    diagram: diagram('grid', {
      gridSize: [20, 25],
      cones: [[14, 86], [28, 86], [42, 86], [56, 86], [14, 6], [28, 6], [42, 6], [56, 6]],
      coaches: [[4, 50]],
      pile: [[4, 93]],
      a: [[14, 91], [28, 91], [42, 91], [56, 91], [14, 50], [14, 97.5], [28, 97.5], [42, 97.5], [56, 97.5]],
      run: [[[14, 88], [14, 56]], [[28, 88], [28, 9]], [[42, 88], [42, 9]], [[56, 88], [56, 9]]],
    }),
    fi: {
      name: 'Lämmittelyliikkeet radoilla',
      description:
        'Pelaajat jonoissa ratojen päässä, rata noin 20 metriä. Mennään radan päähän ja hölkätään takaisin. Liikkeet: hölkkä, polvennostot, kantapäät pakaraan, sivuaskeleet, ristiaskeleet, lantion avaus ja sulku, lyhyet kiihdytykset. Lopuksi sama pallon kanssa: kuljetus ja nopeat käännökset.',
      coachingPoints: ['Aloita rauhallisesti, vauhti kasvaa vähitellen', 'Pidä ryhti, kädet mukana liikkeessä', 'Kiihdytyksissä lyhyet ja nopeat askeleet'],
      easier: 'Lyhyempi rata ja ensin kävellen. Näytä jokainen liike.',
      harder: 'Liikkeet nopeammin ja kiihdytys lopussa kilpana pareittain.',
    },
    en: {
      name: 'Warm-up movements in lanes',
      description:
        'Players in lines at the end of the lanes, a lane about 20 metres. Go to the end of the lane and jog back. Movements: jog, high knees, heels to the bottom, side steps, cross steps, hip openers and closers, short sprints. Finish the same way with a ball: dribbling and quick turns.',
      coachingPoints: ['Start easy, build the pace gradually', 'Keep good posture, arms moving with you', 'Short, quick steps in the sprints'],
      easier: 'A shorter lane, walking first. Show every movement.',
      harder: 'Quicker movements and a sprint race in pairs at the end.',
    },
  },
  {
    id: 'starter_end_zone_game',
    category: 'game',
    minutes: 15,
    players: [8, 14],
    ages: [12, 14],
    focus: ['small_sided', 'passing', 'attacking'],
    equipment: [[8, 'kartiota', 'cones'], [6, 'liiviä', 'bibs'], [4, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[8, 19, 52, 10.4], [8, 84.8, 52, 10.4]],
      cones: [[8, 19], [60, 19], [8, 29.4], [60, 29.4], [8, 84.8], [60, 84.8], [8, 95.2], [60, 95.2]],
      balls: [[36.8, 56.2]],
      coaches: [[64, 57]],
      pile: [[64, 65]],
      a: [[19.1, 69.2], [48.9, 71], [34, 58.8], [22.9, 43.2], [45.1, 38]],
      b: [[24.7, 53.6], [43.3, 51.9], [34, 39.8], [17.3, 76.2], [50.7, 79.6]],
      pass: [[[34, 57.1], [45.1, 40.6]], [[45.1, 36.3], [39.6, 24.2]]],
      run: [[[22.9, 41.5], [37.7, 24.2]]],
    }),
    fi: {
      name: 'Päätyaluepeli',
      description:
        'Kaksi joukkuetta (4v4–7v7), kummassakin päässä päätyalue. Piste tulee, kun pelaaja ottaa syötön haltuun vastustajan päätyalueella. Päätyalueelle saa juosta vasta syötön lähtiessä, siellä ei saa odottaa. Ei maalivahteja. Pelit 4–5 minuuttia.',
      coachingPoints: ['Ajoita juoksu: lähde, kun syöttäjä nostaa katseen', 'Syötä juoksun eteen, ei jalkaan', 'Leveys venyttää puolustusta ja avaa välejä'],
      easier: 'Isompi päätyalue ja jokeri, joka pelaa aina pallollisen joukkueen kanssa.',
      harder: 'Kapeampi päätyalue tai korkeintaan kolme kosketusta.',
    },
    en: {
      name: 'End zone game',
      description:
        'Two teams (4v4–7v7) with an end zone at each end. A point is scored when a player controls a pass inside the opponents\' end zone. Players may run into the end zone only as the pass is played; nobody may wait there. No goalkeepers. Games of 4–5 minutes.',
      coachingPoints: ['Time the run: go when the passer looks up', 'Pass into the run, not to the feet', 'Width stretches the defence and opens gaps'],
      easier: 'A bigger end zone and a joker, who always plays with the team in possession.',
      harder: 'A narrower end zone or at most three touches.',
    },
  },
  {
    id: 'starter_ball_routines_pairs',
    category: 'warmup',
    minutes: 15,
    players: [4, 30],
    ages: [6, 14],
    focus: ['warmup', 'passing'],
    equipment: [[1, 'pallo / pari', 'ball per pair'], [12, 'lautaskartiota', 'flat markers']],
    diagram: diagram('grid', {
      balls: [[14.5, 22], [36.5, 22], [58.5, 22]],
      markers: [[12, 26], [12, 74], [34, 26], [34, 74], [56, 26], [56, 74]],
      coaches: [[64, 50]],
      a: [[12, 20], [34, 20], [56, 20]],
      b: [[12, 80], [34, 80], [56, 80]],
      pass: [[[12, 24], [12, 71], 0, 1], [[34, 24], [34, 71], 0, 2], [[56, 50], [56, 71]]],
      run: [[[38, 21], [38, 70], 0.15]],
      drib: [[[56, 24], [56, 46], 0, 3]],
      texts: [[23, 50, '8–10 m']],
    }),
    fi: {
      name: 'Pallorutiinit pareittain',
      description:
        'Parit vastakkain noin 8–10 metrin päässä toisistaan, jokainen pari omalla kaistallaan. Yksi pallo paria kohden.\n\nMuutama minuutti per rutiini: sisäsyrjäsyöttö ja haltuunotto, haltuunotto toisella jalalla ja syöttö toisella, syöttö suoraan ensimmäisellä kosketuksella, syöttö ja juoksu pallon perään paikkaa vaihtaen, kuljetus kaistan puoliväliin ja syöttö sieltä.\n\nLopuksi pieni kilpailu: montako onnistunutta syöttöä pari saa 30 sekunnissa.',
      coachingPoints: ['Tukijalka pallon viereen, nilkka lukkoon', 'Ensimmäinen kosketus pois jaloista ja seuraavan syötön suuntaan', 'Katse kaveriin ennen syöttöä'],
      easier: 'Lyhyempi matka ja vapaa kosketusmäärä. Pallon voi pysäyttää jalkapohjalla.',
      harder: 'Pidempi matka ja suorat syötöt. Vain heikompi jalka.',
    },
    en: {
      name: 'Ball routines in pairs',
      description:
        'Pairs face each other about 8–10 metres apart, each pair in its own lane. One ball per pair.\n\nA few minutes per routine: inside-foot pass and control, control with one foot and pass with the other, one-touch passing, pass and follow your pass to swap places, dribble to the middle of the lane and pass from there.\n\nFinish with a small contest: how many good passes can the pair make in 30 seconds.',
      coachingPoints: ['Standing foot beside the ball, ankle locked', 'First touch out of your feet and towards the next pass', 'Look at your partner before you pass'],
      easier: 'A shorter distance and free touches. Players may stop the ball with the sole.',
      harder: 'A longer distance and first-time passes. Weaker foot only.',
    },
  },
  {
    id: 'starter_dribbling_routines_area',
    category: 'warmup',
    minutes: 10,
    players: [6, 30],
    ages: [6, 14],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'lautaskartiota', 'flat markers']],
    diagram: diagram('grid', {
      gridSize: [24, 24],
      zones: [[5.7, 8.3, 56.7, 83.3]],
      balls: [[19.3, 25], [45.5, 20.8], [56.4, 45.8], [25.9, 52], [41.1, 64.5], [17.1, 79.1], [54.2, 81.2]],
      markers: [[5.7, 8.3], [62.4, 8.3], [5.7, 91.6], [62.4, 91.6]],
      coaches: [[34, 4]],
      a: [[16.6, 22.9], [42.8, 18.7], [53.7, 43.7], [23.1, 50], [38.4, 62.4], [14.4, 77], [51.5, 79.1]],
      drib: [[[18.8, 27], [31.9, 29.1], 0.3], [[55.9, 47.9], [51.5, 64.5], -0.3], [[16.6, 81.2], [12.2, 62.4], 0.3], [[40.6, 66.6], [27.5, 74.9], -0.25]],
      texts: [[34, 96, '20 x 20 m']],
    }),
    fi: {
      name: 'Kuljetusrutiinit alueella',
      description:
        'Jokaisella pallo ja kaikki samalla alueella, noin 20 x 20 metriä ryhmän koon mukaan. Kuljetetaan vapaasti ja vältetään törmäyksiä.\n\nValmentaja antaa uuden tehtävän noin 30 sekunnin välein: vain oikea jalka, vain vasen jalka, ulkosyrjä, jalkapohjakäännös, pallon pysäytys jalkapohjalla merkistä, nopea suunnanmuutos ja kiihdytys. Välillä valmentaja nostaa käden ja näyttää sormia, ja pelaajat huutavat sormien lukumäärän: näin katse nousee pallosta.',
      coachingPoints: ['Paljon pieniä kosketuksia, pallo lähellä', 'Katse ylös: missä on tilaa?', 'Suunnanmuutoksen jälkeen vauhtia'],
      easier: 'Isompi alue ja hitaampi tahti. Yksi tehtävä kerrallaan.',
      harder: 'Pienempi alue ja tehtävät nopeammin. Yksi tai kaksi pelaajaa ilman palloa yrittää potkaista palloja alueelta ulos.',
    },
    en: {
      name: 'Dribbling routines in an area',
      description:
        'Everyone has a ball and everyone is in the same area, about 20 x 20 metres depending on the group. Dribble freely and avoid bumping into others.\n\nThe coach gives a new task about every 30 seconds: right foot only, left foot only, outside of the foot, sole turn, stop the ball with the sole on the signal, quick change of direction and accelerate. Now and then the coach raises a hand and shows fingers, and the players call out the number of fingers: this gets the eyes off the ball.',
      coachingPoints: ['Many small touches, ball close', 'Eyes up: where is the space?', 'Speed up after the change of direction'],
      easier: 'A bigger area and a slower pace. One task at a time.',
      harder: 'A smaller area and quicker tasks. One or two players without a ball try to kick balls out of the area.',
    },
  },
  {
    id: 'starter_agility_course',
    category: 'warmup',
    minutes: 10,
    players: [4, 20],
    ages: [9, 14],
    focus: ['warmup', 'physical'],
    equipment: [[1, 'tikkaat', 'ladder'], [4, 'aitaa', 'hurdles'], [5, 'keilaa', 'pins'], [6, 'palloa', 'balls']],
    diagram: diagram('grid', {
      gridSize: [15, 30],
      pins: [[30, 38], [30, 31], [30, 24], [30, 17], [30, 10]],
      ladders: [[30, 76, 0]],
      hurdles: [[30, 64, 0], [30, 59, 0], [30, 54, 0], [30, 49, 0]],
      coaches: [[56, 6]],
      pile: [[41, 45]],
      a: [[30, 88], [30, 92], [30, 96]],
      pass: [[[33, 4], [53, 5.5], 0, 4], [[55, 9], [49, 15], 0, 5]],
      run: [[[30, 85], [30, 68], 0, 1], [[30, 66], [30, 46], 0, 2], [[45, 48], [36, 94], 0, 7]],
      drib: [{ from: [37, 43], via: [[26, 38], [34, 31], [26, 24], [34, 17], [26, 10]], to: [30, 4], n: 3 }, [[49, 17], [44, 42], 0, 6]],
    }),
    fi: {
      name: 'Ketteryysrata: tikkaat, aidat, pujottelu',
      description:
        'Rata kolmessa osassa. Pelaajat lähtevät jonosta noin viiden sekunnin välein.\n\n1. Tikkaat: yksi askel jokaiseen ruutuun, sitten kaksi, sitten sivuttain.\n2. Aidat: tasajalkahypyt tai polvennostot aitojen yli.\n3. Pujottelu: pallo kasasta, kuljetus keilojen välistä ja syöttö valmentajalle.\n\nValmentaja syöttää pallon takaisin. Pelaaja kuljettaa sen radan sivua pitkin pallokasaan ja hölkkää jonon perään.\n\nVaihda liikettä joka kierroksella. Lopuksi yksi kierros ajanotolla.',
      coachingPoints: ['Nopeat ja kevyet askeleet, päkiöillä', 'Kädet mukana, ryhti kuntoon', 'Pujottelussa pallo lähellä, molemmat jalat käyttöön'],
      easier: 'Vähemmän aitoja ja keilat harvemmassa. Ensin ilman palloa.',
      harder: 'Aitojen yli yhdellä jalalla. Pujottelu vain heikommalla jalalla.',
    },
    en: {
      name: 'Agility course: ladder, hurdles, slalom',
      description:
        'A course in three parts. Players leave the line about every five seconds.\n\n1. Ladder: one step in every square, then two, then sideways.\n2. Hurdles: two-footed jumps or high knees over the hurdles.\n3. Slalom: a ball from the pile, dribble through the pins and pass to the coach.\n\nThe coach passes the ball back. The player dribbles it along the side of the course to the pile and jogs to the back of the line.\n\nChange the movement every round. Finish with a timed round.',
      coachingPoints: ['Quick, light steps on the balls of the feet', 'Arms working, good posture', 'In the slalom keep the ball close and use both feet'],
      easier: 'Fewer hurdles and the pins further apart. Without a ball first.',
      harder: 'Hop over the hurdles on one leg. The slalom with the weaker foot only.',
    },
  },
  // -------------------------------------------------------------------------
  // Batch 1 of the bigger catalogue (plan section 13.12 #32): 8 warm-ups with
  // a ball and 12 small-sided games / rondos. Our own wording; the owner
  // reviews the batch before it ships.
  // -------------------------------------------------------------------------
  {
    id: 'starter_pass_follow_cross',
    category: 'warmup',
    minutes: 10,
    players: [8, 16],
    ages: [8, 14],
    focus: ['warmup', 'passing'],
    equipment: [[4, 'kartiota', 'cones'], [2, 'palloa', 'balls']],
    diagram: diagram('grid', {
      gridSize: [30, 30],
      cones: [[34, 22], [52, 50], [34, 78], [16, 50]],
      balls: [[36.5, 18]],
      coaches: [[34, 50]],
      pile: [[40, 50]],
      a: [[34, 15], [34, 8], [56, 50], [63, 50], [34, 85], [34, 92], [12, 50], [5, 50]],
      pass: [[[33, 18], [13, 47], 0, 1]],
      run: [[[31, 13], [4, 45], 0.3, 2]],
      phases: [
        { at: { ball1: [13.5, 53], p1: [4, 58], p2: [34, 15] }, pass: [[[14, 55], [31, 82], 0, 1]], run: [[[9, 55], [30, 97], 0.3, 2]] },
        { at: { ball1: [36.5, 89], p7: [39, 96], p8: [12, 50], p1: [5, 50] } },
      ],
    }),
    fi: {
      name: 'Syötä ja juokse perään: neljä jonoa',
      description:
        'Neljä jonoa ristin muotoon, kartiot noin 12–15 metrin päässä toisistaan. Jonon ensimmäinen syöttää viereiseen jonoon (aina samaan suuntaan) ja juoksee syöttönsä perässä sen jonon perään.\n\nAloita yhdellä pallolla, sitten kaksi palloa vastakkaisista jonoista. Vaihda kiertosuuntaa parin minuutin välein.',
      coachingPoints: ['Avaa vartalo sinne, minne syötät seuraavaksi', 'Maata pitkin, kaverin kauempaan jalkaan', 'Seuraa syöttöä heti juosten, ei kävellen'],
      easier: 'Lyhyempi matka ja yksi pallo. Pallon saa pysäyttää ennen syöttöä.',
      harder: 'Kaksi tai kolme palloa. Vastaanotto kauemmalla jalalla ja syöttö eteenpäin seuraavaan jonoon, tai syöttö suoraan.',
    },
    en: {
      name: 'Pass and follow: four lines',
      description:
        'Four lines in a cross, the cones about 12–15 metres apart. The first player passes to the next line (always the same way round) and follows the pass to the back of that line.\n\nStart with one ball, then two balls from opposite lines. Change the direction round every couple of minutes.',
      coachingPoints: ['Open your body to where the next pass goes', 'Along the ground, to your team-mate\'s far foot', 'Follow your pass at once, running, not walking'],
      easier: 'A shorter distance and one ball. Players may stop the ball before passing.',
      harder: 'Two or three balls. Receive on the far foot and pass on to the next line, or pass first time.',
    },
  },
  {
    id: 'starter_ball_thieves',
    category: 'warmup',
    minutes: 10,
    players: [6, 20],
    ages: [6, 10],
    focus: ['warmup', 'dribbling'],
    equipment: [[16, 'kartiota', 'cones'], [12, 'palloa', 'balls'], [3, 'liivisarjaa', 'sets of bibs']],
    diagram: diagram('grid', {
      zones: [[4, 6, 14, 20], [50, 6, 14, 20], [27, 74, 14, 20]],
      circles: [[22, 32, 24, 34]],
      balls: [[44.5, 37], [30.5, 63]],
      coaches: [[63, 62]],
      pile: [[34, 49]],
      a: [[9, 12], [13, 20], [23, 34]],
      b: [[55, 12], [59, 20], [42, 40]],
      n: [[31, 82], [37, 88], [28, 60]],
      run: [[[16, 23], [24, 32]]],
      drib: [[[44, 36], [53, 24], 0.2], [[31, 64.5], [33, 75]]],
    }),
    fi: {
      name: 'Pallovarkaat',
      description:
        'Kolme tai neljä joukkuetta, kullakin oma kotiruutu kentän reunalla. Pallot ovat keskellä ympyrässä.\n\nMerkistä jokaisesta joukkueesta lähtee yksi pelaaja kerrallaan: hän hakee pallon ja kuljettaa sen omaan kotiruutuun, sitten vuoro seuraavalle. Kun keskeltä loppuvat pallot, palloja saa hakea toisten kotiruuduista. Omaa ruutua ei saa puolustaa.\n\nKierros 60–90 sekuntia; eniten palloja kotona voittaa.',
      coachingPoints: ['Paluu kuljettaen, pallo lähellä jalkaa', 'Katse ylös: mistä ruudusta pallo on helpoin hakea', 'Pallo pysäytetään kotiruudussa jalkapohjalla'],
      easier: 'Kaksi pelaajaa lähtee kerrallaan. Kotiruudut lähempänä keskustaa.',
      harder: 'Paluu vain heikommalla jalalla. Yksi vartija saa puolustaa omaa ruutua.',
    },
    en: {
      name: 'Ball thieves',
      description:
        'Three or four teams, each with its own home square at the edge of the area. The balls are in a circle in the middle.\n\nOn the signal one player from each team goes at a time: dribble a ball back to your home square, then the next one goes. When the middle is empty, balls may be taken from the other home squares. Nobody may defend their own square.\n\nRounds of 60–90 seconds; most balls at home wins.',
      coachingPoints: ['Dribble back with the ball close to the foot', 'Eyes up: which square is the easiest to take from', 'Stop the ball with the sole in your home square'],
      easier: 'Two players go at a time. Home squares closer to the middle.',
      harder: 'Dribble back with the weaker foot only. One guard may defend the home square.',
    },
  },
  {
    id: 'starter_tail_tag',
    category: 'warmup',
    minutes: 10,
    players: [6, 20],
    ages: [6, 11],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [1, 'liivi / pelaaja', 'bib per player'], [4, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[8, 12, 52, 76]],
      cones: [[8, 12], [60, 12], [8, 88], [60, 88]],
      balls: [[20.5, 29], [46.5, 25], [34.5, 51], [54.5, 61], [18.5, 71], [42.5, 79]],
      coaches: [[34, 95]],
      a: [[18, 26], [44, 22], [32, 48], [52, 58], [16, 68], [40, 76]],
      drib: [[[20, 31], [29, 45], 0.25], [[52, 63], [44, 73], -0.25], [[35, 52], [44, 60]]],
      strokes: [[[[16, 23], [14.5, 20], [15.5, 17]], 'red'], [[[42, 19], [40.5, 16], [41.5, 13]], 'red'], [[[30, 45], [28.5, 42], [29.5, 39]], 'red'], [[[50, 55], [48.5, 52], [49.5, 49]], 'red'], [[[14, 65], [12.5, 62], [13.5, 59]], 'red'], [[[38, 73], [36.5, 70], [37.5, 67]], 'red']],
    }),
    fi: {
      name: 'Hännänryöstö pallon kanssa',
      description:
        'Jokaisella on pallo ja liivi housujen vyötärönauhassa takana "häntänä". Kaikki kuljettavat alueella ja yrittävät napata muiden hännät ja pitää samalla oman häntänsä.\n\nHännän menettänyt ei putoa pois: hän jatkaa kuljetusta ja yrittää saada hännän takaisin. Pallo ei saa pysähtyä: kuljeta koko ajan.\n\nKierros 60 sekuntia: laske, montako häntää kukin on kerännyt.',
      coachingPoints: ['Pallo lähellä, jotta käsi ja katse ovat vapaina', 'Suojaa häntää kääntämällä vartalo', 'Nopea suunnanmuutos, kun joku tulee lähelle'],
      easier: 'Isompi alue. Ensin ilman palloa, sitten pallon kanssa.',
      harder: 'Pienempi alue. Häntä napataan vain, jos oma pallo on hallussa.',
    },
    en: {
      name: 'Tail tag with a ball',
      description:
        'Everyone has a ball and a bib tucked into the back of the shorts as a "tail". Everyone dribbles in the area and tries to grab other tails while keeping their own.\n\nA player who loses a tail is not out: keep dribbling and try to win a tail back. Keep the ball moving all the time.\n\nRounds of 60 seconds; count how many tails each player has.',
      coachingPoints: ['Ball close, so the hands and eyes are free', 'Protect your tail by turning your body', 'Quick change of direction when someone comes close'],
      easier: 'A bigger area. First without a ball, then with one.',
      harder: 'A smaller area. A tail counts only if your own ball is under control.',
    },
  },
  {
    id: 'starter_throw_control_moving',
    category: 'warmup',
    minutes: 10,
    players: [4, 24],
    ages: [8, 14],
    focus: ['warmup', 'passing'],
    equipment: [[1, 'pallo / pari', 'ball per pair'], [6, 'lautaskartiota', 'flat markers']],
    diagram: diagram('grid', {
      gridSize: [20, 30],
      balls: [[36.5, 27]],
      markers: [[14, 88], [34, 88], [54, 88], [14, 12], [34, 12], [54, 12]],
      coaches: [[64, 50]],
      a: [[14, 54], [34, 62], [54, 58]],
      b: [[14, 36], [34, 24], [54, 40]],
      pass: [[[35, 28], [38, 48], 0.2, 1]],
      run: [[[36, 58], [38, 51], 0, 2], [[30, 21], [30, 11]]],
    }),
    fi: {
      name: 'Heitot ja haltuunotot liikkeessä',
      description:
        'Jokaisella parilla oma, noin 20–25 metrin kaista. Heittäjä liikkuu takaperin ja heittää pallon käsin; kaveri hölkkää vastaan, ottaa pallon haltuun ja syöttää sen maata pitkin takaisin käsiin.\n\nHaltuunotot vuorotellen: sisäsyrjä, reisi, rinta, otsa pehmeästi. Kaistan päässä vaihdetaan rooleja ja palataan.\n\nLopuksi heittäjä heittää vasemmalle tai oikealle, ja kaveri ottaa pallon haltuun liikkeen suuntaan.',
      coachingPoints: ['Pehmeä haltuunotto: jousta pallon tullessa', 'Pallo jalkojen eteen, ei alle', 'Syöttö takaisin heti, jotta liike ei pysähdy'],
      easier: 'Heitto alakautta lähelle ja kävellen. Haltuunotto ensin vain jalalla.',
      harder: 'Haltuunotto ja syöttö kahdella kosketuksella. Vain heikompi jalka.',
    },
    en: {
      name: 'Throw and control on the move',
      description:
        'Pairs, one pair per lane of about 20–25 metres. The thrower moves backwards and throws the ball by hand; the partner jogs towards them, controls the ball and passes it back along the ground into the hands.\n\nControl in turn with: the inside of the foot, the thigh, the chest, a soft header. Swap roles at the end of the lane and come back.\n\nFinish with the thrower throwing to the left or right, and the partner controlling the ball in that direction.',
      coachingPoints: ['Soft control: give with the ball as it arrives', 'Ball in front of the feet, not under them', 'Pass back at once so the movement does not stop'],
      easier: 'An underarm throw from close, walking. Control with the foot only at first.',
      harder: 'Control and pass in two touches. Weaker foot only.',
    },
  },
  {
    id: 'starter_colour_gates',
    category: 'warmup',
    minutes: 10,
    players: [4, 20],
    ages: [6, 9],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [10, 'kartiota (3 väriä)', 'cones (3 colours)']],
    diagram: diagram('grid', {
      zones: [[6, 8, 56, 80]],
      colorCones: [[14, 22, 'red'], [24, 22, 'red'], [44, 22, 'sky'], [54, 22, 'sky'], [29, 48, 'gold'], [39, 48, 'gold'], [14, 74, 'sky'], [24, 74, 'sky'], [44, 74, 'red'], [54, 74, 'red']],
      balls: [[32.5, 35], [56.5, 49], [16.5, 45], [36.5, 59], [52.5, 81]],
      coaches: [[34, 95]],
      a: [[30, 32], [54, 46], [14, 42], [34, 62], [50, 84]],
      drib: [[[30, 36], [19, 16], 0.3], [[34, 58], [34, 38]], [[50, 80], [49, 64]]],
    }),
    fi: {
      name: 'Väriportit',
      description:
        'Alueella on kartioportteja kolmessa värissä. Kaikki kuljettavat omaa palloa vapaasti.\n\nValmentaja huutaa värin, ja jokainen kuljettaa jonkin sen värisen portin läpi ja jatkaa vapaasti. Kuka ehtii ensimmäisenä?\n\nLisää tehtäviä, kun harjoite alkaa sujua: kaksi väriä peräkkäin, portin läpi jalkapohjalla vetäen, portin jälkeen pysäytys ja käännös.',
      coachingPoints: ['Katse ylös, jotta näet portin värin', 'Pienet kosketukset, kun portti on lähellä', 'Vauhti ylös portin jälkeen'],
      easier: 'Kaksi väriä ja isommat portit. Valmentaja näyttää värin myös kädellä.',
      harder: 'Värit nopeasti peräkkäin. Portin läpi vain heikommalla jalalla.',
    },
    en: {
      name: 'Colour gates',
      description:
        'The area has cone gates in three colours. Everyone dribbles their own ball freely.\n\nThe coach calls a colour, and everyone dribbles through a gate of that colour and carries on. Who is first?\n\nAdd tasks once the drill goes well: two colours in a row, through the gate pulling the ball with the sole, stop and turn after the gate.',
      coachingPoints: ['Eyes up so you can see the gate colours', 'Small touches when the gate is close', 'Speed up after the gate'],
      easier: 'Two colours and wider gates. The coach also shows the colour by hand.',
      harder: 'Colours called quickly one after another. Through a gate with the weaker foot only.',
    },
  },
  {
    id: 'starter_numbers_passing',
    category: 'warmup',
    minutes: 10,
    players: [5, 18],
    ages: [9, 14],
    focus: ['warmup', 'passing'],
    equipment: [[4, 'kartiota', 'cones'], [2, 'palloa / ryhmä', 'balls per group'], [1, 'liivisarja / ryhmä', 'set of bibs per group']],
    diagram: diagram('grid', {
      zones: [[8, 10, 52, 80]],
      cones: [[8, 10], [60, 10], [8, 90], [60, 90]],
      balls: [[21, 27], [40, 96]],
      coaches: [[34, 95]],
      a: [[18, 24], [46, 20], [54, 50], [34, 60], [16, 66], [42, 82]],
      aLabels: ['1', '2', '3', '4', '5', '6'],
      pass: [[[21, 23], [42, 20], 0, 1], [[47, 24], [53, 46], 0, 2], [[51, 53], [37, 59], 0, 3]],
      run: [[[18, 29], [24, 44], 0.3]],
    }),
    fi: {
      name: 'Numerosyöttely',
      description:
        'Ryhmissä 5–6 pelaajaa, jokaisella numero. Kaikki liikkuvat alueella koko ajan, ja pallo kulkee numerojärjestyksessä: 1 syöttää 2:lle, 2 syöttää 3:lle ja niin edelleen, viimeinen taas 1:lle.\n\nSyötön jälkeen liiku uuteen paikkaan. Kun järjestyksessä syöttäminen alkaa sujua, lisää toinen pallo (numero 4 aloittaa).\n\nMuunnelma: syötä kaksi pykälää suuremmalle numerolle (1→3, 3→5…).',
      coachingPoints: ['Tiedä etukäteen, missä seuraava on: katse ylös ennen palloa', 'Huuda nimi tai numero syöttäessä', 'Syötön jälkeen liikkeelle, ei jäädä katsomaan'],
      easier: 'Pienempi ryhmä ja vapaa kosketusmäärä. Pelaajat kävelevät.',
      harder: 'Kaksi tai kolme palloa. Enintään kaksi kosketusta ja yksi puolustaja häiritsee.',
    },
    en: {
      name: 'Numbers passing',
      description:
        'Groups of 5–6, each player with a number. Everyone keeps moving in the area, and the ball goes in number order: 1 passes to 2, 2 passes to 3 and so on, the last one back to 1.\n\nAfter your pass, move to a new place. When passing in order goes well, add a second ball (number 4 starts it).\n\nVariation: pass to the number two higher (1→3, 3→5…).',
      coachingPoints: ['Know where the next player is: eyes up before the ball comes', 'Call the name or number as you pass', 'Move after your pass, do not stand and watch'],
      easier: 'A smaller group and free touches. Players walk.',
      harder: 'Two or three balls. Two touches at most and one defender disturbing.',
    },
  },
  {
    id: 'starter_ball_tag',
    category: 'warmup',
    minutes: 10,
    players: [6, 20],
    ages: [7, 12],
    focus: ['warmup', 'passing', 'dribbling'],
    equipment: [[3, 'palloa', 'balls'], [3, 'liiviä', 'bibs'], [4, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[8, 10, 52, 80]],
      cones: [[8, 10], [60, 10], [8, 90], [60, 90]],
      balls: [[24.5, 39], [48.5, 69]],
      coaches: [[34, 95]],
      a: [[16, 20], [40, 22], [54, 38], [30, 60], [16, 78], [52, 84]],
      b: [[22, 42], [46, 66]],
      pass: [[[24, 40], [38, 26]]],
      run: [[[42, 24], [52, 18]], [[56, 41], [58, 54]]],
      drib: [[[46, 70], [50, 80], 0.2]],
    }),
    fi: {
      name: 'Pallohippa',
      description:
        'Kahdella tai kolmella kiinniottajalla (liivit) on pallo, muut juoksevat ilman palloa. Kiinniottaja kuljettaa ja yrittää osua syötöllä juoksijaa jalkoihin, polven alapuolelle.\n\nOsuman saanut ottaa pallon ja liivin ja on uusi kiinniottaja; edellinen kiinniottaja jatkaa juoksijana. Ei pitkiä kovia potkuja: syöttö maata pitkin.\n\nKierros 60–90 sekuntia, sitten uusi kierros.',
      coachingPoints: ['Kuljeta lähelle, ennen kuin yrität osua pallolla', 'Syötä sisäsyrjällä ja tarkasti maata pitkin', 'Juoksijat: katse ylös ja muista suunnanmuutokset'],
      easier: 'Pienempi alue ja yksi kiinniottaja enemmän. Osuma mihin tahansa jalkaan.',
      harder: 'Isompi alue. Syöttö vain heikommalla jalalla.',
    },
    en: {
      name: 'Ball tag',
      description:
        'Two or three taggers (bibs) have a ball, the others run without one. A tagger dribbles and tries to hit a runner below the knee with a pass.\n\nThe player who is hit takes the ball and the bib and becomes a tagger; the old tagger becomes a runner. No hard long kicks: pass along the ground.\n\nRounds of 60–90 seconds, then a new round.',
      coachingPoints: ['Dribble close before you try to hit with the ball', 'Pass with the inside of the foot, accurately along the ground', 'Runners: eyes up and remember to change direction'],
      easier: 'A smaller area and one more tagger. A hit on any part of the leg counts.',
      harder: 'A bigger area. Pass with the weaker foot only.',
    },
  },
  {
    id: 'starter_shadow_dribbling',
    category: 'warmup',
    minutes: 10,
    players: [2, 24],
    ages: [6, 12],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[8, 10, 52, 80]],
      cones: [[8, 10], [60, 10], [8, 90], [60, 90]],
      balls: [[24.5, 23.5], [50.5, 27.5], [38.5, 61.5], [20.5, 35.5], [54.5, 45], [32.5, 79]],
      coaches: [[34, 95]],
      a: [[22, 26], [48, 30], [36, 64]],
      b: [[18, 38], [52, 42], [30, 76]],
      drib: [[[24, 24], [38, 18], 0.3], [[50, 28], [44, 14], -0.3], [[38, 62], [50, 54], 0.3], [[20, 36], [25, 30]]],
    }),
    fi: {
      name: 'Varjokuljetus',
      description:
        'Parit, kummallakin oma pallo. Edellä menevä kuljettaa ja tekee harhautuksia, käännöksiä ja pysäytyksiä; varjo seuraa parin metrin päässä ja tekee samat liikkeet.\n\nVaihda vetäjää 45 sekunnin välein. Valmentaja voi antaa vetäjille vinkkejä: jalkapohjakäännös, sivuharhautus, nopea kiihdytys.\n\nVälillä vetäjä näyttää kädellä merkin, ja varjon pitää huutaa sormien määrä.',
      coachingPoints: ['Varjo: katse vetäjään, ei omaan palloon', 'Pienet kosketukset, jotta ehdit reagoida', 'Vetäjä: vaihtele vauhtia ja suuntaa'],
      easier: 'Vetäjä kuljettaa hitaasti ja ilman yllätyksiä. Varjo ensin ilman palloa.',
      harder: 'Varjo yrittää pysyä metrin päässä. Vetäjä saa yrittää karata.',
    },
    en: {
      name: 'Shadow dribbling',
      description:
        'Pairs, each with a ball. The leader dribbles and makes feints, turns and stops; the shadow follows a couple of metres behind and copies every move.\n\nChange the leader every 45 seconds. The coach can give the leaders ideas: sole turn, side feint, quick acceleration.\n\nNow and then the leader shows a hand signal, and the shadow has to call out the number of fingers.',
      coachingPoints: ['Shadow: eyes on the leader, not your own ball', 'Small touches so you can react', 'Leader: change speed and direction'],
      easier: 'The leader dribbles slowly without surprises. The shadow first without a ball.',
      harder: 'The shadow tries to stay within a metre. The leader may try to break away.',
    },
  },
  {
    id: 'starter_1v1_four_gates',
    category: 'small_sided_game',
    minutes: 10,
    players: [2, 20],
    ages: [6, 11],
    focus: ['attacking', 'defending', 'dribbling'],
    equipment: [[8, 'kartiota / pari', 'cones per pair'], [1, 'pallo / pari', 'ball per pair']],
    diagram: diagram('grid', {
      gridSize: [14, 19],
      zones: [[9.7, 10.5, 48.6, 78.9]],
      cones: [[11.9, 10.5], [25.2, 10.5], [42.8, 10.5], [56.1, 10.5], [11.9, 89.4], [25.2, 89.4], [42.8, 89.4], [56.1, 89.4]],
      balls: [[32.3, 60.8]],
      coaches: [[4.5, 50]],
      a: [[29.6, 63.8]],
      b: [[38.4, 42.1]],
      run: [[[38.4, 45], [29.6, 50]]],
      drib: [[[30.7, 58.8], [18.5, 16.4], 0.3]],
    }),
    fi: {
      name: '1v1 neljään porttiin',
      description:
        'Pareittain omalla alueella, noin 10 x 15 metriä. Kummassakin päässä kaksi kartioporttia. Pelaaja hyökkää vastustajan pään portteihin ja puolustaa omiaan; maali syntyy kuljettamalla pallo portin läpi.\n\nKierros 45 sekuntia. Kun maali syntyy, vastustaja aloittaa omasta päästään.\n\nVaihda paria muutaman kierroksen välein.',
      coachingPoints: ['Hyökkääjä: harhauta kohti toista porttia ja hyökkää toiseen', 'Vauhti ohituksen jälkeen', 'Puolustaja: ohjaa kohti toista porttia, pyri rajaamaan hyökkääjän vaihtoehtoja'],
      easier: 'Isommat portit ja vain yksi puolustettava portti. Lyhyemmät kierrokset.',
      harder: 'Portit kapeammiksi. Maali vain, jos pallo pysäytetään portin jälkeen jalkapohjalla.',
    },
    en: {
      name: '1v1 to four gates',
      description:
        'In pairs, each pair in its own area of about 10 x 15 metres. Two cone gates at each end. A player attacks the gates at the opponent\'s end and defends their own; a goal is scored by dribbling through a gate.\n\nRounds of 45 seconds. After a goal the opponent starts from their own end.\n\nChange partners every few rounds.',
      coachingPoints: ['Attacker: fake towards one gate and go to the other', 'Speed after beating the defender', 'Defender: show the attacker towards one gate and limit their options'],
      easier: 'Wider gates and only one gate to defend. Shorter rounds.',
      harder: 'Narrower gates. A goal counts only if the ball is stopped with the sole after the gate.',
    },
  },
  {
    id: 'starter_2v1_counter_gates',
    category: 'small_sided_game',
    minutes: 10,
    players: [6, 15],
    ages: [8, 14],
    focus: ['attacking', 'defending', 'transitions'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [8, 'kartiota', 'cones'], [10, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[14, 38.1, 40, 47.6]],
      cones: [[17.1, 85.7], [24.8, 85.7], [43.2, 85.7], [50.9, 85.7]],
      goals: [[24.8, 38.1], [43.2, 38.1]],
      balls: [[28.2, 70.9]],
      coaches: [[6, 62]],
      pile: [[24.5, 93]],
      a: [[26.3, 72.8], [41.7, 71.5], [30.9, 92.1], [37.1, 92.1]],
      b: [[34, 52.3], [57.1, 39.4]],
      pass: [[[31.7, 58.7], [40.9, 57.4], 0, 2], [[42.5, 58], [42.5, 40.7], 0, 3]],
      run: [[[41.7, 69], [43.2, 60]], [[34, 54.2], [32.5, 58]]],
      drib: [[[26.3, 70.3], [30.9, 60], 0, 1]],
    }),
    fi: {
      name: '2v1 ja vastahyökkäys',
      description:
        'Kaksi hyökkääjää lähtee pallon kanssa päädystä ja hyökkää kahteen pikkumaaliin, yksi puolustaja tulee vastaan. Jos puolustaja voittaa pallon, hän lähtee heti vastahyökkäykseen ja yrittää kuljettaa pallon jommankumman päädyn kartioportin läpi.\n\nKun hyökkäys päättyy, seuraava kaksikko lähtee liikkeelle. Seuraava puolustaja odottaa maalien vieressä, ja puolustaja vaihtuu kolmen hyökkäyksen jälkeen.\n\nLaske hyökkääjien maalit ja puolustajien vastahyökkäysmaalit.',
      coachingPoints: ['Kuljeta puolustajaa kohti, jotta hän joutuu tekemään valinnan', 'Sijoittuminen leveällä, pallollisen tasalla tai vähän takana', 'Pallon menetyksen jälkeen kumpikin heti takaisin'],
      easier: 'Puolustaja lähtee vasta ensimmäisestä syötöstä. Isommat maalit.',
      harder: 'Hyökkäykseen 8 sekuntia. Toinen puolustaja tulee perään (2v1+1).',
    },
    en: {
      name: '2v1 with a counter',
      description:
        'Two attackers start from the end line with the ball and attack two small goals, and one defender comes to meet them. If the defender wins the ball, they counter at once and try to dribble through either cone gate at the attackers\' end.\n\nWhen the attack ends, the next pair sets off. The next defender waits beside the goals, and the defender changes after three attacks.\n\nCount the attackers\' goals and the defenders\' counter goals.',
      coachingPoints: ['Dribble at the defender so they have to make a choice', 'Position wide, level with or just behind the ball carrier', 'After losing the ball both get back at once'],
      easier: 'The defender starts only on the first pass. Bigger goals.',
      harder: 'Eight seconds for the attack. A second defender chases (2v1+1).',
    },
  },
  {
    id: 'starter_2v2_side_players',
    category: 'small_sided_game',
    minutes: 10,
    players: [8, 12],
    ages: [9, 14],
    focus: ['passing', 'attacking', 'small_sided'],
    equipment: [[4, 'kartiota', 'cones'], [4, 'liiviä (2 väriä)', 'bibs (2 colours)'], [6, 'palloa', 'balls']],
    diagram: diagram('grid', {
      zones: [[8.5, 12.5, 51, 75]],
      cones: [[8.5, 12.5], [59.5, 12.5], [8.5, 87.5], [59.5, 87.5]],
      balls: [[37.2, 88.9]],
      coaches: [[62, 95]],
      pile: [[55, 96]],
      a: [[23.8, 64.4], [44.2, 32.7]],
      b: [[34, 58.7], [46.8, 64.4]],
      n: [[34, 6.7], [34, 93.3], [3.4, 50], [64.6, 50]],
      pass: [[[32.7, 88.9], [25.1, 70.2], 0, 1], [[20, 61.5], [7.2, 52.9], 0, 2], [[7.2, 45.7], [40.4, 34.1], 0, 3], [[42.9, 28.4], [35.3, 11.1], 0, 4]],
      run: [[[34, 54.3], [37.8, 44.2]]],
    }),
    fi: {
      name: '2v2 + reunapelaajat',
      description:
        'Ruudussa (noin 15 x 15 metriä) pelataan 2v2. Jokaisella laidalla on yksi reunapelaaja, joka pelaa aina pallollisen joukkueen kanssa enintään kahdella kosketuksella: ylä- ja alalaidassa päätypelaaja, sivuilla sivupelaaja.\n\nPiste tulee, kun pallo kulkee päätypelaajalta toiselle vähintään yhden sisäpelaajan kautta. Reunapelaajat eivät syötä suoraan toisilleen.\n\nKierros 90 sekuntia, sitten sisä- ja reunapelaajat vaihtavat.',
      coachingPoints: ['Älä seiso puolustajan takana', 'Käytä reunapelaajaa ja liiku heti uuteen paikkaan', 'Puolustajat: toinen prässää, toinen peittää'],
      easier: 'Reunapelaajat saavat syöttää toisilleen. Alue isommaksi.',
      harder: 'Reunapelaajilla yksi kosketus. Piste vain, jos pallo tulee sisäpelaajalta suoraan.',
    },
    en: {
      name: '2v2 with side players',
      description:
        'A 2v2 game in a box of about 15 x 15 metres. Each edge has one outside player who always plays with the team in possession, two touches at most: an end player at the top and bottom edges, a side player on each side.\n\nA point is scored when the ball goes from one end player to the other through at least one inside player. Outside players may not pass straight to each other.\n\nRounds of 90 seconds, then the inside and outside players swap.',
      coachingPoints: ['Do not stand behind a defender', 'Use an outside player and move to a new place at once', 'Defenders: one presses, one covers'],
      easier: 'Outside players may pass to each other. A bigger area.',
      harder: 'Side players have one touch. A point only if the inside player passes first time.',
    },
  },
  {
    id: 'starter_3v2_waves',
    category: 'small_sided_game',
    minutes: 15,
    players: [8, 16],
    ages: [10, 14],
    focus: ['attacking', 'defending', 'transitions', 'shooting'],
    equipment: [[1, 'maali', 'goal'], [2, 'pikkumaalia', 'small goals'], [10, 'palloa', 'balls'], [6, 'liiviä', 'bibs']],
    diagram: diagram('half', {
      goals: [[18, 96], [50, 96]],
      balls: [[36.5, 67]],
      coaches: [[62, 45]],
      pile: [[58, 94]],
      a: [[14, 66], [34, 70], [54, 66], [26, 91], [34, 91], [42, 91]],
      b: [[26, 30], [42, 32]],
      gkB: [[34, 5]],
      pass: [[[32, 47], [19, 41], 0, 2]],
      run: [[[54, 62], [46, 28], 0.2], [[14, 62], [17, 44], 0, 2], [[28, 33], [32, 41]]],
      drib: [[[34, 66], [34, 50], 0, 1]],
    }),
    fi: {
      name: '3v2-aallot',
      description:
        'Kolme hyökkääjää lähtee keskiviivalta pallon kanssa ja hyökkää kahta puolustajaa ja maalivahtia vastaan. Kun puolustajat tai maalivahti voittavat pallon, he lähtevät heti vastahyökkäykseen kahteen pikkumaaliin keskiviivalla; hyökkääjistä vain yksi saa palata puolustamaan (2v1).\n\nSeuraava kolmikko lähtee, kun edellinen hyökkäys on päättynyt. Puolustajat vaihtuvat muutaman aallon jälkeen.\n\nLaske maalit kummallekin.',
      coachingPoints: ['Ylivoimassa kuljeta ensin, jotta puolustaja sitoutuu', 'Leveys: laitapelaajat leveinä, keskellä kuljettaja', 'Puolustajat: hidasta hyökkääjä, odota apua ja suojaa keskusta'],
      easier: 'Puolustajat lähtevät vasta ensimmäisestä syötöstä. Ei vastahyökkäystä.',
      harder: 'Hyökkäykseen 10 sekuntia. Kaksi hyökkääjää palaa puolustamaan.',
    },
    en: {
      name: '3v2 waves',
      description:
        'Three attackers start from the halfway line with the ball and attack two defenders and a goalkeeper. When the defenders or the goalkeeper win the ball, they counter at once to two small goals on the halfway line; only one attacker may come back to defend (2v1).\n\nThe next three go when the previous attack is over. Change the defenders after a few waves.\n\nCount the goals for both.',
      coachingPoints: ['With the extra player, dribble first so a defender commits', 'Width: wide players wide, the dribbler in the middle', 'Defenders: slow the attacker down, wait for help and protect the middle'],
      easier: 'The defenders start only on the first pass. No counter.',
      harder: 'Ten seconds for the attack. Two attackers come back to defend.',
    },
  },
  {
    id: 'starter_4v4_wingers',
    category: 'small_sided_game',
    minutes: 20,
    players: [10, 12],
    ages: [10, 14],
    focus: ['attacking', 'small_sided', 'shooting'],
    equipment: [[2, 'maalia', 'goals'], [8, 'kartiota', 'cones'], [6, 'liiviä (2 väriä)', 'bibs (2 colours)'], [8, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[12, 40, 54, 43.8]],
      lines: [[21, 40, 21, 83.8], [57, 40, 57, 83.8]],
      goals: [[39, 40], [39, 83.8]],
      balls: [[49.4, 69.4]],
      coaches: [[5, 62]],
      pile: [[5, 70]],
      a: [[28.2, 72.8], [48, 70.9], [35.4, 62.9], [49.8, 55.9]],
      b: [[30, 53.9], [44.4, 50], [40.8, 58.9], [33.6, 68.9]],
      n: [[16.5, 58.9], [61.5, 67.9]],
      gkA: [[39, 79.8]],
      gkB: [[39, 44]],
      pass: [[[47.1, 69.9], [19.2, 60.4], 0, 1], [[18.3, 50], [39.9, 46], 0.3, 3]],
      run: [[[50.5, 53.5], [48, 44.5]]],
      drib: [[[16.5, 56.9], [16.5, 51.4], 0, 2]],
    }),
    fi: {
      name: '4v4 + laitapelaajat',
      description:
        '4v4-peli maalivahdeilla. Kummallakin laidalla on kapea kaista, jossa on laitapelaaja; laitapelaajat pelaavat aina pallollisen joukkueen puolella, eikä kaistalla saa taklata. Leveä alue houkuttelee käyttämään laitoja.\n\nLaitapelaaja saa kuljettaa kaistallaan ja keskittää tai syöttää takaisin keskelle; maali keskityksestä on kaksi pistettä.\n\nPelit 4 minuuttia, laitapelaajat vaihtuvat jokaisen pelin jälkeen.',
      coachingPoints: ['Käännä peli laidalle, kun keskellä on ahdasta', 'Liiku oikein keskityksiin: yksi lähelle, yksi kauas', 'Laitapelaaja: katse ylös ennen keskitystä'],
      easier: 'Leveämmät kaistat ja laitapelaajalle vapaa kosketusmäärä.',
      harder: 'Laitapelaajalla kolme kosketusta. Maali vain keskityksen jälkeisestä tilanteesta.',
    },
    en: {
      name: '4v4 with wingers',
      description:
        'A 4v4 game with goalkeepers. Each side has a narrow lane with a winger; the wingers always play on the side of the team in possession, and there is no tackling in the lane. The wide area invites play out to the wings.\n\nA winger may dribble along the lane and cross, or pass back into the middle; a goal from a cross is worth two points.\n\nGames of 4 minutes, the wingers change after every game.',
      coachingPoints: ['Switch the play wide when the middle is crowded', 'Move well for crosses: one near, one far', 'Winger: look up before the cross'],
      easier: 'Wider channels and free touches for the wingers.',
      harder: 'Wingers have three touches. A goal counts only from the play after a cross.',
    },
  },
  {
    id: 'starter_rondo_3v1_triangle',
    category: 'rondo',
    minutes: 10,
    players: [4, 12],
    ages: [8, 12],
    focus: ['passing'],
    equipment: [[3, 'kartiota / kolmio', 'cones per triangle'], [1, 'liivi / kolmio', 'bib per triangle'], [2, 'palloa / kolmio', 'balls per triangle']],
    diagram: diagram('grid', {
      gridSize: [16, 16],
      lines: [[34, 22, 14, 72], [14, 72, 54, 72], [54, 72, 34, 22]],
      cones: [[34, 22], [14, 72], [54, 72]],
      balls: [[21.5, 47]],
      coaches: [[6, 10]],
      pile: [[14, 6]],
      a: [[19, 44], [49, 44], [34, 80]],
      b: [[34, 56]],
      pass: [[[22, 48], [32, 76], 0, 1]],
      run: [[[51, 40], [44, 29], 0, 2], [[34, 59], [31, 66]]],
      phases: [
        { at: { ball1: [33, 77], p2: [44, 29], p4: [31, 64] }, pass: [[[36, 77], [43, 33], 0, 1]], run: [[[32, 62], [40, 44]]] },
        { at: { ball1: [43, 32], p4: [39, 46] }, pass: [[[41, 30], [21, 42], 0, 1]] },
      ],
    }),
    fi: {
      name: 'Rondo 3v1 kolmiossa',
      description:
        'Kolme kartiota kolmioksi, sivut noin 8–10 metriä. Kolme pelaajaa pitää palloa, yksi keskellä yrittää voittaa sen. Ulkopelaajat liikkuvat kolmion sivuja pitkin niin, että pallolliselle on aina kaksi syöttösuuntaa.\n\nKun keskimmäinen koskee palloon, virheen tehnyt vaihtaa hänen kanssaan. Laske syöttöjä: kuka saa sarjan 10?\n\nHyvä ensimmäinen rondo nuoremmille ennen 4v1:tä.',
      coachingPoints: ['Liiku niin, ettei riistäjä ole syöttölinjalla', 'Syötä kaverin kauempaan jalkaan', 'Ensimmäinen kosketus kohti seuraavaa syöttöä'],
      easier: 'Isompi kolmio ja vapaa kosketusmäärä. Keskimmäinen kävelee.',
      harder: 'Pienempi kolmio ja kaksi kosketusta. Syöttö vain maata pitkin.',
    },
    en: {
      name: 'Rondo 3v1 in a triangle',
      description:
        'Three cones in a triangle with sides of about 8–10 metres. Three players keep the ball, one in the middle tries to win it. The outside players move along the sides so the player on the ball always has two passing options.\n\nWhen the middle player touches the ball, whoever made the mistake swaps with them. Count the passes: who gets a run of 10?\n\nA good first rondo for younger players before 4v1.',
      coachingPoints: ['Move so the defender is not in the passing line', 'Pass to your team-mate\'s far foot', 'First touch towards the next pass'],
      easier: 'A bigger triangle and free touches. The middle player walks.',
      harder: 'A smaller triangle and two touches. Passes along the ground only.',
    },
  },
  {
    id: 'starter_rondo_4v2_two_boxes',
    category: 'rondo',
    minutes: 10,
    players: [10, 12],
    ages: [11, 14],
    focus: ['passing', 'transitions', 'defending'],
    equipment: [[6, 'kartiota', 'cones'], [10, 'liiviä (2 väriä)', 'bibs (2 colours)'], [6, 'palloa', 'balls']],
    diagram: diagram('grid', {
      gridSize: [14, 26],
      teams: { A: 'red', B: 'sky' },
      zones: [[9.7, 5.8, 48.6, 38.5], [9.7, 55.8, 48.6, 38.5]],
      cones: [[9.7, 5.8], [58.3, 5.8], [9.7, 44.3], [58.3, 44.3], [9.7, 55.8], [58.3, 55.8], [9.7, 94.3], [58.3, 94.3]],
      balls: [[12.5, 22]],
      coaches: [[63, 50]],
      pile: [[63, 43]],
      a: [[9.7, 25], [34, 5.8], [58.3, 25], [34, 44.3]],
      b: [[27, 21], [41, 30], [9.7, 75], [34, 55.8], [58.3, 75], [34, 94.3]],
      pass: [[[12, 21], [31, 8], 0, 1], [[41, 33], [36, 54], 0, 2]],
      run: [[[32, 46.5], [22, 66], -0.15, 3], [[56, 28], [44, 70], -0.2, 3]],
    }),
    fi: {
      name: 'Rondo 4v2 kahdessa ruudussa',
      description:
        'Kaksi ruutua vierekkäin, noin 10 x 10 metriä ja pieni väli. Punaiset (4) pitävät palloa ruudussa 1, ja sinisistä kaksi puolustaa siellä; sinisten muut neljä odottavat ruudussa 2.\n\nKun siniset voittavat pallon, he syöttävät sen ruutuun 2 omilleen. Punaiset lähettävät heti kaksi pelaajaa ruutuun 2 puolustamaan, ja peli jatkuu siellä 4v2:na.\n\nPiste jokaisesta kahdeksan peräkkäisen syötön sarjasta.',
      coachingPoints: ['Pallo liikkeessä, vähän kosketuksia', 'Voitettu pallo heti toiseen ruutuun', 'Menetys: kaksi lähintä nopeasti toiseen ruutuun prässäämään'],
      easier: 'Isommat ruudut tai 5v2. Kolme kosketusta.',
      harder: 'Pienemmät ruudut ja kaksi kosketusta. Siirtosyöttö maata pitkin 4 sekunnissa.',
    },
    en: {
      name: 'Rondo 4v2 in two boxes',
      description:
        'Two boxes side by side, about 10 x 10 metres with a small gap. The reds (4) keep the ball in box 1, and two blues defend there; the other four blues wait in box 2.\n\nWhen the blues win the ball, they pass it into box 2 to their team-mates. The reds send two players into box 2 at once to defend, and the game goes on there as 4v2.\n\nA point for every run of eight passes in a row.',
      coachingPoints: ['Keep the ball moving, few touches', 'Ball won: straight into the other box', 'Ball lost: the two nearest quickly into the other box to press'],
      easier: 'Bigger boxes or 5v2. Three touches.',
      harder: 'Smaller boxes and two touches. The switch pass along the ground within 4 seconds.',
    },
  },
  {
    id: 'starter_possession_targets',
    category: 'small_sided_game',
    minutes: 15,
    players: [10, 12],
    ages: [10, 14],
    focus: ['passing', 'attacking', 'small_sided'],
    equipment: [[4, 'kartiota', 'cones'], [10, 'liiviä (3 väriä)', 'bibs (3 colours)'], [6, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[12, 32.4, 44, 57.1]],
      cones: [[12, 32.4], [56, 32.4], [12, 89.5], [56, 89.5]],
      balls: [[36.1, 31.6]],
      coaches: [[62, 61]],
      pile: [[62, 69]],
      a: [[22.2, 45.9], [45.8, 50.4], [27.2, 68.5], [44.2, 77.5]],
      b: [[30.6, 53.4], [40.8, 62.5], [20.5, 79], [50.9, 67]],
      n: [[34, 29.4], [34, 92.5]],
      pass: [[[33.2, 31.6], [23, 42.9], 0, 1], [[23.8, 48.2], [42.5, 75.2], 0.2, 2], [[44.2, 79.7], [35.7, 90.3], 0, 3]],
      run: [[[30.6, 54.9], [25.5, 50.4]]],
    }),
    fi: {
      name: 'Pallonhallinta 4v4 + kohdepelaajat',
      description:
        '4v4-peli kahdella joukkueella. Alueen kummassakin päädyssä on kohdepelaaja, joka pelaa aina pallollisen joukkueen puolella.\n\nPisteen saa, kun joukkue saa pallon kulkemaan päädyn kohdepelaajalta toiselle omien kautta. Sen jälkeen sama joukkue jatkaa toiseen suuntaan. Kohdepelaajilla kaksi kosketusta, eikä heitä saa taklata.\n\nPelit 3–4 minuuttia, kohdepelaajat vaihtuvat.',
      coachingPoints: ['Leveys ja syvyys: joku on aina syöttölinjassa kohdepelaajalle', 'Katse ylös: näetkö kohdepelaajan, ennen kuin vastaanotat syötön?', 'Menetyksen jälkeen lähin prässää heti'],
      easier: 'Jokeri keskelle: pelaa aina pallollisen joukkueen kanssa (5v4).',
      harder: 'Korkeintaan kaksi kosketusta. Kohdepelaajalla yksi kosketus.',
    },
    en: {
      name: 'Possession to targets 4v4+2',
      description:
        'A 4v4 game with two teams. At each end of the area there is a target player who always plays on the side of the team in possession.\n\nA point is scored when the team gets the ball from one target player to the other through its own players. The same team then goes the other way. Target players have two touches and may not be tackled.\n\nGames of 3–4 minutes, then change the target players.',
      coachingPoints: ['Width and depth: someone always in a passing line to the target', 'Eyes up: can you see the target before you receive the pass?', 'After losing the ball the nearest player presses at once'],
      easier: 'A joker in the middle, who always plays with the team in possession (5v4).',
      harder: 'Two touches at most. One touch for the target players.',
    },
  },
  {
    id: 'starter_three_team_possession',
    category: 'rondo',
    minutes: 15,
    players: [12, 15],
    ages: [11, 14],
    focus: ['passing', 'defending', 'transitions'],
    equipment: [[4, 'kartiota', 'cones'], [12, 'liiviä (3 väriä)', 'bibs (3 colours)'], [6, 'palloa', 'balls']],
    diagram: diagram('grid', {
      gridSize: [30, 30],
      zones: [[5.7, 8.3, 56.7, 83.3]],
      cones: [[5.7, 8.3], [62.4, 8.3], [5.7, 91.6], [62.4, 91.6]],
      balls: [[43.7, 13]],
      coaches: [[34, 94]],
      pile: [[42, 95]],
      a: [[11.8, 27], [46.2, 10.4], [60.4, 62.4], [21.9, 89.5]],
      b: [[28, 39.5], [42.1, 35.4], [34, 58.3], [21.9, 62.4]],
      n: [[25.9, 16.6], [62.4, 31.2], [46.2, 87.4], [7.7, 66.6]],
      pass: [[[43.2, 12.5], [29, 16.6], 0, 1], [[24.9, 20.8], [9.8, 62.4], 0.2, 2]],
      run: [[[21.9, 59.3], [13.8, 60.4]]],
    }),
    fi: {
      name: 'Kolmen joukkueen pallonhallinta 4+4v4',
      description:
        'Kolme neljän hengen joukkuetta. Kaksi joukkuetta pitää palloa yhdessä (8), ja kolmas puolustaa (4).\n\nKun puolustajat voittavat pallon, pallon menettänyt joukkue puolustaa seuraavaksi, ja pallon voittaneet pitävät palloa yhdessä toisen joukkueen kanssa. Vaihto tapahtuu heti, ilman taukoa.\n\nLaske, kuinka monta kertaa kukin joukkue joutuu puolustamaan; vähiten voittaa.',
      coachingPoints: ['Pidä alue leveänä: pelaajat reunoille', 'Kosketusten määrä minimiin ja pallo jatkuvassa liikkeessä', 'Menetys: siirry puolustamaan heti'],
      easier: 'Isompi alue ja vapaa kosketusmäärä.',
      harder: 'Pienempi alue ja kaksi kosketusta. Piste vain 10 syötön sarjasta.',
    },
    en: {
      name: 'Three-team possession 4+4v4',
      description:
        'Three teams of four. Two teams keep the ball together (8), and the third defends (4).\n\nWhen the defenders win the ball, the team that lost it defends next, and the winners keep the ball together with the other team. The change happens at once, with no break.\n\nCount how many times each team has to defend; the fewest wins.',
      coachingPoints: ['Keep the area wide: players to the edges', 'As few touches as possible, the ball always moving', 'Ball lost: switch to defending at once'],
      easier: 'A bigger area and free touches.',
      harder: 'A smaller area and two touches. A point only for a run of 10 passes.',
    },
  },
  {
    id: 'starter_4v4_counter_goals',
    category: 'small_sided_game',
    minutes: 15,
    players: [9, 12],
    ages: [11, 14],
    focus: ['transitions', 'attacking', 'defending'],
    equipment: [[1, 'maali', 'goal'], [2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'liiviä', 'bibs'], [10, 'palloa', 'balls']],
    diagram: diagram('half', {
      teams: { A: 'red', B: 'sky' },
      zones: [[19, 0, 30, 66.7]],
      goals: [[24.4, 66.7], [43.6, 66.7]],
      balls: [[33.2, 40.5]],
      coaches: [[12, 33]],
      pile: [[12, 41]],
      a: [[28.6, 14.3], [39.4, 14.3], [31.9, 25.4], [26.5, 36.5]],
      b: [[23.3, 25.4], [43.6, 23.8], [31.9, 42.9], [41.5, 39.7]],
      gkA: [[34, 2.4]],
      pass: [[[33.5, 39.7], [42.3, 26.6]]],
      run: [[[32.9, 27.8], [36.7, 33.4]]],
      phases: [
        { at: { p3: [36.1, 32.6], ball1: [37.2, 34.5] }, run: [[[42.6, 42.1], [44.7, 54]], [[32.4, 45.3], [38.3, 57.2]]], drib: [[[37.2, 35.7], [42.6, 62.7]]] },
        { at: { p3: [47.5, 62.5], ball1: [43.6, 67.5], p8: [44.5, 55], p7: [38.3, 57.2] } },
      ],
    }),
    fi: {
      name: '4v4 + vastahyökkäysmaalit',
      description:
        'Siniset hyökkäävät isoon maaliin, jossa on maalivahti. Punaiset puolustavat, ja kun he voittavat pallon, he hyökkäävät heti kahteen pikkumaaliin alueen toisessa päässä. Pitkä alue antaa tilaa vastahyökkäykselle.\n\nPunaisten vastahyökkäysmaali kelpaa vain 8 sekunnin sisällä pallon voittamisesta. Kun siniset menettävät pallon, he yrittävät voittaa sen heti takaisin, ennen kuin punaiset onnistuvat maalinteossa.\n\nRoolit vaihtuvat 4 minuutin välein.',
      coachingPoints: ['Pallon voittaneet: syöttö eteenpäin mahdollisimman nopeasti', 'Pallon menettäneet: lähin prässää, muut suojaavat maaleja', 'Hyökkäyksessä ajattele jo mahdollista pallonmenetystä: joku aina varmistaa'],
      easier: 'Vastahyökkäykseen 12 sekuntia. Punaisilla yksi pelaaja enemmän.',
      harder: 'Vastahyökkäykseen 6 sekuntia. Sinisten maali hyväksytään vasta kuuden syötön jälkeen.',
    },
    en: {
      name: '4v4 with counter goals',
      description:
        'The blues attack a big goal with a goalkeeper. The reds defend, and when they win the ball they counter at once to two small goals at the other end of the area. The long area gives room for the counter.\n\nA red counter goal counts only within 8 seconds of winning the ball. When the blues lose the ball, they try to win it straight back before the reds manage to score.\n\nChange roles every 4 minutes.',
      coachingPoints: ['Ball won: pass forward as quickly as possible', 'Ball lost: the nearest presses, the others protect the goals', 'While attacking, think ahead to losing the ball: someone always covers'],
      easier: 'Twelve seconds for the counter. The reds get one extra player.',
      harder: 'Six seconds for the counter. A blue goal only after 6 passes.',
    },
  },
  {
    id: 'starter_3v3_joker',
    category: 'small_sided_game',
    minutes: 15,
    players: [7, 9],
    ages: [8, 12],
    focus: ['small_sided', 'passing', 'attacking'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [7, 'liiviä (3 väriä)', 'bibs (3 colours)'], [6, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      zones: [[12, 38.1, 44, 41.9]],
      goals: [[34, 38.1], [34, 80]],
      balls: [[34.4, 60.6]],
      coaches: [[62, 59]],
      pile: [[62, 67]],
      a: [[22.2, 67.4], [42.5, 70.6], [32.3, 59]],
      b: [[25.5, 48.6], [42.5, 48.6], [37.4, 53.8]],
      n: [[52.6, 60.1]],
      pass: [[[34.8, 59.6], [49.2, 60.1], 0, 1], [[50.9, 58], [42.5, 54.3], 0, 3]],
      run: [[[42.5, 68.5], [40.8, 55.9], 0, 2]],
    }),
    fi: {
      name: '3v3 + jokeri pikkumaaleihin',
      description:
        'Peli 3v3 pikkumaaleihin, ja mukana on jokeri (oma liivi), joka pelaa aina pallollisen joukkueen puolella. Hyökkäävällä joukkueella on näin aina ylivoima 4v3.\n\nJokeri ei saa tehdä maalia itse. Jokeri vaihtuu jokaisen pelin jälkeen.\n\nPelit 3 minuuttia.',
      coachingPoints: ['Ylivoima: etsi vapaa pelaaja', 'Käytä jokeria ja liiku heti syötön jälkeen', 'Puolustajat: ohjaa peli yhdelle puolelle eli rajoita vaihtoehtoja'],
      easier: 'Kaksi jokeria (5v3). Isompi kenttä.',
      harder: 'Jokerilla yksi kosketus. Maali kelpaa vain jokerin syötöstä.',
    },
    en: {
      name: '3v3 with a joker to small goals',
      description:
        'A 3v3 game to small goals with a joker (own bib) who always plays on the side of the team in possession. So the attacking team always has a 4v3 overload.\n\nThe joker may not score. Change the joker after every game.\n\nGames of 3 minutes.',
      coachingPoints: ['With the extra player: find the free one', 'Use the joker and move straight after your pass', 'Defenders: push the play to one side, limiting the options'],
      easier: 'Two jokers (5v3). A bigger pitch.',
      harder: 'The joker has one touch. A goal counts only from the joker\'s pass.',
    },
  },
  {
    id: 'starter_numbers_game',
    category: 'small_sided_game',
    minutes: 10,
    players: [8, 16],
    ages: [6, 12],
    focus: ['attacking', 'defending', 'small_sided'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'liiviä', 'bibs'], [10, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      pitchLines: 'faint',
      teams: { A: 'red', B: 'sky' },
      zones: [[18, 38.1, 32, 41.9]],
      goals: [[34, 38.1], [34, 80]],
      coaches: [[15.1, 83.3]],
      pile: [[9.5, 88]],
      a: [[12.9, 44.7], [12.9, 51.3], [12.9, 66.8], [12.9, 73.4], [12.9, 59]],
      aLabels: ['1', '2', '4', '5', '3'],
      b: [[55.1, 44.7], [55.1, 51.3], [55.1, 66.8], [55.1, 73.4], [55.1, 59]],
      bLabels: ['1', '2', '4', '5', '3'],
      pass: [[[18, 81.1], [33.3, 60.7]]],
      run: [{ from: [15.1, 59], via: [[31.1, 59]], to: [32.5, 45.8], n: 1 }, { from: [52.9, 59], via: [[36.9, 59.6]], to: [35.5, 72.3], n: 1 }],
    }),
    fi: {
      name: 'Numeropeli',
      description:
        'Kaksi joukkuetta kentän vastakkaisilla sivuilla, jokaisella pelaajalla numero. Punaiset hyökkäävät ylämaaliin, siniset alamaaliin. Valmentaja syöttää pallon kentälle ja huutaa numeron: kummankin joukkueen sen numeron pelaaja juoksee sisään, ja peli on 1v1 pikkumaaleihin.\n\nPeli päättyy maaliin tai kun pallo menee ulos, ja pelaajat palaavat paikoilleen. Huuda myös kaksi tai kolme numeroa, jolloin peli on 2v2 tai 3v3.\n\nLaske joukkueiden maalit.',
      coachingPoints: ['Nopea lähtö: ehdi ensimmäisenä palloon', 'Hyökkää heti kohti maalia', 'Kun pelaajia on useampi: puhu ja liiku leveyteen'],
      easier: 'Valmentaja syöttää pallon selvästi lähemmäs toista pelaajaa. Isommat maalit.',
      harder: 'Valmentaja huutaa numeron vasta pallon lähdettyä. Maaliin 6 sekunnissa.',
    },
    en: {
      name: 'Numbers game',
      description:
        'Two teams on opposite sides of the pitch, every player with a number. The reds attack the top goal, the blues the bottom one. The coach plays a ball in and calls a number: that number from each team runs in, and it is 1v1 to small goals.\n\nIt ends with a goal or when the ball goes out, and the players go back to their places. Also call two or three numbers for 2v2 or 3v3.\n\nCount the goals for each team.',
      coachingPoints: ['Quick start: be first to the ball', 'Attack the goal straight away', 'With more players: talk and spread out wide'],
      easier: 'The coach plays the ball clearly closer to one of the players. Bigger goals.',
      harder: 'The coach calls the number only after the ball is played. Score within 6 seconds.',
    },
  },
];

// ---------------------------------------------------------------------------
// As drills
// ---------------------------------------------------------------------------

const cache = new Map<Lang, Drill[]>();

/** The starter drills in the coach's language (Finnish for 'fi*', else English). Read-only. */
export function getStarterDrills(language: string | undefined): Drill[] {
  const lang: Lang = language?.toLowerCase().startsWith('fi') ? 'fi' : 'en';
  const hit = cache.get(lang);
  if (hit) return hit;
  const list = STARTER_DRILL_DEFS.map((def): Drill => {
    const text = def[lang];
    return {
      id: def.id,
      name: text.name,
      category: def.category,
      durationMinutes: def.minutes,
      description: text.description,
      coachingPoints: [...text.coachingPoints],
      equipment: def.equipment.map(([quantity, fi, en]) => ({ type: lang === 'fi' ? fi : en, quantity })),
      diagram: def.diagram,
      gameType: 'soccer',
      isFavorite: false,
      source: 'starter',
      ageMin: def.ages[0],
      ageMax: def.ages[1],
      playersMin: def.players[0],
      playersMax: def.players[1],
      focusTags: [...def.focus],
      easier: text.easier,
      harder: text.harder,
      createdAt: STARTER_TIME,
      updatedAt: STARTER_TIME,
    };
  });
  cache.set(lang, list);
  return list;
}

export const isStarterDrill = (drill: Pick<Drill, 'source'>): boolean => drill.source === 'starter';
