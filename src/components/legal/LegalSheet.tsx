'use client';

import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiArrowLeft } from 'react-icons/hi2';
import ModalPortal from '@/components/ModalPortal';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { PrivacyPolicyContent } from './PrivacyPolicyContent';
import { TermsOfServiceContent } from './TermsOfServiceContent';

export type LegalDoc = 'privacy' | 'terms';

/**
 * Tietosuojakäytäntö / Käyttöehdot inside the app (owner r33 T9): a full-screen
 * sheet over whatever is open (Settings, the sign-up form, a consent dialog).
 * Nothing navigates, so the app never reloads and the text shows offline (it
 * comes from the app's own translations). "← Takaisin", the phone's back and
 * Escape close it, back to the same spot. The terms' link to the privacy
 * policy switches the sheet. The /privacy-policy and /terms pages stay for
 * links from outside the app.
 */
export default function LegalSheet({ doc: initialDoc, onClose }: { doc: LegalDoc; onClose: () => void }) {
  const { t } = useTranslation();
  const [doc, setDoc] = useState<LegalDoc>(initialDoc);
  const scrollRef = useRef<HTMLDivElement>(null);
  const backRef = useRef<HTMLButtonElement>(null);
  useModalHardwareBack(true, onClose);
  // Escape closes this sheet only: caught before it reaches the dialog under it (Settings closes on Escape too).
  const closeRef = useRef(onClose);
  useEffect(() => {
    closeRef.current = onClose;
  }, [onClose]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      closeRef.current();
    };
    window.addEventListener('keydown', onKey, true);
    backRef.current?.focus();
    return () => window.removeEventListener('keydown', onKey, true);
  }, []);
  const title = doc === 'privacy' ? t('settingsModal.privacyPolicy', 'Privacy Policy') : t('settingsModal.termsOfService', 'Terms of Service');

  return (
    <ModalPortal>
      <div
        role="dialog"
        aria-modal="true"
        aria-label={title}
        className="fixed inset-0 z-[90] flex flex-col bg-slate-900 text-slate-100"
        data-testid="legal-sheet"
        data-doc={doc}
        // The sheet is portalled, but React events still bubble to where the link sits (a <label>, a
        // dialog's backdrop): they stop here.
        onClick={(e) => e.stopPropagation()}
        onKeyDown={(e) => e.stopPropagation()}
      >
        <div className="flex-shrink-0 bg-slate-900/95 px-2 pt-[env(safe-area-inset-top)]">
          <button
            ref={backRef}
            type="button"
            onClick={onClose}
            className="inline-flex min-h-12 items-center gap-2 rounded-full px-3 font-ui text-[15px] font-semibold text-action hover:brightness-110 focus:outline-none focus-visible:ring-2 focus-visible:ring-action"
            data-testid="legal-sheet-back"
          >
            <HiArrowLeft className="h-5 w-5" aria-hidden="true" />
            {t('common.backButton', 'Back')}
          </button>
        </div>
        <div ref={scrollRef} className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-4 pt-4 pb-[max(3rem,env(safe-area-inset-bottom))]">
          <div className="mx-auto max-w-3xl">
            {doc === 'privacy' ? (
              <PrivacyPolicyContent />
            ) : (
              <TermsOfServiceContent
                onOpenPrivacy={() => {
                  setDoc('privacy');
                  if (scrollRef.current) scrollRef.current.scrollTop = 0;
                }}
              />
            )}
          </div>
        </div>
      </div>
    </ModalPortal>
  );
}
