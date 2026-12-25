'use client';

import React, { useEffect, useId, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { chipSelectedStyle, chipStyle, fieldErrorStyle, inputBaseStyle, inputErrorStyle, labelStyle, textareaStyle } from '@/styles/modalStyles';
import { ConceptSheet } from '@/training/ConceptModeParts';
import type { ConceptFields } from './conceptEditorModel';
import { FORMAT_KEYS, PHASES, samePhase, type FormatKey } from './library';
import { OWN_CONCEPT_TITLE_MAX, OWN_TEXT_MAX, charCount } from './ownConcepts';

/**
 * The own concept's sheets outside the picture (Issue #1270, PR 3): "Uusi pelikonsepti" (in the library),
 * and in the steps editor's "…" sheet "Nimi ja pelin vaihe" and "Pohdittavaksi". Light: no editor here.
 */

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-action';
const PRIMARY = `s1-primary flex min-h-12 w-full items-center justify-center rounded-full px-5 text-[17px] font-extrabold disabled:opacity-50 ${FOCUS}`;
const TEXT_BUTTON = `min-h-12 w-full rounded-full text-[16px] font-semibold text-ink-2 hover:text-ink ${FOCUS}`;

/** "Futsal" for futsal, else the format itself. */
export const formatKeyLabel = (key: FormatKey): string => (key === 'futsal' ? 'Futsal' : key);

/** The concept phase chips: the known phases, and the concept's own phase when it is none of them. */
function PhaseChips({ value, onChange, invalid }: { value: string; onChange: (phase: string) => void; invalid: boolean }) {
  const { t } = useTranslation();
  const names = useMemo(() => {
    const known: string[] = PHASES.map((p) => p.name);
    return value && !known.some((n) => samePhase(n, value)) ? [...known, value] : known;
  }, [value]);
  return (
    <div role="radiogroup" aria-label={t('playbook.library.phases', 'Phase of play')} aria-invalid={invalid || undefined} className="flex flex-wrap gap-2" data-testid="concept-phase-chips">
      {names.map((name) => {
        const on = !!value && samePhase(name, value);
        return (
          <button key={name} type="button" role="radio" aria-checked={on} onClick={() => onChange(name)} className={`${on ? chipSelectedStyle : chipStyle} min-h-11!`} data-testid="concept-phase-chip">
            {name}
          </button>
        );
      })}
    </div>
  );
}

/** The name field (counted). */
function NameField({ value, onChange, error }: { value: string; onChange: (v: string) => void; error: string | null }) {
  const { t } = useTranslation();
  const id = useId();
  return (
    <div className="flex flex-col gap-1.5">
      <div className="flex items-baseline justify-between gap-2">
        <label htmlFor={id} className={labelStyle}>
          {t('playbook.own.name', 'Name')}
        </label>
        <span className="text-[13px] font-semibold tabular-nums text-ink-3" aria-hidden="true">
          {charCount(value)}/{OWN_CONCEPT_TITLE_MAX}
        </span>
      </div>
      <input
        id={id}
        type="text"
        value={value}
        maxLength={OWN_CONCEPT_TITLE_MAX}
        onChange={(e) => onChange(e.target.value)}
        aria-invalid={error ? true : undefined}
        aria-describedby={error ? `${id}-err` : undefined}
        className={`${inputBaseStyle} ${error ? inputErrorStyle : ''}`}
        data-testid="concept-name"
      />
      {error && (
        <p id={`${id}-err`} role="alert" className={fieldErrorStyle}>
          {error}
        </p>
      )}
    </div>
  );
}

/**
 * "Uusi pelikonsepti": the name, the format (the team's, preselected; fixed once made) and the phase
 * (none preselected). "Jatka kentälle" opens the steps editor with the format's players.
 */
export function NewConceptSheet({ teamFormat, onContinue, onClose }: { teamFormat: FormatKey | null; onContinue: (input: { title: string; phase: string; format: FormatKey }) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [title, setTitle] = useState('');
  const [format, setFormat] = useState<FormatKey | null>(teamFormat);
  const [phase, setPhase] = useState('');
  // Continue says what is missing instead of staying grey with no reason (final review 2026-12-25).
  const [tried, setTried] = useState(false);
  // Each refused tap brings the first message into view (at 150 % text it is below the fold).
  const [triedAt, setTriedAt] = useState(0);
  const bodyRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (triedAt === 0) return;
    const first = bodyRef.current?.querySelector('[role="alert"]');
    first?.scrollIntoView?.({ block: 'center', behavior: 'smooth' });
  }, [triedAt]);
  const ready = !!title.trim() && !!format && !!phase;
  const missing = (bad: boolean, text: string) =>
    tried && bad ? (
      <p role="alert" className="text-[14px] font-semibold text-loss">
        {text}
      </p>
    ) : null;
  return (
    <ConceptSheet
      title={t('playbook.steps.newTitle', 'New game concept')}
      onClose={onClose}
      testId="concept-new-sheet"
      footer={
        <>
          <button
            type="button"
            onClick={() => {
              if (ready && format) onContinue({ title: title.trim(), phase, format });
              else {
                setTried(true);
                setTriedAt((n) => n + 1);
              }
            }}
            className={PRIMARY}
            data-testid="concept-new-continue"
          >
            {t('playbook.steps.toPitch', 'Continue to the pitch')}
          </button>
          <button type="button" onClick={onClose} className={TEXT_BUTTON} data-testid="concept-new-cancel">
            {t('common.cancel', 'Cancel')}
          </button>
        </>
      }
    >
      <div ref={bodyRef} className="flex flex-col gap-5 pb-2">
        <NameField value={title} onChange={setTitle} error={tried && !title.trim() ? t('playbook.own.nameRequired', 'Give the game concept a name.') : null} />
        <div className="flex flex-col gap-2">
          <span className={labelStyle}>{t('playbook.library.formats', 'Format')}</span>
          <div role="radiogroup" aria-label={t('playbook.library.formats', 'Format')} className="flex flex-wrap gap-2" data-testid="concept-format-chips">
            {FORMAT_KEYS.map((k) => (
              <button key={k} type="button" role="radio" aria-checked={format === k} onClick={() => setFormat(k)} className={`${format === k ? chipSelectedStyle : chipStyle} min-h-11!`} data-testid={`concept-format-${k}`}>
                {formatKeyLabel(k)}
              </button>
            ))}
          </div>
          {missing(!format, t('playbook.steps.formatRequired', 'Choose the format.'))}
          <p className="text-[13.5px] leading-snug text-ink-3">{t('playbook.steps.formatHint', 'The format decides how many players are on the pitch. It cannot be changed later.')}</p>
        </div>
        <div className="flex flex-col gap-2">
          <span className={labelStyle}>{t('playbook.library.phases', 'Phase of play')}</span>
          <PhaseChips value={phase} onChange={setPhase} invalid={tried && !phase} />
          {missing(!phase, t('playbook.steps.phaseRequired', 'Choose the phase of play.'))}
        </div>
      </div>
    </ConceptSheet>
  );
}

