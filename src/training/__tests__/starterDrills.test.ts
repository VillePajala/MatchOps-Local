import { copyStarterDrill, filterDrills } from '../drillLibraryLogic';
import { AGE_PRESETS, filterByAge } from '../drillLibraryLogic';
import { STARTER_DRILL_DEFS, getStarterDrills, isStarterDrill } from '../starterDrills';
import { DRILL_FOCUS_TAGS, TRAINING_LIMITS, normalizeDrill, normalizeDrillDiagram, validateDrillForSave } from '../types';
import { diagramAtFrame, frameCount } from '../diagram';
import { ValidationError } from '@/interfaces/DataStoreErrors';

/**
 * MatchOps-perusharjoitteet (plan Q5 / A6c): the shipped starter drills.
 * @critical
 */
describe('starter drills', () => {
  it('draw at the normal size: no drawing size and no own sizes (they look as before sizes came)', () => {
    for (const d of getStarterDrills('fi')) {
      if (!d.diagram) continue;
      expect(d.diagram.itemScale).toBeUndefined();
      expect([...d.diagram.players, ...d.diagram.objects].some((item) => item.scale !== undefined)).toBe(false);
    }
  });

  it('ships 45-80 drills with unique, stable starter ids (#32: ~60-80 in batches of ~20)', () => {
    expect(STARTER_DRILL_DEFS.length).toBeGreaterThanOrEqual(45);
    expect(STARTER_DRILL_DEFS.length).toBeLessThanOrEqual(80);
    const ids = STARTER_DRILL_DEFS.map((d) => d.id);
    expect(new Set(ids).size).toBe(ids.length);
    ids.forEach((id) => expect(id).toMatch(/^starter_[a-z0-9_]+$/));
  });

  it('every quick age range has drills, and of more than one kind (#31)', () => {
    // The starters are for 6-14 year olds: 16+ (P) has none of its own (next test).
    for (const age of AGE_PRESETS.filter((a) => a.max !== undefined)) {
      const { drills: list, fellBack } = filterByAge(getStarterDrills('fi'), age);
      expect(fellBack).toBe(false);
      expect(list.length).toBeGreaterThanOrEqual(6);
      expect(new Set(list.map((d) => d.category)).size).toBeGreaterThanOrEqual(3);
    }
    expect(filterByAge(getStarterDrills('fi'), null).drills).toHaveLength(STARTER_DRILL_DEFS.length);
  });

  /** P: 16+ never empties the list - the starters (6-14) all show, and the screens say so. */
  it('16+ falls back to every starter drill with the note', () => {
    const sixteen = AGE_PRESETS.find((a) => a.max === undefined);
    expect(sixteen).toEqual({ min: 16 });
    const { drills: list, fellBack } = filterByAge(getStarterDrills('fi'), sixteen);
    expect(fellBack).toBe(true);
    expect(list).toHaveLength(STARTER_DRILL_DEFS.length);
  });

  /** #31: an age range and short Helpota / Vaikeuta notes on every starter, in both languages. */
  it.each(['fi', 'en'])('in %s: every drill has an age range and Helpota / Vaikeuta', (lang) => {
    for (const d of getStarterDrills(lang)) {
      expect(d.ageMin).toBeGreaterThanOrEqual(6);
      expect(d.ageMax).toBeLessThanOrEqual(14);
      expect(d.ageMin).toBeLessThanOrEqual(d.ageMax as number);
      for (const text of [d.easier, d.harder]) {
        expect(text?.length).toBeGreaterThan(10);
        expect(text?.length).toBeLessThanOrEqual(160);
      }
      expect(d.easier).not.toBe(d.harder);
    }
    const fi = getStarterDrills('fi');
    const en = getStarterDrills('en');
    fi.forEach((d, i) => expect(d.easier).not.toBe(en[i].easier));
  });

  it.each(['fi', 'en'])('in %s: complete content that survives the storage normalizer unchanged', (lang) => {
    for (const d of getStarterDrills(lang)) {
      expect(d.source).toBe('starter');
      expect(d.name.length).toBeGreaterThan(2);
      expect(d.description.length).toBeGreaterThan(80);
      expect(d.coachingPoints.length).toBeGreaterThanOrEqual(2);
      expect(d.durationMinutes).toBeGreaterThan(0);
      expect(d.playersMin).toBeLessThanOrEqual(d.playersMax as number);
      expect(d.focusTags?.length).toBeGreaterThan(0);
      d.focusTags?.forEach((tag) => expect(DRILL_FOCUS_TAGS).toContain(tag));
      expect(d.diagram?.players.length).toBeGreaterThan(0);
      // Coordinates on the board, no item dropped: the diagram is valid stored data.
      expect(normalizeDrill(d)).toEqual(d);
    }
  });

  /** #11: warm-ups and ball routines ship with a picture and several paragraphs of instructions. */
  it('ships warm-up drills with diagrams and paragraph instructions', () => {
    const ids = ['starter_ball_routines_pairs', 'starter_dribbling_routines_area', 'starter_agility_course'];
    const warmups = getStarterDrills('fi').filter((d) => ids.includes(d.id));
    expect(warmups).toHaveLength(3);
    for (const d of warmups) {
      expect(d.category).toBe('warmup');
      expect(d.diagram?.v).toBe(2);
      expect(d.description.split(/\n\s*\n/).length).toBeGreaterThanOrEqual(2);
    }
  });

  /**
   * #32 batch 1: 8 warm-ups with a ball and 12 small-sided games / rondos, each
   * with a real picture (players, equipment, movement) that stays on the board.
   * @critical
   */
  describe('batch 1 (#32)', () => {
    const BATCH_1 = [
      'starter_pass_follow_cross',
      'starter_ball_thieves',
      'starter_tail_tag',
      'starter_throw_control_moving',
      'starter_colour_gates',
      'starter_numbers_passing',
      'starter_ball_tag',
      'starter_shadow_dribbling',
      'starter_1v1_four_gates',
      'starter_2v1_counter_gates',
      'starter_2v2_side_players',
      'starter_3v2_waves',
      'starter_4v4_wingers',
      'starter_rondo_3v1_triangle',
      'starter_rondo_4v2_two_boxes',
      'starter_possession_targets',
      'starter_three_team_possession',
      'starter_4v4_counter_goals',
      'starter_3v3_joker',
      'starter_numbers_game',
    ];
    const defs = STARTER_DRILL_DEFS.filter((d) => BATCH_1.includes(d.id));

    it('ships all 20, after the first 25 (existing ids keep their place)', () => {
      expect(defs.map((d) => d.id)).toEqual(BATCH_1);
      expect(STARTER_DRILL_DEFS.slice(25).map((d) => d.id)).toEqual(BATCH_1);
      expect(STARTER_DRILL_DEFS[0].id).toBe('starter_gate_tag');
      expect(STARTER_DRILL_DEFS[24].id).toBe('starter_agility_course');
    });

    it('8 warm-ups with a ball, 12 small-sided games or rondos', () => {
      const warmups = defs.filter((d) => d.category === 'warmup');
      expect(warmups).toHaveLength(8);
      warmups.forEach((d) => expect(d.diagram.objects.some((o) => o.type === 'ball')).toBe(true));
      expect(defs.filter((d) => d.category === 'small_sided_game' || d.category === 'rondo')).toHaveLength(12);
      expect(defs.filter((d) => d.category === 'rondo').length).toBeGreaterThanOrEqual(3);
    });

    it('sensible ages, players, time and text in both languages', () => {
      for (const d of defs) {
        const [min, max] = d.ages;
        expect(min).toBeGreaterThanOrEqual(6);
        expect(max).toBeLessThanOrEqual(14);
        expect(max - min).toBeGreaterThanOrEqual(3);
        expect(d.players[0]).toBeGreaterThanOrEqual(2);
        expect(d.players[0]).toBeLessThanOrEqual(d.players[1]);
        expect(d.minutes).toBeGreaterThanOrEqual(8);
        expect(d.minutes).toBeLessThanOrEqual(20);
        expect(d.equipment.length).toBeGreaterThan(0);
        for (const text of [d.fi, d.en]) {
          expect(text.coachingPoints.length).toBeGreaterThanOrEqual(2);
          expect(text.coachingPoints.length).toBeLessThanOrEqual(4);
          expect(text.description.split(/\n\s*\n/).length).toBeGreaterThanOrEqual(2);
        }
      }
      // Names are unique across the whole catalogue in each language.
      for (const lang of ['fi', 'en'] as const) {
        const names = STARTER_DRILL_DEFS.map((d) => d[lang].name);
        expect(new Set(names).size).toBe(names.length);
      }
    });

    it('every picture has players, equipment and movement, all on the board', () => {
      const inside = ([x, y]: [number, number]) => {
        expect(x).toBeGreaterThanOrEqual(0);
        expect(x).toBeLessThanOrEqual(68);
        expect(y).toBeGreaterThanOrEqual(0);
        expect(y).toBeLessThanOrEqual(100);
      };
      for (const d of defs) {
        const g = d.diagram;
        expect(g.v).toBe(2);
        expect(g.players.length).toBeGreaterThanOrEqual(1);
        expect(g.objects.length).toBeGreaterThanOrEqual(1);
        expect(g.arrows.length).toBeGreaterThanOrEqual(1);
        g.players.forEach((p) => inside([p.x, p.y]));
        g.objects.forEach((o) => inside([o.x, o.y]));
        g.arrows.forEach((a) => {
          inside(a.from);
          inside(a.to);
        });
        g.zones.forEach((z) => {
          inside([z.x, z.y]);
          if (z.kind === 'line') inside([z.x2, z.y2]);
          else inside([z.x + z.w, z.y + z.h]);
        });
        // Player ids unique within the picture.
        expect(new Set(g.players.map((p) => p.id)).size).toBe(g.players.length);
      }
    });

    it('every one copies into a saveable own drill', () => {
      for (const d of getStarterDrills('fi').filter((x) => BATCH_1.includes(x.id))) {
        expect(() => validateDrillForSave(copyStarterDrill(d, '2026-12-08T08:00:00.000Z'))).not.toThrow();
      }
    });
  });

  it('Finnish and English are the same drills in two languages', () => {
    const fi = getStarterDrills('fi-FI');
    const en = getStarterDrills('en');
    expect(fi.map((d) => d.id)).toEqual(en.map((d) => d.id));
    expect(fi.map((d) => d.durationMinutes)).toEqual(en.map((d) => d.durationMinutes));
    expect(fi.map((d) => d.coachingPoints.length)).toEqual(en.map((d) => d.coachingPoints.length));
    expect(fi[0].name).not.toBe(en[0].name);
    // An unknown language falls back to English.
    expect(getStarterDrills(undefined)).toBe(en);
  });

  it('are read-only: saving one as is is refused', () => {
    const [first] = getStarterDrills('fi');
    expect(isStarterDrill(first)).toBe(true);
    expect(() => validateDrillForSave(first)).toThrow(ValidationError);
  });

  it('"Kopioi omaksi" makes an own, saveable copy with the same name and content', () => {
    const [first] = getStarterDrills('fi');
    const copy = copyStarterDrill(first, '2026-12-05T08:00:00.000Z');
    expect(copy.id).not.toBe(first.id);
    expect(copy).toMatchObject({
      name: first.name,
      source: 'own',
      isFavorite: false,
      description: first.description,
      coachingPoints: first.coachingPoints,
      ageMin: first.ageMin,
      ageMax: first.ageMax,
      easier: first.easier,
      harder: first.harder,
      createdAt: '2026-12-05T08:00:00.000Z',
    });
    expect(copy.diagram).toEqual(first.diagram);
    expect(copy.diagram).not.toBe(first.diagram);
    expect(() => validateDrillForSave(copy)).not.toThrow();
  });

  /**
   * #33: phases on the starters where the movement matters most (rondos,
   * combinations, finishing, 1v1 / 2v1, pass and follow). Frame 1 is the
   * picture the owner reviewed; the later frames move players and the ball.
   */
  it('ships phases on about eight starters, each frame on the board and the ball moving', () => {
    const phasedIds = [
      'starter_rondo_4v1',
      'starter_rondo_3v1_triangle',
      'starter_one_two_and_shoot',
      'starter_2v1_to_goal',
      'starter_passing_triangle',
      'starter_pass_follow_cross',
      'starter_dribble_and_shoot',
      'starter_1v1_end_line',
      'starter_4v4_counter_goals',
    ];
    const withPhases = STARTER_DRILL_DEFS.filter((d) => frameCount(d.diagram) > 1).map((d) => d.id);
    expect(withPhases.sort()).toEqual([...phasedIds].sort());
    for (const def of STARTER_DRILL_DEFS.filter((d) => phasedIds.includes(d.id))) {
      const d = def.diagram;
      expect(frameCount(d)).toBeGreaterThanOrEqual(3);
      expect(frameCount(d)).toBeLessThanOrEqual(TRAINING_LIMITS.DIAGRAM_FRAMES_MAX);
      // Every thing has its own id; every frame entry names an item of the drill.
      const ids = new Set([...d.players.map((p) => p.id), ...d.objects.map((o) => o.id)]);
      expect(ids.size).toBe(d.players.length + d.objects.length);
      for (const f of d.phases ?? []) for (const id of Object.keys(f.at)) expect(ids.has(id)).toBe(true);
      // The ball moves at some point, and each later frame moves something.
      const ballAt = (k: number) => diagramAtFrame(d, k).objects.find((o) => o.type === 'ball');
      const last = frameCount(d) - 1;
      expect(ballAt(last)).not.toEqual(ballAt(0));
      for (let k = 1; k <= last; k++) expect(JSON.stringify(diagramAtFrame(d, k))).not.toBe(JSON.stringify(diagramAtFrame(d, k - 1)));
      // Frame 1 is the reviewed picture: no phases key leaks into it.
      expect(diagramAtFrame(d, 0)).not.toHaveProperty('phases');
    }
    // The rest stay ordinary still pictures (no ids added).
    for (const def of STARTER_DRILL_DEFS.filter((d) => !phasedIds.includes(d.id))) {
      expect(def.diagram.phases).toBeUndefined();
      expect(def.diagram.objects.every((o) => o.id === undefined)).toBe(true);
    }
  });

  it('a phased starter copies into an own drill with its phases', () => {
    const starter = getStarterDrills('fi').find((d) => d.id === 'starter_rondo_4v1')!;
    const copy = copyStarterDrill(starter, '2026-12-08T08:00:00.000Z');
    expect(frameCount(copy.diagram)).toBe(frameCount(starter.diagram));
    expect(normalizeDrill(copy)).toEqual(copy);
    expect(() => validateDrillForSave(copy)).not.toThrow();
  });

  it('the library search and focus filter work on them', () => {
    const fi = getStarterDrills('fi');
    expect(filterDrills(fi, { query: 'rondo' }).map((d) => d.id)).toEqual(
      expect.arrayContaining(['starter_rondo_4v1', 'starter_rondo_5v2', 'starter_rondo_3v1_triangle', 'starter_rondo_4v2_two_boxes']),
    );
    expect(filterDrills(fi, { tag: 'shooting' }).length).toBeGreaterThanOrEqual(3);
    expect(filterDrills(fi, { players: 6 }).length).toBeGreaterThan(10);
  });
});

