/**
 * A drill's equipment ("Välineet", phase 1 P, owner 2026-12-10): fixed types
 * with fixed names, filled from the diagram, a "× ryhmää" multiplier, and the
 * coach's own rows that nothing overwrites.
 *
 * Storage stays the drill's `equipment` JSON array (drills.equipment, jsonb):
 * each row keeps `type` (text) and `quantity`, which every older app version
 * reads as before, and may add:
 * - `kind`: a fixed type (EQUIPMENT_KINDS); absent = "Oma väline" (own text).
 * - `perPlayer`: the count is per player ("1 / pelaaja").
 * - `auto`: filled from the diagram ("Piirroksesta"); recomputed whenever the
 *   diagram or the multiplier changes. A row without it is the coach's own:
 *   never overwritten (a row of a type the diagram also has shows "käsin").
 * - `groups`: the drill's "× ryhmää" multiplier (2-20). The column is the
 *   drill's only place for it, so it is written on every row and read from any.
 *   An auto row's quantity is already multiplied, so readers that know nothing
 *   of it (an older version, the kit list) count right.
 * For a fixed type `type` is written as its name in the coach's language when
 * saved (with "/ pelaaja" when per player): an older version shows that text.
 * Older rows (free text only) are mapped to a fixed type when the whole text is
 * one of its names ("kartiota", "Pallo / pelaaja", "bibs"); the rest stay own
 * text as written. Nothing is lost: the text is kept.
 */

import type { TFunction } from 'i18next';
import type { GameType } from '@/types/game';
// Types only: types.ts imports this module, so a value from it here would be a cycle.
import type { DrillDiagram, DrillEquipment, DrillObjectType } from './types';

/**
 * The fixed types, in the order "+ Lisää väline" offers them. Ids match the diagram's objects where one
 * exists. Owner r18: a bench (penkki) and, on a futsal drill, the futsal ball (futsalpallo) instead of
 * the ball (kindsFor).
 */
export const EQUIPMENT_KINDS = [
  'cone',
  'ball',
  'goal_small',
  'goal_3x2',
  'futsal_goal',
  'goal_8v8',
  'goal',
  'bib',
  'marker',
  'pole',
  'hurdle',
  'ring',
  'pin',
  'cone_tall',
  'ladder',
  'mannequin',
  'rebounder',
  'corner_flag',
  'bench',
  'futsal_ball',
] as const;
export type EquipmentKind = (typeof EQUIPMENT_KINDS)[number];

/**
 * The types "+ Lisää väline" offers for a drill of this sport: futsal has the futsal ball and the futsal
 * goal (owner r24: "Futsalmaali", the 3 x 2 m goal), no ball, small 3 x 2 m goal or corner flag.
 */
const FUTSAL_ONLY: readonly EquipmentKind[] = ['futsal_ball', 'futsal_goal'];
const NOT_ON_FUTSAL: readonly EquipmentKind[] = ['ball', 'goal_3x2', 'corner_flag'];
export const kindsFor = (court: GameType): readonly EquipmentKind[] =>
  EQUIPMENT_KINDS.filter((k) => (court === 'futsal' ? !NOT_ON_FUTSAL.includes(k) : !FUTSAL_ONLY.includes(k)));

export const isEquipmentKind = (value: unknown): value is EquipmentKind =>
  typeof value === 'string' && (EQUIPMENT_KINDS as readonly string[]).includes(value);

/** The multiplier's range ("× ryhmää"). */
export const EQUIPMENT_GROUPS_MIN = 1;
export const EQUIPMENT_GROUPS_MAX = 20;

/** English fallbacks (one, many) for t(); the locales hold the real names. */
export const EQUIPMENT_KIND_FALLBACK: Record<EquipmentKind, [string, string]> = {
  cone: ['cone', 'cones'],
  ball: ['ball', 'balls'],
  goal_small: ['mini goal', 'mini goals'],
  goal_3x2: ['small goal 3 × 2 m', 'small goals 3 × 2 m'],
  futsal_goal: ['futsal goal', 'futsal goals'],
  goal_8v8: ['8v8 goal', '8v8 goals'],
  goal: ['goal', 'goals'],
  bib: ['bib', 'bibs'],
  marker: ['flat marker', 'flat markers'],
  pole: ['pole', 'poles'],
  hurdle: ['hurdle', 'hurdles'],
  ring: ['ring', 'rings'],
  pin: ['pin', 'pins'],
  cone_tall: ['tall cone', 'tall cones'],
  ladder: ['agility ladder', 'agility ladders'],
  mannequin: ['mannequin', 'mannequins'],
  rebounder: ['rebounder', 'rebounders'],
  corner_flag: ['corner flag', 'corner flags'],
  bench: ['bench', 'benches'],
  futsal_ball: ['futsal ball', 'futsal balls'],
};

