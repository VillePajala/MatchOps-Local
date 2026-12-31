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
  /**
   * Works indoors on a futsal floor as it is (owner r18): a futsal coach is offered only these, drawn
   * on Ruutu (drillLibraryLogic starterDrillsFor). Left out: the throw-in drills (futsal restarts with a
   * kick-in) and the drills built round a big goal and a penalty area.
   */
  indoor?: true;
  diagram: DrillDiagram;
  fi: StarterText;
  en: StarterText;
}

// ---------------------------------------------------------------------------
// Diagram shorthand. Coordinates: x 0..68 across, y 0..100 along (top = the
// goal on a half pitch; on an eighth, owner r19, 34 m across x 26.25 m along:
// the touchline at x 0 and the halfway line at y 100). Player ids are numbered
// in the order given. Every starter drawing uses the r16 default sizes
// (`sizes: 2`, owner 2026-12-14).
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
  /** Mini goals: [x, y] or [x, y, degrees] (a goal on a side line faces out: 90 right, 270 left). */
  goals?: (P | [number, number, number])[];
  balls?: P[];
  /** Version 2 things (plan section 13 #17). */
  markers?: P[];
  pins?: P[];
  /** Cones of a given colour ([x, y, colour]), e.g. the gates of "Väriportit". */
  colorCones?: [number, number, DiagramColor][];
  /**
   * Portable goals (owner r17: juniors never use the full-size goal): `bigGoals` = the 8v8 goal
   * (5 x 2 m), `smallGoals` = 3 x 2 m (handball / futsal). [x, y, degrees]. Mini goals are `goals`.
   */
  bigGoals?: [number, number, number][];
  smallGoals?: [number, number, number][];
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
    ...(parts.goals ?? []).map(([x, y, rot]): DrillDiagramObject => (rot ? { type: 'goal_small', x, y, rot } : { type: 'goal_small', x, y })),
    ...(parts.bigGoals ?? []).map((g): DrillDiagramObject => ({ ...turned('goal')(g), goalSize: '8v8' })),
    ...(parts.smallGoals ?? []).map((g): DrillDiagramObject => ({ ...turned('goal')(g), goalSize: 'small' })),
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
    // An eighth says its piece (owner r19; types.ts areaPartField - this file keeps to type imports):
    // the default one, next to the halfway line, where the drills were laid out.
    ...(area === 'eighth' ? { areaPart: 2 } : {}),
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [6, 16],
    ages: [6, 8],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [10, 'kartiota', 'cones'], [2, 'kiinniottajien liiviä', 'bibs for the taggers']],
    diagram: diagram('eighth', {
      zones: [[10, 11.9, 48, 76.2]],
      cones: [[22, 73.1], [22, 62.2], [22, 37.8], [22, 26.9], [35.2, 55.4], [35.2, 44.6], [47.2, 73.1], [47.2, 62.2], [47.2, 37.8], [47.2, 26.9]],
      balls: [[29.2, 77.2], [14.2, 52.6], [38.2, 22.8], [51.4, 44.6], [53.8, 71.8]],
      coaches: [[61, 50]],
      a: [[31.6, 79.9], [16, 55.4], [40, 20], [53.2, 47.2], [55.6, 74.4]],
      b: [[40, 50], [16, 20]],
      run: [[[41.8, 50], [50.8, 47.2]], [[16, 24.1], [16, 47.2]]],
      drib: [[[30.4, 77.2], [19.6, 67.6]], [[38.8, 22.8], [49.6, 32.4]]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [4, 20],
    ages: [6, 8],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones'], [3, 'kartiota (punainen, keltainen, vihreä)', 'cones (red, yellow, green)']],
    diagram: diagram('eighth', {
      zones: [[10, 11.9, 48, 76.2]],
      cones: [[10, 88.1], [10, 11.9], [58, 88.1], [58, 11.9]],
      colorCones: [[65.3, 38.2, 'red'], [65.3, 31.6, 'gold'], [65.3, 25.1, 'green']],
      balls: [[17.3, 70.4], [14.7, 32.4], [30.7, 52.9], [34.7, 26.6], [42.7, 73.4], [48, 38.2]],
      coaches: [[64.7, 50]],
      a: [[19.3, 73.4], [16.7, 35.3], [32.6, 55.9], [36.7, 23.7], [44.7, 76.3], [50, 41.2]],
      drib: [[[18.7, 70.4], [24.7, 58.8]], [[36, 26.6], [28.7, 35.3]], [[44, 73.4], [38, 61.8]]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'technical',
    minutes: 10,
    players: [6, 16],
    ages: [6, 11],
    focus: ['dribbling', 'defending'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[8.5, 12.5, 51, 75]],
      cones: [[8.5, 12.5], [59.5, 12.5], [8.5, 87.5], [59.5, 87.5]],
      balls: [[21.2, 21.2], [44.2, 23.8], [34, 46.2], [18.7, 66.2], [46.8, 68.8], [39.1, 28.8]],
      coaches: [[34, 94.5]],
      a: [[18.7, 25], [46.8, 27.5], [31.4, 50], [16.1, 70], [49.3, 72.5], [36.5, 32.5]],
      drib: [[[21.2, 23.8], [28.9, 37.5]], [[46.8, 70], [36.5, 60]]],
      gridSize: [16, 16],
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
    indoor: true,
    category: 'technical',
    minutes: 10,
    players: [6, 16],
    ages: [6, 8],
    focus: ['dribbling', 'defending'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones'], [2, 'liiviä', 'bibs']],
    // Theme: the Finnish playground game "Kuka pelkää mustaa miestä?", as "Kuka pelkää puolustajaa?".
    // The id keeps its first name (ids never change).
    diagram: diagram('eighth', {
      zones: [[4, 8.1, 60, 83.8]],
      cones: [[4, 91.9], [4, 8.1], [64, 91.9], [64, 8.1]],
      balls: [[56.3, 78.2], [56.3, 64.7], [56.3, 51], [56.3, 37.5], [56.3, 23.8], [56.3, 10.1]],
      coaches: [[34, 95.9]],
      a: [[59.5, 83.5], [59.5, 69.9], [59.5, 56.3], [59.5, 42.6], [59.5, 29.1], [59.5, 15.4]],
      b: [[35.3, 64.7], [31.1, 31.2]],
      run: [[[33.2, 64.7], [26.9, 75.1]], [[29, 31.2], [22.7, 35.3]]],
      drib: [[[54.2, 78.2], [9, 85.6]], [[54.2, 37.5], [9, 26.9]]],
      pitchLines: 'faint',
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
    equipment: [[1, '8v8-maali', '8v8 goal'], [6, 'kartiota', 'cones'], [6, 'palloa', 'balls']],
    diagram: diagram('quarter', {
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
      bigGoals: [[34, 0, 0]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'small_sided_game',
    minutes: 10,
    players: [4, 12],
    ages: [6, 11],
    focus: ['attacking', 'defending'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      zones: [[14, 21.3, 40, 57.2]],
      cones: [[14, 78.5], [14, 21.5], [54, 78.5], [54, 21.5]],
      goals: [[14, 50, 270], [54, 50, 270]],
      balls: [[34.5, 58.5]],
      coaches: [[33, 93.8]],
      pile: [[25.2, 93.4]],
      a: [[37.2, 63.4], [44.5, 91.9], [49.8, 91.9], [55.1, 91.9]],
      b: [[28.8, 38.5], [19.4, 8.1], [24.6, 8.1], [29.9, 8.1]],
      pass: [[[34.1, 89.1], [36.2, 67.2]]],
      run: [[[30.9, 38.5], [29.9, 51.9]]],
      drib: [[[35.1, 59.6], [18.3, 51.9]]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'small_sided_game',
    minutes: 15,
    players: [6, 12],
    ages: [6, 11],
    focus: ['small_sided', 'attacking'],
    equipment: [[4, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [4, 'liiviä', 'bibs'], [4, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      goals: [[16.3, 0], [51.7, 0], [16.3, 100, 180], [51.7, 100, 180]],
      balls: [[36.2, 61.2]],
      coaches: [[2, 61.8]],
      pile: [[2, 47.1]],
      a: [[15, 79], [39.4, 63.2], [55.8, 84.3]],
      b: [[20.4, 26.5], [47.6, 21.3], [34, 42.2]],
      pass: [[[35.4, 62.2], [19, 76.3], 0, 1]],
      drib: [[[15, 71.2], [15, 32.4], 0, 2]],
      pitchLines: 'faint',
    }),
    fi: {
      name: '3v3 neljään pikkumaaliin',
      description:
        'Kaksi joukkuetta, kummallakin kaksi pikkumaalia puolustettavana. Maalin saa tehdä kumpaan tahansa vastustajan maaliin. Kun toinen maali on tukossa, peli käännetään toiseen maaliin. Leveä kenttä houkuttelee kääntämään pelin toiselle laidalle. Pelit 3–4 minuuttia. Kentän ulkopuolella on varapalloja, jotta peli jatkuu nopeasti.',
      coachingPoints: ['Katso, kumpi maali on vapaa, ja käännä peli sinne', 'Leveys: yksi pelaaja kummallakin laidalla', 'Pallon menetyksen jälkeen kohti omia maaleja'],
      easier: 'Isompi kenttä ja leveämmät maalit.',
      harder: 'Pienempi kenttä. Maali kelpaa vasta kolmen syötön jälkeen. Maalit väärinpäin.',
    },
    en: {
      name: '3v3 to four goals',
      description:
        'Two teams, each defending two small goals. You can score in either of the opponents\' goals. When one goal is blocked, switch the play to the other one. The wide pitch invites switching the play to the other side. Games of 3–4 minutes. Spare balls beside the pitch keep the game going.',
      coachingPoints: ['See which goal is free, and switch the play there', 'Width: one player on each side', 'After losing the ball, get back towards your own goals'],
      easier: 'A bigger pitch and wider goals.',
      harder: 'A smaller pitch. A goal counts only after three passes. Goals turned to face away from the pitch.',
    },
  },
  {
    id: 'starter_dribble_slalom',
    indoor: true,
    category: 'technical',
    minutes: 10,
    players: [4, 16],
    ages: [6, 11],
    focus: ['dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [12, 'kartiota', 'cones']],
    diagram: diagram('eighth', {
      cones: [[18.2, 72.8], [23.2, 72.8], [28.2, 72.8], [33.2, 72.8], [38.2, 72.8], [18.2, 27.2], [23.2, 27.2], [28.2, 27.2], [33.2, 27.2], [38.2, 27.2]],
      balls: [[45, 68.1], [45, 22.4]],
      coaches: [[28.8, 50]],
      pile: [[52.9, 50]],
      a: [[47.7, 72.8], [52.4, 72.8], [57.1, 72.8], [47.7, 27.2], [52.4, 27.2], [57.1, 27.2]],
      drib: [{ from: [44, 72.8], via: [[38.2, 64.3], [33.2, 81.5], [28.2, 64.3], [23.2, 81.5], [18.2, 64.3], [11.4, 69.1]], to: [12.4, 82.4], n: 1 }, [[17.2, 93.8], [45.6, 93.8], 0, 2], { from: [44, 27.2], via: [[38.2, 35.7], [33.2, 18.5], [28.2, 35.7], [23.2, 18.5], [18.2, 35.7], [11.4, 30.9]], to: [12.4, 17.6] }, [[17.2, 6.2], [45.6, 6.2]]],
      pitchLines: 'faint',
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
      balls: [[18, 13.7], [55.3, 13.7], [18, 64.3]],
      coaches: [[52, 76]],
      a: [[15.3, 9.7], [52.7, 9.7], [15.3, 60.3]],
      b: [[15.3, 41.7], [52.7, 41.7], [15.3, 92.3]],
      pass: [[[15.3, 15], [15.3, 36.3], 0.25], [[52.7, 15], [52.7, 36.3], 0.25], [[15.3, 65.7], [15.3, 87], 0.25]],
      gridSize: [15, 15],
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
    indoor: true,
    category: 'technical',
    minutes: 10,
    players: [4, 20],
    ages: [9, 11],
    focus: ['passing'],
    equipment: [[1, 'pallo / pari', 'ball per pair'], [10, 'kartiota', 'cones']],
    diagram: diagram('eighth', {
      zones: [[10, 11.9, 48, 76.2]],
      cones: [[22, 69], [22, 60.9], [19.6, 39.1], [19.6, 30.9], [35.2, 52.6], [35.2, 44.6], [47.2, 71.8], [47.2, 63.5], [48.4, 36.3], [48.4, 28.2]],
      balls: [[26.5, 62.2], [39.7, 45.9], [52.9, 29.6]],
      coaches: [[61, 50]],
      a: [[28, 65], [14.8, 65], [41.2, 48.7], [29.2, 48.7], [54.4, 32.4], [42.4, 32.4]],
      pass: [[[26.8, 65], [17.2, 65]], [[40, 48.7], [31, 48.7]], [[53.2, 32.4], [44.8, 32.4]]],
      pitchLines: 'faint',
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
    indoor: true,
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
    indoor: true,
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
    indoor: true,
    category: 'technical',
    minutes: 10,
    players: [4, 12],
    ages: [9, 14],
    focus: ['dribbling', 'defending', 'attacking'],
    equipment: [[6, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      zones: [[14, 27.1, 40, 45.7]],
      cones: [[14, 72.8], [14, 27.2], [54, 72.8], [54, 27.2]],
      balls: [[18, 50]],
      coaches: [[33.9, 95.7]],
      pile: [[9.7, 30.9]],
      a: [[46, 50], [57.1, 58.4], [57.1, 41.6]],
      b: [[16, 50]],
      extra: [[61.7, 50, 'A']],
      pass: [[[18.7, 50], [44, 50]]],
      run: [[[17.1, 45.7], [29, 45.7]]],
      phases: [
        { at: { p4: [30, 47.9], ball1: [44.5, 49] }, run: [[[31.6, 45.7], [35, 42.8]]], drib: [{ from: [43.5, 47.9], via: [[35, 36.5]], to: [18, 35.4] }] },
        { at: { p1: [17.1, 35.4], ball1: [14.6, 33.4], p4: [24, 41.6] } },
      ],
      pitchLines: 'faint',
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
    equipment: [[1, '8v8-maali', '8v8 goal'], [4, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('quarter', {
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
      bigGoals: [[34, 0, 0]],
      pitchLines: 'faint',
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
    equipment: [[1, '8v8-maali', '8v8 goal'], [3, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('quarter', {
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
      bigGoals: [[34, 0, 0]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'technical',
    minutes: 10,
    players: [3, 12],
    ages: [12, 14],
    focus: ['passing', 'dribbling'],
    equipment: [[8, 'kartiota', 'cones'], [4, 'palloa', 'balls']],
    diagram: diagram('grid', {
      cones: [[12.7, 14], [23.3, 14], [44.7, 14], [55.3, 14]],
      balls: [[36.7, 83]],
      coaches: [[61, 60]],
      pile: [[44.7, 90]],
      a: [[34, 86], [34, 52]],
      b: [[34, 42]],
      pass: [[[34, 82], [34, 56]]],
      drib: [[[36.7, 53], [50, 18]]],
      gridSize: [15, 20],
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
    indoor: true,
    category: 'game',
    minutes: 20,
    players: [8, 12],
    ages: [9, 14],
    focus: ['small_sided', 'attacking', 'defending'],
    equipment: [[2, 'pientä maalia 3 × 2 m', 'small goals 3 × 2 m'], [4, 'kartiota', 'cones'], [5, 'liiviä', 'bibs'], [6, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      balls: [[37.7, 53.4]],
      coaches: [[3, 50]],
      pile: [[48, 3], [48, 97]],
      a: [[12.1, 70.4], [55.9, 72.7], [34, 56.7], [24.3, 34.2]],
      b: [[17, 27.3], [51, 27.3], [36.4, 41], [46.1, 63.6]],
      gkA: [[34, 92.3]],
      gkB: [[34, 7.9]],
      pass: [[[34, 54.5], [25.6, 37.5]]],
      run: [[[12.1, 68.1], [7.3, 38.7]]],
      smallGoals: [[34, 0, 0], [34, 100, 180]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'game',
    minutes: 15,
    players: [9, 12],
    ages: [12, 14],
    focus: ['transitions', 'small_sided'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'liiviä (2 väriä)', 'bibs (2 colours)'], [8, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      zones: [[6, 8.1, 56, 83.8]],
      goals: [[6, 50, 270], [62, 50, 270]],
      balls: [[25.4, 47.1]],
      coaches: [[34, 95.9]],
      pile: [[64.9, 14.7]],
      a: [[34.7, 71], [30.4, 26.2], [27.5, 50]],
      b: [[20.4, 59], [18.9, 38.1], [11.8, 50]],
      n: [[64.9, 64.9], [64.9, 50], [64.9, 35.1]],
      pass: [[[26.8, 45.6], [29.7, 30.6]]],
      run: [[[62.9, 65.9], [52, 73.1]]],
      pitchLines: 'faint',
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
    indoor: true,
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
    indoor: true,
    category: 'tactical',
    minutes: 10,
    players: [4, 12],
    ages: [12, 14],
    focus: ['defending'],
    equipment: [[6, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      zones: [[14, 30.9, 40, 38.1]],
      cones: [[14, 69], [14, 30.9], [54, 69], [54, 30.9], [33.9, 69], [33.9, 30.9]],
      balls: [[18, 50]],
      coaches: [[33.9, 91.9]],
      pile: [[8.6, 34.7]],
      a: [[47, 50], [59.5, 50], [64.9, 50]],
      b: [[16, 50], [8.5, 50], [3.1, 50]],
      pass: [[[18.2, 50], [44.9, 50], 0, 1]],
      run: [[[17.1, 44.4], [33.9, 44.4], 0, 2]],
      drib: [[[44.5, 47.4], [39, 39.1], 0, 3]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [4, 24],
    ages: [9, 14],
    focus: ['warmup', 'physical'],
    equipment: [[8, 'kartiota', 'cones'], [1, 'pallo / pelaaja', 'ball per player']],
    diagram: diagram('eighth', {
      cones: [[53, 72.4], [53, 56.8], [53, 41], [53, 25.3], [13.1, 72.4], [13.1, 56.8], [13.1, 41], [13.1, 25.3]],
      coaches: [[34, 91.2]],
      pile: [[61.2, 88.2]],
      a: [[57.8, 72.4], [57.8, 56.8], [57.8, 41], [57.8, 25.3], [34, 72.4], [62.9, 72.4], [62.9, 56.8], [62.9, 41], [62.9, 25.3]],
      run: [[[54.4, 72.4], [37.1, 72.4]], [[54.4, 56.8], [14.6, 56.8]], [[54.4, 41], [14.6, 41]], [[54.4, 25.3], [14.6, 25.3]]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'game',
    minutes: 15,
    players: [8, 14],
    ages: [12, 14],
    focus: ['small_sided', 'passing', 'attacking'],
    equipment: [[8, 'kartiota', 'cones'], [6, 'liiviä', 'bibs'], [4, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      zones: [[0, 0, 68, 13.6], [0, 86.4, 68, 13.6]],
      cones: [[0, 13.6], [68, 13.6], [0, 86.4], [68, 86.4]],
      balls: [[37.7, 48.8]],
      coaches: [[65, 50]],
      pile: [[65, 62]],
      a: [[14.5, 65.9], [53.5, 68.2], [34, 52.2], [19.5, 31.8], [48.5, 24.9]],
      b: [[21.8, 45.4], [46.2, 43.2], [34, 27.3], [12.2, 75.1], [55.8, 79.5]],
      pass: [[[34, 50], [48.5, 28.3]], [[48.5, 22.7], [41.3, 6.8]]],
      run: [[[19.5, 29.5], [38.8, 6.8]]],
      pitchLines: 'faint',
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
    indoor: true,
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [6, 30],
    ages: [6, 14],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'lautaskartiota', 'flat markers']],
    diagram: diagram('eighth', {
      zones: [[14, 11.9, 40, 76.2]],
      balls: [[22, 69.9], [20, 34.6], [32, 20], [35, 60.9], [41, 40.6], [48, 72.8], [49, 22.9]],
      markers: [[14, 88.1], [14, 11.9], [54, 88.1], [54, 11.9]],
      coaches: [[12, 50]],
      a: [[21, 73.4], [19, 38.2], [31, 23.5], [34, 64.7], [40, 44.1], [47, 76.5], [48, 26.5]],
      drib: [[[23, 70.4], [24, 52.9], 0.3], [[33, 20.6], [41, 26.5], -0.3], [[49, 73.4], [40, 79.4], 0.3], [[42, 41.2], [46, 58.8], -0.2]],
      texts: [[58.5, 50, '20 × 20 m']],
      pitchLines: 'faint',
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
    indoor: true,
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [8, 16],
    ages: [8, 14],
    focus: ['warmup', 'passing'],
    equipment: [[4, 'kartiota', 'cones'], [2, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      cones: [[17.2, 50], [34, 19.7], [50.8, 50], [34, 80.3]],
      balls: [[14.8, 45.7]],
      coaches: [[34, 50]],
      pile: [[34, 39.9]],
      a: [[13, 50], [8.8, 50], [34, 13.1], [34, 5.1], [55, 50], [59.2, 50], [34, 86.9], [34, 94.9]],
      pass: [[[14.8, 51.6], [32.2, 85.3], 0, 1]],
      run: [[[11.8, 55], [30.7, 94.1], 0.3, 2]],
      phases: [
        { at: { ball1: [35.8, 84.4], p1: [39.1, 94.1], p2: [13, 50] }, pass: [[[37, 83.7], [53.2, 55], 0, 1]], run: [[[40.5, 92.1], [62.2, 56.8], 0.3, 2]] },
        { at: { ball1: [57.4, 45.7], p7: [61.6, 41.6], p8: [34, 86.9], p1: [34, 94.9] } },
      ],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [6, 20],
    ages: [6, 10],
    focus: ['warmup', 'dribbling'],
    equipment: [[16, 'kartiota', 'cones'], [12, 'palloa', 'balls'], [3, 'liivisarjaa', 'sets of bibs']],
    diagram: diagram('eighth', {
      zones: [[11.1, 69.7, 10.4, 17.2], [11.1, 13.1, 10.4, 17.2], [46.4, 41.5, 10.4, 17.2]],
      circles: [[24.7, 35.3, 17.7, 29.6]],
      balls: [[27.3, 37.1], [40.7, 54.3]],
      coaches: [[40.3, 14.3]],
      pile: [[33.5, 50]],
      a: [[14.2, 80.9], [18.4, 75.9], [25.7, 63.5]],
      b: [[14.2, 24.1], [18.4, 19.3], [28.8, 40.1]],
      n: [[50.7, 53.7], [53.8, 46.3], [39.2, 57.4]],
      run: [[[19.9, 72.2], [24.6, 62.4]]],
      drib: [[[26.7, 37.6], [20.5, 26.6], 0.2], [[41.5, 53.7], [47, 51.2]]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [6, 20],
    ages: [6, 11],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [1, 'liivi / pelaaja', 'bib per player'], [4, 'kartiota', 'cones']],
    diagram: diagram('eighth', {
      zones: [[10, 11.9, 48, 76.2]],
      cones: [[10, 88.1], [10, 11.9], [58, 88.1], [58, 11.9]],
      balls: [[20.7, 69.7], [18.2, 31.6], [34.6, 49.3], [40.9, 20], [47.3, 72.6], [52.3, 37.5]],
      coaches: [[62.4, 50]],
      a: [[18.8, 73.4], [16.3, 35.3], [32.7, 52.9], [39, 23.7], [45.4, 76.3], [50.5, 41.2]],
      drib: [[[22, 70.4], [30.9, 57.4], 0.3], [[42.2, 23.7], [48.6, 35.3], -0.2], [[35.3, 48.5], [40.3, 35.3]]],
      strokes: [[[[16.9, 76.3], [15, 78.5], [13.2, 77.1]], 'red'], [[[14.4, 38.2], [12.5, 40.4], [10.6, 39]], 'red'], [[[30.9, 55.9], [29, 58.1], [27.1, 56.6]], 'red'], [[[37.1, 26.6], [35.3, 28.7], [33.4, 27.4]], 'red'], [[[43.5, 79.3], [41.6, 81.5], [39.7, 80]], 'red'], [[[48.6, 44.1], [46.6, 46.3], [44.7, 44.9]], 'red']],
      pitchLines: 'faint',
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
    diagram: diagram('eighth', {
      balls: [[20.2, 47.2]],
      markers: [[56.8, 72.4], [56.8, 50], [56.8, 27.6], [11.2, 72.4], [11.2, 50], [11.2, 27.6]],
      coaches: [[34, 16.3]],
      a: [[36.4, 72.4], [41.2, 50], [38.8, 27.6]],
      b: [[25.6, 72.4], [18.4, 50], [28, 27.6]],
      pass: [[[20.8, 48.8], [32.8, 45.6], 0.2, 1]],
      run: [[[38.8, 47.8], [34.6, 45.6], 0, 2], [[16.6, 54.4], [10.6, 54.4]]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [4, 20],
    ages: [6, 9],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [10, 'kartiota (3 väriä)', 'cones (3 colours)']],
    diagram: diagram('eighth', {
      zones: [[10, 11.9, 48, 76.2]],
      colorCones: [[18.4, 77.2, 'red'], [18.4, 63.5, 'red'], [18.4, 36.3, 'sky'], [18.4, 22.8, 'sky'], [34, 56.8, 'gold'], [34, 43.2, 'gold'], [49.6, 77.2, 'sky'], [49.6, 63.5, 'sky'], [49.6, 36.3, 'red'], [49.6, 22.8, 'red']],
      balls: [[26.2, 52.1], [34.6, 19.4], [32.2, 73.8], [40.6, 46.6], [53.8, 24.9]],
      coaches: [[62.2, 50]],
      a: [[24.4, 55.4], [32.8, 22.8], [30.4, 77.2], [42.4, 50], [55.6, 28.2]],
      drib: [[[26.8, 55.4], [14.8, 70.4], 0.3], [[40, 50], [28, 50]], [[53.2, 28.2], [43.6, 29.6]]],
      pitchLines: 'faint',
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
    indoor: true,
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [6, 20],
    ages: [7, 12],
    focus: ['warmup', 'passing', 'dribbling'],
    equipment: [[3, 'palloa', 'balls'], [3, 'liiviä', 'bibs'], [4, 'kartiota', 'cones']],
    diagram: diagram('eighth', {
      zones: [[10, 11.9, 48, 76.2]],
      cones: [[10, 88.1], [10, 11.9], [58, 88.1], [58, 11.9]],
      balls: [[27.4, 64], [45.4, 28.7]],
      coaches: [[61, 50]],
      a: [[16, 76.3], [17.2, 41.2], [26.8, 20.7], [40, 55.9], [50.8, 76.3], [54.4, 23.7]],
      b: [[29.2, 67.6], [43.6, 32.4]],
      pass: [[[28, 64.7], [19.6, 44.1]]],
      run: [[[18.4, 38.2], [14.8, 23.7]], [[28.6, 17.8], [36.4, 14.9]]],
      drib: [[[46, 32.4], [52, 26.6], 0.2]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'warmup',
    minutes: 10,
    players: [2, 24],
    ages: [6, 12],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones']],
    diagram: diagram('eighth', {
      zones: [[10, 11.9, 48, 76.2]],
      cones: [[10, 88.1], [10, 11.9], [58, 88.1], [58, 11.9]],
      balls: [[18.1, 64], [20.5, 25.9], [40.9, 43.4], [25.3, 69.7], [31, 20], [51.4, 52.2]],
      coaches: [[61, 50]],
      a: [[19.6, 67.6], [22, 29.4], [42.4, 47.1]],
      b: [[26.8, 73.4], [29.2, 23.7], [49.6, 55.9]],
      drib: [[[18.4, 64.7], [14.8, 44.1], 0.3], [[20.8, 26.6], [12.4, 35.3], -0.3], [[41.2, 44.1], [36.4, 26.6], 0.3], [[25.6, 70.4], [22, 63.2]]],
      pitchLines: 'faint',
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
    indoor: true,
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
    indoor: true,
    category: 'small_sided_game',
    minutes: 10,
    players: [6, 15],
    ages: [8, 14],
    focus: ['attacking', 'defending', 'transitions'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [8, 'kartiota', 'cones'], [10, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      zones: [[9, 11.9, 50, 76.2]],
      cones: [[59, 82.2], [59, 67.5], [59, 32.5], [59, 17.8]],
      goals: [[9, 67.5, 270], [9, 32.5, 270]],
      balls: [[43.5, 61]],
      coaches: [[34, 95.6]],
      pile: [[63.9, 73.5]],
      a: [[45.4, 64.7], [44.1, 35.3], [63.6, 55.9], [63.6, 44.1]],
      b: [[23.9, 50], [10.3, 6]],
      pass: [[[30.7, 54.4], [29.3, 36.9], 0, 2], [[29.9, 33.8], [11.8, 33.8], 0, 3]],
      run: [[[41.5, 35.3], [32, 32.5]], [[25.9, 50], [29.9, 52.8]]],
      drib: [[[42.8, 64.7], [32, 55.9], 0, 1]],
      pitchLines: 'faint',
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
    indoor: true,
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
    equipment: [[1, '8v8-maali', '8v8 goal'], [2, 'pikkumaalia', 'small goals'], [10, 'palloa', 'balls'], [6, 'liiviä', 'bibs']],
    diagram: diagram('quarter', {
      goals: [[18, 100, 180], [50, 100, 180]],
      balls: [[36.5, 67]],
      coaches: [[62, 45]],
      pile: [[58, 94]],
      a: [[14, 66], [34, 70], [54, 66], [26, 91], [34, 91], [42, 91]],
      b: [[26, 30], [42, 32]],
      gkB: [[34, 5]],
      pass: [[[32, 47], [19, 41], 0, 2]],
      run: [[[54, 62], [46, 28], 0.2], [[14, 62], [17, 44], 0, 2], [[28, 33], [32, 41]]],
      drib: [[[34, 66], [34, 50], 0, 1]],
      bigGoals: [[34, 0, 0]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'small_sided_game',
    minutes: 20,
    players: [10, 12],
    ages: [10, 14],
    focus: ['attacking', 'small_sided', 'shooting'],
    equipment: [[2, 'pientä maalia 3 × 2 m', 'small goals 3 × 2 m'], [8, 'kartiota', 'cones'], [6, 'liiviä (2 väriä)', 'bibs (2 colours)'], [8, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      lines: [[0, 11.4, 68, 11.4], [0, 88.6, 68, 88.6]],
      balls: [[22.4, 69.3]],
      coaches: [[50, 97.5]],
      pile: [[60, 97.5]],
      a: [[17.1, 30], [20, 66.7], [32.4, 43.3], [43.3, 70]],
      b: [[46.4, 33.3], [52.5, 60], [38.7, 53.3], [23.1, 40]],
      n: [[38.7, 8.3], [24.7, 91.7]],
      gkA: [[6.2, 50]],
      gkB: [[61.8, 50]],
      pass: [[[21.6, 65], [36.3, 13.3], 0, 1], [[52.5, 11.7], [58.7, 51.7], 0.3, 3]],
      run: [[[47, 71.3], [61, 66.7]]],
      drib: [[[41.8, 8.3], [50.3, 8.3], 0, 2]],
      smallGoals: [[0, 50, 270], [68, 50, 90]],
      pitchLines: 'faint',
    }),
    fi: {
      name: '4v4 + laitapelaajat',
      description:
        '4v4-peli maalivahdeilla. Kummallakin laidalla on kapea kaista, jossa on laitapelaaja; laitapelaajat pelaavat aina pallollisen joukkueen puolella, eikä kaistalla saa taklata. Leveä kenttä houkuttelee käyttämään laitoja.\n\nLaitapelaaja saa kuljettaa kaistallaan ja keskittää tai syöttää takaisin keskelle; maali keskityksestä on kaksi pistettä.\n\nPelit 4 minuuttia, laitapelaajat vaihtuvat jokaisen pelin jälkeen.',
      coachingPoints: ['Käännä peli laidalle, kun keskellä on ahdasta', 'Liiku oikein keskityksiin: yksi lähelle, yksi kauas', 'Laitapelaaja: katse ylös ennen keskitystä'],
      easier: 'Leveämmät kaistat ja laitapelaajalle vapaa kosketusmäärä.',
      harder: 'Laitapelaajalla kolme kosketusta. Maali vain keskityksen jälkeisestä tilanteesta.',
    },
    en: {
      name: '4v4 with wingers',
      description:
        'A 4v4 game with goalkeepers. Each side has a narrow lane with a winger; the wingers always play on the side of the team in possession, and there is no tackling in the lane. The wide pitch invites play out to the wings.\n\nA winger may dribble along the lane and cross, or pass back into the middle; a goal from a cross is worth two points.\n\nGames of 4 minutes, the wingers change after every game.',
      coachingPoints: ['Switch the play wide when the middle is crowded', 'Move well for crosses: one near, one far', 'Winger: look up before the cross'],
      easier: 'Wider channels and free touches for the wingers.',
      harder: 'Wingers have three touches. A goal counts only from the play after a cross.',
    },
  },
  {
    id: 'starter_rondo_3v1_triangle',
    indoor: true,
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
    indoor: true,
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
    indoor: true,
    category: 'small_sided_game',
    minutes: 15,
    players: [10, 12],
    ages: [10, 14],
    focus: ['passing', 'attacking', 'small_sided'],
    equipment: [[4, 'kartiota', 'cones'], [10, 'liiviä (3 väriä)', 'bibs (3 colours)'], [6, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      balls: [[5.1, 45]],
      coaches: [[27.2, 4.4]],
      pile: [[35.4, 4.4]],
      a: [[16, 76.8], [21.4, 23.2], [43, 65.4], [53.7, 26.8]],
      b: [[25, 57.8], [35.8, 34.6], [55.5, 80.7], [41.2, 11.6]],
      n: [[2.7, 50], [65.3, 50]],
      pass: [[[4.9, 50.9], [12.5, 75], 0, 1], [[18.8, 73.2], [51, 30.7], 0.2, 2], [[56.3, 26.8], [63.2, 45.9], 0, 3]],
      run: [[[26.8, 57.8], [21.4, 69.3]]],
      pitchLines: 'faint',
    }),
    fi: {
      name: 'Pallonhallinta 4v4 + kohdepelaajat',
      description:
        '4v4-peli kahdella joukkueella. Kentän kummassakin päädyssä on kohdepelaaja, joka pelaa aina pallollisen joukkueen puolella.\n\nPisteen saa, kun joukkue saa pallon kulkemaan päädyn kohdepelaajalta toiselle omien kautta. Sen jälkeen sama joukkue jatkaa toiseen suuntaan. Kohdepelaajilla kaksi kosketusta, eikä heitä saa taklata.\n\nPelit 3–4 minuuttia, kohdepelaajat vaihtuvat.',
      coachingPoints: ['Leveys ja syvyys: joku on aina syöttölinjassa kohdepelaajalle', 'Katse ylös: näetkö kohdepelaajan, ennen kuin vastaanotat syötön?', 'Menetyksen jälkeen lähin prässää heti'],
      easier: 'Jokeri keskelle: pelaa aina pallollisen joukkueen kanssa (5v4).',
      harder: 'Korkeintaan kaksi kosketusta. Kohdepelaajalla yksi kosketus.',
    },
    en: {
      name: 'Possession to targets 4v4+2',
      description:
        'A 4v4 game with two teams. At each end of the pitch there is a target player who always plays on the side of the team in possession.\n\nA point is scored when the team gets the ball from one target player to the other through its own players. The same team then goes the other way. Target players have two touches and may not be tackled.\n\nGames of 3–4 minutes, then change the target players.',
      coachingPoints: ['Width and depth: someone always in a passing line to the target', 'Eyes up: can you see the target before you receive the pass?', 'After losing the ball the nearest player presses at once'],
      easier: 'A joker in the middle, who always plays with the team in possession (5v4).',
      harder: 'Two touches at most. One touch for the target players.',
    },
  },
  {
    id: 'starter_three_team_possession',
    indoor: true,
    category: 'rondo',
    minutes: 15,
    players: [12, 15],
    ages: [11, 14],
    focus: ['passing', 'defending', 'transitions'],
    equipment: [[4, 'kartiota', 'cones'], [12, 'liiviä (3 väriä)', 'bibs (3 colours)'], [6, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      balls: [[7.5, 33.2]],
      coaches: [[66.3, 50]],
      pile: [[66, 11.8]],
      a: [[15.2, 89.3], [5.8, 28.8], [44.1, 8.8], [63.2, 71.5]],
      b: [[25.5, 60.7], [22.1, 35.7], [40.8, 50.1], [44.1, 71.5]],
      n: [[8.8, 64.4], [18.7, 6.6], [62.6, 28.5], [47.6, 92.9]],
      pass: [[[7.2, 34.1], [8.8, 59], 0, 1], [[11.9, 66.2], [45.2, 90.4], 0.2, 2]],
      run: [[[41.6, 71.5], [42.5, 85.7]]],
      pitchLines: 'faint',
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
    equipment: [[1, '8v8-maali', '8v8 goal'], [2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'liiviä', 'bibs'], [10, 'palloa', 'balls']],
    diagram: diagram('quarter', {
      teams: { A: 'red', B: 'sky' },
      goals: [[14, 100, 180], [54, 100, 180]],
      balls: [[32.2, 60.7]],
      coaches: [[3, 45]],
      pile: [[3, 57]],
      a: [[21.8, 21.4], [46.2, 21.4], [29.2, 38.1], [17, 54.7]],
      b: [[9.7, 38.1], [55.8, 35.7], [29.2, 64.3], [51, 59.5]],
      gkA: [[34, 3.6]],
      pass: [[[32.9, 59.5], [52.8, 39.9]]],
      run: [[[31.5, 41.7], [40.1, 50.1]]],
      phases: [
        { at: { p3: [38.8, 48.9], ball1: [41.3, 51.7] }, run: [[[53.5, 63.1], [58.3, 81]], [[30.4, 67.9], [43.7, 85.8]]], drib: [[[41.3, 53.5], [52.5, 92]]] },
        { at: { p3: [59.5, 91], ball1: [54, 96.5], p8: [57.8, 82.5], p7: [43.7, 85.8] } },
      ],
      bigGoals: [[34, 0, 0]],
      pitchLines: 'faint',
    }),
    fi: {
      name: '4v4 + vastahyökkäysmaalit',
      description:
        'Siniset hyökkäävät isoon maaliin, jossa on maalivahti. Punaiset puolustavat, ja kun he voittavat pallon, he hyökkäävät heti kahteen pikkumaaliin kentän toisessa päässä. Pitkä kenttä antaa tilaa vastahyökkäykselle.\n\nPunaisten vastahyökkäysmaali kelpaa vain 8 sekunnin sisällä pallon voittamisesta. Kun siniset menettävät pallon, he yrittävät voittaa sen heti takaisin, ennen kuin punaiset onnistuvat maalinteossa.\n\nRoolit vaihtuvat 4 minuutin välein.',
      coachingPoints: ['Pallon voittaneet: syöttö eteenpäin mahdollisimman nopeasti', 'Pallon menettäneet: lähin prässää, muut suojaavat maaleja', 'Hyökkäyksessä ajattele jo mahdollista pallonmenetystä: joku aina varmistaa'],
      easier: 'Vastahyökkäykseen 12 sekuntia. Punaisilla yksi pelaaja enemmän.',
      harder: 'Vastahyökkäykseen 6 sekuntia. Sinisten maali hyväksytään vasta kuuden syötön jälkeen.',
    },
    en: {
      name: '4v4 with counter goals',
      description:
        'The blues attack a big goal with a goalkeeper. The reds defend, and when they win the ball they counter at once to two small goals at the other end of the pitch. The long pitch gives room for the counter.\n\nA red counter goal counts only within 8 seconds of winning the ball. When the blues lose the ball, they try to win it straight back before the reds manage to score.\n\nChange roles every 4 minutes.',
      coachingPoints: ['Ball won: pass forward as quickly as possible', 'Ball lost: the nearest presses, the others protect the goals', 'While attacking, think ahead to losing the ball: someone always covers'],
      easier: 'Twelve seconds for the counter. The reds get one extra player.',
      harder: 'Six seconds for the counter. A blue goal only after 6 passes.',
    },
  },
  {
    id: 'starter_3v3_joker',
    indoor: true,
    category: 'small_sided_game',
    minutes: 15,
    players: [7, 9],
    ages: [8, 12],
    focus: ['small_sided', 'passing', 'attacking'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [7, 'liiviä (3 väriä)', 'bibs (3 colours)'], [6, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      goals: [[0, 50, 270], [68, 50, 90]],
      balls: [[36.5, 49.1]],
      coaches: [[28.6, 4.4]],
      pile: [[36.7, 4.4]],
      a: [[47.5, 76.8], [52.8, 30.7], [33.9, 53.8]],
      b: [[17.1, 69.3], [17.1, 30.7], [25.5, 42.2]],
      n: [[35.7, 7.8]],
      pass: [[[34.9, 48.2], [35.7, 15.4], 0, 1], [[32.3, 11.6], [26.3, 30.7], 0, 3]],
      run: [[[49.4, 30.7], [28.9, 34.6], 0, 2]],
      pitchLines: 'faint',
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
    indoor: true,
    category: 'small_sided_game',
    minutes: 10,
    players: [8, 16],
    ages: [6, 12],
    focus: ['attacking', 'defending', 'small_sided'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'liiviä', 'bibs'], [10, 'palloa', 'balls']],
    diagram: diagram('eighth', {
      teams: { A: 'red', B: 'sky' },
      zones: [[12, 19.4, 44, 61]],
      goals: [[12, 50, 270], [56, 50, 270]],
      coaches: [[59.5, 86]],
      pile: [[63.2, 92.6]],
      a: [[18.9, 90.1], [25.8, 90.1], [42.2, 90.1], [49.1, 90.1], [33.9, 90.1]],
      aLabels: ['1', '2', '4', '5', '3'],
      b: [[18.9, 9.9], [25.8, 9.9], [42.2, 9.9], [49.1, 9.9], [33.9, 9.9]],
      bLabels: ['1', '2', '4', '5', '3'],
      pass: [[[57.2, 80.4], [35.8, 51.3]]],
      run: [{ from: [33.9, 86], via: [[33.9, 55.6]], to: [20.1, 52.8], n: 1 }, { from: [33.9, 14], via: [[34.6, 44.4]], to: [47.9, 47.2], n: 1 }],
      pitchLines: 'faint',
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

/** The starter drills that work indoors on a futsal floor (owner r18: StarterDrillDef.indoor). */
export const INDOOR_STARTER_IDS: ReadonlySet<string> = new Set(STARTER_DRILL_DEFS.filter((d) => d.indoor).map((d) => d.id));