/**
 * Owner 2026-12-08: routes that bend several times (a slalom between cones)
 * are drawn as route arrows (`via`) so the line actually weaves between them.
 */
/**
 * Owner r17 (2026-12-14): no starter drill on the half; juniors' portable goals only (every goal has
 * an 8v8 or small size, never the full-size one); a separate Alue on the eighth is centred across.
 */
describe('starter drills: r17 area and goal rules', () => {
  const defs = getStarterDrills('fi');
  it('no starter drill is drawn on the half', () => {
    expect(defs.filter((d) => d.diagram?.area === 'half').map((d) => d.id)).toEqual([]);
  });

  it('every goal is a portable goal: an 8v8 or a small one (mini goals are their own item)', () => {
    for (const d of defs) {
      for (const o of (d.diagram?.objects ?? []).filter((x) => x.type === 'goal')) {
        expect([d.id, o.goalSize]).toEqual([d.id, expect.stringMatching(/^(8v8|small)$/)]);
      }
    }
  });

  it('the playing Alue on the eighth (a drill\'s one rectangle) is centred across the board', () => {
    for (const d of defs.filter((x) => x.diagram?.area === 'eighth')) {
      const rects = d.diagram!.zones.flatMap((x) => (x.kind === 'rect' ? [x] : []));
      // Several rectangles are not one playing area (ball thieves' home squares round the pitch).
      if (rects.length !== 1) continue;
      const z = rects[0];
      expect([d.id, Math.abs(z.x + z.w / 2 - 34) <= 0.5]).toEqual([d.id, true]);
    }
  });

  /** @critical owner r19: an eighth starter is on the landscape eighth and says its piece, so it is never read as an old upright one */
  it('every eighth starter stores its piece (the halfway-line eighth) and reads back unchanged', () => {
    const eighths = STARTER_DRILL_DEFS.filter((x) => x.diagram.area === 'eighth');
    expect(eighths.length).toBeGreaterThanOrEqual(20);
    for (const d of eighths) {
      expect([d.id, d.diagram.areaPart]).toEqual([d.id, 2]);
      expect([d.id, normalizeDrillDiagram(JSON.parse(JSON.stringify(d.diagram)))]).toEqual([d.id, d.diagram]);
    }
    // No other starter carries a piece it does not need (a quarter's default is implicit).
    for (const d of STARTER_DRILL_DEFS.filter((x) => x.diagram.area !== 'eighth')) expect([d.id, d.diagram.areaPart]).toEqual([d.id, undefined]);
  });
});

