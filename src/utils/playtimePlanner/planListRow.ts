/**
 * What tells one plan from another in the plan list: the opponent and the day,
 * not the coach's own team, which every plan starts with. Derived for display
 * only - the stored plan names stay as they are.
 */
import type { AppState } from '@/types';
import { formatShortGameDay } from '@/utils/nextGameDates';
import { createdGameIdsForPlan, defaultOpponentFromLabel } from './createFromPlan';
import type { PlanLinksCollection } from './planLinks';
import type { PlaytimePlan } from './types';

export interface PlanListRow {
  title: string;
  /** "(kopio)" off the end of the name, shown on its own so it is never cut. */
  copyMark: string;
  /** Opponents (unless the title is the opponent) and the day or days, in reading order. */
  facts: string[];
}

/** One or more copy suffixes, in either language, whatever the app's language is now. */
const COPY_MARK = /(?:\s*\((?:kopio|copy)\))+$/i;
/** What the app itself puts after the team's name: " – HJK" or " 5.12.". */
const AFTER_TEAM_NAME = /^(?:\s[–-]\s(.+)|\s\d{1,2}[./]\d{1,2}\.?)$/;

type ListGame = Pick<AppState, 'teamName' | 'opponentName' | 'gameDate'>;

export function planListRow(
  plan: PlaytimePlan,
  games: Record<string, ListGame>,
  links: PlanLinksCollection,
  teamNames: readonly string[],
  language: string,
): PlanListRow {
  const copyMark = COPY_MARK.exec(plan.name)?.[0].trim() ?? '';
  const name = copyMark ? plan.name.replace(COPY_MARK, '').trim() : plan.name;

  const created = createdGameIdsForPlan(games, links, plan.id);
  const made = plan.games.map((g) => games[created[g.id]]).filter((g): g is ListGame => !!g);
  const ownNames = [...new Set([...teamNames, ...made.map((g) => g.teamName)])].filter((n) => n?.trim());
  const unique = (values: (string | undefined)[]) => [...new Set(values.filter((v): v is string => !!v?.trim()))];

  // The match as it is now (its opponent may have changed), else the planned game's label.
  const opponents = unique(
    plan.games.map((g) => games[created[g.id]]?.opponentName || defaultOpponentFromLabel(g.label, ownNames)),
  );
  const dates = unique(made.map((g) => g.gameDate)).sort();
  const days = unique([dates[0], dates[dates.length - 1]]).map((iso) => formatShortGameDay(iso, language)).join(' – ');

  // A name the coach typed stays the title; one the app made gives way to the opponent.
  const own = ownNames.find((n) => name.startsWith(n) && AFTER_TEAM_NAME.test(name.slice(n.length)));
  const nameOpponent = own !== undefined ? AFTER_TEAM_NAME.exec(name.slice(own.length))?.[1] : undefined;
  const onlyOpponent = plan.games.length === 1 ? opponents[0] ?? nameOpponent : undefined;
  const title = own !== undefined && onlyOpponent ? onlyOpponent : name;

  return {
    title,
    copyMark,
    facts: [...(title === onlyOpponent ? [] : [opponents.join(', ')]), days].filter(Boolean),
  };
}
