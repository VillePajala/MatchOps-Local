'use client';

import { useEffect } from 'react';
import MessagePage, { MessageSpinner } from '@/components/MessagePage';
import { navigateToAppRoot } from '@/utils/reloadApp';

/**
 * An address that does not exist (an old or mistyped link: nothing in the app
 * leads here) opens Home. An app has no "404 page not found" (owner, 31.12.2026).
 * The server still answers with status 404, so search engines skip the address.
 */
export default function NotFound() {
  useEffect(() => navigateToAppRoot(), []);
  return <MessagePage title={<span lang="fi">Ladataan...</span>} actions={<MessageSpinner />} />;
}
