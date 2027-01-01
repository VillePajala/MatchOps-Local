'use client';

import React from 'react';
import { useTranslation } from 'react-i18next';

interface ScoreButtonProps {
  homeScore: number;
  awayScore: number;
  /** Opens the match's goals. Absent: the score is plain text. */
  onClick?: () => void;
  /** The row's own look, button or not. */
  className: string;
  /** Only the button's: its height. */
  buttonClassName: string;
  testId: string;
  children: React.ReactNode;
}

/**
 * The score of the match, on the clock and over the pitch. A tap opens the match's goals, where a
 * wrong scorer is corrected during play; the light surface says it can be tapped.
 */
export default function ScoreButton({ homeScore, awayScore, onClick, className, buttonClassName, testId, children }: ScoreButtonProps) {
  const { t } = useTranslation();
  if (!onClick) return <span className={className}>{children}</span>;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-label={`${t('afterRecord.goalsTitle', 'Goals')}, ${homeScore}–${awayScore}`}
      aria-haspopup="dialog"
      data-testid={testId}
      className={`${className} ${buttonClassName} bg-white/[0.07] px-3 shadow-[inset_0_1px_0_rgb(255_255_255/0.1)] hover:bg-white/[0.11] focus:outline-none focus-visible:ring-2 focus-visible:ring-action`}
    >
      {children}
    </button>
  );
}
