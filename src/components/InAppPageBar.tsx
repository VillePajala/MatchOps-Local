'use client';

import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowLeft } from 'react-icons/hi2';
import { leaveInAppPage, noteInAppPageOpen } from '@/utils/inAppPages';
import LegalSheet, { type LegalDoc } from '@/components/legal/LegalSheet';

/**
 * The slim bar on top of the app's own text pages (r28 O1): "← Takaisin" back
 * into the app (inAppPages.ts). Sticky inside the page's scroll, under the
 * phone's status bar.
 */
export default function InAppPageBar() {
  const { t } = useTranslation();
  return (
    <div
      className="sticky top-0 z-10 -mx-4 mb-6 bg-slate-900/95 px-2 pt-[env(safe-area-inset-top)] backdrop-blur supports-[backdrop-filter]:bg-slate-900/80"
      data-testid="in-app-page-bar"
    >
      <button
        type="button"
        onClick={leaveInAppPage}
        className="inline-flex min-h-12 items-center gap-2 rounded-full px-3 font-ui text-[15px] font-semibold text-action hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
        data-testid="legal-back"
      >
        <HiArrowLeft className="h-5 w-5" aria-hidden="true" />
        {t('common.backButton', 'Back')}
      </button>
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
