/**
 * How a player is named in the statistics views (Settings -> "Player names in
 * statistics"). One helper so every stats surface agrees.
 *
 * - 'full' (the default): the full name, exactly as before the setting existed.
 * - 'nickname': the trimmed nickname, falling back to the full name for a
 *   player without one - never an empty cell.
 *
 * The pitch discs are not affected (they always show the nickname), and the
 * official exports (Excel, the Taso match sheet, the player summary) keep the
 * full name.
 */

import { STATS_NAME_STYLES, type AppSettings, type StatsNameStyle } from '@/types/settings';

/**
 * The style to use for a settings object (or a raw value). Anything that is
 * not a known style - unset, an older build's spelling - reads as 'full'.
 */
export function resolveStatsNameStyle(
  value: Pick<AppSettings, 'statsNameStyle'> | StatsNameStyle | string | null | undefined,
): StatsNameStyle {
  const raw = typeof value === 'object' && value !== null ? value.statsNameStyle : value;
  return STATS_NAME_STYLES.includes(raw as StatsNameStyle) ? (raw as StatsNameStyle) : 'full';
}

/** The name to show for a player in the statistics, for the given style. */
export function statsPlayerName(
  player: { name: string; nickname?: string | null },
  style: StatsNameStyle | undefined,
): string {
  if (style === 'nickname') {
    const nickname = player.nickname?.trim();
    if (nickname) return nickname;
  }
  return player.name;
}
