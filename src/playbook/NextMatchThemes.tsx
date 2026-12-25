'use client';

import React, { useCallback, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HiPlay } from 'react-icons/hi2';
import GameThemeCards from './GameThemeCards';
import { GameThemePresentation } from './GameThemesControl';
import { useGameThemes } from './useGameThemes';
import { usePlaybooks } from './usePlaybooks';
import { availableConcepts, resolveGameThemes } from './resolveGameThemes';
import type { LibraryTeam } from './library';

/**
 * The Home next-match card's themes row (owner 2026-12-23, review item 4): "TEEMAT Tee kolmio ·
 * Heti takaisin! +1  ▶ Näytä". The reminder all week, and one tap to the pre-game talk: ▶ Näytä
 * plays the themes in pick order in the players' view; the names open the theme cards
 * (Teemakortit). Shown only when the game has themes that can be shown: nothing otherwise (no
 * empty-state nudge on Home). Lazily loaded, for accounts with the playbook flag only.
 */
export interface NextMatchThemesProps {
  gameId: string;
  /** For the cards' picker ("Muuta"): Home's chosen team. */
  team?: LibraryTeam | null;
  /** The cards' line over the title, e.g. "vs Rantakylän FC". */
  eyebrow?: string;
}

/**
 * The names shown on the row; the rest count as "+N". One: two names in one truncated
 * line hid the second and made "+1" read as two themes of three (final review 2026-12-25).
 */
const SHOWN_NAMES = 1;

export default function NextMatchThemes({ gameId, team, eyebrow }: NextMatchThemesProps) {
  const { t } = useTranslation();
  const { themes, isLoading, save } = useGameThemes(gameId);
  const { playbooks } = usePlaybooks();
  const concepts = useMemo(() => availableConcepts(resolveGameThemes(themes, playbooks)), [themes, playbooks]);
  const [opened, setOpen] = useState<'cards' | 'show' | null>(null);
  // Nothing left to play (the themes were removed meanwhile): the presentation is over.
  const open = opened === 'show' && concepts.length === 0 ? null : opened;
  const close = useCallback(() => setOpen(null), []);
  const change = useCallback((next: Parameters<typeof save>[0]) => void save(next), [save]);

  // The overlays stay while open even if the last theme goes (the cards close themselves then).
  if ((isLoading || concepts.length === 0) && !open) return null;
  const names = concepts.slice(0, SHOWN_NAMES).map((c) => c.title).join(' · ');
  const more = concepts.length - SHOWN_NAMES;

  return (
    <>
      {concepts.length > 0 && (
        <div
          className="mt-2.5 flex min-h-14 items-center gap-2 rounded-2xl border border-action/35 bg-action/[0.06] py-1.5 pl-1.5 pr-1.5"
          data-testid="next-match-themes"
        >
          <button
            type="button"
            onClick={() => setOpen('cards')}
            aria-label={t('playbook.themes.openCards', 'Match themes: {{names}}', { names: concepts.map((c) => c.title).join(', ') })}
            data-testid="next-match-themes-open"
            className="flex min-h-11 min-w-0 flex-1 flex-col justify-center rounded-xl px-2.5 py-1 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action"
          >
            <span className="text-[11px] font-bold uppercase tracking-[0.16em] text-action">
              {t('playbook.themes.homeLabel', 'Themes')}
            </span>
            {/* The label sits above the names, so on a 360 px phone the names keep the row's width. */}
            <span className="flex min-w-0 items-baseline gap-2">
              <span className="min-w-0 truncate text-[15px] font-semibold text-ink" data-testid="next-match-themes-names">
                {names}
              </span>
              {more > 0 && (
                <span className="flex-shrink-0 text-[14px] font-semibold tabular-nums text-ink-3" data-testid="next-match-themes-more">
                  +{more}
                </span>
              )}
            </span>
          </button>
          <button
            type="button"
            onClick={() => setOpen('show')}
            data-testid="next-match-themes-show"
            className="s1-primary flex h-11 flex-shrink-0 items-center gap-1.5 rounded-full pl-3.5 pr-4 text-[15px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
          >
            <HiPlay className="h-4 w-4" aria-hidden="true" />
            {t('playbook.themes.show', 'Show')}
          </button>
        </div>
      )}
      {open &&
        typeof document !== 'undefined' &&
        createPortal(
          open === 'show' ? (
            <GameThemePresentation concepts={concepts} initialFocus onClose={close} />
          ) : (
            <GameThemeCards themes={themes} onClose={close} onChange={change} team={team} eyebrow={eyebrow} />
          ),
          document.body,
        )}
    </>
  );
}
