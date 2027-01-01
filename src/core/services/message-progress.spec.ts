import {messageProgress} from './message-progress';

describe('live message progress', () => {
  it('accepts contiguous appends across pages without losing precision', () => {
    const progress = messageProgress('9007199254740992');
    progress.appended('9007199254740993');
    progress.appended('9007199254740994');
    expect(progress.needsHistory('9007199254740994')).toBe(false);
  });

  it('rescans for changes before, after or instead of a new message', () => {
    const progress = messageProgress('2');
    progress.appended('4');
    expect(progress.needsHistory('4')).toBe(true);
    progress.appended('5');
    expect(progress.needsHistory('6')).toBe(true);
    expect(progress.needsHistory('7')).toBe(true);
    progress.appended('8');
    expect(progress.needsHistory('8')).toBe(false);
  });

  it('bounds successive appends before rebasing', () => {
    const progress = messageProgress('0');
    for (let i = 1; i <= 65; i++) {
      progress.appended(String(i));
      expect(progress.needsHistory(String(i))).toBe(i === 64);
    }
  });
});
