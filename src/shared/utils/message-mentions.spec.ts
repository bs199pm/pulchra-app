import {channelMentionPalette, communityMentionIDs, mentionQueryAt} from './message-mentions';
import Color from 'colorjs.io';
import {markdownToHtml, markdownToPlainText} from '@core/utils/markdown.utils';

describe('community mentions', () => {
  it('preserves custom text colors and provides readable normal and hover fills across the RGB gamut', () => {
    const colors = ['#282524', '#e5dad7', '#000000', '#ffffff', '#777777', '#60a5fa', '#e879f9'];
    for (const r of [0, 32, 64, 96, 128, 160, 192, 224, 255]) {
      for (const g of [0, 32, 64, 96, 128, 160, 192, 224, 255]) {
        for (const b of [0, 32, 64, 96, 128, 160, 192, 224, 255]) {
          colors.push('#' + [r, g, b].map(value => value.toString(16).padStart(2, '0')).join(''));
        }
      }
    }
    for (const color of colors) {
      const palette = channelMentionPalette(color)!;
      expect(palette.color).toBe(color);
      for (const fill of [palette.background, palette.hoverBackground]) {
        expect(fill).toMatch(/^#[0-9a-f]{6}$/);
        expect(Color.contrast(color, fill, 'WCAG21'), `${color} on ${fill}`).toBeGreaterThanOrEqual(4.5);
      }
    }
    for (const invalid of [undefined, null, 'red', 'url(x)', '#12345680']) expect(channelMentionPalette(invalid)).toBeUndefined();
  });
  const user = `profile05_${'a'.repeat(64)}`;
  const channel = `channel05_${'b'.repeat(64)}`;
  it('renders native role IDs with safe names and does not turn them into profile notification targets', () => {
    const id = '1'.repeat(64), text = `<@&${id}>`;
    const html = markdownToHtml(text, undefined, undefined, () => 'Team <script>', () => '#12ab34');
    expect(html).toContain(`data-role-id="${id}"`);
    expect(html).toContain('@Team &lt;script&gt;');
    expect(html).toContain('--role-mention-color:#12AB34');
    expect(markdownToPlainText(text, undefined, undefined, () => 'Team')).toBe('@Team');
    expect(markdownToHtml(text)).toContain('@Unknown role');
    expect(communityMentionIDs(text)).toEqual([]);
  });
  it('supports bare triggers, multiword channel names and completed names', () => {
    expect(mentionQueryAt('@', 1)).toMatchObject({kind: '@', query: '', start: 0, end: 1});
    expect(mentionQueryAt('Go to #Another channel', 22)).toMatchObject({kind: '#', query: 'Another channel'});
    expect(mentionQueryAt('Hi @Alice! ', 11)).toMatchObject({query: 'Alice', start: 3, end: 9, completed: true});
  });
  it.each(['alice@example.com', 'https://example.com/#channel', '\\@Alice', '`@Alice', `<@${user}>`])('does not suggest inside %s', value => {
    expect(mentionQueryAt(value, value.length)).toBeNull();
  });
  it('renders both native mention types safely and keeps unknown channel names private', () => {
    const text = `<@${user}> <#${channel}>`;
    const html = markdownToHtml(text, () => 'Alice <script>', () => 'General');
    expect(html).toContain(`data-user-id="${user}"`);
    expect(html).toContain('>Alice &lt;script&gt;');
    expect(html).toContain(`data-channel-id="${channel}"`);
    expect(markdownToPlainText(text, () => 'Alice', () => 'General')).toBe('Alice #General');
    expect(markdownToHtml(text)).toContain('#private channel');
    expect(communityMentionIDs(`${text} <@${user}>`)).toEqual([user]);
  });
});
