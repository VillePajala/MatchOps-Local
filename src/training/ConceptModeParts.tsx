'use client';

import React, { useId, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { HiOutlineInformationCircle, HiOutlinePencilSquare } from 'react-icons/hi2';
import { useEscapeToClose } from '@/hooks/useEscapeToClose';
import { useModalHardwareBack } from '@/hooks/useModalHardwareBack';
import { fieldErrorStyle, inputBaseStyle, inputErrorStyle, labelStyle, textareaStyle } from '@/styles/modalStyles';
import type { BoardTeaching } from './DrillDiagramBoard';
import type { DiagramStepNote, DrillDiagram } from './types';

/**
 * The drill editor's concept mode (the Pelikirja's own concepts, Issue #1270 PR 3): the parts it adds
 * to the editor - the step strip under the top bar, the step sheet, the "…" sheet and the check before
 * saving. The editor stays the drill editor: these show only when it is given `concept`.
 */

/** A problem the caller found at Valmis: the editor shows it and stays open. */
export interface ConceptDoneProblem {
  message: string;
  /** The step it is on (0 = step 1): the editor shows that step (and opens its sheet for a title / text problem). */
  frame?: number;
  field?: 'title' | 'text';
  /** Only a warning: "Tallenna silti" saves anyway (onDone again with `force`). */
  warning?: boolean;
  /** The caller shows it itself (its own sheet, a toast): the editor only stays open. */
  handled?: boolean;
}

export interface ConceptMenuItem {
  id: string;
  label: string;
  /** The current value under the label (cut to one line). */
  sub?: string;
  onSelect: () => void;
}

/** The steps editor's switches (DrillDiagramEditor `concept`). */
export interface ConceptEditorMode {
  /**
   * Valmis: the drawing as it is now. Resolves to a problem to stay in the editor and show it, or null
   * when it was saved (the caller then closes the editor).
   */
  onDone: (doc: DrillDiagram, opts: { force: boolean }) => Promise<ConceptDoneProblem | null>;
  /** The way out without saving: the phone's back, Escape, "Hylkää muutokset" (the caller asks first when something changed). */
  onExit: () => void;
  /** Rows at the top of the "…" sheet (the concept's name and phase, the question). */
  menuItems: readonly ConceptMenuItem[];
  /**
   * What the board draws over the drawing on this frame: the step's highlight rings, the areas in the
   * Pelikirja's look, and the marks the editor does not draw yet (read-only).
   */
  teaching?: (doc: DrillDiagram, frame: number) => BoardTeaching | undefined;
  /** Does this step carry such marks (the step sheet says they are kept)? */
  hasKeptMarks?: (note: DiagramStepNote | undefined) => boolean;
  /** A layer of the caller's is open over the editor: the editor stands down its Escape. */
  covered?: boolean;
  /**
   * The editor's own layers (its sheets, menus, select-several) opened or all closed: the caller's
   * "unsaved changes" back guard waits for them, so the phone's back closes the topmost layer first.
   */
  onLayersChange?: (open: boolean) => void;
  /** Something changed since it was opened: "…" says "Hylkää muutokset", else "Sulje". */
  changed?: boolean;
  /** A step title's length at most (the players' view's big title). */
  stepTitleMax: number;
  /** A step text's length at most. */
  textMax: number;
}

/** The step strip's height under the top bar (px; fixed, like the bar, so a large text never grows it). */
export const STEP_STRIP_PX = 52;

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
const charCount = (s: string) => Array.from(s).length;

/** The strip under the top bar: the step's number, title and text; a tap opens the step sheet. */
export function StepStrip({ n, note, onOpen }: { n: number; note: DiagramStepNote | undefined; onOpen: () => void }) {
  const { t } = useTranslation();
  const title = note?.title.trim() ?? '';
  const text = note?.text.trim() ?? '';
  return (
    <button
      type="button"
      onClick={onOpen}
      aria-label={t('playbook.steps.stripLabel', 'Step {{n}}: {{title}}. Edit the title and text', { n, title: title || t('playbook.steps.noTitle', 'no title') })}
      className={`absolute inset-x-0 bottom-0 flex items-center gap-2.5 border-t border-white/[0.06] px-3 text-left ${FOCUS}`}
      style={{ height: STEP_STRIP_PX }}
      data-testid="concept-step-strip"
    >
      <span className="flex h-7 min-w-7 flex-shrink-0 items-center justify-center rounded-full bg-action px-2 text-[14px] font-extrabold tabular-nums text-on-action">{n}</span>
      <span className="min-w-0 flex-1">
        <span className={`block truncate font-display text-[16px] font-extrabold leading-tight ${title ? 'text-ink' : 'text-action'}`} data-testid="concept-step-strip-title">
          {title || t('playbook.steps.titlePlaceholder', "Add a title")}
        </span>
        <span className="block truncate text-[12.5px] leading-tight text-ink-3" data-testid="concept-step-strip-text">
          {text || t('playbook.steps.textPlaceholder', 'Add the text for the players')}
        </span>
      </span>
      <HiOutlinePencilSquare className="h-5 w-5 flex-shrink-0 text-action" aria-hidden="true" />
    </button>
  );
}

/**
 * A bottom sheet over the editor (z 80, over its full screen) with no X: its own button closes it,
 * and so do back, Escape and a tap outside.
 */
export function ConceptSheet({ title, onClose, children, testId, footer }: { title: string; onClose: () => void; children: React.ReactNode; testId: string; footer?: React.ReactNode }) {
  const { t } = useTranslation();
  const titleId = useId();
  useEscapeToClose(true, onClose);
  useModalHardwareBack(true, () => {
    onClose();
    return false;
  });
  if (typeof document === 'undefined') return null;
  return createPortal(
    <div className="fixed inset-0 z-[80] flex flex-col justify-end font-ui text-ink" data-testid={testId}>
      <button type="button" aria-label={t('common.close', 'Close')} tabIndex={-1} className="absolute inset-0 bg-black/55" onClick={onClose} />
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="s1-sheet relative mx-auto flex max-h-[88vh] w-full max-w-[640px] flex-col rounded-t-[26px] border-t border-white/10"
      >
        <div className="flex justify-center pt-2.5" aria-hidden="true">
          <span className="h-1 w-10 rounded-full bg-white/25" />
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pt-3">
          <h3 id={titleId} className="mb-3 font-display text-[24px] font-extrabold leading-tight">
            {title}
          </h3>
          {children}
        </div>
        {footer && (
          <div className="flex flex-col gap-2 px-5 pt-3" style={{ paddingBottom: 'max(16px, env(safe-area-inset-bottom))' }}>
            {footer}
          </div>
        )}
      </div>
    </div>,
    document.body,
  );
}

const PRIMARY = `s1-primary flex min-h-12 w-full items-center justify-center rounded-full px-5 text-[17px] font-extrabold disabled:opacity-50 ${FOCUS}`;
const SECONDARY = `s1-ghost flex min-h-12 w-full items-center justify-center rounded-full px-5 text-[16px] font-semibold text-ink ${FOCUS}`;

/** "12/36" beside a field's label. */
function Count({ value, max }: { value: string; max: number }) {
  const n = charCount(value);
  return (
    <span className={`text-[13px] font-semibold tabular-nums ${n > max ? 'text-loss' : 'text-ink-3'}`} aria-hidden="true">
      {n}/{max}
    </span>
  );
}

/**
 * The step sheet ("Vaihe 3/5"): the title (counted, at most `titleMax`), the text for the players and,
 * from step 2 on, "Uusi vaihtoehto" with a way to start from step 1's picture. OK = one undo step;
 * back, Escape or a tap outside leave the step as it was.
 */
export function StepSheet({
  index,
  count,
  note,
  error,
  kept,
  titleMax,
  textMax,
  onOk,
  onClose,
}: {
  index: number;
  count: number;
  note: DiagramStepNote;
  /** A save problem on this step's title or text, named under that field. */
  error?: { field: 'title' | 'text'; message: string } | null;
  /** The step has marks the editor cannot edit yet (they are kept). */
  kept: boolean;
  titleMax: number;
  textMax: number;
  /** OK: the words, and whether the players go to their step 1 places too (one undo step). */
  onOk: (note: DiagramStepNote, placesFromFirst: boolean) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(note.title);
  const [text, setText] = useState(note.text);
  const [cut, setCut] = useState(!!note.cut);
  const [placed, setPlaced] = useState(false);
  const baseId = useId();
  const titleErr = error?.field === 'title' ? error.message : null;
  const textErr = error?.field === 'text' ? error.message : null;
  const ok = () => {
    const { cut: _c, ...rest } = note;
    onOk({ ...rest, title: title.trim(), text: text.trim(), ...(cut && index > 0 ? { cut: true } : {}) }, cut && placed && index > 0);
  };
  return (
    <ConceptSheet
      title={t('playbook.steps.sheetTitle', 'Step {{n}}/{{count}}', { n: index + 1, count })}
      onClose={onClose}
      testId="concept-step-sheet"
      footer={
        <button type="button" onClick={ok} className={PRIMARY} data-testid="concept-step-ok">
          {t('playbook.steps.ok', 'OK')}
        </button>
      }
    >
      <div className="flex flex-col gap-4 pb-2">
        <div className="flex flex-col gap-1.5">
          <div className="flex items-baseline justify-between gap-2">
            <label htmlFor={`${baseId}-title`} className={labelStyle}>
              {t('playbook.own.stepTitle', 'Title')}
            </label>
            <Count value={title} max={titleMax} />
          </div>
          <input
            id={`${baseId}-title`}
            type="text"
            value={title}
            maxLength={titleMax}
            onChange={(e) => setTitle(e.target.value)}
            aria-invalid={titleErr ? true : undefined}
            aria-describedby={titleErr ? `${baseId}-title-err` : undefined}
            className={`${inputBaseStyle} ${titleErr ? inputErrorStyle : ''}`}
            data-testid="concept-step-title"
          />
          {titleErr && (
            <p id={`${baseId}-title-err`} role="alert" className={fieldErrorStyle} data-testid="concept-step-error">
              {titleErr}
            </p>
          )}
        </div>
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${baseId}-text`} className={labelStyle}>
            {t('playbook.steps.text', 'Text for the players')}
          </label>
          <textarea
            id={`${baseId}-text`}
            value={text}
            rows={3}
            maxLength={textMax}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={textErr ? true : undefined}
            className={`${textareaStyle} ${textErr ? inputErrorStyle : ''}`}
            data-testid="concept-step-text"
          />
          {textErr && (
            <p role="alert" className={fieldErrorStyle} data-testid="concept-step-error">
              {textErr}
            </p>
          )}
        </div>
        {index > 0 && (
          <div className="rounded-[18px] bg-white/[0.05] px-4 py-3">
            <label className="flex min-h-11 cursor-pointer items-center gap-3">
              <span className="min-w-0 flex-1">
                <span className="block text-[16px] font-semibold text-ink">{t('playbook.steps.cut', 'Another solution')}</span>
                <span className="block text-[13.5px] leading-snug text-ink-3">
                  {t('playbook.steps.cutHint', 'Same situation, a different solution. The players move to their new places without running.')}
                </span>
              </span>
              <input type="checkbox" role="switch" checked={cut} onChange={(e) => setCut(e.target.checked)} className="peer sr-only" data-testid="concept-step-cut" />
              <span
                aria-hidden="true"
                className={`relative h-8 w-[52px] flex-shrink-0 rounded-full transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-action ${cut ? 'bg-action' : 'bg-white/20'}`}
              >
                <span className={`absolute top-1 h-6 w-6 rounded-full bg-white shadow transition-transform ${cut ? 'translate-x-[24px]' : 'translate-x-1'}`} />
              </span>
            </label>
            {cut && (
              <button
                type="button"
                onClick={() => setPlaced((v) => !v)}
                aria-pressed={placed}
                className={`mt-2 min-h-11 w-full rounded-full border px-4 text-[15px] font-semibold ${placed ? 'border-action text-action' : 'border-white/15 text-ink'} ${FOCUS}`}
                data-testid="concept-step-places-first"
              >
                {placed ? t('playbook.steps.placesFromFirstDone', 'The players move when you press OK') : t('playbook.steps.placesFromFirst', 'Move the players to their step 1 places')}
              </button>
            )}
          </div>
        )}
        {kept && (
          <p className="flex gap-2 text-[13.5px] leading-snug text-ink-3" data-testid="concept-step-kept">
            <HiOutlineInformationCircle className="mt-0.5 h-5 w-5 flex-shrink-0" aria-hidden="true" />
            {t('playbook.steps.keptNote', 'This step has lines or areas that cannot be edited yet. They stay as they are.')}
          </p>
        )}
      </div>
    </ConceptSheet>
  );
}

/** The "…" sheet in concept mode: the caller's rows, "Toista alusta" and "Hylkää muutokset". */
/** A small on / off pill inside a menu row (the row itself is the checkbox). */
export function MenuSwitch({ on }: { on: boolean }) {
  return (
    <span className={`relative h-6 w-10 flex-shrink-0 rounded-full transition-colors ${on ? 'bg-action' : 'bg-white/15'}`} aria-hidden="true">
      <span className={`absolute top-0.5 h-5 w-5 rounded-full bg-white transition-all ${on ? 'left-[18px]' : 'left-0.5'}`} />
    </span>
  );
}

export function ConceptMenuSheet({
  items,
  canReplay,
  changed,
  ghosts,
  onReplay,
  onDiscard,
  onClose,
}: {
  items: readonly ConceptMenuItem[];
  changed: boolean;
  canReplay: boolean;
  /** The previous step's arrows drawn faintly (the editor only; on by default, not saved). */
  ghosts?: { on: boolean; onToggle: () => void };
  onReplay: () => void;
  onDiscard: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const row = `s1-raised flex min-h-14 w-full flex-col justify-center rounded-[18px] px-4 py-2 text-left disabled:opacity-60 ${FOCUS}`;
  return (
    <ConceptSheet
      title={t('playbook.steps.menuTitle', 'Game concept')}
      onClose={onClose}
      testId="concept-menu"
      footer={
        <button type="button" onClick={onClose} className={SECONDARY} data-testid="concept-menu-close">
          {t('common.close', 'Close')}
        </button>
      }
    >
      <div className="flex flex-col gap-2 pb-1">
        {items.map((item) => (
          <button key={item.id} type="button" onClick={item.onSelect} className={row} data-testid={`concept-menu-${item.id}`}>
            <span className="block text-[17px] font-semibold text-ink">{item.label}</span>
            {item.sub && <span className="block truncate text-[14px] text-ink-3">{item.sub}</span>}
          </button>
        ))}
        {ghosts && (
          <button
            type="button"
            role="switch"
            aria-checked={ghosts.on}
            onClick={ghosts.onToggle}
            className={`${row} !flex-row items-center justify-between gap-3`}
            data-testid="concept-menu-ghosts"
          >
            <span className="flex min-w-0 flex-col">
              <span className="block text-[17px] font-semibold text-ink">{t('playbook.steps.ghosts', "Show the previous step's arrows")}</span>
              <span className="block text-[14px] text-ink-3">{t('playbook.steps.ghostsSub', 'Faint, only while editing')}</span>
            </span>
            <MenuSwitch on={ghosts.on} />
          </button>
        )}
        <button type="button" onClick={onReplay} disabled={!canReplay} className={row} data-testid="concept-menu-replay">
          <span className="block text-[17px] font-semibold text-ink">{t('playbook.steps.replay', 'Play from the start')}</span>
          <span className="block text-[14px] text-ink-3">
            {canReplay ? t('playbook.steps.replayHint', 'Show every step moving') : t('playbook.steps.replayNeedsTwo', 'Add a second step to see the movement')}
          </span>
        </button>
        <button type="button" onClick={onDiscard} className={`min-h-12 rounded-full px-1 text-left text-[17px] font-semibold text-[#ff8a8a] ${FOCUS}`} data-testid="concept-menu-discard">
          {changed ? t('playbook.steps.discard', 'Discard changes') : t('playbook.steps.closeEditor', 'Stop editing')}
        </button>
      </div>
    </ConceptSheet>
  );
}

/**
 * What Valmis found: "Korjaa" shows the step; for a warning only, "Tallenna silti" saves anyway
 * (without `onForce` it blocks: there is nothing to save anyway).
 */
export function ConceptWarningSheet({ message, onFix, onForce, busy }: { message: string; onFix: () => void; onForce?: () => void; busy: boolean }) {
  const { t } = useTranslation();
  return (
    <ConceptSheet
      title={onForce ? t('playbook.steps.checkTitle', 'Check before you save') : t('playbook.steps.cannotSaveTitle', 'The game concept cannot be saved yet')}
      onClose={onFix}
      testId="concept-warning"
      footer={
        <>
          <button type="button" onClick={onFix} className={PRIMARY} data-testid="concept-warning-fix">
            {t('playbook.steps.fix', 'Fix')}
          </button>
          {onForce && (
            <button type="button" onClick={onForce} disabled={busy} className={SECONDARY} data-testid="concept-warning-save">
              {t('playbook.steps.saveAnyway', 'Save anyway')}
            </button>
          )}
        </>
      }
    >
      <p className="pb-2 text-[16px] leading-snug text-ink-2" data-testid="concept-warning-message">
        {message}
      </p>
    </ConceptSheet>
  );
}
