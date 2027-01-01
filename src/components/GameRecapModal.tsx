'use client';

import React, { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { HiOutlineShare, HiOutlineDocumentDuplicate, HiOutlineCheck } from 'react-icons/hi2';
import {
  modalContainerStyle,
  ModalBackgroundEffects,
  CollapsibleModalHeader,
  checkboxStyle,
  warningBoxStyle,
  textareaStyle,
  modalStickyBarStyle,
  primaryButtonStandardStyle,
  secondaryButtonStyle,
} from '@/styles/modalStyles';
import logger from '@/utils/logger';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useHardwareBackSubLevel } from '@/hooks/useModalHardwareBack';
import { useKeyboardInset } from '@/hooks/useKeyboardInset';
import { useToast } from '@/contexts/ToastProvider';

/** Less than this under the page is not a keyboard (a pinch zoom, a browser bar). */
const KEYBOARD_MIN_PX = 120;

/** One switch over what the text contains, for a caller that builds it in parts. */
export interface RecapSection {
  key: string;
  label: string;
  checked: boolean;
}

interface GameRecapModalProps {
  /** Default: the match report's own title. */
  title?: string;
  /** The line over the text that says what gets copied; default: the chat message's. */
  cue?: string;
  /** The card that says what the report is about (ReportHero). Never part of the text. */
  hero?: React.ReactNode;
  isOpen: boolean;
  onClose: () => void;
  /** The pre-built recap text (see buildGameRecap). */
  recap: string;
  /**
   * What the text is made of, when the caller can build it in parts. A season
   * of matches makes a game list longer than anyone reads, so the coach picks
   * what belongs in this particular copy.
   */
  sections?: RecapSection[];
  onToggleSection?: (key: string) => void;
  /**
   * The screen behind answers the phone's back for this view too. Otherwise the view
   * does it itself: a phone shows no X, and back would close the screen behind with it.
   */
  hostAnswersBack?: boolean;
}

/**
 * The one share view of every report (match, match sheet, a plan's or a
 * competition's games, a player): a card that says what it is about, then the
 * ready text, which the coach can edit, then Copy (the main action - it works
 * everywhere) and Share (the phone's own share sheet, where there is one).
 * Full-screen, matching the app's other modals.
 */
