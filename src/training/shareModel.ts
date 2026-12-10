/**
 * What a shared practice says (plan section 13 #8), as a pure model the PDF
 * and the phone images are drawn from (shareRender.ts): the header (date,
 * time, age group, theme, place, coaches, expected count), a timeline
 * ("17:00 Lämmittely · 17:15 Ryhmissä … · 18:15 Loppu"), every harjoite with
 * its diagram, instructions (paragraphs) and goals list under its heading,
 * who leads where (the coach per piste / group, the rotation) and the groups
 * with their players.
 *
 * Level tags are NEVER part of it (#13: coach-internal): no level names, no
 * level of a group, no level variants. Nothing here leaves the device except
 * as the files the coach shares; there are no links.
 */

import type { TFunction } from 'i18next';
import { pointsHeadingLabel } from './DrillEditor';
import { blockName, groupLabel, partDrillName } from './SessionBlocks';
import { minutesToClock, sessionTimeline } from './practiceCard';
import { effectiveGroups, partDrillStarts, rotationSchedule, stationLabel } from './sessionBuilder';
import type { Drill, DrillCopy, DrillDiagram, DrillEquipment, GroupsBlock, TrainingSession } from './types';
import { TRAINING_GROUPS_ENABLED } from './feature';

/** One harjoite as shared. */
export interface ShareItem {
  /** "17:15" (or "+15 min" without a start time). */
  clock: string;
  /** "17:10–17:25" (or "+10–25 min"): when it runs; a piste runs the whole part. */
  slot: string;
  minutes: number;
  title: string;
  /** "Piste 2 · Matti" / "Ryhmissä" ... */
  context: string | null;
  diagram: DrillDiagram | null;
  paragraphs: string[];
  pointsHeading: string;
  points: string[];
  /** "Helpota" / "Vaikeuta" (#31), each when present: the label and the text. */
  adaptations: { label: string; text: string }[];
  /** The library drill it was copied from (its type, player count and equipment come from there). */
  drillId: string | null;
  /** "Maalinteko": the library drill's type, when known. */
  category?: string;
  /** "4–12 pelaajaa", when the library drill says. */
  players?: string;
  /** What the drill needs ("6 kartiota"), from the library drill. */
  equipment: string[];
}

/** A small table: the header row, then the rows (a cell may hold line breaks). */
export interface ShareTable {
  columns: string[];
  rows: string[][];
}

export type ShareSection =
  | { kind: 'item'; item: ShareItem }
  | {
      kind: 'part';
      /** "17:15–17:45 · Ryhmissä" */
      heading: string;
      /** How the part runs (the model, in words). */
      how: string;
      /** Who leads where (and, for B / C, the rotation). */
      leads: ShareTable | null;
      items: ShareItem[];
    };

export interface ShareGroup {
  name: string;
  coaches: string;
  players: string[];
}

export interface ShareModel {
  title: string;
  /** "Tiistai 8.12.2026 · 17:00–18:15 · P11 · Kenttä 2" */
  subtitle: string;
  /** The header's parts: "Torstai", "10.12.", "Torstaina 10.12.2026", "18:00–19:30", "P11", "Kenttä 2". */
  when: {
    weekday: string;
    dayMonth: string;
    date: string;
    time: string | null;
    ageGroup: string | null;
    place: string | null;
    /** "FC Esimerkki P10": the team's name (with the age group when the name lacks it), else the age group. */
    team: string | null;
  };
  /** "Kesto 90 min" */
  lengthText: string;
  /**
   * "Mukaan kentälle": every harjoite's equipment together, one line per thing
   * (the same thing in several drills counts once, at its largest quantity).
   */
  equipment: string[];
  /** Coaches and the expected count, one line each (empty lines left out). */
  meta: string[];
  /** `minutes` for a block (not the end); `muted`: a bare block (no picture or text) or the end; `end`: the last row. */
  timeline: { clock: string; label: string; minutes?: number; muted?: boolean; end?: boolean }[];
  sections: ShareSection[];
  /** The practice's groups, each set once (parts that reuse the same groups share one table). */
  groupSets: { title: string | null; groups: ShareGroup[] }[];
  labels: {
    timeline: string;
    groups: string;
    footer: string;
    /** The phone images' first picture ("Yleiskuva"), also its file name. */
    overview: string;
    /** "Mukaan kentälle" and its line. */
    kitTitle: string;
    kitBody: string;
    /** "Välineet" (a drill's equipment). */
    equipment: string;
    /** "vaihe" ("1. vaihe" under a phase picture). */
    phase: string;
  };
}

