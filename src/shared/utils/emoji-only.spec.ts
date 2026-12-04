import {isEmojiOnly} from './emoji-only';

describe('emoji-only messages', () => {
  const known = (slug: string) => ['rocket', 'custom_cat'].includes(slug);
  it.each(['😀', ' 👨‍👩‍👧‍👦 👍🏽 🇬🇧 1️⃣\n', ':rocket:', ':custom_cat: 😀 :rocket:'])('recognizes %s', value => {
    expect(isEmojiOnly(value, known)).toBe(true);
  });
  it.each(['', ' \n ', 'hello 😀', '😀!', '123', ':missing:', '\\:rocket:', '`😀`', '**:rocket:**', 'https://example.com/:rocket:'])('does not enlarge %s', value => {
    expect(isEmojiOnly(value, known)).toBe(false);
  });
});
