import type { Database, Json } from '@/types/supabase';
import type {
  Club,
  ClubCoach,
  ClubMember,
  ClubStatus,
  ClubTeam,
  ClubTheme,
  TeamAccess,
  TeamAccessSource,
} from '@/types/club';

/**
 * Database rows (migration 070) -> app types for the club layer.
 *
 * The rows are server-written, but the app still reads them defensively: a
 * row with a value outside the known set (a newer server, a hand-edited row)
 * is dropped (null) rather than passed on with a wrong type. Callers filter
 * the nulls out.
 */

type Tables = Database['public']['Tables'];
export type ClubRow = Tables['clubs']['Row'];
export type ClubTeamRow = Tables['club_teams']['Row'];
export type ClubMemberRow = Tables['club_members']['Row'];
export type TeamAccessRow = Tables['team_access']['Row'];

const CLUB_STATUSES: readonly ClubStatus[] = ['pilot', 'active', 'suspended', 'left'];
const ACCESS_SOURCES: readonly TeamAccessSource[] = ['invite', 'request', 'operator'];

const isClubStatus = (v: string): v is ClubStatus => (CLUB_STATUSES as readonly string[]).includes(v);
const isAccessSource = (v: string): v is TeamAccessSource => (ACCESS_SOURCES as readonly string[]).includes(v);

const nonEmpty = (v: unknown): string | undefined =>
  typeof v === 'string' && v.trim().length > 0 ? v : undefined;

/** clubs.theme (jsonb) -> ClubTheme; unknown keys and non-string values dropped. */
export function toClubTheme(raw: Json | null): ClubTheme | null {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return null;
  const theme: ClubTheme = {};
  const displayName = nonEmpty(raw.displayName);
  const crestPath = nonEmpty(raw.crestPath);
  const primaryColor = nonEmpty(raw.primaryColor);
  const accentColor = nonEmpty(raw.accentColor);
  if (displayName) theme.displayName = displayName;
  if (crestPath) theme.crestPath = crestPath;
  if (primaryColor) theme.primaryColor = primaryColor;
  if (accentColor) theme.accentColor = accentColor;
  return Object.keys(theme).length > 0 ? theme : null;
}

export function toClub(row: ClubRow): Club | null {
  if (!isClubStatus(row.status)) return null;
  return {
    id: row.id,
    name: row.name,
    tasoClubId: row.taso_club_id ?? null,
    status: row.status,
    theme: toClubTheme(row.theme),
  };
}

export function toClubTeam(row: ClubTeamRow): ClubTeam {
  return {
    id: row.id,
    clubId: row.club_id,
    tasoTeamId: row.taso_team_id ?? null,
    name: row.name,
    categoryName: row.category_name ?? null,
    kitColor: row.kit_color ?? null,
    crestPath: row.crest_path ?? null,
    enabled: row.enabled,
    lastSyncedAt: row.last_synced_at ?? null,
  };
}

export function toClubMember(row: ClubMemberRow): ClubMember | null {
  if (row.role !== 'club_admin') return null;
  return { clubId: row.club_id, userId: row.user_id, role: row.role };
}

export function toTeamAccess(row: TeamAccessRow): TeamAccess | null {
  if (!isAccessSource(row.source)) return null;
  return {
    clubTeamId: row.club_team_id,
    userId: row.user_id,
    source: row.source,
    grantedAt: row.granted_at,
  };
}

/** get_club_coaches row (072) -> ClubCoach; a row without a usable email is dropped, a blank name is null. */
export function toClubCoach(row: { user_id: string; email: string | null; name?: string | null }): ClubCoach | null {
  const email = nonEmpty(row.email);
  if (!email) return null;
  return { userId: row.user_id, email: email.trim(), name: nonEmpty(row.name)?.trim() ?? null };
}

/** Map rows and drop the ones the transform refused. */
export function mapRows<R, T>(rows: readonly R[] | null | undefined, map: (row: R) => T | null): T[] {
  const out: T[] = [];
  for (const row of rows ?? []) {
    const mapped = map(row);
    if (mapped !== null) out.push(mapped);
  }
  return out;
}
