'use client';

import MessagePage, { MessageSpinner } from './MessagePage';

interface TransitionOverlayProps {
  message: string;
}

/**
 * Full-screen page shown during the brief delay before window.location.reload().
 * Replaces the old pattern of showing a toast + setTimeout + reload.
 * Blocks all interaction while the page transitions.
 */
export default function TransitionOverlay({ message }: TransitionOverlayProps) {
  return (
    <MessagePage
      overlay
      className="z-[200] pointer-events-auto"
      title={message}
      actions={<MessageSpinner label={message} />}
    />
  );
}
