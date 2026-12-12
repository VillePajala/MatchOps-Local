import { resolveStatsNameStyle, statsPlayerName } from './playerDisplayName';

describe('statsPlayerName', () => {
  const withNick = { name: 'Aino Virtanen', nickname: 'Ainu' };

  it('shows the full name by default and for "full"', () => {
    expect(statsPlayerName(withNick, undefined)).toBe('Aino Virtanen');
    expect(statsPlayerName(withNick, 'full')).toBe('Aino Virtanen');
  });

  it('shows the trimmed nickname for "nickname"', () => {
    expect(statsPlayerName({ name: 'Aino Virtanen', nickname: '  Ainu ' }, 'nickname')).toBe('Ainu');
  });

  /** @edge-case - never an empty cell */
  it.each([undefined, null, '', '   '])('falls back to the full name when the nickname is %p', (nickname) => {
    expect(statsPlayerName({ name: 'Eero Mäki', nickname }, 'nickname')).toBe('Eero Mäki');
  });
});

describe('resolveStatsNameStyle', () => {
  it('reads a settings object', () => {
    expect(resolveStatsNameStyle({ statsNameStyle: 'nickname' })).toBe('nickname');
    expect(resolveStatsNameStyle({ statsNameStyle: 'full' })).toBe('full');
  });

  /** @edge-case - unset or unknown means full name, the pre-setting behaviour */
  it.each([undefined, null, {}, { statsNameStyle: undefined }, 'initials', { statsNameStyle: 'x' as never }])(
    'reads %p as full',
    (value) => {
      expect(resolveStatsNameStyle(value as Parameters<typeof resolveStatsNameStyle>[0])).toBe('full');
    },
  );
});
