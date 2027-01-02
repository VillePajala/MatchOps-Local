import { numeralEms, widestNumeralEms } from './numeralFit';

describe('numeralFit', () => {
  it('grows with every digit', () => {
    expect(numeralEms('9')).toBeCloseTo(0.6);
    expect(numeralEms('69')).toBeCloseTo(1.1);
    expect(numeralEms('165')).toBeCloseTo(1.6);
  });

  it('counts signs, separators and the percent sign', () => {
    expect(numeralEms('96-48-48')).toBeCloseTo(3.9);
    expect(numeralEms('+156')).toBeCloseTo(2.1);
    expect(numeralEms('50,0\u00a0%')).toBeCloseTo(2.9);
  });

  it('takes the widest of a row that shares one size', () => {
    expect(widestNumeralEms([165, 69, 41, 110])).toBeCloseTo(1.6);
    expect(widestNumeralEms([0])).toBeCloseTo(0.6);
  });
});