/**
 * The names an older free-text row may use for a fixed type (lower case, the
 * whole text): Finnish and English, one and many, the partitive.
 */
const KIND_WORDS: Record<EquipmentKind, readonly string[]> = {
  cone: ['kartio', 'kartiot', 'kartiota', 'kartioita', 'cone', 'cones'],
  ball: ['pallo', 'pallot', 'palloa', 'palloja', 'ball', 'balls'],
  goal_small: [
    'pikkumaali', 'pikkumaalit', 'pikkumaalia', 'pikkumaaleja', 'pienmaali', 'pienmaalit', 'pienmaalia', 'pieni maali', 'pienet maalit', 'pientä maalia',
    'small goal', 'small goals', 'mini goal', 'mini goals',
  ],
  goal_3x2: ['pieni maali 3 × 2 m', 'pientä maalia 3 × 2 m', 'käsipallomaali', 'käsipallomaalit', 'käsipallomaalia', 'small goal 3 × 2 m', 'small goals 3 × 2 m', 'handball goal', 'handball goals'],
  futsal_goal: ['futsalmaali', 'futsalmaalit', 'futsalmaalia', 'futsalmaaleja', 'futsal goal', 'futsal goals'],
  goal_8v8: ['8v8-maali', '8v8-maalit', '8v8-maalia', '8v8-maaleja', '8v8 goal', '8v8 goals'],
  goal: ['maali', 'maalit', 'maalia', 'maaleja', 'iso maali', 'isot maalit', 'isoa maalia', 'goal', 'goals', 'full-size goal', 'full-size goals'],
  bib: ['liivi', 'liivit', 'liiviä', 'liivejä', 'bib', 'bibs'],
  marker: [
    'tötsä', 'tötsät', 'tötsää', 'tötsiä', 'lautaskartio', 'lautaskartiot', 'lautaskartiota', 'lautasmerkki', 'lautasmerkit', 'lautasmerkkiä',
    'marker', 'markers', 'flat marker', 'flat markers', 'disc', 'discs', 'disc cone', 'disc cones',
  ],
  pole: [
    'pujottelukeppi', 'pujottelukepit', 'pujottelukeppiä', 'pujottelukeppejä', 'keppi', 'kepit', 'keppiä', 'keppejä',
    'tolppa', 'tolpat', 'tolppaa', 'tolppia', 'pole', 'poles',
  ],
  hurdle: ['aita', 'aidat', 'aitaa', 'aitoja', 'hurdle', 'hurdles'],
  ring: ['rengas', 'renkaat', 'rengasta', 'renkaita', 'ring', 'rings', 'hoop', 'hoops'],
  pin: ['keila', 'keilat', 'keilaa', 'keiloja', 'pin', 'pins', 'skittle', 'skittles'],
  cone_tall: ['korkea kartio', 'korkeat kartiot', 'korkeaa kartiota', 'tall cone', 'tall cones'],
  ladder: ['tikkaat', 'tikapuut', 'koordinaatiotikkaat', 'ladder', 'ladders', 'agility ladder', 'agility ladders'],
  mannequin: ['nukke', 'nuket', 'nukkea', 'harjoitusnukke', 'harjoitusnuket', 'harjoitusnukkea', 'mannequin', 'mannequins', 'dummy', 'dummies'],
  rebounder: ['palautusseinä', 'palautusseinät', 'palautusseinää', 'palautusseiniä', 'rebounder', 'rebounders'],
  corner_flag: ['kulmalippu', 'kulmaliput', 'kulmalippua', 'kulmalippuja', 'corner flag', 'corner flags'],
  bench: ['penkki', 'penkit', 'penkkiä', 'penkkejä', 'voimistelupenkki', 'voimistelupenkit', 'voimistelupenkkiä', 'bench', 'benches', 'gym bench', 'gym benches'],
  futsal_ball: ['futsalpallo', 'futsalpallot', 'futsalpalloa', 'futsalpalloja', 'futsal ball', 'futsal balls'],
};

const WORD_TO_KIND: ReadonlyMap<string, EquipmentKind> = new Map(
  (Object.entries(KIND_WORDS) as [EquipmentKind, readonly string[]][]).flatMap(([kind, words]) => words.map((w) => [w, kind] as const)),
);

/** "pelaaja" / "player": the one per-unit amount a fixed row keeps (other units stay own text). */
const PLAYER_UNITS = new Set(['pelaaja', 'player']);

/**
 * The fixed type an older free-text row means, when its whole text is one of
 * the type's names (any case), optionally per player ("pallo / pelaaja",
 * "ball per player"). Anything else (a colour note, "/ ruutu", "liivisarjaa")
 * is null: it stays own text.
 */