/** "Nimi ja pelin vaihe" inside the editor: the format is shown, fixed. */
export function NameSheet({ fields, format, nameError, onOk, onClose }: { fields: ConceptFields; format: FormatKey; nameError: boolean; onOk: (title: string, phase: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [title, setTitle] = useState(fields.title);
  const [phase, setPhase] = useState(fields.phase);
  const [tried, setTried] = useState(nameError);
  const empty = !title.trim();
  return (
    <ConceptSheet
      title={t('playbook.steps.nameAndPhase', 'Name and phase of play')}
      onClose={onClose}
      testId="concept-name-sheet"
      footer={
        <button
          type="button"
          onClick={() => {
            if (empty) setTried(true);
            else onOk(title.trim(), phase);
          }}
          className={PRIMARY}
          data-testid="concept-name-ok"
        >
          {t('playbook.steps.ok', 'OK')}
        </button>
      }
    >
      <div className="flex flex-col gap-5 pb-2">
        <NameField value={title} onChange={setTitle} error={tried && empty ? t('playbook.own.nameRequired', 'Give the game concept a name.') : null} />
        <div className="flex flex-col gap-2">
          <span className={labelStyle}>{t('playbook.library.phases', 'Phase of play')}</span>
          <PhaseChips value={phase} onChange={setPhase} invalid={false} />
        </div>
        <p className="text-[14px] text-ink-3" data-testid="concept-format-fixed">
          {t('playbook.steps.formatFixed', 'The format ({{format}}) cannot be changed.', { format: formatKeyLabel(format) })}
        </p>
      </div>
    </ConceptSheet>
  );
}

/** "Pohdittavaksi": the question for the players (optional). */
export function QuestionSheet({ value, onOk, onClose }: { value: string; onOk: (q: string) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [q, setQ] = useState(value);
  const id = useId();
  return (
    <ConceptSheet
      title={t('playbook.steps.question', 'Think about it')}
      onClose={onClose}
      testId="concept-question-sheet"
      footer={
        <button type="button" onClick={() => onOk(q.trim())} className={PRIMARY} data-testid="concept-question-ok">
          {t('playbook.steps.ok', 'OK')}
        </button>
      }
    >
      <div className="flex flex-col gap-1.5 pb-2">
        <label htmlFor={id} className={labelStyle}>
          {t('playbook.steps.questionLabel', 'A question for the players')}
        </label>
        <textarea id={id} value={q} rows={3} maxLength={OWN_TEXT_MAX} onChange={(e) => setQ(e.target.value)} className={textareaStyle} data-testid="concept-question" />
      </div>
    </ConceptSheet>
  );
}

