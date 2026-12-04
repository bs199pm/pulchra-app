import {describe, expect, it} from 'vitest';
import {ComposerDraft, ComposerDraftStore} from './composer-draft';

describe('shared message draft lifecycle', () => {
  it('preserves newer text, replies, and silent-mention choices after an acknowledgement', async () => {
    const draft = new ComposerDraft<string, string>();
    draft.replace({text: 'First', attachments: ['image'], replyTo: 'reply', silentMentions: true});
    let finish!: (sent: boolean) => void;
    const send = draft.send(draft.snapshot(), () => new Promise(resolve => {finish = resolve;}));
    expect(draft.sending()).toBe(true);
    draft.text.set('Second'); draft.replyTo.set('other'); draft.silentMentions.set(false);
    finish(true);
    expect(await send).toEqual({sent: true, cleared: false});
    expect(draft.snapshot()).toEqual({text: 'Second', attachments: ['image'], replyTo: 'other', silentMentions: false});
    expect(draft.sending()).toBe(false);
  });

  it('clears an acknowledged attachment-only reply, but retains a rejected or failed draft', async () => {
    const draft = new ComposerDraft<string, string>();
    draft.attachments.set(['image']); draft.replyTo.set('reply');
    const content = draft.snapshot();
    expect(await draft.send(content, async () => false)).toEqual({sent: false, cleared: false});
    await expect(draft.send(content, async () => {throw new Error('Offline');})).rejects.toThrow('Offline');
    expect(draft.snapshot()).toEqual(content);
    expect(draft.sending()).toBe(false);
    expect(await draft.send(content, async () => true)).toEqual({sent: true, cleared: true});
    expect(draft.isEmpty()).toBe(true);
  });

  it('keeps invalidated account drafts separate from late responses', async () => {
    const store = new ComposerDraftStore(() => new ComposerDraft<string, string>());
    const old = store.get('account/channel'); old.text.set('Old account');
    let finish!: (sent: boolean) => void;
    const send = old.send(old.snapshot(), () => new Promise(resolve => {finish = resolve;}));
    store.clear();
    const current = store.get('account/channel'); current.text.set('New session');
    finish(true); await send;
    expect(current.text()).toBe('New session');
    expect(store.get('other/channel').text()).toBe('');
  });

  it('does not mark the draft idle while another send is still pending', async () => {
    const draft = new ComposerDraft<string, string>();
    let finish!: (sent: boolean) => void;
    const pending = draft.send(draft.snapshot(), () => new Promise(resolve => {finish = resolve;}));
    await draft.send(draft.snapshot(), async () => true);
    expect(draft.sending()).toBe(true);
    finish(true); await pending;
    expect(draft.sending()).toBe(false);
  });
});
