'use client';

import React from 'react';
import { useNumericDraft, type UseNumericDraftOptions } from '@/hooks/useNumericDraft';

type NativeInputProps = Omit<
  React.InputHTMLAttributes<HTMLInputElement>,
  'value' | 'defaultValue' | 'onChange' | 'type' | 'min' | 'max' | 'inputMode' | 'pattern'
>;

export interface NumericInputProps extends NativeInputProps, Omit<UseNumericDraftOptions, 'onFocus' | 'onBlur'> {
  onFocus?: React.FocusEventHandler<HTMLInputElement>;
  onBlur?: React.FocusEventHandler<HTMLInputElement>;
}

/**
 * The app's whole-number field. Every number a coach types goes through this,
 * so an emptied field stays empty while they type instead of turning into 0
 * ("045"). The rules live in `useNumericDraft`.
 *
 * A text field with a numeric keyboard rather than `type="number"`: a number
 * input hands React '' for anything it cannot parse, which is exactly the
 * ambiguity the draft exists to remove, and it shows spin buttons the app's
 * own steppers already provide.
 */
const NumericInput = React.forwardRef<HTMLInputElement, NumericInputProps>(function NumericInput(
  { value, onValueChange, min, max, allowEmpty, emptyFallback, commit, outOfRange, onFocus, onBlur, ...rest },
  ref,
) {
  const draftProps = useNumericDraft({ value, onValueChange, min, max, allowEmpty, emptyFallback, commit, outOfRange, onFocus, onBlur });
  return (
    <input
      ref={ref}
      autoComplete="off"
      {...rest}
      type="text"
      inputMode="numeric"
      pattern="[0-9]*"
      {...draftProps}
    />
  );
});

export default NumericInput;
