import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { sanitizeNumericDraft, parseNumericDraft } from './useNumericDraft';
import NumericInput, { type NumericInputProps } from '@/components/NumericInput';

describe('sanitizeNumericDraft', () => {
  it('keeps an empty field empty (never 0)', () => {
    expect(sanitizeNumericDraft('')).toBe('');
  });

  it('drops leading zeros: "045" -> "45"', () => {
    expect(sanitizeNumericDraft('045')).toBe('45');
    expect(sanitizeNumericDraft('0007')).toBe('7');
  });

  it('keeps a lone zero, which is a real answer', () => {
    expect(sanitizeNumericDraft('0')).toBe('0');
    expect(sanitizeNumericDraft('00')).toBe('0');
  });

  it('keeps digits only', () => {
    expect(sanitizeNumericDraft('4a5-')).toBe('45');
    expect(sanitizeNumericDraft('1.5')).toBe('15');
  });
});

describe('parseNumericDraft', () => {
  it('is null for an empty draft', () => {
    expect(parseNumericDraft('', 0, 10)).toBeNull();
  });

  it('clamps to min and max', () => {
    expect(parseNumericDraft('300', 0, 240)).toBe(240);
    expect(parseNumericDraft('0', 1, 60)).toBe(1);
    expect(parseNumericDraft('45', 0, 240)).toBe(45);
  });
});

/** A controlled parent, as every real caller is. */
function Harness({
  initial,
  onValue,
  ...props
}: Omit<NumericInputProps, 'value' | 'onValueChange'> & {
  initial: number | undefined;
  onValue?: (n: number | undefined) => void;
}) {
  const [value, setValue] = useState<number | undefined>(initial);
  return (
    <>
      <NumericInput
        aria-label="minutes"
        value={value}
        onValueChange={(n) => {
          setValue(n);
          onValue?.(n);
        }}
        {...props}
      />
      <span data-testid="committed">{value === undefined ? 'none' : String(value)}</span>
    </>
  );
}

const field = () => screen.getByLabelText('minutes') as HTMLInputElement;