describe('starter drills: redrawn slalom routes', () => {
  const byId = (id: string) => STARTER_DRILL_DEFS.find((d) => d.id === id)!;
  const ROUTED = ['starter_dribble_slalom', 'starter_agility_course'];

  it('the slalom-type starters keep their ids and route their dribbles through waypoints', () => {
    for (const id of ROUTED) {
      const d = byId(id);
      expect(d).toBeDefined();
      const routes = d.diagram.arrows.filter((a) => (a.via?.length ?? 0) > 0);
      expect(routes.length).toBeGreaterThanOrEqual(1);
      for (const a of routes) {
        expect(a.bend).toBeUndefined();
        expect(a.via!.length).toBeLessThanOrEqual(TRAINING_LIMITS.DIAGRAM_VIA_MAX);
        for (const [x, y] of a.via!) {
          expect(x).toBeGreaterThanOrEqual(0);
          expect(x).toBeLessThanOrEqual(68);
          expect(y).toBeGreaterThanOrEqual(0);
          expect(y).toBeLessThanOrEqual(100);
        }
      }
    }
  });

  it('the slalom weaves: its waypoints pass the cones on alternate sides', () => {
    const d = byId('starter_dribble_slalom').diagram;
    const route = d.arrows[0];
    // The lane runs across the eighth (r19: landscape) from the route's start.
    const lane = d.objects.filter((o) => o.type === 'cone' && o.y === route.from[1]).sort((a, b) => b.x - a.x);
    expect(lane).toHaveLength(5);
    const sides = lane.map((cone) => {
      const beside = route.via!.find(([x]) => x === cone.x)!;
      return Math.sign(beside[1] - cone.y);
    });
    expect(sides).toEqual([-1, 1, -1, 1, -1]);
  });

  /** Owner review 1 (2026-12-09): "Kuljetus ja laukaus" is not a slalom - the text (r16) says "kartioiden sisäpuolelta". */
  it('dribble and shoot: every frame dribbles straight past the cones, never through them', () => {
    const d = byId('starter_dribble_and_shoot');
    expect(d.fi.description).toContain('kartioiden sisäpuolelta');
    const cones = d.diagram.objects.filter((o) => o.type === 'cone');
    const dribbles = [d.diagram.arrows, ...(d.diagram.phases ?? []).map((f) => f.arrows)].flat().filter((a) => a.kind === 'drib');
    expect(dribbles.length).toBeGreaterThanOrEqual(2);
    for (const a of dribbles) {
      expect(a.via).toBeUndefined();
      expect(a.bend).toBeUndefined();
      for (const c of cones) {
        // Distance from the cone to the straight segment.
        const [[fx, fy], [tx, ty]] = [a.from, a.to];
        const [dx, dy] = [tx - fx, ty - fy];
        const t = Math.max(0, Math.min(1, ((c.x - fx) * dx + (c.y - fy) * dy) / (dx * dx + dy * dy)));
        expect(Math.hypot(fx + t * dx - c.x, fy + t * dy - c.y)).toBeGreaterThan(3);
      }
    }
  });

  /** Owner review 1: the pass leaves from the side of the passer where his ball is. */
  it('3v3 to four goals: the pass starts at the ball', () => {
    const d = byId('starter_3v3_four_goals').diagram;
    const ball = d.objects.find((o) => o.type === 'ball')!;
    const pass = d.arrows.find((a) => a.kind === 'pass')!;
    expect(Math.hypot(pass.from[0] - ball.x, pass.from[1] - ball.y)).toBeLessThan(2);
  });

  it('every starter still reads back unchanged through the normalizer (routes included)', () => {
    for (const lang of ['fi', 'en'] as const) {
      for (const d of getStarterDrills(lang).filter((x) => ROUTED.includes(x.id))) expect(normalizeDrill(d)).toEqual(d);
    }
  });
});
