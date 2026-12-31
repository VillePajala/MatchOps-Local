'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { CollapsibleModalHeader } from '@/styles/modalStyles';
import { leaveInAppPage, noteInAppPageOpen } from '@/utils/inAppPages';
import LegalSheet, { type LegalDoc } from '@/components/legal/LegalSheet';

/**
 * The page top of the app's own text pages (r28 O1): "<" back into the app
 * (inAppPages.ts) and the page's title. Sticky inside the page's scroll, under
 * the phone's status bar, and solid: the text does not show through it.
 */
export default function InAppPageBar({ title }: { title: string }) {
  const { t } = useTranslation();
  return (
    <div className="sticky top-0 z-10 -mx-4 mb-1 bg-slate-900 pt-[env(safe-area-inset-top)]" data-testid="in-app-page-bar">
      <CollapsibleModalHeader title={title} headingLevel={1} onClose={leaveInAppPage} closeLabel={t('common.backButton', 'Back')} closeTestId="legal-back" back />
    </div>
  );
}

const LEGAL_DOC: Partial<Record<InAppPageHref, LegalDoc>> = { '/privacy-policy': 'privacy', '/terms': 'terms' };

type InAppPageHref = '/privacy-policy' | '/terms' | '/voice-notes';

/**
 * A link to one of the app's own pages. The privacy policy and the terms (owner r33 T9) open in
 * LegalSheet over the app - no navigation, so Settings or the half-filled sign-up form are there
 * on return, offline too. The families' voice notes page opens in the same view (inAppPages.ts).
 */
export function InAppPageLink({
  href,
  className,
  children,
  testId,
  onFollow,
}: {
  href: InAppPageHref;
  className?: string;
  children: React.ReactNode;
  testId?: string;
  /** Runs as a page link is followed (not for the legal sheet, which leaves nothing). */
  onFollow?: () => void;
}) {
  const [open, setOpen] = useState(false);
  const doc = LEGAL_DOC[href];
  return (
    <>
      <a
        href={href}
        className={className}
        data-testid={testId}
        onClick={(e) => {
          // A link inside a <label> (the sign-up consent) must not tick the box.
          e.stopPropagation();
          if (doc) {
            e.preventDefault();
            setOpen(true);
            return;
          }
          noteInAppPageOpen();
          onFollow?.();
        }}
      >
        {children}
      </a>
      {doc && open && <LegalSheet doc={doc} onClose={() => setOpen(false)} />}
    </>
  );
}
