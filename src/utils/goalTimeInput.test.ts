import { completeGoalTime, maskGoalTime, parseGoalTime } from './goalTimeInput';

/** @critical the colon comes by itself; a wrong time is never saved */
describe('goal time field', () => {
  it('puts the colon in while typing and takes it out while erasing', () => {
    expect(['2', '23', '234', '2341', '23415', '234156'].map(maskGoalTime)).toEqual(['2', '23', '2:34', '23:41', '234:15', '234:15']);
    // Erasing the last digit of "23:41".
    expect(maskGoalTime('23:4')).toBe('2:34');
    expect(maskGoalTime('23.41')).toBe('23:41');
    expect(maskGoalTime('abc')).toBe('');
  });

  it('writes plain minutes out when the field is left', () => {
    expect(completeGoalTime('7')).toBe('7:00');
    expect(completeGoalTime('23')).toBe('23:00');
    expect(completeGoalTime('23:41')).toBe('23:41');
    expect(completeGoalTime('')).toBe('');
  });

  it('reads the time, an empty field as "not known" and anything else as a mistake', () => {
    expect(parseGoalTime('23:41')).toBe(1421);
    expect(parseGoalTime('23')).toBe(1380);
    expect(parseGoalTime(' ')).toBeNull();
    expect(parseGoalTime('23:75')).toBeUndefined();
    expect(parseGoalTime('00:00')).toBeUndefined();
    expect(parseGoalTime('999:00')).toBeUndefined();
  });
});
