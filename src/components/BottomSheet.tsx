'use client';

import React, { useEffect, useId, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { HiXMark } from 'react-icons/hi2';
import { HyphenatedText } from '@/components/HyphenatedText';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useFocusTrap } from '@/hooks/useFocusTrap';
import { useHardwareBackSubLevel, useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { Z_LAYER, dialogTitleStyle, hasLongWord, wizardCloseButtonStyle, type ZLayer } from '@/styles/modalStyles';

export type SheetCloseButton = 'always' | 'asToday';

/**
 * The owner chose 'asToday' (31.12.2026): a sheet with its own Cancel or Skip needs no X.
 * - 'always': every sheet has an X;
 * - 'asToday': a sheet that had no X before the shared sheet (`noCloseToday`) still has none.
 */
export const SHEET_CLOSE_BUTTON: SheetCloseButton = 'asToday';

/** Whether a sheet shows its X under a given choice. */
export const sheetShowsClose = (choice: SheetCloseButton, noCloseToday: boolean): boolean => choice === 'always' || !noCloseToday;

export interface BottomSheetProps {
  title: string;
  /** Small line over the title (what the sheet is about). */
  eyebrow?: React.ReactNode;
  /** Line under the title; stays with it when the body scrolls. */
  subtitle?: React.ReactNode;
  /** Another look for the title (default: the dialog title). */
  titleClassName?: string;
  /** The body: it scrolls when the sheet is full. */
  children: React.ReactNode;
  /** Gap and side padding of the body. */
  bodyClassName?: string;
  /** Pinned under the body, on its own hairline. */
  footer?: React.ReactNode;
  /** Closes the sheet: the X, and whatever the props below allow. */
  onClose: () => void;
  /** The rung it sits on. The sheet does not portal itself: its caller decides where it is rendered. */
  layer: ZLayer;
  /**
   * What answers the phone's back. Required, so no sheet forgets it (treenitBackRegistry reads it):
   * - 'modal': the sheet, as a surface of its own (useModalHardwareBack);
   * - 'subLevel': the sheet, as a step inside its host (useHardwareBackSubLevel);
   * - 'host': the component that opens the sheet has registered it.
   */
  phoneBack: 'modal' | 'subLevel' | 'host';
  /** Escape closes it (default). False while a question over it owns the key, or while it is busy. */
  closeOnEscape?: boolean;
  /** A tap outside closes it (default). */
  closeOnTapOutside?: boolean;
  /** The sheet had no X before it became a BottomSheet (see SHEET_CLOSE_BUTTON). */
  noCloseToday?: boolean;
  /** Tests only: the X under the other choice. */
  closeButtonRule?: SheetCloseButton;
  /** Work in progress: the X is disabled and the dialog says it is busy. */
  busy?: boolean;
  /** Where focus goes when it opens (default: it stays where it was). */
  initialFocus?: 'close' | 'sheet';
  /** Focus goes back to what had it when the sheet closes. */
  returnFocus?: boolean;
  /** Tab stays inside, and the app behind goes inert (useFocusTrap). */
  trapFocus?: boolean;
  /** Wider on a tablet (560 px, for sheets with pictures; default 480). */
  wide?: boolean;
  /** Test anchor on the backdrop. */
  testId?: string;
  closeTestId?: string;
  bodyTestId?: string;
}

/**
 * The one bottom sheet (visual step 11): plain dark behind it, 24 px top corners, the title on the
 * left and the X on the right, a body that scrolls between them and an optional footer that stays.
 * On a wide screen it is a centred dialog. How it closes is each sheet's own (the props above).
 */
export default function BottomSheet({
  title,
  eyebrow,
  subtitle,
  titleClassName = dialogTitleStyle,
  children,
  bodyClassName = 'gap-3 px-4',
  footer,
  onClose,
  layer,
  phoneBack,
  closeOnEscape = true,
  closeOnTapOutside = true,
  noCloseToday = false,
  closeButtonRule = SHEET_CLOSE_BUTTON,
  busy = false,
  initialFocus,
  returnFocus = false,
  trapFocus = false,
  wide = false,
  testId,
  closeTestId,
  bodyTestId,
}: BottomSheetProps) {
  const { t } = useTranslation();
  const titleId = useId();
  const sheetRef = useRef<HTMLDivElement>(null);
  const closeRef = useRef<HTMLButtonElement>(null);
  const longWord = hasLongWord(title);
  const showsClose = sheetShowsClose(closeButtonRule, noCloseToday);

  useEscapeToClose(closeOnEscape, onClose);
  useModalHardwareBack(phoneBack === 'modal', () => {
    onClose();
    return false;
  });
  useHardwareBackSubLevel(phoneBack === 'subLevel', onClose);
  useFocusTrap(sheetRef, trapFocus);

  // Once, when it opens and closes: a re-render must never pull focus out of a field.
  const focusOnOpen = useRef({ initialFocus, returnFocus });
  useEffect(() => {
    const { initialFocus: to, returnFocus: back } = focusOnOpen.current;
    const opener = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    // No X to focus (SHEET_CLOSE_BUTTON): the sheet itself, so a screen reader still starts here.
    if (to) (to === 'close' && closeRef.current ? closeRef.current : sheetRef.current)?.focus();
    return back ? () => opener?.focus() : undefined;
  }, []);

  const safeBottom = { paddingBottom: 'max(16px, env(safe-area-inset-bottom))' };
  return (
    <div
      className={`fixed inset-0 ${Z_LAYER[layer]} flex items-end justify-center bg-black/60 font-ui text-ink sm:items-center`}
      onClick={closeOnTapOutside ? (e) => e.target === e.currentTarget && onClose() : undefined}
      data-testid={testId}
    >
      <div
        ref={sheetRef}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        aria-busy={busy || undefined}
        tabIndex={initialFocus && !(initialFocus === 'close' && showsClose) ? -1 : undefined}
        className={`s1-sheet flex max-h-[92dvh] w-full ${wide ? 'max-w-[560px]' : 'max-w-[480px]'} flex-col rounded-t-[24px] focus:outline-none sm:rounded-[24px]`}
      >
        <div className={`flex flex-shrink-0 gap-3 px-4 pt-4 pb-2.5 ${eyebrow || subtitle ? 'items-start' : 'items-center'}`}>
          <div className="min-w-0 flex-1">
            {eyebrow}
            {/* Large text: a word too long for the row breaks with a hyphen at a syllable, as in ModalHeader;
                a shorter one goes whole to the next line. */}
            <h2 id={titleId} className={`${titleClassName} ${longWord ? 'hyphens-auto' : ''} break-words`}>
              {longWord ? <HyphenatedText text={title} /> : title}
            </h2>
            {subtitle}
          </div>
          {showsClose && (
            <button
              ref={closeRef}
              type="button"
              onClick={onClose}
              disabled={busy}
              aria-label={t('common.close', 'Close')}
              className={wizardCloseButtonStyle}
              data-testid={closeTestId}
            >
              <HiXMark className="h-5 w-5" aria-hidden="true" />
            </button>
          )}
        </div>
        {/* pt-0.5: the focus ring of the first row is not cut. Children keep their height; the body scrolls. */}
        <div
          className={`flex min-h-0 flex-1 flex-col overflow-y-auto pt-0.5 *:shrink-0 ${footer ? 'pb-4' : ''} ${bodyClassName}`}
          style={footer ? undefined : safeBottom}
          data-testid={bodyTestId}
        >
          {children}
        </div>
        {footer && (
          <div className="flex-shrink-0 border-t border-hairline px-4 pt-3" style={safeBottom}>
            {footer}
          </div>
        )}
      </div>
    </div>
  );
}
