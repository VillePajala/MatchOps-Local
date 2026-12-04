'use client';

import React, { useState } from 'react';
import { createPortal } from 'react-dom';
import { lazyModal } from '@/components/lazyModal';

const ClubJoinView = lazyModal(() => import('@/club/ClubJoinView'), { warm: false });

/**
 * The Seura tab's way into "Join a club team" (club-layer-plan.md 3.3). The
 * row itself is drawn by the caller (`children`), so it matches the tab's own
 * rows; this component owns the full-screen view.
 *
 * Render it only when the `club_layer` flag is on.
 */
const ClubJoinEntry: React.FC<{ children: (open: () => void) => React.ReactNode }> = ({ children }) => {
  const [open, setOpen] = useState(false);
  return (
    <>
      {children(() => setOpen(true))}
      {/* Portalled to <body>, like ClubAdminEntry: the tab panel clips fixed overlays. */}
      {open && typeof document !== 'undefined' && createPortal(<ClubJoinView onClose={() => setOpen(false)} />, document.body)}
    </>
  );
};

export default ClubJoinEntry;