export interface ShareInput {
  session: TrainingSession;
  t: TFunction;
  locale?: string;
  /** The age group shown in the header ("P11"), when known. */
  ageGroup?: string;
  /** The practice's team ("FC Esimerkki"), when known: the band's team line. */
  teamName?: string;
  playerName: (id: string) => string;
  /** A coach's name; undefined for one no longer in the personnel list. */
  coachName: (id: string) => string | undefined;
  /** The players the groups are made from (the roster, or those not marked away). */
  poolIds: readonly string[];
  /** The library drill (own or starter) a harjoite was copied from: its type, player count and equipment. */
  drillInfo?: (drillId: string) => Pick<Drill, 'category' | 'playersMin' | 'playersMax' | 'equipment'> | undefined;
}

/** The instructions as paragraphs: a blank line starts a new one (as TextParagraphs). */
export function paragraphsOf(text: string | undefined): string[] {
  return (text ?? '')
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
}

const names = (ids: readonly string[], coachName: ShareInput['coachName']) =>
  ids.map(coachName).filter((n): n is string => !!n).join(', ');

function itemOf(
  t: TFunction,
  copy: DrillCopy,
  title: string,
  clock: string,
  slot: string,
  minutes: number,
  context: string | null,
): ShareItem {
  return {
    clock,
    slot,
    minutes,
    title,
    context,
    diagram: copy.diagram ?? null,
    paragraphs: paragraphsOf(copy.description),
    pointsHeading: pointsHeadingLabel(t, copy.pointsHeading),
    points: [...(copy.coachingPoints ?? [])],
    adaptations: [
      { label: t('training.drills.easier', 'Easier'), text: copy.easier?.trim() ?? '' },
      { label: t('training.drills.harder', 'Harder'), text: copy.harder?.trim() ?? '' },
    ].filter((a) => a.text),
    drillId: copy.drillId ?? null,
    equipment: [],
  };
}

/**
 * Whether a harjoite gets its own phone image: it has something to read or
 * look at (a picture, instructions, points, Helpota / Vaikeuta). A bare block
 * ("Juomatauko", a warm-up with only its name) is in the overview's timeline only.
 */
export const hasDrillContent = (item: ShareItem): boolean =>
  !!item.diagram || item.paragraphs.length > 0 || item.points.length > 0 || item.adaptations.length > 0;

/** Every harjoite in the practice's order (single ones and those inside parts). */
export const shareItems = (model: ShareModel): ShareItem[] =>
  model.sections.flatMap((s) => (s.kind === 'item' ? [s.item] : s.items));

/** Same names and players: the same groups (a later part that reused them). */
const groupsKey = (groups: ShareGroup[]) => JSON.stringify(groups.map((g) => [g.name, g.coaches, g.players]));

/** The band's team line: the team's name, with the age group added when the name does not already say it. */
export function teamLabel(teamName: string | undefined, ageGroup: string | undefined): string | null {
  const name = teamName?.trim();
  const age = ageGroup?.trim();
  if (!name) return age || null;
  if (!age || name.toLocaleLowerCase().includes(age.toLocaleLowerCase())) return name;
  return `${name} ${age}`;
}

const PER_UNIT: Record<string, number | null> = {
  pelaaja: 1,
  player: 1,
  pari: 2,
  pair: 2,
  kolmio: 3,
  triangle: 3,
};
const VOWELS = 'aeiouyäö';

