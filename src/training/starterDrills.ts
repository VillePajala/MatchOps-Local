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
  Drill,
  DrillCategory,
  DrillDiagram,
  DrillDiagramArea,
  DrillDiagramArrow,
  DrillDiagramObject,
  DrillDiagramPlayer,
  DrillFocusTag,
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
// goal on a half pitch). Player ids are numbered in the order given.
// ---------------------------------------------------------------------------

/** An arrow: from, to, and optionally its bend (-1..1) and order number. */
type Arrow = [P, P] | [P, P, number] | [P, P, number, number];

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
  /** [x, y, degrees]: a ladder lies along the pitch at 0. */
  ladders?: [number, number, number][];
  /** [x, y, degrees]: a hurdle lies across the pitch at 0. */
  hurdles?: [number, number, number][];
  coaches?: P[];
  pass?: Arrow[];
  run?: Arrow[];
  drib?: Arrow[];
  zones?: [number, number, number, number][];
  circles?: [number, number, number, number][];
  texts?: [number, number, string][];
}

function diagram(area: DrillDiagramArea, parts: Parts): DrillDiagram {
  const players: DrillDiagramPlayer[] = [];
  const add = (side: DrillDiagramPlayer['side'], gk = false) => (point: P) =>
    players.push({ id: `p${players.length + 1}`, x: point[0], y: point[1], side, ...(gk ? { gk: true as const } : {}) });
  (parts.a ?? []).forEach(add('A'));
  (parts.b ?? []).forEach(add('B'));
  (parts.n ?? []).forEach(add('N'));
  (parts.gkA ?? []).forEach(add('A', true));
  (parts.gkB ?? []).forEach(add('B', true));
  const at = (type: DrillDiagramObject['type']) => ([x, y]: P): DrillDiagramObject => ({ type, x, y });
  const turned = (type: DrillDiagramObject['type']) => ([x, y, rot]: [number, number, number]): DrillDiagramObject =>
    rot ? { type, x, y, rot } : { type, x, y };
  const objects: DrillDiagramObject[] = [
    ...(parts.cones ?? []).map(at('cone')),
    ...(parts.goals ?? []).map(at('goal_small')),
    ...(parts.balls ?? []).map(at('ball')),
    ...(parts.markers ?? []).map(at('marker')),
    ...(parts.pins ?? []).map(at('pin')),
    ...(parts.ladders ?? []).map(turned('ladder')),
    ...(parts.hurdles ?? []).map(turned('hurdle')),
    ...(parts.coaches ?? []).map(at('coach')),
  ];
  const arrow = (kind: DrillDiagramArrow['kind']) => ([from, to, bend, n]: Arrow): DrillDiagramArrow => ({
    kind,
    from,
    to,
    ...(bend ? { bend } : {}),
    ...(n ? { n } : {}),
  });
  const arrows: DrillDiagramArrow[] = [
    ...(parts.pass ?? []).map(arrow('pass')),
    ...(parts.run ?? []).map(arrow('run')),
    ...(parts.drib ?? []).map(arrow('drib')),
  ];
  return {
    v: 2,
    area,
    players,
    objects,
    arrows,
    zones: [
      ...(parts.zones ?? []).map(([x, y, w, h]) => ({ kind: 'rect' as const, x, y, w, h })),
      ...(parts.circles ?? []).map(([x, y, w, h]) => ({ kind: 'circle' as const, x, y, w, h })),
    ],
    texts: (parts.texts ?? []).map(([x, y, text]) => ({ x, y, text })),
  };
}

