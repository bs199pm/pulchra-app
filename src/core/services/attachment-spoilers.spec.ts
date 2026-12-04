import {attachmentSpoilerWarning, spoilerAttachmentIDs} from './attachment-spoilers';
import {forwardedCopyWarning, isForwardedCopy} from './forwarded-message';

describe('attachment spoiler warnings', () => {
  it('preserves spoiler choices through forwarding and repeated forwarding', () => {
    const warning = forwardedCopyWarning(attachmentSpoilerWarning(['a', 'b'], ['b']));
    expect(isForwardedCopy(warning)).toBe(true);
    expect(spoilerAttachmentIDs(warning, ['a', 'b'])).toEqual(['b']);
    expect(forwardedCopyWarning(warning)).toBe(warning);
    expect(spoilerAttachmentIDs(forwardedCopyWarning('spoiler:attachments:v2:0'), ['a', 'b'])).toEqual(['a', 'b']);
    expect(() => forwardedCopyWarning('x'.repeat(512))).toThrow();
  });
  it('preserves individual choices in the signed attachment order', () => {
    const attachments = ['first', 'second', 'third'];
    const warning = attachmentSpoilerWarning(attachments, ['third', 'first']);
    expect(spoilerAttachmentIDs(warning, attachments)).toEqual(['first', 'third']);
    expect(attachmentSpoilerWarning(attachments, [])).toBeNull();
    expect(spoilerAttachmentIDs('ordinary content warning', attachments)).toEqual([]);
    expect(() => attachmentSpoilerWarning(attachments, ['missing'])).toThrow();
  });
  it('hides all attachments for malformed or newer spoiler formats', () => {
    for (const warning of ['spoiler:attachments:v2:0', 'spoiler:attachments:v1:99',
      'spoiler:attachments:v1:0,0', 'spoiler:attachments:v1:-1']) {
      expect(spoilerAttachmentIDs(warning, ['first', 'second'])).toEqual(['first', 'second']);
    }
  });
});
