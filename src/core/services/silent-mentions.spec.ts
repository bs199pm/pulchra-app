import {attachmentSpoilerWarning, spoilerAttachmentIDs} from './attachment-spoilers';
import {forwardedCopyWarning} from './forwarded-message';
import {hasSilentMentions, silentMentionWarning} from './silent-mentions';

describe('silent community message metadata', () => {
  it('preserves attachment spoilers through silent sends and forwarding', () => {
    const warning = silentMentionWarning(attachmentSpoilerWarning(['one', 'two'], ['two']), true);
    expect(hasSilentMentions(warning)).toBe(true);
    expect(spoilerAttachmentIDs(warning, ['one', 'two'])).toEqual(['two']);
    expect(spoilerAttachmentIDs(forwardedCopyWarning(warning), ['one', 'two'])).toEqual(['two']);
    expect(hasSilentMentions(forwardedCopyWarning(warning))).toBe(false);
  });
});