export function kindOfText(text: string): { kind: EquipmentKind; perPlayer: boolean } | null {
  const [nounRaw, unitRaw, ...more] = text.trim().toLocaleLowerCase('fi').split(/\s*\/\s*|\s+per\s+/);
  if (more.length > 0) return null;
  const kind = WORD_TO_KIND.get(nounRaw.replace(/\s+/g, ' ').trim());
  if (!kind) return null;
  if (unitRaw === undefined) return { kind, perPlayer: false };
  return PLAYER_UNITS.has(unitRaw.trim()) ? { kind, perPlayer: true } : null;
}

/**
 * A row with its fixed type read from an older free-text row's text, when the
 * whole text names one ("kartiota" -> cone, "pallo / pelaaja" -> ball per
 * player); anything else as it is. The text stays, so nothing is lost. The
 * storage normalizer does not do this (stored rows read back unchanged): the
 * editor does it when a drill is opened, and a save then stores the type.
 */
export function resolveEquipment(row: DrillEquipment): DrillEquipment {
  if (row.kind) return row;
  const mapped = kindOfText(row.type);
  return mapped ? { ...row, kind: mapped.kind, ...(mapped.perPlayer ? { perPlayer: true as const } : {}) } : row;
}

/** The fixed type a noun means, for merging the kit list ("kartiota / ruutu" is cones). */
export const kindOfNoun = (noun: string): EquipmentKind | null => WORD_TO_KIND.get(noun.trim().toLocaleLowerCase('fi').replace(/\s+/g, ' ')) ?? null;

/** What the diagram's things are as equipment (the coach is not equipment; a ball stack means a ball each). */
const OBJECT_KIND: Partial<Record<DrillObjectType, EquipmentKind>> = {
  cone: 'cone',
  goal_small: 'goal_small',
  ball: 'ball',
  goal: 'goal',
  marker: 'marker',
  pin: 'pin',
  cone_tall: 'cone_tall',
  mannequin: 'mannequin',
  pole: 'pole',
  ladder: 'ladder',
  hurdle: 'hurdle',
  ring: 'ring',
  balls: 'ball',
  // A gate is two cones (owner r14): the kit list says what to carry, and a gate is set up from cones.
  gate: 'cone',
  rebounder: 'rebounder',
  corner_flag: 'corner_flag',
  bench: 'bench',
};

/** A goal's kind by its size (owner r17): the 8v8 goal, the small 3 x 2 m one, else a goal (full-size, or saved before sizes). */
const goalKind = (o: DrillDiagram['objects'][number]): EquipmentKind =>
  o.goalSize === '8v8' ? 'goal_8v8' : o.goalSize === 'small' ? 'goal_3x2' : 'goal';

/** The diagram thing a kind's picture shows (the sized goals draw as a goal). */
export const kindIconType = (kind: Exclude<EquipmentKind, 'bib'>): DrillObjectType =>
  kind === 'goal_3x2' || kind === 'goal_8v8' || kind === 'futsal_goal' ? 'goal' : kind === 'futsal_ball' ? 'ball' : kind;

/** How many of its kind one thing on the diagram is (a gate: two cones). */
const OBJECT_COUNT: Partial<Record<DrillObjectType, number>> = { gate: 2 };

/** One type the diagram shows: how many (one group), or one per player (a ball stack). */
export interface DiagramEquipment {
  kind: EquipmentKind;
  count: number;
  perPlayer: boolean;
}

/**
 * The equipment the diagram shows, in EQUIPMENT_KINDS order. Things exist in
 * every phase, so the diagram's own list counts. A stack of balls means a ball
 * for every player ("1 / pelaaja"), whatever single balls there are. A gate
 * (portti) counts as two cones.
 */
export function diagramEquipment(diagram: DrillDiagram | null | undefined): DiagramEquipment[] {
  if (!diagram) return [];
  const counts = new Map<EquipmentKind, number>();
  let ballStack = false;
  // On a futsal drawing (owner r18) the ball is the futsal ball (the same picture, its own name), and
  // a goal is the futsal goal (owner r24: every goal there is drawn as the 3 x 2 m futsal goal).
  const futsal = diagram.court === 'futsal';
  for (const o of diagram.objects) {
    const plain = o.type === 'goal' ? (futsal ? 'futsal_goal' : goalKind(o)) : OBJECT_KIND[o.type];
    const kind = futsal && plain === 'ball' ? 'futsal_ball' : plain;
    if (!kind) continue;
    if (o.type === 'balls') ballStack = true;
    counts.set(kind, (counts.get(kind) ?? 0) + (OBJECT_COUNT[o.type] ?? 1));
  }
  return EQUIPMENT_KINDS.filter((k) => counts.has(k)).map((kind) =>
    (kind === 'ball' || kind === 'futsal_ball') && ballStack ? { kind, count: 1, perPlayer: true } : { kind, count: counts.get(kind) ?? 0, perPlayer: false },
  );
}

