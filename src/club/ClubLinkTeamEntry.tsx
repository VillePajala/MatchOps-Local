'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { lazyModal } from '@/components/lazyModal';
import { useClubAccess } from '@/club/useClubAccess';
import { coachedClubTeamIds } from '@/club/clubAccess';

const ClubLinkTeamView = lazyModal(() => import('@/club/ClubLinkTeamView'), { warm: false });

/**
 * The Seura tab's way into "Link your own team to the club team"
 * (club-layer-plan.md 7.8). Offered only to an account that coaches at least
 * one club team, never started automatically. The row is drawn by the caller
 * (`children`), like ClubJoinEntry; this component owns the full-screen view.
 *
 * Render it only when the `club_layer` flag is on.
 */
const ClubLinkTeamEntry: React.FC<{ children: (open: () => void) => React.ReactNode }> = ({ children }) => {
  const { userId, access } = useClubAccess();
  const [open, setOpen] = useState(false);
  if (!userId || !access || coachedClubTeamIds(access, userId).length === 0) return null;
  return (
    <>
      {children(() => setOpen(true))}
      {/* Portalled to <body>: the tab panel clips fixed overlays. */}
      {open && typeof document !== 'undefined' && createPortal(<ClubLinkTeamView onClose={() => setOpen(false)} />, document.body)}
    </>
  );
};

export default ClubLinkTeamEntry;
