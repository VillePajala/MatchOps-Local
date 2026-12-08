'use client';

import { useCallback, useRef, useState } from 'react';
import type React from 'react';

/**
 * A whole-number field that can be emptied while typing.
 *
 * THE BUG THIS EXISTS FOR. A controlled number field that writes
 * `Number(e.target.value)` on every keystroke turns an emptied field into 0
 * (Number('') is 0) the moment it is emptied, so a coach who clears "30" and
 * types "45" sees "045" - and on some fields a clamp then turns it into
 * something else entirely. The fix is to keep what the coach is typing as a
 * STRING while they type, and only decide what number it means when they
 * leave the field.
 *
 * - Empty is allowed while editing, never auto-filled with 0.
 * - Only digits are kept, and leading zeros are dropped ("045" -> "45").
 * - On blur the draft becomes a number clamped to [min, max]; an emptied field
 *   falls back to `emptyFallback`, else to the last valid value - unless
 *   `allowEmpty`, where empty means "no value" (undefined).
 * - `commit: 'live'` (default) also passes a typed number on as it is typed,
 *   so a value is never lost when a form closes without a blur - but ONLY a
 *   number inside [min, max], exactly as shown. A draft out of range (or an
 *   emptied required field) passes nothing on until blur settles it, so the
 *   committed value never differs from a number the field is showing.
 *   `commit: 'blur'` passes it on only when the field is left, for fields
 *   where each change is expensive (a whole plan is rebuilt).
 * - `outOfRange: 'empty'` (with `allowEmpty` and live commit): a draft out of
 *   range ("0" in a 1-60 field) passes on "no value" while it is shown, so a
 *   form that disables its action on an empty value never acts on an older
 *   number the field no longer shows. Blur then clamps it as usual.
 *
 * @module useNumericDraft
 * @category Hooks
 */

/** Digits only, without leading zeros. A lone "0" stays: zero is a real answer. */
export function sanitizeNumericDraft(raw: string): string {
  const digits = raw.replace(/[^0-9]/g, '');
  return digits.replace(/^0+(?=\d)/, '');
}

/** The number a draft means, clamped; null for an empty draft. */
export function parseNumericDraft(draft: string, min?: number, max?: number): number | null {
  if (draft === '') return null;
  let n = Number.parseInt(draft, 10);
  if (!Number.isFinite(n)) return null;
  if (min !== undefined) n = Math.max(min, n);
  if (max !== undefined) n = Math.min(max, n);
  return n;
}

export interface UseNumericDraftOptions {
  /** The committed value. `undefined`/`null` shows an empty field. */
  value: number | null | undefined;
  /** Receives the committed number; `undefined` only when `allowEmpty`. */
  onValueChange: (next: number | undefined) => void;
  min?: number;
  max?: number;
  /** Empty is a valid answer ("not set") rather than something to undo. */
  allowEmpty?: boolean;
  /** What an emptied field becomes on blur when empty is not allowed. Defaults to the last valid value. */
  emptyFallback?: number;
  /** When the value is passed on: as it is typed (default) or only on blur. */
  commit?: 'live' | 'blur';
  /**
   * What live commit does with a draft outside [min, max]: wait for blur
   * (default), or pass on "no value" (`'empty'`, only with `allowEmpty`).
   */
  outOfRange?: 'wait' | 'empty';
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
}

export interface NumericDraftInputProps {
  value: string;
  onChange: React.ChangeEventHandler<HTMLInputElement>;
  onFocus: React.FocusEventHandler<HTMLInputElement>;
  onBlur: React.FocusEventHandler<HTMLInputElement>;
}

const format = (value: number | null | undefined): string =>
  value === null || value === undefined || !Number.isFinite(value) ? '' : String(value);

export function useNumericDraft({
  value,
  onValueChange,
  min,
  max,
  allowEmpty = false,
  emptyFallback,
  commit = 'live',
  outOfRange = 'wait',
  onFocus,
  onBlur,
}: UseNumericDraftOptions): NumericDraftInputProps {
  // null = not editing: the field shows the committed value, so a change made
  // elsewhere (a stepper button, a reload) is shown as soon as it lands.
  const [draft, setDraft] = useState<string | null>(null);
  // The value when editing began: what an emptied field returns to. Not the
  // live value - with live commit that is already whatever was typed last.
  const startValueRef = useRef<number | null | undefined>(undefined);

  const emit = useCallback(
    (next: number | undefined) => {
      const current = value === null || value === undefined || !Number.isFinite(value) ? undefined : value;
      if (next !== current) onValueChange(next);
    },
    [value, onValueChange],
  );

  const handleFocus = useCallback<React.FocusEventHandler<HTMLInputElement>>(
    (e) => {
      startValueRef.current = value;
      setDraft(format(value));
      onFocus?.(e);
    },
    [value, onFocus],
  );

  const handleChange = useCallback<React.ChangeEventHandler<HTMLInputElement>>(
    (e) => {
      const next = sanitizeNumericDraft(e.target.value);
      if (draft === null) startValueRef.current = value;
      setDraft(next);
      if (commit !== 'live') return;
      if (next === '') {
        // An emptied required field passes nothing on: the coach is mid-edit,
        // and blur decides what it falls back to.
        if (allowEmpty) emit(undefined);
        return;
      }
      const typed = Number.parseInt(next, 10);
      // Only a number the field can keep as typed: "4" on the way to "45" in
      // a 10-60 field is not sent on as 10 while the field still shows 4.
      if (parseNumericDraft(next, min, max) === typed) emit(typed);
      // ...or, when asked, "no value" while the field shows one it cannot keep.
      else if (allowEmpty && outOfRange === 'empty') emit(undefined);
    },
    [draft, value, commit, min, max, allowEmpty, outOfRange, emit],
  );

  const handleBlur = useCallback<React.FocusEventHandler<HTMLInputElement>>(
    (e) => {
      const typed = draft ?? format(value);
      const startValue = draft === null ? value : startValueRef.current;
      setDraft(null);
      const parsed = parseNumericDraft(typed, min, max);
      if (parsed !== null) {
        emit(parsed);
      } else if (allowEmpty) {
        emit(undefined);
      } else {
        const fallback = parseNumericDraft(format(emptyFallback ?? startValue), min, max);
        if (fallback !== null) emit(fallback);
      }
      onBlur?.(e);
    },
    [draft, value, min, max, allowEmpty, emptyFallback, emit, onBlur],
  );

  return {
    value: draft ?? format(value),
    onChange: handleChange,
    onFocus: handleFocus,
    onBlur: handleBlur,
  };
}

export default useNumericDraft;