/** The drill's "× ryhmää" multiplier (1 when none is stored). */
export function equipmentGroups(rows: readonly DrillEquipment[]): number {
  const n = rows.reduce((m, r) => Math.max(m, r.groups ?? 1), 1);
  return Math.min(EQUIPMENT_GROUPS_MAX, Math.max(EQUIPMENT_GROUPS_MIN, Math.round(n)));
}

/** Every row carries the multiplier (absent when 1). */
const withGroups = (row: DrillEquipment, groups: number): DrillEquipment => {
  const { groups: _old, ...rest } = row;
  return groups > 1 ? { ...rest, groups } : rest;
};

/** An auto row's count: the diagram's count times the groups; per player stays 1 (it already counts every player). */
const autoQuantity = (d: DiagramEquipment, groups: number): number => (d.perPlayer ? 1 : Math.min(999, d.count * groups));

/**
 * The rows with the diagram's equipment brought up to date: a type the diagram
 * has gets an auto row ("Piirroksesta", count x groups) unless the coach has a
 * row of that type of their own (kept as it is: "käsin"); auto rows of types
 * the diagram no longer has go. Own rows are never changed. Existing rows keep
 * their order; new auto rows come after them. `groups` sets the multiplier
 * (default: the stored one).
 */
export function syncEquipment(
  rows: readonly DrillEquipment[],
  diagram: DrillDiagram | null | undefined,
  groups: number = equipmentGroups(rows),
): DrillEquipment[] {
  const shown = new Map(diagramEquipment(diagram).map((d) => [d.kind, d]));
  const manual = new Set(rows.filter((r) => !r.auto && r.kind).map((r) => r.kind));
  const out: DrillEquipment[] = [];
  const done = new Set<EquipmentKind>();
  for (const row of rows) {
    if (!row.auto || !row.kind) {
      out.push(withGroups(row, groups));
      continue;
    }
    const d = shown.get(row.kind);
    if (!d || manual.has(row.kind) || done.has(row.kind)) continue;
    done.add(row.kind);
    const { perPlayer: _p, ...rest } = row;
    out.push(withGroups({ ...rest, quantity: autoQuantity(d, groups), ...(d.perPlayer ? { perPlayer: true } : {}) }, groups));
  }
  for (const d of shown.values()) {
    if (manual.has(d.kind) || done.has(d.kind)) continue;
    out.push(
      withGroups({ type: '', kind: d.kind, quantity: autoQuantity(d, groups), ...(d.perPlayer ? { perPlayer: true } : {}), auto: true }, groups),
    );
  }
  return out;
}

/** The diagram has this type: an own row of it can go back to the diagram's count ("Palauta"). */
export const diagramHasKind = (diagram: DrillDiagram | null | undefined, kind: EquipmentKind | undefined): boolean =>
  !!kind && diagramEquipment(diagram).some((d) => d.kind === kind);

type TFn = TFunction;

/** A fixed type's name for a count ("kartio" / "kartiota"; "cone" / "cones"). */
export const kindName = (t: TFn, kind: EquipmentKind, count: number): string =>
  t(`training.equipment.kind.${kind}`, count === 1 ? EQUIPMENT_KIND_FALLBACK[kind][0] : EQUIPMENT_KIND_FALLBACK[kind][1], { count });

/** The per-player unit word ("pelaaja" / "player"). */
export const perPlayerUnit = (t: TFn): string => t('training.equipment.unitPlayer', 'player');

/**
 * A row's noun as the kit list and older versions read it: a fixed type's name
 * for its count, "/ pelaaja" added when per player; own text as written.
 */
export function equipmentNoun(t: TFn, row: DrillEquipment): string {
  if (!row.kind) return row.type.trim();
  const name = kindName(t, row.kind, row.quantity);
  return row.perPlayer ? `${name} / ${perPlayerUnit(t)}` : name;
}

/** A row as one line: "4 kartiota", "1 pallo / pelaaja", "2 liiviä (2 väriä)". */
export const equipmentText = (t: TFn, row: DrillEquipment): string => `${row.quantity} ${equipmentNoun(t, row)}`;

/**
 * The rows to save: a fixed row's `type` written as its name in the coach's
 * language (so an older version reads it), own text trimmed, empty own rows
 * dropped, at most `max`.
 */
export function equipmentForSave(t: TFn, rows: readonly DrillEquipment[], max: number): DrillEquipment[] {
  return rows
    .map((r) => (r.kind ? { ...r, type: equipmentNoun(t, r) } : { ...r, type: r.type.trim() }))
    .filter((r) => r.type)
    .slice(0, max);
}