describe('NumericInput / useNumericDraft', () => {
  /**
   * The owner's bug (2026-12-07): clearing "30" and typing 45 showed "045".
   * @critical
   */
  it('an emptied field stays empty while typing, and 45 reads 45', () => {
    render(<Harness initial={30} min={0} max={240} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '' } });
    expect(field()).toHaveValue('');
    fireEvent.change(field(), { target: { value: '4' } });
    fireEvent.change(field(), { target: { value: '45' } });
    expect(field()).toHaveValue('45');
    expect(screen.getByTestId('committed')).toHaveTextContent('45');
    fireEvent.blur(field());
    expect(field()).toHaveValue('45');
  });

  it('strips a typed leading zero', () => {
    render(<Harness initial={30} min={0} max={240} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '045' } });
    expect(field()).toHaveValue('45');
    expect(screen.getByTestId('committed')).toHaveTextContent('45');
  });

  it('clamps on blur, showing the clamped value', () => {
    render(<Harness initial={30} min={0} max={240} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '999' } });
    // While typing the coach sees what they typed...
    expect(field()).toHaveValue('999');
    fireEvent.blur(field());
    // ...and on leaving, the number actually kept.
    expect(field()).toHaveValue('240');
    expect(screen.getByTestId('committed')).toHaveTextContent('240');
  });

  /** @edge-case */
  it('an emptied field falls back to the value it had before editing', () => {
    const onValue = jest.fn();
    render(<Harness initial={30} min={0} max={240} onValue={onValue} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '4' } });
    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.blur(field());
    expect(field()).toHaveValue('30');
    expect(screen.getByTestId('committed')).toHaveTextContent('30');
    // Never 0 on the way.
    expect(onValue).not.toHaveBeenCalledWith(0);
  });

  it('an emptied field falls back to emptyFallback when given', () => {
    render(<Harness initial={3} min={0} emptyFallback={0} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '' } });
    fireEvent.blur(field());
    expect(field()).toHaveValue('0');
  });

  it('allowEmpty: empty means "not set"', () => {
    render(<Harness initial={20} min={1} max={999} allowEmpty />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '' } });
    expect(screen.getByTestId('committed')).toHaveTextContent('none');
    fireEvent.blur(field());
    expect(field()).toHaveValue('');
    expect(screen.getByTestId('committed')).toHaveTextContent('none');
  });

  /**
   * Coordinator 2026-12-07: a live field never sends a number other than the
   * one it shows. Below the minimum nothing is sent; blur clamps, and then the
   * field shows exactly the committed value.
   * @critical
   */
  it('sends nothing while the draft is below the minimum, and shows the committed value after blur', () => {
    const onValue = jest.fn();
    render(<Harness initial={30} min={10} max={60} onValue={onValue} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '4' } });
    expect(field()).toHaveValue('4');
    expect(onValue).not.toHaveBeenCalled();
    expect(screen.getByTestId('committed')).toHaveTextContent('30');
    fireEvent.change(field(), { target: { value: '45' } });
    expect(onValue).toHaveBeenLastCalledWith(45);
    fireEvent.change(field(), { target: { value: '4' } });
    fireEvent.blur(field());
    expect(onValue).toHaveBeenLastCalledWith(10);
    expect(field()).toHaveValue('10');
    expect(screen.getByTestId('committed')).toHaveTextContent('10');
  });

  it('sends nothing while the draft is above the maximum; blur clamps it', () => {
    const onValue = jest.fn();
    render(<Harness initial={30} min={0} max={240} onValue={onValue} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '999' } });
    expect(onValue).not.toHaveBeenCalled();
    fireEvent.blur(field());
    expect(onValue).toHaveBeenCalledWith(240);
    expect(field()).toHaveValue(String(240));
  });

  /** outOfRange="empty" (the extra-time length): an out-of-range draft reads as "no value" until blur. */
  it('outOfRange="empty": "0" in a 1-60 field passes on no value; blur clamps to 1', () => {
    const onValue = jest.fn();
    render(<Harness initial={15} min={1} max={60} allowEmpty outOfRange="empty" onValue={onValue} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '0' } });
    expect(field()).toHaveValue('0');
    expect(onValue).toHaveBeenLastCalledWith(undefined);
    expect(screen.getByTestId('committed')).toHaveTextContent('none');
    fireEvent.change(field(), { target: { value: '05' } });
    expect(onValue).toHaveBeenLastCalledWith(5);
    fireEvent.change(field(), { target: { value: '0' } });
    fireEvent.blur(field());
    expect(onValue).toHaveBeenLastCalledWith(1);
    expect(field()).toHaveValue('1');
  });

  it('outOfRange="empty" needs allowEmpty: a required field still waits for blur', () => {
    const onValue = jest.fn();
    render(<Harness initial={15} min={1} max={60} outOfRange="empty" onValue={onValue} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '0' } });
    expect(onValue).not.toHaveBeenCalled();
    expect(screen.getByTestId('committed')).toHaveTextContent('15');
  });

  it('commit="blur" passes the value on only when the field is left', () => {
    const onValue = jest.fn();
    render(<Harness initial={12} min={1} max={60} commit="blur" onValue={onValue} />);
    fireEvent.focus(field());
    fireEvent.change(field(), { target: { value: '1' } });
    fireEvent.change(field(), { target: { value: '15' } });
    expect(onValue).not.toHaveBeenCalled();
    fireEvent.blur(field());
    expect(onValue).toHaveBeenCalledTimes(1);
    expect(onValue).toHaveBeenCalledWith(15);
  });

  it('shows a value changed elsewhere (e.g. a stepper) while not editing', () => {
    const { rerender } = render(<NumericInput aria-label="minutes" value={5} onValueChange={jest.fn()} />);
    expect(field()).toHaveValue('5');
    rerender(<NumericInput aria-label="minutes" value={10} onValueChange={jest.fn()} />);
    expect(field()).toHaveValue('10');
  });

  it('is a numeric-keyboard text field', () => {
    render(<NumericInput aria-label="minutes" value={5} onValueChange={jest.fn()} />);
    expect(field()).toHaveAttribute('type', 'text');
    expect(field()).toHaveAttribute('inputmode', 'numeric');
  });
});
