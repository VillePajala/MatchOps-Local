'use client';

import { useTranslation } from 'react-i18next';
import { TermsOfServiceContent } from '@/components/legal/TermsOfServiceContent';
import InAppPageBar from '@/components/InAppPageBar';
import { leaveInAppPage } from '@/utils/inAppPages';

export function TermsOfServiceClient() {
  const { t } = useTranslation();

  return (
    <div className="fixed inset-0 overflow-y-auto bg-slate-900 text-slate-100 pb-[max(3rem,env(safe-area-inset-bottom))] px-4">
      <div className="max-w-3xl mx-auto">
        <InAppPageBar title={t('termsOfService.title')} />
        <TermsOfServiceContent />
        <div className="mt-8">
          <button
            type="button"
            onClick={leaveInAppPage}
            className="inline-flex min-h-11 items-center text-action hover:underline"
          >
            ← {t('common.backButton')}
          </button>
        </div>
      </div>
    </div>
  );
}