const GameRecapModal: React.FC<GameRecapModalProps> = ({ isOpen, onClose, recap, title, cue, hero, sections, onToggleSection, hostAnswersBack = false }) => {
  const { t } = useTranslation();
  const heading = title ?? t('recap.title', 'Share match report');
  const { showToast } = useToast();
  const cueId = useId();
  const keyboardInset = useKeyboardInset();
  const [writing, setWriting] = useState(false);
  // While the keyboard is up the text gets the room: the card, the switches and the buttons step aside.
  const keyboardUp = writing && keyboardInset >= KEYBOARD_MIN_PX;
  const [text, setText] = useState(recap);
  const [copied, setCopied] = useState(false);
  /** The generated text the box currently reflects; anything else is the coach's own edit. */
  const appliedRef = React.useRef(recap);
  const [stale, setStale] = useState(false);

  /**
   * Follow the generated text, unless the coach has written over it.
   *
   * Ticking a section rebuilds the text, and simply replacing the box would
   * throw away whatever they had just written into it without a word. So an
   * edited box keeps its edit and says the content has changed, with a button
   * to take the new version when they are ready.
   */
  React.useEffect(() => {
    setCopied(false);
    setText((current) => {
      if (current === appliedRef.current) {
        appliedRef.current = recap;
        setStale(false);
        return recap;
      }
      setStale(recap !== appliedRef.current);
      return current;
    });
  }, [recap]);

  /**
   * Opening is always a fresh start.
   *
   * The instance outlives one use: the coach can edit a summary, close it,
   * switch to another player, and open it again. Keeping the edit across that
   * showed one player's words under another player's name, which is worse than
   * the lost edit this preservation was added to prevent. So an edit survives
   * only while the modal stays open.
   */
  const wasOpenRef = React.useRef(isOpen);
  React.useEffect(() => {
    if (isOpen && !wasOpenRef.current) {
      appliedRef.current = recap;
      setText(recap);
      setStale(false);
      setCopied(false);
    }
    wasOpenRef.current = isOpen;
  }, [isOpen, recap]);

  const applyGenerated = () => {
    appliedRef.current = recap;
    setText(recap);
    setStale(false);
  };

  useEscapeToClose(isOpen, onClose);
  useHardwareBackSubLevel(isOpen && !hostAnswersBack, onClose);

  if (!isOpen) return null;

  const canShare = typeof navigator !== 'undefined' && typeof navigator.share === 'function';

  const handleShare = async () => {
    try {
      await navigator.share({ text });
    } catch (e) {
      // AbortError = user dismissed the sheet; anything else is worth a log.
      if (!(e instanceof DOMException && e.name === 'AbortError')) {
        logger.warn('[GameRecapModal] share failed', e);
      }
    }
  };

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch (e) {
      logger.warn('[GameRecapModal] copy failed', e);
      showToast(t('aiSettings.copyFailed', 'Could not copy. Select the text and copy it manually.'), 'error');
    }
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex"
      role="dialog"
      aria-modal="true"
      aria-label={heading}
    >
      <div className={`${modalContainerStyle} bg-noise-texture relative overflow-hidden h-full w-full flex flex-col`}>
        <ModalBackgroundEffects />
        <div className="relative z-10 flex flex-col h-full min-h-0" style={keyboardUp ? { paddingBottom: keyboardInset } : undefined}>
          <div className="shrink-0 border-b border-hairline">
            <CollapsibleModalHeader
              title={heading}
              onClose={onClose}
              closeLabel={t('common.close', 'Close')}
            />
          </div>
          <div className="flex min-h-0 flex-1 flex-col overflow-y-auto font-ui">
            {/* As tall as the page when everything fits, so the text takes the room that is left. */}
            <div className="flex flex-1 shrink-0 basis-auto flex-col gap-3 px-4 pt-3 pb-3">
              {!keyboardUp && hero}
              {!keyboardUp && sections && sections.length > 0 && (
                <div className="grid shrink-0 grid-cols-[repeat(auto-fit,minmax(9.5rem,1fr))] gap-x-3" data-testid="recap-sections">
                  {sections.map(section => (
                    <label key={section.key} className="flex min-h-11 items-center gap-2.5 text-[0.9375rem] leading-tight text-ink cursor-pointer">
                      <input
                        type="checkbox"
                        checked={section.checked}
                        onChange={() => onToggleSection?.(section.key)}
                        data-testid={`recap-section-${section.key}`}
                        className={`${checkboxStyle} shrink-0`}
                      />
                      {section.label}
                    </label>
                  ))}
                </div>
              )}
              {stale && (
                <div className={`${warningBoxStyle} flex flex-wrap items-center gap-3 p-3! text-ink-2 text-[0.8125rem]`} data-testid="recap-stale">
                  <span className="flex-1 basis-[9.5rem]">
                    {t('recap.staleEdits', 'Update the text? Your own changes will be lost.')}
                  </span>
                  <button
                    type="button"
                    onClick={applyGenerated}
                    data-testid="recap-apply-generated"
                    className={`${secondaryButtonStyle} shrink-0`}
                  >
                    {t('recap.staleApply', 'Update the text')}
                  </button>
                </div>
              )}
              <div className="flex flex-1 shrink-0 basis-auto flex-col">
                <p id={cueId} className="mb-2 px-1 text-[0.875rem] leading-snug text-ink-2">
                  {cue ?? t('recap.cue', 'Only this text goes into the message. You can edit it.')}
                </p>
                <textarea
                  value={text}
                  onChange={e => setText(e.target.value)}
                  onFocus={() => setWriting(true)}
                  onBlur={() => setWriting(false)}
                  aria-label={heading}
                  aria-describedby={cueId}
                  className={`${textareaStyle} flex-1 min-h-[13.5rem]! text-[0.9375rem]! font-normal! leading-relaxed whitespace-pre-wrap`}
                />
              </div>
            </div>
          </div>
          {!keyboardUp && (
            <div className={`${modalStickyBarStyle} flex gap-2.5`}>
              {canShare && (
                <button
                  type="button"
                  onClick={handleShare}
                  className={`${secondaryButtonStyle} min-h-12 flex-1 basis-0 px-[12px]!`}
                >
                  <HiOutlineShare className="h-5 w-5" aria-hidden="true" />
                  {t('recap.share', 'Share')}
                </button>
              )}
              <button
                type="button"
                onClick={handleCopy}
                data-testid="recap-copy"
                className={`${primaryButtonStandardStyle} flex-[1.6] basis-0 px-[12px]!`}
              >
                {copied
                  ? <HiOutlineCheck className="h-5 w-5 shrink-0" aria-hidden="true" />
                  : <HiOutlineDocumentDuplicate className="h-5 w-5 shrink-0" aria-hidden="true" />}
                <span aria-live="polite">{copied ? t('recap.copied', 'Copied') : t('recap.copy', 'Copy')}</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};

export default GameRecapModal;
