import {DeepLinkInbox} from './deep-link-inbox';

describe('browser join link delivery', () => {
  afterEach(() => window.history.replaceState(null, '', '/'));

  it('delivers message-card clicks through the same validated handler and stops after disposal', async () => {
    const receive = vi.fn();
    const inbox = new DeepLinkInbox();
    await inbox.initialize(receive);
    const uri = 'https://pulchra.mors/join/central-v1.Ab_9-';
    inbox.open(uri);
    inbox.open('https://pulchra.mors.attacker.test/join/Ab_9-');
    expect(receive).toHaveBeenCalledExactlyOnceWith(uri);
    inbox.dispose();
    inbox.open(uri);
    expect(receive).toHaveBeenCalledTimes(1);
  });

  it('retains a canonical invitation from the browser path without joining', async () => {
    const code = 'central-v1.'+'Ab_9-'.repeat(20);
    window.history.replaceState(null, '', `/join/${code}`);
    const receive = vi.fn();
    const inbox = new DeepLinkInbox();
    await inbox.initialize(receive);
    await inbox.initialize(receive);
    expect(receive).toHaveBeenCalledExactlyOnceWith(`https://pulchra.mors/join/${code}`);
    inbox.dispose();
  });

  it('delivers a username profile path once', async () => {
    const code = 'alice';
    window.history.replaceState(null, '', `/a/u/${code}`);
    const receive = vi.fn();
    const inbox = new DeepLinkInbox();
    await inbox.initialize(receive);
    expect(receive).toHaveBeenCalledExactlyOnceWith(`https://pulchra.mors/a/u/${code}`);
    inbox.dispose();
  });

  it('accepts extended routes but rejects retired and unrelated links', async () => {
    for (const [uri, accepted] of [
      ['https://pulchra.mors/join/~Ab_9-', false],
      ['https://pulchra.mors/join/central-v1.Ab_9-',true],
      ['pulchra://join/abcdef', false],
      ['pulchra://profile/abcdef', false],
      ['https://pulchra.mors/a/u/alice?tab=posts', true],
      ['https://pulchra.mors/a/u/pid_' + 'a'.repeat(52), false],
      ['https://pulchra.mors/connect/pid_' + 'a'.repeat(52), false],
      ['https://pulchra.mors/connect/pid_' + 'a'.repeat(51)+'b', false],
      ['https://pulchra.mors/connect/' + 'A'.repeat(94), false],
      ['https://pulchra.mors/connect/' + 'A'.repeat(102), false],
      ['https://pulchra.mors/connect/' + 'A'.repeat(101), false],
      ['https://pulchra.mors/connect/' + 'A'.repeat(93), false],
      ['https://pulchra.mors.attacker.test/join/Ab_9-', false],
      ['https://pulchra.mors/join/Ab_9-?other=1', false],
    ] as const) {
      window.history.replaceState(null, '', `/?open=${encodeURIComponent(uri)}`);
      const receive = vi.fn();
      const inbox = new DeepLinkInbox();
      await inbox.initialize(receive);
      expect(receive).toHaveBeenCalledTimes(accepted ? 1 : 0);
      inbox.dispose();
    }
  });
});
