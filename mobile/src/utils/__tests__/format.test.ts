import { extractJoinCode, formatDistance, formatSpeed, freshness } from '../format';

describe('extractJoinCode', () => {
  it('finds the code in invite links and messages', () => {
    expect(extractJoinCode('https://me.github.io/weroute/join/?code=ABCD2345')).toBe('ABCD2345');
    expect(extractJoinCode('weroute://join/abcd-2345')).toBe('ABCD2345');
    expect(extractJoinCode('Join "Trip" on WeRoute\nCode: ABCD-2345')).toBe('ABCD2345');
  });

  it('ignores text without a valid code', () => {
    expect(extractJoinCode('see you at 5pm')).toBeNull();
    expect(extractJoinCode('ABCU-2345')).toBeNull();
  });
});

describe('formatting', () => {
  it('formats distances and speeds in metric or imperial units', () => {
    expect(formatDistance(240)).toBe('240 m');
    expect(formatDistance(3_450)).toBe('3.5 km');
    expect(formatDistance(3_450, true)).toBe('2.1 mi');
    expect(formatSpeed(25)).toBe('90 km/h');
    expect(formatSpeed(0.2)).toBeNull();
  });

  it('classifies how fresh a position is', () => {
    const now = Date.parse('2026-01-01T12:00:00Z');
    expect(freshness('2026-01-01T11:59:00Z', now)).toBe('live');
    expect(freshness('2026-01-01T11:50:00Z', now)).toBe('stale');
    expect(freshness('2026-01-01T10:00:00Z', now)).toBe('old');
  });
});
