'use client';

import type { ReactNode } from 'react';
import { createPortal } from 'react-dom';

/**
 * Renders the training planner's full-screen surfaces (Practice Card, session
 * editor, drill library) at the top of the page. Home's tab content scrolls in
 * a `relative z-10` container with a CSS mask, which makes it its own stacking
 * context: a `fixed z-[60]` layer inside it still drew UNDER Home's top bar and
 * tab bar (the card's title and its timer bar were hidden). A portal to
 * document.body lifts the layer out of that context.
 */
export default function BodyLayer({ children }: { children: ReactNode }) {
  if (typeof document === 'undefined') return null;
  return createPortal(children, document.body);
}