// ---------------------------------------------------------------------------
// The drills (25). Ages 6-14 (written for 6-8, 9-11 and 12-14 year olds). The last three (warm-up
// and ball routines with version 2 pictures, plan section 13 #11) wait for the
// owner's review like the first 22 did.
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
      a: [[12, 46], [30, 20], [56, 60], [36, 82], [16, 86]],
      b: [[34, 64], [56, 20]],
      balls: [[14, 42], [32, 17], [54, 57], [38, 79], [18, 83]],
      drib: [[[14, 44], [21, 26]], [[54, 58], [47, 76]]],
      run: [[[34, 66], [36, 78]]],
    }),
    fi: {
      name: 'Porttihippa',
      description:
        'Jokaisella on pallo, ja kentällä on kartioista tehtyjä portteja. Pelaajat kuljettavat ja yrittävät käydä mahdollisimman monen portin läpi. Kaksi kiinniottajaa (liivit, ei palloa) yrittää koskettaa. Kiinni jäänyt seisoo jalat haarallaan ja pallo käsissä; vapaa pelaaja vapauttaa hänet kuljettamalla pallon jalkojen välistä. Vaihda kiinniottajat minuutin välein.',
      coachingPoints: ['Pallo lähellä jalkaa, pienet kosketukset', 'Katse ylös: missä on vapaa portti ja missä kiinniottaja', 'Suunnanmuutos heti portin jälkeen'],
      easier: 'Yksi kiinniottaja ja enemmän portteja. Kiinniottajat kävelevät.',
      harder: 'Kolme kiinniottajaa ja vähemmän portteja. Portin läpi vain heikommalla jalalla.',
    },
    en: {
      name: 'Gate tag',
      description:
        'Everyone has a ball, and the area has gates made of cones. Players dribble and try to go through as many gates as they can. Two taggers (bibs, no ball) try to touch them. A tagged player stands with legs apart holding the ball; a free player sets them free by dribbling the ball between their legs. Change the taggers every minute.',
      coachingPoints: ['Ball close to the foot, small touches', 'Eyes up: where is a free gate, where is a tagger', 'Change direction right after the gate'],
      easier: 'One tagger and more gates. The taggers walk.',
      harder: 'Three taggers and fewer gates. Through a gate with the weaker foot only.',
    },
  },
  {
    id: 'starter_traffic_lights',
    category: 'warmup',
    minutes: 8,
    players: [4, 20],
    ages: [6, 8],
    focus: ['warmup', 'dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[8, 12, 52, 72]],
      cones: [[8, 12], [60, 12], [8, 84], [60, 84]],
      a: [[18, 26], [44, 22], [30, 46], [52, 52], [16, 64], [40, 72]],
      n: [[34, 94]],
      balls: [[20, 23], [46, 19], [32, 43], [50, 49], [18, 61], [42, 69]],
      drib: [[[20, 25], [28, 34]], [[50, 51], [44, 40]], [[18, 63], [26, 54]]],
    }),
    fi: {
      name: 'Liikennevalot',
      description:
        'Kaikki kuljettavat omaa palloa alueella. Valmentaja huutaa värin: vihreä = kuljeta reippaasti, keltainen = hidasta ja kuljeta varovasti, punainen = pysäytä pallo pohjalla ja seiso paikallasi. Lisää värejä kun homma sujuu, esim. sininen = vaihda suuntaa, violetti = kuljeta heikommalla jalalla.',
      coachingPoints: ['Pallo pysähtyy pohjalla, ei kädellä', 'Pienet kosketukset kun vauhti hidastuu', 'Kuuntele ja katso ylös, älä palloa'],
      easier: 'Vain kolme väriä ja isompi alue. Näytä väri myös kädellä.',
      harder: 'Lisää värejä ja vaihda nopeammin. Punaisella pysäytys heikommalla jalalla.',
    },
    en: {
      name: 'Traffic lights',
      description:
        'Everyone dribbles their own ball in the area. The coach calls a colour: green = dribble fast, yellow = slow down and dribble carefully, red = stop the ball with the sole and stand still. Add colours once it goes well, e.g. blue = change direction, purple = dribble with the weaker foot.',
      coachingPoints: ['Stop the ball with the sole, not the hand', 'Small touches when the speed drops', 'Listen and look up, not at the ball'],
      easier: 'Only three colours and a bigger area. Show the colour with your hand too.',
      harder: 'More colours, called faster. On red, stop the ball with the weaker foot.',
    },
  },
  {
    id: 'starter_king_of_the_box',
    category: 'technical',
    minutes: 8,
    players: [6, 16],
    ages: [6, 11],
    focus: ['dribbling', 'defending'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[14, 20, 40, 60]],
      cones: [[14, 20], [54, 20], [14, 80], [54, 80]],
      a: [[22, 30], [44, 32], [32, 50], [20, 66], [46, 68], [36, 36]],
      balls: [[24, 27], [42, 29], [34, 47], [22, 63], [44, 65], [38, 33]],
      drib: [[[24, 29], [30, 40]], [[44, 66], [36, 58]]],
    }),
    fi: {
      name: 'Laatikon kuningas',
      description:
        'Kaikki kuljettavat palloa pienessä laatikossa. Samalla suojataan omaa palloa ja yritetään potkaista muiden palloja ulos. Jos oma pallo menee ulos, haetaan se ja tehdään pieni tehtävä (esim. 5 pomputusta) ennen paluuta. Kierros kestää 60-90 sekuntia; kuka ei pudonnut kertaakaan?',
      coachingPoints: ['Vartalo pallon ja vastustajan väliin', 'Pallo kauempana jalasta, joka on lähempänä vastustajaa', 'Pidä katse ylhäällä, etsi tilaa'],
      easier: 'Isompi laatikko. Ulos mennyt palaa heti ilman tehtävää.',
      harder: 'Pienempi laatikko ja pidempi kierros. Vain heikompi jalka.',
    },
    en: {
      name: 'King of the box',
      description:
        'Everyone dribbles in a small box, protecting their own ball and trying to knock the others\' balls out. If your ball goes out, fetch it and do a small task (e.g. 5 juggles) before coming back. A round lasts 60-90 seconds; who never went out?',
      coachingPoints: ['Body between the ball and the opponent', 'Keep the ball on the foot away from the opponent', 'Head up, look for space'],
      easier: 'A bigger box. A player whose ball went out comes straight back, no task.',
      harder: 'A smaller box and a longer round. Weaker foot only.',
    },
  },
  {
    id: 'starter_sharks_and_fish',
    category: 'technical',
    minutes: 10,
    players: [6, 16],
    ages: [6, 8],
    focus: ['dribbling', 'defending'],
    equipment: [[1, 'pallo / kala', 'ball per fish'], [4, 'kartiota', 'cones'], [2, 'liiviä', 'bibs']],
    diagram: diagram('grid', {
      zones: [[6, 10, 56, 80]],
      cones: [[6, 10], [62, 10], [6, 90], [62, 90]],
      a: [[14, 86], [26, 86], [38, 86], [50, 86]],
      b: [[24, 50], [44, 46]],
      balls: [[16, 82], [28, 82], [40, 82], [52, 82]],
      drib: [[[16, 80], [14, 16]], [[40, 80], [44, 16]]],
      run: [[[24, 52], [17, 44]], [[44, 48], [42, 40]]],
    }),
    fi: {
      name: 'Hait ja kalat',
      description:
        'Kalat (pallo jalassa) seisovat alueen toisessa päässä, hait (ilman palloa) keskellä. Merkistä kalat kuljettavat alueen toiseen päähän. Hait yrittävät voittaa pallon tai potkaista sen ulos. Kalasta, joka menettää pallon, tulee hai. Viimeinen kala voittaa.',
      coachingPoints: ['Kuljeta tilaan, pois hain luota', 'Hämäys ja vauhdinmuutos ohitukseen', 'Haina: mene lähelle ja odota hetki, älä syöksy'],
      easier: 'Yksi hai ja leveämpi alue. Hai saa vain koskettaa palloa.',
      harder: 'Enemmän haita tai kapeampi alue. Kala pysäyttää pallon päätyrajalle.',
    },
    en: {
      name: 'Sharks and fish',
      description:
        'The fish (each with a ball) stand at one end, the sharks (no ball) in the middle. On the signal the fish dribble to the other end. The sharks try to win a ball or kick it out. A fish who loses the ball becomes a shark. The last fish wins.',
      coachingPoints: ['Dribble into space, away from the shark', 'A feint and a change of pace to get past', 'As a shark: get close and wait a moment, do not dive in'],
      easier: 'One shark and a wider area. The shark may only touch the ball.',
      harder: 'More sharks or a narrower area. A fish must stop the ball on the end line.',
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
      b: [[34, 4]],
      a: [[20, 82], [20, 88], [48, 82], [48, 88]],
      cones: [[20, 66], [20, 54], [48, 66], [48, 54]],
      balls: [[22, 79], [50, 79]],
      drib: [[[20, 78], [26, 44]], [[48, 78], [42, 44]]],
      pass: [[[27, 40], [32, 7]]],
    }),
    fi: {
      name: 'Kuljetus ja laukaus',
      description:
        'Kaksi jonoa maalin edessä. Vuorollaan pelaaja kuljettaa kartioiden ohi ja laukaisee maaliin. Hae pallo ja mene toisen jonon perään. Jonot vuorottelevat, jotta maalivahti ehtii valmiiksi. Laukaisu ennen merkittyä rajaa.',
      coachingPoints: ['Katse ylös ennen laukausta: missä maalivahti on', 'Tukijalka pallon viereen', 'Laukaisu jalan sisä- tai päälipuolella, ei varpailla'],
      easier: 'Kartiot harvemmassa ja laukaisu lähempää. Aluksi ilman maalivahtia.',
      harder: 'Laukaisu heikommalla jalalla. Puolustaja lähtee perään viimeiseltä kartiolta.',
    },
    en: {
      name: 'Dribble and shoot',
      description:
        'Two lines in front of the goal. In turn a player dribbles past the cones and shoots. Fetch your ball and join the other line. The lines take turns so the goalkeeper is ready. Shoot before the marked line.',
      coachingPoints: ['Look up before the shot: where is the goalkeeper', 'Standing foot next to the ball', 'Strike with the inside or the laces, not the toes'],
      easier: 'Cones further apart and a closer shot. No goalkeeper at first.',
      harder: 'Shoot with the weaker foot. A defender chases from the last cone.',
    },
  },
  {
    id: 'starter_1v1_small_goals',
    category: 'small_sided_game',
    minutes: 12,
    players: [4, 12],
    ages: [6, 11],
    focus: ['attacking', 'defending'],
    equipment: [[2, 'pikkumaalia', 'small goals'], [4, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('grid', {
      zones: [[10, 10, 48, 80]],
      goals: [[34, 10], [34, 90]],
      a: [[24, 62], [4, 80], [4, 88]],
      b: [[44, 40], [64, 14], [64, 22]],
      n: [[4, 50]],
      balls: [[7, 53]],
      pass: [[[7, 50], [22, 58]]],
      drib: [[[26, 58], [34, 16]]],
      run: [[[44, 42], [32, 40]]],
    }),
    fi: {
      name: '1v1 pikkumaaleihin',
      description:
        'Kaksi joukkuetta jonoissa kentän sivuilla, kumpikin puolustaa omaa pikkumaaliaan. Valmentaja syöttää pallon kentälle, ja kummastakin jonosta lähtee yksi pelaaja. Pallon saanut hyökkää, toinen puolustaa. Peli päättyy maaliin tai kun pallo menee ulos; seuraava pari lähtee heti.',
      coachingPoints: ['Ensimmäinen kosketus eteenpäin, kohti maalia', 'Hyökkääjä: hämää ja mene ohi vauhdilla', 'Puolustaja: mene nopeasti lähelle, sitten hidasta ja odota'],
      easier: 'Pallo selvästi hyökkääjälle ennen puolustajaa. Isommat maalit.',
      harder: 'Pallo keskelle, jolloin siitä kamppaillaan. Aikaraja 6 sekuntia.',
    },
    en: {
      name: '1v1 to small goals',
      description:
        'Two teams in lines on the sides, each defending its own small goal. The coach plays a ball in and one player from each line goes. Whoever gets the ball attacks, the other defends. It ends with a goal or when the ball goes out; the next pair goes at once.',
      coachingPoints: ['First touch forward, towards the goal', 'Attacker: feint and go past with speed', 'Defender: close down fast, then slow down and wait'],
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
    diagram: diagram('grid', {
      zones: [[6, 10, 56, 80]],
      goals: [[20, 10], [48, 10], [20, 90], [48, 90]],
      a: [[20, 70], [40, 62], [54, 78]],
      b: [[24, 34], [44, 28], [34, 48]],
      balls: [[42, 59]],
      pass: [[[40, 60], [22, 68]]],
      drib: [[[20, 66], [14, 24]]],
    }),
    fi: {
      name: '3v3 neljään pikkumaaliin',
      description:
        'Kaksi joukkuetta, kummallakin kaksi pikkumaalia puolustettavana. Maalin saa tehdä kumpaan tahansa vastustajan maaliin. Kun toinen maali on tukossa, peli käännetään toiseen maaliin. Pelit 3-4 minuuttia, tauko välissä. Kentän ulkopuolella on varapalloja, jotta peli jatkuu nopeasti.',
      coachingPoints: ['Katso, kumpi maali on vapaa, ja käännä peli sinne', 'Leveys: yksi pelaaja kummallakin laidalla', 'Pallon menetyksen jälkeen heti takaisin'],
      easier: 'Isompi kenttä ja leveämmät maalit.',
      harder: 'Pienempi kenttä. Maali kelpaa vasta kolmen syötön jälkeen.',
    },
    en: {
      name: '3v3 to four goals',
      description:
        'Two teams, each defending two small goals. You can score in either of the opponents\' goals. When one goal is blocked, switch the play to the other one. Games of 3-4 minutes with a break in between. Spare balls around the area keep the game going.',
      coachingPoints: ['See which goal is free and switch the play there', 'Width: one player on each side', 'After losing the ball, win it back at once'],
      easier: 'A bigger pitch and wider goals.',
      harder: 'A smaller pitch. A goal counts only after three passes.',
    },
  },
  {
    id: 'starter_dribble_slalom',
    category: 'technical',
    minutes: 8,
    players: [4, 16],
    ages: [6, 11],
    focus: ['dribbling'],
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [12, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      cones: [[22, 20], [22, 32], [22, 44], [22, 56], [22, 68], [46, 20], [46, 32], [46, 44], [46, 56], [46, 68]],
      a: [[22, 84], [22, 92], [46, 84], [46, 92]],
      balls: [[24, 81], [48, 81]],
      drib: [[[22, 80], [27, 62]], [[27, 62], [17, 50]], [[46, 80], [51, 62]]],
    }),
    fi: {
      name: 'Pujottelu ja käännös',
      description:
        'Kaksi tai useampi kartiorata. Pelaaja pujottelee kartioiden välistä, kääntyy viimeisen kartion jälkeen ja kuljettaa suoraan takaisin jonon perään. Vaihda välillä tapaa: vain oikea jalka, vain vasen, vain ulkosyrjä, pohjavedot. Lopuksi rata kilpana jonojen kesken.',
      coachingPoints: ['Kosketus joka kartion välissä', 'Käytä jalan sisä- ja ulkosyrjää', 'Käännöksessä pallo mukaan yhdellä kosketuksella'],
      easier: 'Kartiot harvemmassa, ensin kävellen. Jalan saa valita itse.',
      harder: 'Kartiot tiheämmin ja aika otetaan. Sovittu käännös, esim. Cruyff.',
    },
    en: {
      name: 'Slalom and turn',
      description:
        'Two or more cone lanes. A player dribbles through the cones, turns after the last one and dribbles straight back to the end of the line. Change the way now and then: right foot only, left foot only, outside of the foot, sole rolls. Finish with a race between the lines.',
      coachingPoints: ['A touch between every pair of cones', 'Use the inside and the outside of the foot', 'Take the ball with you in one touch when turning'],
      easier: 'Cones further apart, walking first. Players choose the foot.',
      harder: 'Cones closer together, timed. A set turn, e.g. a Cruyff.',
    },
  },
  {
    id: 'starter_throw_and_control',
    category: 'technical',
    minutes: 8,
    players: [2, 20],
    ages: [6, 8],
    focus: ['passing'],
    equipment: [[1, 'pallo / pari', 'ball per pair']],
    diagram: diagram('grid', {
      a: [[20, 22], [48, 22], [20, 60]],
      b: [[20, 46], [48, 46], [20, 84]],
      balls: [[22, 25], [50, 25], [22, 63]],
      pass: [[[20, 26], [20, 42]], [[48, 26], [48, 42]], [[20, 64], [20, 80]]],
    }),
    fi: {
      name: 'Heitä ja ota haltuun',
      description:
        'Parit noin 5 metrin päässä toisistaan. Toinen heittää pallon käsin, toinen ottaa sen haltuun ja syöttää takaisin maata pitkin. 10 heiton jälkeen vaihto. Haltuunotto ensin jalan sisäsyrjällä, sitten reidellä ja jalan päällä. Etäisyyttä voi kasvattaa.',
      coachingPoints: ['Liiku pallon alle ajoissa', 'Pehmeä kosketus: jalka "antaa periksi"', 'Pallo pysähtyy lähelle, sitten heti syöttö'],
      easier: 'Lyhyempi matka ja heitto alakautta. Haltuunotto sisäsyrjällä.',
      harder: 'Pidempi matka ja korkeampi heitto. Haltuunotto ja syöttö heikommalla jalalla.',
    },
    en: {
      name: 'Throw and control',
      description:
        'Pairs about 5 metres apart. One throws the ball by hand, the other controls it and passes it back along the ground. Swap after 10 throws. Control first with the inside of the foot, then with the thigh and the laces. Make the distance longer as it gets easier.',
      coachingPoints: ['Get under the ball in time', 'Soft touch: the foot "gives"', 'Ball stops close, then pass at once'],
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
    equipment: [[1, 'pallo / pari', 'ball per pair'], [12, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      zones: [[6, 10, 56, 80]],
      cones: [[20, 30], [26, 30], [42, 26], [48, 26], [32, 52], [38, 52], [18, 72], [24, 72], [44, 74], [50, 74]],
      a: [[23, 40], [23, 18], [35, 62], [35, 42], [47, 84], [47, 64]],
      balls: [[25, 43], [37, 65], [49, 87]],
      pass: [[[23, 38], [23, 22]], [[35, 60], [35, 45]], [[47, 82], [47, 68]]],
    }),
    fi: {
      name: 'Syöttöportit',
      description:
        'Parit liikkuvat alueella, jossa on kartioportteja. Pari syöttää pallon portin läpi toisilleen ja siirtyy sitten seuraavalle vapaalle portille. Laske, montako porttia pari ehtii minuutissa. Vaikeutus: vain kaksi kosketusta, tai portin läpi heikommalla jalalla.',
      coachingPoints: ['Syöttö maata pitkin, nilkka lukittuna', 'Vastaanotto suuntaan, jossa on seuraava portti', 'Puhu parille: "tänne!"'],
      easier: 'Isommat portit ja vapaa kosketusmäärä.',
      harder: 'Pari passiivista puolustajaa porttien väliin. Syöttö portin läpi yhdellä kosketuksella.',
    },
    en: {
      name: 'Passing gates',
      description:
        'Pairs move around an area with cone gates. The pair passes the ball through a gate to each other, then moves on to the next free gate. Count how many gates the pair manages in a minute. Harder: two touches only, or through the gate with the weaker foot.',
      coachingPoints: ['Pass along the ground, ankle locked', 'Receive towards the next gate', 'Talk to your partner: "here!"'],
      easier: 'Bigger gates and free touches.',
      harder: 'A couple of passive defenders between the gates. Pass through a gate first time.',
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
      cones: [[34, 18], [12, 76], [56, 76]],
      a: [[34, 24], [34, 12], [16, 72], [52, 72]],
      balls: [[36, 27]],
      pass: [[[33, 27], [18, 68]], [[20, 74], [48, 74]], [[52, 68], [37, 28]]],
      run: [[[38, 24], [22, 64]]],
    }),
    fi: {
      name: 'Syöttökolmio',
      description:
        'Kolme kartiota kolmioksi noin 10 metrin välein, yhdellä kartiolla kaksi pelaajaa. Syötä seuraavalle kartiolle ja juokse syöttösi perään. Vaihda suuntaa parin minuutin välein. Vaikeutus: vastaanotto kauemmalla jalalla ja eteenpäin, sitten kahdella kosketuksella.',
      coachingPoints: ['Avaa vartalo ennen kuin pallo tulee', 'Ensimmäinen kosketus vie palloa kohti seuraavaa', 'Syötön jälkeen heti liikkeelle'],
      easier: 'Lyhyemmät välit ja vapaa kosketusmäärä.',
      harder: 'Syöttö suoraan tai heikommalla jalalla. Toinen pallo samaan kolmioon.',
    },
    en: {
      name: 'Passing triangle',
      description:
        'Three cones in a triangle about 10 metres apart, two players at one cone. Pass to the next cone and follow your pass. Change direction every couple of minutes. Harder: receive on the far foot and forward, then two touches only.',
      coachingPoints: ['Open your body before the ball arrives', 'The first touch takes the ball towards the next player', 'Move right after your pass'],
      easier: 'Shorter distances and free touches.',
      harder: 'One-touch passes or the weaker foot. A second ball in the same triangle.',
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
      zones: [[14, 26, 40, 48]],
      cones: [[14, 26], [54, 26], [14, 74], [54, 74]],
      a: [[14, 50], [54, 50], [34, 26], [34, 74]],
      b: [[34, 50]],
      balls: [[17, 53]],
      pass: [[[16, 48], [31, 28]], [[37, 28], [52, 47]]],
      run: [[[34, 48], [40, 40]]],
    }),
    fi: {
      name: 'Rondo 4v1',
      description:
        'Neljä pelaajaa ruudun reunoilla, yksi keskellä. Reunapelaajat pitävät palloa, keskimmäinen yrittää voittaa sen. Kun keskimmäinen koskee palloon, virheen tehnyt menee keskelle. Ruutu noin 8 x 8 metriä; pienennä, kun sujuu.',
      coachingPoints: ['Liiku reunalla niin, että sinulle on syöttölinja', 'Syötä kauemmalle jalalle', 'Pallo liikkeessä: enintään kaksi kosketusta'],
      easier: 'Isompi ruutu (10 x 10 m) tai 5v1. Kolme kosketusta.',
      harder: 'Pienempi ruutu ja kaksi kosketusta. Syöttö ei saa kulkea ruudun yli ilmassa.',
    },
    en: {
      name: 'Rondo 4v1',
      description:
        'Four players on the sides of a square, one in the middle. The outside players keep the ball, the middle one tries to win it. When the middle player touches the ball, whoever made the mistake goes in. Square about 8 x 8 metres; make it smaller as it gets easier.',
      coachingPoints: ['Move along your side so there is a passing line to you', 'Pass to the far foot', 'Keep the ball moving: two touches at most'],
      easier: 'A bigger box (10 x 10 m) or 5v1. Three touches.',
      harder: 'A smaller box and two touches. No passes in the air.',
    },
  },
  {
    id: 'starter_1v1_end_line',
    category: 'technical',
    minutes: 12,
    players: [4, 12],
    ages: [9, 14],
    focus: ['dribbling', 'defending', 'attacking'],
    equipment: [[6, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('grid', {
      zones: [[12, 10, 44, 80]],
      cones: [[12, 10], [56, 10], [12, 90], [56, 90]],
      a: [[34, 74], [26, 96], [42, 96]],
      b: [[34, 14]],
      balls: [[37, 77]],
      pass: [[[34, 17], [34, 70]]],
      run: [[[34, 18], [34, 44]]],
      drib: [[[36, 70], [48, 14]]],
    }),
    fi: {
      name: '1v1 päätyrajan yli',
      description:
        'Puolustaja syöttää pallon hyökkääjälle ja lähtee heti vastaan. Hyökkääjä yrittää kuljettaa pallon hallitusti puolustajan päätyrajan yli. Puolustaja voittaa, jos saa pallon tai potkaisee sen ulos. Roolit vaihtuvat: hyökkääjästä tulee seuraava puolustaja.',
      coachingPoints: ['Hyökkääjä: vauhti kohti puolustajaa, ohitus kun hän pysähtyy', 'Puolustaja: sivuttainen asento, ohjaa sivurajaan', 'Älä hyppää: odota, kunnes pallo on kaukana jalasta'],
      easier: 'Leveämpi alue. Puolustaja lähtee vasta hyökkääjän kosketuksesta.',
      harder: 'Kapeampi alue ja aikaraja 5 sekuntia. Pallo pysäytetään päätyrajalle.',
    },
    en: {
      name: '1v1 over the end line',
      description:
        'The defender passes to the attacker and closes down at once. The attacker tries to dribble the ball under control over the defender\'s end line. The defender wins by winning the ball or kicking it out. Roles change: the attacker becomes the next defender.',
      coachingPoints: ['Attacker: speed at the defender, go past when they stop', 'Defender: side-on, show them to the touchline', 'Do not dive in: wait until the ball is away from the foot'],
      easier: 'A wider area. The defender goes only when the attacker touches the ball.',
      harder: 'A narrower area and a 5-second limit. The ball must be stopped on the end line.',
    },
  },
  {
    id: 'starter_2v1_to_goal',
    category: 'finishing',
    minutes: 12,
    players: [6, 12],
    ages: [9, 14],
    focus: ['attacking', 'shooting'],
    equipment: [[1, 'maali', 'goal'], [4, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('half', {
      b: [[34, 4], [34, 36]],
      a: [[24, 66], [46, 66]],
      balls: [[26, 63]],
      drib: [[[24, 62], [26, 46]]],
      pass: [[[28, 44], [44, 38]], [[46, 34], [37, 7]]],
      run: [[[46, 62], [46, 40]]],
    }),
    fi: {
      name: '2v1 maalille',
      description:
        'Kaksi hyökkääjää ja yksi puolustaja, maalissa maalivahti. Hyökkääjät lähtevät keskiympyrän tasolta. Pallollinen kuljettaa kohti puolustajaa; kun puolustaja tulee, syöttö kaverille, joka laukaisee. Jos puolustaja jää kaverin eteen, pallollinen jatkaa itse ja laukaisee.',
      coachingPoints: ['Kuljeta suoraan puolustajaa kohti, jotta hän joutuu valitsemaan', 'Kaveri pysyy leveänä ja vähän takana', 'Syötä oikealla hetkellä: kun puolustaja sitoutuu'],
      easier: 'Puolustaja lähtee myöhemmin tai on ensin passiivinen.',
      harder: 'Toinen puolustaja tulee perään (2v1+1). Laukaisu 8 sekunnin sisällä.',
    },
    en: {
      name: '2v1 to goal',
      description:
        'Two attackers and one defender, a goalkeeper in goal. The attackers start from the halfway area. The player on the ball dribbles at the defender; when the defender comes, pass to the partner who shoots. If the defender stays with the partner, keep going and shoot yourself.',
      coachingPoints: ['Dribble straight at the defender so they must choose', 'The partner stays wide and a little behind', 'Pass at the right moment: when the defender commits'],
      easier: 'The defender starts later or is passive at first.',
      harder: 'A second defender chases from behind (2v1+1). Shoot within 8 seconds.',
    },
  },
  {
    id: 'starter_one_two_and_shoot',
    category: 'finishing',
    minutes: 12,
    players: [5, 12],
    ages: [9, 14],
    focus: ['shooting', 'passing'],
    equipment: [[1, 'maali', 'goal'], [3, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('half', {
      b: [[34, 4]],
      a: [[34, 74], [34, 80], [34, 86]],
      n: [[22, 38]],
      cones: [[34, 66], [22, 44]],
      balls: [[36, 71]],
      pass: [[[33, 70], [24, 42]], [[24, 36], [35, 32]], [[37, 29], [34, 7]]],
      run: [[[37, 70], [37, 35]]],
    }),
    fi: {
      name: 'Seinäsyöttö ja laukaus',
      description:
        'Jono maalin edessä ja yksi seinäpelaaja sivussa. Pelaaja syöttää seinälle, juoksee ohi ja saa pallon takaisin juoksuunsa ja laukaisee yhdellä tai kahdella kosketuksella. Seinäpelaaja vaihtuu muutaman vuoron jälkeen. Tee sama myös toiselta puolelta.',
      coachingPoints: ['Syötä ja lähde heti', 'Seinä: palauta pallo juoksun eteen', 'Laukaisu kohti kulmaa, ei maalivahtia'],
      easier: 'Seinä ottaa pallon ensin haltuun. Laukaisu vapailla kosketuksilla.',
      harder: 'Seinäsyöttö ja laukaus suoraan. Passiivinen puolustaja seinän selässä.',
    },
    en: {
      name: 'One-two and shoot',
      description:
        'A line in front of the goal and one wall player to the side. The player passes to the wall, runs past, gets the ball back into their run and shoots with one or two touches. Change the wall player every few turns. Do the same from the other side too.',
      coachingPoints: ['Pass and go at once', 'Wall: play the ball into the runner\'s path', 'Aim for the corner, not the goalkeeper'],
      easier: 'The wall player controls the ball first. Free touches before the shot.',
      harder: 'First-time wall pass and first-time shot. A passive defender behind the wall.',
    },
  },
  {
    id: 'starter_receive_and_turn',
    category: 'technical',
    minutes: 10,
    players: [6, 12],
    ages: [12, 14],
    focus: ['passing', 'dribbling'],
    equipment: [[8, 'kartiota', 'cones'], [4, 'palloa', 'balls']],
    diagram: diagram('grid', {
      cones: [[18, 14], [26, 14], [42, 14], [50, 14]],
      a: [[34, 86], [34, 52]],
      b: [[34, 42]],
      balls: [[36, 83]],
      pass: [[[34, 82], [34, 56]]],
      drib: [[[37, 50], [46, 18]]],
    }),
    fi: {
      name: 'Vastaanotto ja käännös',
      description:
        'Syöttäjä, vastaanottaja ja selän takana puolustaja (aluksi passiivinen). Vastaanottaja tarkistaa olan yli, ottaa pallon vastaan ja kääntyy puolustajan ohi kuljettaen jommankumman portin läpi. Roolit kiertävät. Kun käännös sujuu, puolustaja saa yrittää oikeasti.',
      coachingPoints: ['Katso olan yli ennen kuin pallo tulee', 'Vastaanotto kauemmalla jalalla, vartalo pallon ja puolustajan välissä', 'Käänny sille puolelle, jossa on tilaa'],
      easier: 'Puolustaja pysyy passiivisena ja kauempana. Syöttö hitaammin.',
      harder: 'Puolustaja yrittää täysillä alusta asti. Käännös yhdellä kosketuksella.',
    },
    en: {
      name: 'Receive and turn',
      description:
        'A passer, a receiver and a defender behind the receiver (passive at first). The receiver checks over the shoulder, receives and turns past the defender, dribbling through either gate. Roles rotate. Once the turn goes well, the defender may try for real.',
      coachingPoints: ['Check over your shoulder before the ball arrives', 'Receive on the far foot, body between the ball and the defender', 'Turn to the side where there is space'],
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
    diagram: diagram('grid', {
      zones: [[6, 6, 56, 88]],
      goals: [[34, 6], [34, 94]],
      a: [[34, 89], [16, 68], [52, 70], [34, 56], [26, 36]],
      b: [[34, 11], [20, 30], [48, 30], [36, 42], [44, 62]],
      balls: [[37, 53]],
      pass: [[[34, 54], [27, 39]]],
      run: [[[16, 66], [12, 40]]],
    }),
    fi: {
      name: '4v4 + maalivahdit',
      description:
        'Pieni peli 4v4 maalivahdein. Pelit 4-5 minuuttia, tauon aikana yksi asia, johon keskitytään seuraavassa pelissä (esim. leveys tai heti takaisin menetyksen jälkeen). Varapallot maalien vierellä, jotta peli jatkuu nopeasti. Maalivahti aloittaa pelin heittämällä tai syöttämällä.',
      coachingPoints: ['Leveys ja syvyys: yksi kummallakin laidalla, yksi edessä', 'Laukaise kun on paikka', 'Menetyksen jälkeen lähin painaa heti'],
      easier: 'Isompi kenttä tai yhteinen pelaaja pallolliselle (5v4).',
      harder: 'Pienempi kenttä tai korkeintaan kolme kosketusta.',
    },
    en: {
      name: '4v4 with goalkeepers',
      description:
        'A small game of 4v4 with goalkeepers. Games of 4-5 minutes; in the break, one thing to focus on in the next game (e.g. width, or winning the ball straight back). Spare balls next to the goals keep the game going. The goalkeeper restarts with a throw or a pass.',
      coachingPoints: ['Width and depth: one on each side, one up front', 'Shoot when you have the chance', 'After losing the ball the nearest player presses at once'],
      easier: 'A bigger pitch or a joker for the team in possession (5v4).',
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
    diagram: diagram('grid', {
      zones: [[6, 10, 56, 78]],
      goals: [[34, 10], [34, 88]],
      a: [[24, 56], [44, 58], [34, 40]],
      b: [[28, 30], [42, 28], [34, 18]],
      n: [[24, 96], [34, 96], [44, 96]],
      balls: [[36, 37]],
      pass: [[[34, 38], [44, 30]]],
      run: [[[34, 94], [30, 76]]],
    }),
    fi: {
      name: 'Kolmen joukkueen siirtymäpeli',
      description:
        'Kolme kolmen hengen joukkuetta. Kaksi pelaa 3v3, kolmas odottaa päätyrajan takana. Kun maali syntyy tai pallo menee ulos, joukkue, joka päästi maalin tai menetti pallon, menee odottamaan, ja odottava joukkue tulee heti sisään hyökkäämään toiseen suuntaan. Kierros 6-8 minuuttia; laske maalit.',
      coachingPoints: ['Siirtymä on nopeuskilpailu: ensimmäiset askeleet heti', 'Pallon voittaneet: ensimmäinen ajatus eteenpäin', 'Pallon menettäneet: estä ensin suora reitti maaliin'],
      easier: 'Isompi kenttä. Uusi joukkue tulee sisään valmentajan syötöstä.',
      harder: 'Pienempi kenttä. Sisään tulevalla joukkueella 6 sekuntia aikaa laukaista.',
    },
    en: {
      name: 'Three-team transition game',
      description:
        'Three teams of three. Two play 3v3, the third waits behind the end line. When a goal is scored or the ball goes out, the team that conceded or lost the ball goes off to wait, and the waiting team comes straight on and attacks the other way. Rounds of 6-8 minutes; count the goals.',
      coachingPoints: ['A transition is a race: the first steps at once', 'Ball won: first thought forward', 'Ball lost: first block the straight route to goal'],
      easier: 'A bigger pitch. The new team comes on with a pass from the coach.',
      harder: 'A smaller pitch. The team coming on has 6 seconds to shoot.',
    },
  },
  {
    id: 'starter_rondo_5v2',
    category: 'rondo',
    minutes: 12,
    players: [7, 14],
    ages: [12, 14],
    focus: ['passing', 'defending'],
    equipment: [[4, 'kartiota / ruutu', 'cones per square'], [2, 'liiviä / ruutu', 'bibs per square'], [2, 'palloa / ruutu', 'balls per square']],
    diagram: diagram('grid', {
      zones: [[10, 20, 48, 60]],
      cones: [[10, 20], [58, 20], [10, 80], [58, 80]],
      a: [[10, 40], [10, 66], [34, 20], [58, 48], [40, 80]],
      b: [[30, 44], [40, 56]],
      balls: [[13, 43]],
      pass: [[[12, 39], [31, 22]], [[37, 22], [55, 45]], [[56, 51], [42, 77]]],
      run: [[[30, 46], [38, 36]]],
    }),
    fi: {
      name: 'Rondo 5v2',
      description:
        'Viisi pelaajaa ruudun reunoilla, kaksi keskellä. Reunapelaajat pitävät palloa enintään kahdella kosketuksella. Kun keskimmäiset voittavat pallon, virheen tehnyt ja se, joka on ollut keskellä pisimpään, vaihtuvat. Laske syöttöjä: 10 peräkkäistä = piste. Ruutu noin 12 x 12 metriä.',
      coachingPoints: ['Syötä kahden puolustajan välistä, kun linja aukeaa', 'Puolustajat: toinen painaa, toinen sulkee keskilinjan', 'Ensimmäinen kosketus pois paineesta'],
      easier: 'Isompi ruutu tai kolme kosketusta. Yksi lisäpelaaja ruudun keskelle.',
      harder: 'Pienempi ruutu tai yksi kosketus. Keskimmäisille piste pallon voitosta.',
    },
    en: {
      name: 'Rondo 5v2',
      description:
        'Five players on the sides of a square, two in the middle. The outside players keep the ball with two touches at most. When the middle pair win the ball, the player who made the mistake and the one who has been in the middle longest swap. Count the passes: 10 in a row = a point. Square about 12 x 12 metres.',
      coachingPoints: ['Split the two defenders when the line opens', 'Defenders: one presses, the other closes the middle', 'First touch away from pressure'],
      easier: 'A bigger box or three touches. One extra player in the middle of the box.',
      harder: 'A smaller box or one touch. The defenders score a point for every ball won.',
    },
  },
  {
    id: 'starter_1v1_defending_channel',
    category: 'tactical',
    minutes: 12,
    players: [4, 12],
    ages: [12, 14],
    focus: ['defending'],
    equipment: [[6, 'kartiota', 'cones'], [8, 'palloa', 'balls']],
    diagram: diagram('grid', {
      zones: [[20, 10, 28, 80]],
      cones: [[20, 10], [48, 10], [20, 90], [48, 90], [20, 50], [48, 50]],
      a: [[34, 76]],
      b: [[34, 30], [34, 4]],
      balls: [[37, 79]],
      pass: [[[34, 8], [34, 26]]],
      run: [[[34, 33], [34, 58]]],
      drib: [[[36, 73], [42, 62]]],
    }),
    fi: {
      name: 'Puolustaminen 1v1 kanavassa',
      description:
        'Kapea kanava (noin 10 m leveä). Puolustaja syöttää pallon hyökkääjälle ja lähtee vastaan. Hyökkääjä yrittää kuljettaa päätyrajan yli, puolustaja voittaa pallon tai pysäyttää etenemisen kahdeksi sekunniksi. Keskity puolustajan työhön: lähestyminen, asento, ajoitus.',
      coachingPoints: ['Nopea lähestyminen, viimeiset metrit lyhyin askelin', 'Matala ja sivuttainen asento, ohjaa heikommalle jalalle', 'Taklaa vasta kun pallo karkaa hyökkääjältä'],
      easier: 'Kapeampi kanava. Hyökkääjä etenee ensin puolivauhtia.',
      harder: 'Leveämpi kanava tai hyökkääjälle tukipelaaja (2v1). Pallo pitää voittaa.',
    },
    en: {
      name: '1v1 defending in a channel',
      description:
        'A narrow channel (about 10 m wide). The defender passes to the attacker and closes down. The attacker tries to dribble over the end line; the defender wins the ball or stops the attacker going forward for two seconds. Focus on the defender\'s job: approach, body shape, timing.',
      coachingPoints: ['Fast approach, short steps for the last metres', 'Low and side-on, show them onto the weaker foot', 'Tackle only when the ball gets away from the attacker'],
      easier: 'A narrower channel. The attacker goes at half speed at first.',
      harder: 'A wider channel or a support player for the attacker (2v1). The ball must be won.',
    },
  },
  {
    id: 'starter_dynamic_warmup_lanes',
    category: 'warmup',
    minutes: 10,
    players: [4, 24],
    ages: [9, 14],
    focus: ['warmup', 'physical'],
    equipment: [[8, 'kartiota', 'cones']],
    diagram: diagram('grid', {
      cones: [[14, 86], [28, 86], [42, 86], [56, 86], [14, 14], [28, 14], [42, 14], [56, 14]],
      a: [[14, 92], [28, 92], [42, 92], [56, 92], [14, 50]],
      run: [[[14, 82], [14, 56]], [[28, 82], [28, 18]], [[42, 82], [42, 18]], [[56, 82], [56, 18]]],
    }),
    fi: {
      name: 'Liikkuva lämmittely radoilla',
      description:
        'Pelaajat jonoissa ratojen päässä, rata noin 20 metriä. Mennään radan päähän ja hölkätään takaisin. Liikkeet: hölkkä, polvennostot, kantapäät pakaraan, sivuaskeleet, ristiaskeleet, lantion avaus ja sulku, lyhyet kiihdytykset. Lopuksi sama pallon kanssa: kuljetus ja nopeat käännökset.',
      coachingPoints: ['Aloita rauhallisesti, vauhti kasvaa vähitellen', 'Ryhti ylhäällä, kädet mukana', 'Kiihdytyksissä lyhyet ja nopeat askeleet'],
      easier: 'Lyhyempi rata ja ensin kävellen. Näytä jokainen liike.',
      harder: 'Liikkeet nopeammin ja kiihdytys lopussa kilpana pareittain.',
    },
    en: {
      name: 'Moving warm-up in lanes',
      description:
        'Players in lines at the end of the lanes, a lane about 20 metres. Go to the end of the lane and jog back. Movements: jog, high knees, heels to the bottom, side steps, cross steps, hip openers and closers, short sprints. Finish the same way with a ball: dribbling and quick turns.',
      coachingPoints: ['Start easy, build the pace gradually', 'Stand tall, arms working', 'Short, quick steps in the sprints'],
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
    diagram: diagram('grid', {
      zones: [[6, 6, 56, 12], [6, 82, 56, 12]],
      cones: [[6, 6], [62, 6], [6, 18], [62, 18], [6, 82], [62, 82], [6, 94], [62, 94]],
      a: [[18, 64], [50, 66], [34, 52], [22, 34], [46, 28]],
      b: [[24, 46], [44, 44], [34, 30], [16, 72], [52, 76]],
      balls: [[37, 49]],
      pass: [[[34, 50], [46, 31]], [[46, 26], [40, 12]]],
      run: [[[22, 32], [38, 12]]],
    }),
    fi: {
      name: 'Päätyaluepeli 5v5',
      description:
        'Kaksi joukkuetta, kummassakin päässä päätyalue. Piste tulee, kun pelaaja ottaa syötön haltuun vastustajan päätyalueella (juoksu alueelle syötön mukana, ei odottamaan sinne). Ei maalivahteja. Pelit 4-5 minuuttia. Helpotus: yksi yhteinen pelaaja pallolliselle joukkueelle.',
      coachingPoints: ['Ajoita juoksu: lähde kun syöttäjä nostaa katseen', 'Syötä juoksun eteen, ei jalkaan', 'Leveys venyttää puolustusta ja avaa välejä'],
      easier: 'Isompi päätyalue ja yhteinen pelaaja pallolliselle.',
      harder: 'Kapeampi päätyalue tai korkeintaan kolme kosketusta.',
    },
    en: {
      name: 'End zone game 5v5',
      description:
        'Two teams with an end zone at each end. A point is scored when a player controls a pass inside the opponents\' end zone (run in with the pass, do not wait there). No goalkeepers. Games of 4-5 minutes. Easier: one joker who plays for the team on the ball.',
      coachingPoints: ['Time the run: go when the passer looks up', 'Pass into the run, not to the feet', 'Width stretches the defence and opens gaps'],
      easier: 'A bigger end zone and a joker for the team in possession.',
      harder: 'A narrower end zone or at most three touches.',
    },
  },
  {
    id: 'starter_ball_routines_pairs',
    category: 'warmup',
    minutes: 10,
    players: [4, 30],
    ages: [6, 14],
    focus: ['warmup', 'passing'],
    equipment: [[1, 'pallo / pari', 'ball per pair'], [12, 'tötsää', 'markers']],
    diagram: diagram('grid', {
      markers: [[12, 26], [12, 74], [34, 26], [34, 74], [56, 26], [56, 74]],
      a: [[12, 20], [34, 20], [56, 20]],
      b: [[12, 80], [34, 80], [56, 80]],
      balls: [[14.5, 22], [36.5, 22], [58.5, 22]],
      pass: [[[12, 23], [12, 77], 0, 1]],
      run: [[[34, 23], [34, 70], 0.25, 2]],
      drib: [[[56, 23], [56, 45], 0, 0]],
      texts: [[23, 50, '8-10 m']],
    }),
    fi: {
      name: 'Pallorutiinit pareittain',
      description:
        'Parit vastakkain noin 8-10 metrin päässä toisistaan, jokainen pari omalla kaistallaan. Yksi pallo paria kohden.\n\nRutiinit, noin minuutti kukin: sisäsyrjäsyöttö ja haltuunotto, haltuunotto toisella jalalla ja syöttö toisella, syöttö suoraan ensimmäisellä kosketuksella, syöttö ja juoksu pallon perään paikkaa vaihtaen, kuljetus kaistan puoliväliin ja syöttö sieltä.\n\nLopuksi pieni kilpailu: montako onnistunutta syöttöä pari saa 30 sekunnissa.',
      coachingPoints: ['Tukijalka pallon viereen, nilkka lukkoon', 'Ensimmäinen kosketus pois jaloista seuraavaan suuntaan', 'Katse kaveriin ennen syöttöä'],
      easier: 'Lyhyempi matka ja vapaa kosketusmäärä. Pallon voi pysäyttää pohjalla.',
      harder: 'Pidempi matka ja suorat syötöt. Vain heikompi jalka.',
    },
    en: {
      name: 'Ball routines in pairs',
      description:
        'Pairs face each other about 8-10 metres apart, each pair in its own lane. One ball per pair.\n\nRoutines, about a minute each: inside-foot pass and control, control with one foot and pass with the other, one-touch passing, pass and follow your pass to swap places, dribble to the middle of the lane and pass from there.\n\nFinish with a small contest: how many good passes can the pair make in 30 seconds.',
      coachingPoints: ['Standing foot beside the ball, ankle locked', 'First touch out of your feet towards the next direction', 'Look at your partner before you pass'],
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
    equipment: [[1, 'pallo / pelaaja', 'ball per player'], [4, 'tötsää', 'markers']],
    diagram: diagram('grid', {
      zones: [[8, 10, 52, 80]],
      markers: [[8, 10], [60, 10], [8, 90], [60, 90]],
      a: [[18, 24], [42, 20], [52, 44], [24, 50], [38, 62], [16, 76], [50, 78]],
      balls: [[20.5, 26], [44.5, 22], [54.5, 46], [26.5, 52], [40.5, 64], [18.5, 78], [52.5, 80]],
      coaches: [[34, 38]],
      drib: [[[20, 28], [32, 30], 0.3], [[54, 48], [50, 64], -0.3], [[18, 80], [14, 62], 0.3], [[40, 66], [28, 74], -0.25]],
      texts: [[34, 96, '20 x 20 m']],
    }),
    fi: {
      name: 'Kuljetusrutiinit alueella',
      description:
        'Jokaisella pallo ja kaikki samalla alueella, noin 20 x 20 metriä ryhmän koon mukaan. Kuljetetaan vapaasti ja vältetään törmäyksiä.\n\nValmentaja antaa uuden tehtävän noin 30 sekunnin välein: vain oikea jalka, vain vasen jalka, ulkosyrjä, pohjakäännös, pallo pysähtyy pohjalla merkistä, nopea suunnanmuutos ja kiihdytys.\n\nVaikeutus: valmentaja nostaa käden ja näyttää sormia, pelaajat huutavat määrän. Näin katse nousee pallosta.',
      coachingPoints: ['Paljon pieniä kosketuksia, pallo lähellä', 'Katse ylös: missä on tilaa', 'Suunnanmuutoksen jälkeen vauhtia'],
      easier: 'Isompi alue ja hitaampi tahti. Yksi tehtävä kerrallaan.',
      harder: 'Pienempi alue ja tehtävät nopeammin. Kiinniottaja potkii palloja ulos.',
    },
    en: {
      name: 'Dribbling routines in an area',
      description:
        'Everyone has a ball and everyone is in the same area, about 20 x 20 metres depending on the group. Dribble freely and avoid bumping into others.\n\nThe coach gives a new task about every 30 seconds: right foot only, left foot only, outside of the foot, sole turn, stop the ball with the sole on the signal, quick change of direction and accelerate.\n\nHarder: the coach raises a hand and shows fingers, the players call out the number. This gets the eyes off the ball.',
      coachingPoints: ['Many small touches, ball close', 'Eyes up: where is the space', 'Speed up after the change of direction'],
      easier: 'A bigger area and a slower pace. One task at a time.',
      harder: 'A smaller area and quicker tasks. A tagger kicks balls out.',
    },
  },
  {
    id: 'starter_agility_course',
    category: 'warmup',
    minutes: 10,
    players: [4, 20],
    ages: [9, 14],
    focus: ['warmup', 'physical'],
    equipment: [[1, 'tikapuut', 'ladder'], [4, 'aitaa', 'hurdles'], [6, 'keilaa', 'pins'], [1, 'pallo / pelaaja', 'ball per player']],
    diagram: diagram('grid', {
      a: [[14, 92], [14, 97]],
      ladders: [[14, 62, 0]],
      hurdles: [[34, 74, 0], [34, 62, 0], [34, 50, 0], [34, 38, 0]],
      pins: [[54, 80], [54, 70], [54, 60], [54, 50], [54, 40], [54, 30]],
      balls: [[56.5, 90]],
      coaches: [[34, 12]],
      run: [[[14, 88], [14, 40], 0, 1], [[18, 30], [34, 82], -0.35, 2]],
      drib: [[[54, 88], [54, 24], 0, 3]],
      pass: [[[54, 22], [37, 13], 0, 0]],
    }),
    fi: {
      name: 'Ketteryysrata: tikapuut, aidat, pujottelu',
      description:
        'Rata kolmessa osassa. Pelaajat lähtevät jonosta noin viiden sekunnin välein, ja paluu hölkäten radan sivua.\n\n1. Tikapuut: yksi askel jokaiseen ruutuun, sitten kaksi, sitten sivuttain.\n2. Aidat: tasajalkahypyt tai polvennostot aitojen yli.\n3. Pujottelu: kuljetus keilojen välistä ja syöttö valmentajalle.\n\nVaihda liikettä joka kierroksella, ja lopuksi kilpa kahdessa rinnakkaisessa jonossa.',
      coachingPoints: ['Nopeat ja kevyet askeleet, päkiöillä', 'Kädet mukana, ryhti ylhäällä', 'Pujottelussa pallo lähellä, molemmat jalat käyttöön'],
      easier: 'Vähemmän aitoja ja keilat harvemmassa. Ensin ilman palloa.',
      harder: 'Aika otetaan ja rata kilpana. Pujottelu vain heikommalla jalalla.',
    },
    en: {
      name: 'Agility course: ladder, hurdles, slalom',
      description:
        'A course in three parts. Players leave the line about every five seconds and jog back along the side of the course.\n\n1. Ladder: one step in every square, then two, then sideways.\n2. Hurdles: two-footed jumps or high knees over the hurdles.\n3. Slalom: dribble through the pins and pass to the coach.\n\nChange the movement every round, and finish with a race in two lines side by side.',
      coachingPoints: ['Quick, light steps on the balls of the feet', 'Arms working, stand tall', 'In the slalom keep the ball close and use both feet'],
      easier: 'Fewer hurdles and the poles further apart. Without a ball first.',
      harder: 'Timed, as a race. The slalom with the weaker foot only.',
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