/** A noun's base form, to match "kartio" / "kartiota" / "Kartiot", "goal" / "goals" (the last word only). */
export function equipmentKey(noun: string, locale?: string): string {
  const words = noun.trim().toLocaleLowerCase().replace(/\(.*?\)/g, '').trim().split(/\s+/);
  let last = words.pop() ?? '';
  if ((locale ?? 'fi').startsWith('fi')) {
    if (/[aeiouyäö](ta|tä)$/.test(last)) last = last.slice(0, -2);
    else if (/[aeiouyäö][aä]$/.test(last) && last.length > 3) last = last.slice(0, -1);
    else if (/[aeiouyäö]t$/.test(last)) last = last.slice(0, -1);
  } else if (/[^s]s$/.test(last) && last.length > 3) last = last.slice(0, -1);
  return [...words, last].join(' ');
}

/** The plural / partitive a count takes ("pallo" -> "palloa", "kartio" -> "kartiota", "ball" -> "balls"). */
function pluralOf(noun: string, locale?: string): string {
  if (!(locale ?? 'fi').startsWith('fi')) return /s$/.test(noun) ? noun : `${noun}s`;
  const back = /[aou]/.test(noun.toLocaleLowerCase());
  const end = noun.slice(-2).split('').every((c) => VOWELS.includes(c.toLocaleLowerCase())) ? (back ? 'ta' : 'tä') : back ? 'a' : 'ä';
  return VOWELS.includes(noun.slice(-1).toLocaleLowerCase()) ? noun + end : noun;
}

/**
 * "Mukaan kentälle": every harjoite's equipment as one list. The same thing
 * (its base form: "kartio" / "kartiota", any case) is one row, at the largest
 * quantity any harjoite needs (they are run one after another). "1 pallo /
 * pelaaja" ("/ pari", "/ kolmio") counts with the practice's players when
 * known: "14 palloa (1 / pelaaja)". Balls first, then cones, goals and bibs.
 */
export function mergeEquipment(lists: readonly (readonly DrillEquipment[])[], players: number | null, locale?: string): string[] {
  interface Row {
    key: string;
    quantity: number;
    /** The words as written for one and for many, when seen. */
    one?: string;
    many?: string;
    /** "1 / pelaaja" when the largest count came from a per-player amount. */
    per?: string;
    order: number;
  }
  const rows = new Map<string, Row>();
  let order = 0;
  for (const list of lists) {
    for (const e of list) {
      const [nounRaw, unitRaw] = e.type.split(/\s*\/\s*|\s+per\s+/i);
      const noun = nounRaw.trim();
      const unit = unitRaw?.trim().toLocaleLowerCase();
      if (!noun || !(e.quantity > 0)) continue;
      const divisor = unit ? PER_UNIT[unit] : undefined;
      // An amount "per group" (no known size) stays a row of its own, as written.
      const key = unit && !divisor ? `${equipmentKey(noun, locale)}/${unit}` : equipmentKey(noun, locale);
      let quantity = e.quantity;
      let per: string | undefined;
      if (unit && divisor) {
        per = `${e.quantity} / ${unitRaw.trim()}`;
        quantity = players ? e.quantity * Math.ceil(players / divisor) : 0;
      }
      const row = rows.get(key) ?? { key, quantity: 0, order: order++ };
      if (e.quantity === 1) row.one ??= noun;
      else row.many ??= noun;
      if (unit && !divisor) row.per ??= `/ ${unitRaw.trim()}`;
      if (quantity > row.quantity || (quantity === row.quantity && per && !row.per)) {
        row.quantity = quantity;
        if (divisor) row.per = per;
        // A larger fixed count wins over a per-player one (when the players are known).
        else if (!unit && players) row.per = undefined;
      }
      if (quantity === 0 && per && !row.per) row.per = per;
      rows.set(key, row);
    }
  }
  const rank = (key: string) =>
    /pallo|ball/.test(key) ? 0 : /kartio|cone|merkki|marker|lautas/.test(key) ? 1 : /maali|goal/.test(key) ? 2 : /liivi|bib/.test(key) ? 3 : 4;
  return [...rows.values()]
    .sort((a, b) => rank(a.key) - rank(b.key) || a.order - b.order)
    .map((r) => {
      const noun = r.one ?? r.many ?? r.key;
      if (r.key.includes('/')) return `${r.quantity} ${r.quantity === 1 ? noun : (r.many ?? pluralOf(noun, locale))} ${r.per ?? ''}`.trim();
      // Per-player only, without a player count: as written.
      if (r.quantity === 0) return `${r.per?.split(' / ')[0] ?? '1'} ${noun} / ${r.per?.split(' / ')[1] ?? ''}`.trim();
      // "Maalia" after a number reads "2 maalia" (an all-caps word stays).
      const tidy = (w: string) => (w.length > 1 && w.charAt(1) === w.charAt(1).toLocaleLowerCase() ? w.charAt(0).toLocaleLowerCase() + w.slice(1) : w);
      const words = tidy(r.quantity === 1 ? (r.one ?? noun) : (r.many ?? pluralOf(r.one ?? noun, locale)));
      return r.per ? `${r.quantity} ${words} (${r.per})` : `${r.quantity} ${words}`;
    });
}

