import i18n from 'i18next';
import type { Gender } from '@/types';

/**
 * How an age group is SHOWN. Stored values are always "U7"-"U21"
 * (config/gameOptions AGE_GROUPS); Palloliitto and the leagues say P12 (boys)
 * and T12 (girls), so the Finnish UI does too once the gender is known.
 * Never save, compare or validate with the label.
 */
export function ageGroupLabel(
  ageGroup: string | null | undefined,
  gender: Gender | null | undefined,
  language: string | undefined = i18n.language,
): string {
  const value = ageGroup?.trim() ?? '';
  const age = /^U(\d{1,2})$/i.exec(value)?.[1];
  if (!age || !language?.toLowerCase().startsWith('fi')) return value;
  if (gender === 'boys') return `P${age}`;
  if (gender === 'girls') return `T${age}`;
  return value;
}

/** The first gender that is set: a game's own, else that of the season / tournament it is linked to. */
export function knownGender(...sources: ReadonlyArray<{ gender?: Gender } | null | undefined>): Gender | undefined {
  return sources.find((s) => s?.gender)?.gender;
}

/** Whether a name already tells the age group: "FC Esimerkki P12" for U12, P12 or T12. */
export function nameTellsAgeGroup(name: string, ageGroup: string): boolean {
  const age = /^[UPT](\d{1,2})$/i.exec(ageGroup.trim())?.[1];
  if (!age) return name.toLocaleLowerCase().includes(ageGroup.trim().toLocaleLowerCase());
  return new RegExp(`(^|[^\\p{L}\\d])[UPT][ -]?${age}(?!\\d)`, 'iu').test(name);
}
