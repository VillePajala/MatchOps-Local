'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { lazyModal } from '@/components/lazyModal';
import { isClubPaused } from '@/club/clubAccess';
import { useAdminClubs } from '@/club/useClubAccess';
import type { Club } from '@/types/club';

const ClubAdminView = lazyModal(() => import('@/club/ClubAdminView'), { warm: false });

export interface ClubAdminEntryItem {
  club: Club;
  /** Suspended club: the view opens read-only with the "club paused" notice. */
  paused: boolean;
  open: () => void;
}

/**
 * The Seura tab's way into "Seuran hallinta": one entry per club the account
 * is a club user of (active, pilot or suspended), nothing for anyone else.
 * The rows themselves are drawn by the caller (`children`), so they match the
 * tab's own list rows; this component owns the data and the full-screen view.
 *
 * Render it only when the `club_layer` flag is on: it reads the club layer
 * through React Query.
 */
const ClubAdminEntry: React.FC<{ children: (items: ClubAdminEntryItem[]) => React.ReactNode }> = ({ children }) => {
  const clubs = useAdminClubs();
  const [openClubId, setOpenClubId] = useState<string | null>(null);

  return (
    <>
      {clubs.length > 0 &&
        children(clubs.map((club) => ({ club, paused: isClubPaused(club), open: () => setOpenClubId(club.id) })))}
      {/* Portalled to <body>: the tab panel it is rendered from is a
          transformed, scrolling container, which would clip a fixed overlay. */}
      {openClubId &&
        typeof document !== 'undefined' &&
        createPortal(<ClubAdminView clubId={openClubId} onClose={() => setOpenClubId(null)} />, document.body)}
    </>
  );
};

export default ClubAdminEntry;
