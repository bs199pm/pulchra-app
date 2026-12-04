import {forwardedCopyWarning, forwardedSource, isForwardedCopy, originalContentWarning} from './forwarded-message';
import {spoilerAttachmentIDs} from './attachment-spoilers';

const source = {userID: `profile05_${'a'.repeat(64)}`, channelID: `channel05_${'b'.repeat(64)}`,
  messageID: `post05_${'c'.repeat(64)}`, createdAtMs: 1788964200123, displayName: 'Alice'};

describe('durable forwarded attribution', () => {
  it('round trips original attribution and spoilers through a serialized post and repeated forwards', () => {
    const warning = forwardedCopyWarning('spoiler:attachments:v1:1', source);
    const restored: {content_warning: string} = JSON.parse(JSON.stringify({content_warning: warning}));
    expect(forwardedSource(restored.content_warning)).toEqual(source);
    expect(isForwardedCopy(warning)).toBe(true);
    expect(originalContentWarning(warning)).toBe('spoiler:attachments:v1:1');
    expect(spoilerAttachmentIDs(warning, ['a', 'b'])).toEqual(['b']);
    expect(forwardedCopyWarning(warning, {...source, displayName: 'Forwarder'})).toBe(warning);
    // An older renderer strips only the existing v1 prefix. Its spoiler parser
    // rejects the extension and hides all attachments, never revealing spoilers.
    expect(spoilerAttachmentIDs(warning.slice('forwarded:copy:v1:'.length), ['a', 'b'])).toEqual(['a', 'b']);
  });

  it('keeps legacy copies source-less rather than inventing an original author', () => {
    const legacy = forwardedCopyWarning(null);
    expect(forwardedCopyWarning(legacy, source)).toBe(legacy);
    expect(forwardedSource(legacy)).toBeUndefined();
  });

  it('bounds UTF-8 display snapshots without changing IDs, timestamps or spoiler choices', () => {
    const warning = forwardedCopyWarning('spoiler:attachments:v1:0', {...source, displayName: '🌸'.repeat(500)});
    expect(new TextEncoder().encode(warning).length).toBeLessThanOrEqual(512);
    expect(forwardedSource(warning)).toMatchObject({userID: source.userID, channelID: source.channelID,
      messageID: source.messageID, createdAtMs: source.createdAtMs});
    expect(forwardedSource(warning)?.displayName).not.toContain('\ufffd');
    expect(spoilerAttachmentIDs(warning, ['a'])).toEqual(['a']);
  });

  it('rejects malformed source references and fails closed for their attachments', () => {
    const warning = forwardedCopyWarning(null, source);
    for (const invalid of [warning.replace('profile05_', 'invalid05_'), warning.slice(0, -1), warning + 'junk']) {
      expect(forwardedSource(invalid)).toBeUndefined();
      expect(spoilerAttachmentIDs(invalid, ['a', 'b'])).toEqual(['a', 'b']);
      expect(() => forwardedCopyWarning(invalid, source)).toThrow();
    }
    expect(() => forwardedCopyWarning(null, {...source, createdAtMs: NaN})).toThrow();
  });
});
