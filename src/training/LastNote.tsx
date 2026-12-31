'use client';

import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { useTrainingSessions } from './useTrainingSessions';
import { lastNextNote } from './practiceRun';
import type { TrainingSession } from './types';

/**
 * "Viimeksi: ..." (r5): the "Mitä seuraavaksi?" note written at the end of
 * the latest held practice before this one, for the session editor's header.
 * Renders nothing when there is no such note. Self-contained (reads the
 * sessions itself), so the editor adds it with one line:
 *   <LastNote session={session} />
 */
export default function LastNote({ session, className = '' }: { session: Pick<TrainingSession, 'id' | 'date' | 'startTime'>; className?: string }) {
  const { t } = useTranslation();
  const { sessions } = useTrainingSessions();
  const last = useMemo(() => lastNextNote(sessions, session), [sessions, session]);
  if (!last) return null;
  return (
    <p className={`line-clamp-3 rounded-[12px] border-l-4 border-win bg-win/[0.08] px-3 py-2 text-[14px] leading-snug text-ink ${className}`} data-testid="last-note">
      <span className="font-bold text-win">{t('training.lastNote', 'Last time:')}</span> {last.note}
    </p>
  );
}
