'use client';

import React, { memo, useCallback, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiPlay, HiXMark } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { useModalCloseVisible } from '@/styles/modalStyles';
import DrillPicture from '@/training/DrillPicture';
import { conceptThumb, keyFrameIndex } from './conceptDiagram';
import PlaybookLibrary from './PlaybookLibrary';
import { GameThemePresentation } from './GameThemesControl';
import { usePlaybooks } from './usePlaybooks';
import { availableConcepts, resolveGameThemes } from './resolveGameThemes';
import type { GameTheme } from './gameThemeTypes';
import type { LibraryTeam } from './library';
import type { Concept } from './types';

/**
 * Teemakortit: a game's themes on one screen, for half-time (owner 2026-12-23, review item 6). One
 * card per theme: its key frame (the last step's still picture, keyFrameIndex), the title and the
 * Painopisteet (v1: the steps' titles). A card's tap plays that theme in the players' view (and the
 * ones after it with "Seuraava teema"); "Näytä pelaajille" plays them all from the first; "Muuta"
 * opens the picker. A reminder only: no notes, ratings or report lines (owner decision).
 *
 * Opened from the match menu's "Ottelun teemat" (GameThemesLauncher) and the Home next-match card's
 * themes row (NextMatchThemes). Themes the account can no longer read are left out. Closing the
 * presentation comes back here; back / Escape / the X close the cards.
 */
export interface GameThemeCardsProps {
  themes: GameTheme[];
  onClose: () => void;
  /** Save a new pick ("Muuta"); without it there is no "Muuta". An empty pick closes the cards. */
  onChange?: (themes: GameTheme[]) => void;
  /** The game's sport and age group, for the picker's age-group pre-filter. */
  team?: LibraryTeam | null;
  /** A line over the title, e.g. the match ("vs Rantakylän FC"). */
  eyebrow?: string;
}

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

const KeyFrame = memo(function KeyFrame({ concept }: { concept: Concept }) {
  const still = useMemo(() => conceptThumb(concept, keyFrameIndex(concept)), [concept]);
  return <DrillPicture shape="frame" className="w-full" diagram={still.diagram} teaching={still.teaching} />;
});

export default function GameThemeCards({ themes, onClose, onChange, team, eyebrow }: GameThemeCardsProps) {
  const { t } = useTranslation();
  const { playbooks } = usePlaybooks();
  const concepts = useMemo(() => availableConcepts(resolveGameThemes(themes, playbooks)), [themes, playbooks]);
  /** The presentation, from this theme (index into `concepts`). */
  const [showing, setShowing] = useState<number | null>(null);
  const [picking, setPicking] = useState(false);
  const covered = showing !== null || picking;

  const closeShow = useCallback(() => setShowing(null), []);
  const closePicker = useCallback(() => setPicking(false), []);
  const done = useCallback(
    (next: GameTheme[]) => {
      setPicking(false);
      onChange?.(next);
      if (next.length === 0) onClose();
    },
    [onChange, onClose],
  );

  const showClose = useModalCloseVisible();
  useEscapeToClose(!covered, onClose);
  useModalHardwareBack(true, onClose);

  return (
    <>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="theme-cards-title"
        aria-hidden={covered ? true : undefined}
        data-testid="theme-cards"
        className="s1-canvas fixed inset-0 z-[60] flex flex-col font-ui text-ink antialiased"
        style={{ paddingTop: 'max(14px, env(safe-area-inset-top))', paddingBottom: 'max(12px, env(safe-area-inset-bottom))' }}
      >
        <div className="mx-auto flex w-full max-w-[760px] flex-shrink-0 items-center gap-3 px-4 pb-3 sm:px-7">
          <div className="min-w-0 flex-1">
            {eyebrow && (
              <p className="truncate text-[12px] font-semibold uppercase tracking-[0.14em] text-ink-3" data-testid="theme-cards-eyebrow">
                {eyebrow}
              </p>
            )}
            <h2 id="theme-cards-title" className="font-display text-[clamp(30px,6vw,40px)] font-extrabold leading-none">
              {t('playbook.themes.menuItem', 'Match themes')}
            </h2>
          </div>
          {showClose && (
            <button
              type="button"
              onClick={onClose}
              aria-label={t('common.close', 'Close')}
              data-testid="theme-cards-close"
              className={`flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-full border border-white/10 bg-surface-2 text-ink ${FOCUS}`}
            >
              <HiXMark className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>

        <ol className="mx-auto flex min-h-0 w-full max-w-[760px] flex-1 flex-col gap-3 overflow-y-auto overscroll-contain px-4 pb-4 sm:px-7">
          {concepts.map((c, i) => (
            // A concept card is an exercise card (owner r29 O13): the 5 px drill-card corner, a sharp picture.
            <li key={`${i}:${c.id}`} className="drill-card s1-raised min-w-0 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowing(i)}
                aria-label={t('playbook.themes.cardShow', 'Show the players: {{title}}', { title: c.title })}
                data-testid="theme-card"
                className="flex w-full items-start gap-3.5 p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-action"
              >
                <span className="relative block w-[34%] max-w-[200px] flex-shrink-0" data-testid="theme-card-frame">
                  <KeyFrame concept={c} />
                </span>
                <span className="flex min-w-0 flex-1 flex-col pt-0.5">
                  <span className="text-[12px] font-bold uppercase tracking-[0.16em] text-ink-3">
                    {t('playbook.themes.themeN', 'Theme {{n}}', { n: i + 1 })}
                  </span>
                  <span className="mt-0.5 break-words font-display text-[clamp(21px,3.6vw,28px)] font-extrabold leading-[1.1]" data-testid="theme-card-title">
                    {c.title}
                  </span>
                  <span className="mt-2 flex flex-col gap-1.5" data-testid="theme-card-points">
                    {c.steps.map((s, k) => (
                      <span key={k} className="flex items-start gap-2">
                        <span
                          className="mt-px flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-full bg-action text-[12px] font-extrabold tabular-nums text-on-action"
                          aria-hidden="true"
                        >
                          {k + 1}
                        </span>
                        <span className="min-w-0 text-[15px] leading-snug text-ink-2">{s.title}</span>
                      </span>
                    ))}
                  </span>
                </span>
              </button>
            </li>
          ))}
        </ol>

        <div className="mx-auto flex w-full max-w-[760px] flex-shrink-0 gap-2.5 px-4 pt-2 sm:px-7">
          {onChange && (
            <button
              type="button"
              onClick={() => setPicking(true)}
              data-testid="theme-cards-change"
              className={`s1-ghost flex h-14 flex-shrink-0 items-center justify-center rounded-full px-6 text-[16px] font-semibold text-ink ${FOCUS}`}
            >
              {t('playbook.themes.change', 'Change')}
            </button>
          )}
          {concepts.length > 0 && (
            <button
              type="button"
              onClick={() => setShowing(0)}
              data-testid="theme-cards-show"
              className="s1-primary flex h-14 min-w-0 flex-1 items-center justify-center gap-2 rounded-full px-5 text-[17px] font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
            >
              <HiPlay className="h-5 w-5 flex-shrink-0" aria-hidden="true" />
              <span className="truncate">{t('playbook.themes.showToPlayers', 'Show the players')}</span>
            </button>
          )}
        </div>
      </div>

      {showing !== null && concepts.length > 0 && (
        <GameThemePresentation concepts={concepts} startIndex={showing} initialFocus onClose={closeShow} />
      )}
      {picking && <PlaybookLibrary isOpen onClose={closePicker} selection={{ initial: themes, onDone: done }} team={team} />}
    </>
  );
}