export function buildShareModel({ session, t, locale, ageGroup, teamName, playerName, coachName, poolIds, drillInfo }: ShareInput): ShareModel {
  const timeline = sessionTimeline(session.blocks, session.startTime);
  const hasClock = timeline.length > 0 && timeline[0].startClock !== undefined;
  const clockAt = (entryStart: string | undefined, offset: number, fromStart: number) =>
    entryStart !== undefined
      ? minutesToClock(Number(entryStart.slice(0, 2)) * 60 + Number(entryStart.slice(3)) + offset)
      : t('training.share.fromStart', '+{{n}} min', { n: fromStart + offset });
  /** The time from `from` to `to` minutes into an entry: "17:10–17:25", or "+10–25 min" without a start time. */
  const slotAt = (entryStart: string | undefined, from: number, to: number, fromStart: number) =>
    entryStart !== undefined
      ? `${clockAt(entryStart, from, fromStart)}–${clockAt(entryStart, to, fromStart)}`
      : t('training.share.fromStartRange', '+{{from}}–{{to}} min', { from: fromStart + from, to: fromStart + to });
  const total = timeline.length > 0 ? timeline[timeline.length - 1].endMinute : 0;

  const date = new Intl.DateTimeFormat(locale || undefined, { weekday: 'long', day: 'numeric', month: 'numeric', year: 'numeric' }).format(
    new Date(`${session.date}T12:00:00`),
  );
  const timeText =
    hasClock && session.startTime ? `${session.startTime}–${timeline[timeline.length - 1].endClock}` : session.startTime || null;
  const subtitle = [date.charAt(0).toLocaleUpperCase(locale) + date.slice(1), timeText, ageGroup?.trim() || null, session.location?.trim() || null]
    .filter(Boolean)
    .join(' · ');

  const coaches = names(session.coachIds, coachName);
  const meta = [
    coaches ? t('training.share.coaches', 'Coaches: {{names}}', { names: coaches }) : null,
    // The expected count only sized the groups: hidden with Ryhmissä (#20).
    TRAINING_GROUPS_ENABLED && typeof session.expectedCount === 'number' && session.expectedCount > 0
      ? t('training.card.expected', '≈{{n}} players', { n: session.expectedCount })
      : null,
    t('training.share.length', 'Length {{n}} min', { n: total }),
  ].filter((x): x is string => !!x);

  const sections: ShareSection[] = [];
  const groupSets: ShareModel['groupSets'] = [];
  const seenGroups = new Set<string>();

  for (const entry of timeline) {
    const b = entry.block;
    if (b.type === 'activity') {
      sections.push({
        kind: 'item',
        item: itemOf(
          t,
          b,
          blockName(t, b),
          clockAt(entry.startClock, 0, entry.startMinute),
          slotAt(entry.startClock, 0, b.minutes, entry.startMinute),
          b.minutes,
          null,
        ),
      });
      continue;
    }
    const part = b as GroupsBlock;
    const players = effectiveGroups(part, poolIds);
    const groupName = (i: number) => groupLabel(t, part.groups[i], i);
    const start = clockAt(entry.startClock, 0, entry.startMinute);
    const end = clockAt(entry.startClock, entry.endMinute - entry.startMinute, entry.startMinute);
    const items: ShareItem[] = [];
    let leads: ShareTable | null = null;
    let how: string;

    if (part.model === 'same') {
      how = t('training.share.howSame', 'Every coach runs the same drills with their own group, in turn.');
      const starts = partDrillStarts(part);
      part.drills.forEach((d, i) =>
        items.push(
          itemOf(
            t,
            d,
            partDrillName(t, d, i, part.model),
            clockAt(entry.startClock, starts[i], entry.startMinute),
            slotAt(entry.startClock, starts[i], starts[i] + d.minutes, entry.startMinute),
            d.minutes,
            null,
          ),
        ),
      );
      if (part.groups.some((g) => g.coachIds.length > 0)) {
        leads = {
          columns: [t('training.share.group', 'Group'), t('training.share.coach', 'Coach')],
          rows: part.groups.map((g, i) => [groupName(i), names(g.coachIds, coachName) || '–']),
        };
      }
    } else {
      const schedule = rotationSchedule(part);
      const pisteName = (i: number) => `${stationLabel(i)} · ${partDrillName(t, part.drills[i], i, part.model)}`;
      how =
        part.model === 'rotate'
          ? t('training.share.howRotate', 'Each drill is a station with its coach; the groups move on every {{n}} min.', { n: part.rotationMinutes })
          : t('training.share.howCoachMoves', 'Each coach moves with their own group from station to station, every {{n}} min.', {
              n: part.rotationMinutes,
            });
      part.drills.forEach((d, i) => {
        const coachText = part.model === 'rotate' ? names(d.coachIds, coachName) : '';
        const context = [t('training.share.station', 'Station {{label}}', { label: stationLabel(i) }), coachText || null].filter(Boolean).join(' · ');
        const partSlot = slotAt(entry.startClock, 0, entry.endMinute - entry.startMinute, entry.startMinute);
        items.push(itemOf(t, d, partDrillName(t, d, i, part.model), start, partSlot, part.rotationMinutes, context));
      });
      const time = (round: number) => clockAt(entry.startClock, schedule[round].startMinute, entry.startMinute);
      if (part.model === 'rotate') {
        // Columns: the pistes (with their coaches); rows: the turns, which group is where.
        leads = {
          columns: [
            t('training.share.time', 'Time'),
            ...part.drills.map((d, i) => [pisteName(i), names(d.coachIds, coachName)].filter(Boolean).join('\n')),
          ],
          rows: schedule.map((r) => [
            time(r.round),
            ...part.drills.map((_, p) => {
              const g = r.stationOfGroup.indexOf(p);
              return g === -1 ? '–' : groupName(g);
            }),
          ]),
        };
      } else {
        // Columns: the groups (with the coach who moves with them); rows: the turns, which piste.
        leads = {
          columns: [
            t('training.share.time', 'Time'),
            ...part.groups.map((g, i) => [groupName(i), names(g.coachIds, coachName)].filter(Boolean).join('\n')),
          ],
          rows: schedule.map((r) => [time(r.round), ...part.groups.map((_, g) => pisteName(r.stationOfGroup[g] ?? 0))]),
        };
      }
    }

    sections.push({
      kind: 'part',
      heading: `${start}–${end} · ${blockName(t, part)}`,
      how,
      leads,
      items,
    });

    const groups: ShareGroup[] = part.groups.map((g, i) => ({
      name: groupName(i),
      coaches: part.model === 'rotate' ? '' : names(g.coachIds, coachName),
      players: (players[i] ?? []).map(playerName),
    }));
    const key = groupsKey(groups);
    if (groups.some((g) => g.players.length > 0) && !seenGroups.has(key)) {
      seenGroups.add(key);
      groupSets.push({ title: `${start}–${end} · ${blockName(t, part)}`, groups });
    }
  }
  // One set of groups for the whole practice needs no title; two say which part each is for.
  if (groupSets.length === 1) groupSets[0].title = null;

  const tl: ShareModel['timeline'] = timeline.map((e) => {
    const b = e.block;
    const label =
      b.type === 'activity'
        ? blockName(t, b)
        : `${blockName(t, b)}: ${b.drills.map((d, i) => partDrillName(t, d, i, b.model)).join(', ')}`;
    const muted =
      b.type === 'activity' &&
      !b.diagram &&
      paragraphsOf(b.description).length === 0 &&
      !b.coachingPoints?.length &&
      !b.easier?.trim() &&
      !b.harder?.trim();
    return { clock: clockAt(e.startClock, 0, e.startMinute), label, minutes: b.minutes, ...(muted ? { muted } : {}) };
  });
  if (timeline.length > 0) {
    const last = timeline[timeline.length - 1];
    tl.push({
      clock: clockAt(last.startClock, last.endMinute - last.startMinute, last.startMinute),
      label: t('training.share.end', 'End'),
      muted: true,
      end: true,
    });
  }

  // The library drill's type, player count and equipment; the practice's kit list.
  const kitLists: DrillEquipment[][] = [];
  for (const item of sections.flatMap((s) => (s.kind === 'item' ? [s.item] : s.items))) {
    const info = item.drillId ? drillInfo?.(item.drillId) : undefined;
    if (!info) continue;
    if (info.category && info.category !== 'other') item.category = t(`training.category.${info.category}`, info.category);
    if (info.playersMin && info.playersMax) {
      item.players = t('training.share.playersRange', '{{min}}–{{max}} players', { min: info.playersMin, max: info.playersMax });
    }
    const things = (info.equipment ?? []).filter((e) => e.type.trim() && e.quantity > 0);
    item.equipment = things.map((e) => `${e.quantity} ${e.type.trim()}`);
    if (hasDrillContent(item)) kitLists.push(things);
  }
  // The player count, for "1 pallo / pelaaja": the expected count, else the players who are here.
  const playerCount =
    typeof session.expectedCount === 'number' && session.expectedCount > 0 ? session.expectedCount : poolIds.length > 0 ? poolIds.length : null;
  const weekday = new Intl.DateTimeFormat(locale || undefined, { weekday: 'long' }).format(new Date(`${session.date}T12:00:00`));
  const dayMonth = new Intl.DateTimeFormat(locale || undefined, { day: 'numeric', month: 'numeric' }).format(new Date(`${session.date}T12:00:00`));

  return {
    title: session.theme?.trim() || t('training.sessions.untitled', 'Training session'),
    subtitle,
    when: {
      weekday: weekday.charAt(0).toLocaleUpperCase(locale) + weekday.slice(1),
      dayMonth,
      date: date.charAt(0).toLocaleUpperCase(locale) + date.slice(1),
      time: timeText,
      ageGroup: ageGroup?.trim() || null,
      team: teamLabel(teamName, ageGroup),
      place: session.location?.trim() || null,
    },
    lengthText: t('training.share.length', 'Length {{n}} min', { n: total }),
    equipment: mergeEquipment(kitLists, playerCount, locale),
    meta,
    timeline: tl,
    sections,
    groupSets,
    labels: {
      timeline: t('training.share.timeline', 'Timeline'),
      groups: t('training.share.groups', 'Groups'),
      footer: t('training.share.footer', 'Made with MatchOps'),
      overview: t('training.share.overview', 'Overview'),
      kitTitle: t('training.share.kitTitle', 'Take to the pitch'),
      kitBody: t('training.share.kitBody', 'The equipment of every drill together.'),
      equipment: t('training.drills.equipment', 'Equipment'),
      phase: t('training.share.phase', 'phase'),
    },
  };
}
