import {botCommandQuery, isBotCommandPath} from './bot-command-path';

describe('Canonical bot command paths', () => {
  it('accepts full paths and partial group queries within the native limits', () => {
    for (const path of ['ping', 'level stats', 'level manage users reset', Array(16).fill('a'.repeat(32)).join(' ')]) {
      expect(isBotCommandPath(path)).toBe(true);
      expect(botCommandQuery(`/${path}`)).toBe(path);
    }
    expect(botCommandQuery('/')).toBe('');
    expect(botCommandQuery('/level ')).toBe('level ');
    expect(isBotCommandPath('level ')).toBe(false);
    expect(botCommandQuery('/level\n')).toBeNull();
  });
  it.each(['', ' level', 'level  stats', 'level\tstats', 'level\n', 'Level stats', '/level', 'level/stats', 'a'.repeat(33), Array(17).fill('a').join(' ')])(
    'rejects ambiguous or oversized path %j', path => expect(isBotCommandPath(path)).toBe(false));
});
