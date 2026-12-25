'use client';

import React, { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineClipboardDocumentList } from 'react-icons/hi2';
import { lazyModal } from '@/components/lazyModal';
import BodyLayer from '@/training/BodyLayer';
import { useCopyConceptToDrill, type CopyConceptToDrill as CopyState } from './useCopyConceptToDrill';
import type { Concept } from './types';

// The drill editor is Treenit's: loaded only when a copy opens in it.
const DrillEditor = lazyModal(() => import('@/training/DrillEditor'), { warm: false });

const FOCUS_RING = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';

interface Props {
  concept: Concept;
  /** The editor opened (true) or closed: the presentation stands down its keys and Escape meanwhile. */
  onEditingChange: (editing: boolean) => void;
}

/**
 * "Kopioi omaksi harjoitteeksi" under the coach view's Painopisteet (Issue #1270, PR 1; the mock's
 * row look, as "Lisää seuraavaan otteluun" above it): the concept becomes a new own Treenit drill
 * (useCopyConceptToDrill), which then opens in the drill editor over the presentation.
 */
export default function CopyConceptToDrill({ concept, onEditingChange }: Props) {
  const { t } = useTranslation();
  const { busy, editing, copy, save, close } = useCopyConceptToDrill(concept);
  const open = !!editing;
  useEffect(() => {
    onEditingChange(open);
  }, [open, onEditingChange]);
  // Closing the presentation while the editor is open cannot happen (the editor covers it), but an
  // unmount must not leave the presentation thinking it is still covered.
  useEffect(() => () => onEditingChange(false), [onEditingChange]);

  return (
    <>
      <button
        type="button"
        onClick={() => void copy()}
        disabled={busy}
        aria-busy={busy || undefined}
        data-testid="playbook-copy-to-drill"
        className={`s1-ghost mt-2 flex min-h-12 w-full items-center gap-3 rounded-2xl px-4 py-2 text-left text-ink disabled:opacity-60 ${FOCUS_RING}`}
      >
        <HiOutlineClipboardDocumentList className="h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
        <span className="min-w-0 flex-1">
          <span className="block text-[15px] font-semibold">{t('playbook.copyToDrill', 'Copy as your own drill')}</span>
          <span className="block text-[13px] text-ink-3">{t('playbook.copyToDrillHint', 'To your Treenit drills. The picture and the steps come along.')}</span>
        </span>
      </button>
      <CopiedDrillEditor copy={{ busy, editing, copy, save, close }} />
    </>
  );
}

/**
 * The drill editor on a just-made copy (useCopyConceptToDrill's `editing`). On the body (as Treenit's
 * library does): the presentation behind is then inert for Tab and screen readers.
 */
export function CopiedDrillEditor({ copy }: { copy: CopyState }) {
  if (!copy.editing) return null;
  return (
    <BodyLayer>
      <DrillEditor drill={copy.editing} isNew={false} onSave={copy.save} onClose={copy.close} />
    </BodyLayer>
  );
}
