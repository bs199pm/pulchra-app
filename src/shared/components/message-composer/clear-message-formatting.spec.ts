import {markdownToHtml} from '@core/utils/markdown.utils';
import {clearMessageFormatting} from './clear-message-formatting';

describe('Clear selected message formatting', () => {
  it('removes all supported styles and headings without trimming text or line breaks', () => {
    const text = '  **bold *italic* text** ~strike~ ||secret|| [fg:#112233]red[/fg] [bg:#445566]highlight[/bg]\r\n'
      + '# Heading\r\n[shake]shake[/shake] [wave]wave[/wave] [explode]explode[/explode] [bloom]bloom[/bloom]  ';
    expect(clearMessageFormatting(text, 0, text.length).text).toBe(
      '  bold italic text strike secret red highlight\r\nHeading\r\nshake wave explode bloom  ',
    );
  });

  it('clears a word inside nested styles and keeps surrounding words bold', () => {
    const text = '**before [fg:#112233]*target*[/fg] after**';
    const start = text.indexOf('target');
    const cleared = clearMessageFormatting(text, start, start + 6);
    expect(cleared.text).toBe('**before **target** after**');
    expect(markdownToHtml(cleared.text)).toBe('<strong>before </strong>target<strong> after</strong>');
    expect(cleared.caret).toBe('**before **target'.length);
    expect(cleared.text.slice(cleared.selectionStart, cleared.caret)).toBe('target');
  });

  it.each([
    ['**', '**'], ['*', '*'], ['***', '***'], ['~', '~'], ['||', '||'],
    ['[fg:#112233]', '[/fg]'], ['[bg:#445566]', '[/bg]'],
    ['[shake]', '[/shake]'], ['[wave]', '[/wave]'],
    ['[explode]', '[/explode]'], ['[bloom]', '[/bloom]'],
  ])('clears only the selected middle of %s formatting', (open, close) => {
    const text = `${open}abc${close}`;
    const cleared = clearMessageFormatting(text, open.length + 1, open.length + 2);
    expect(cleared.text).toBe(`${open}a${close}b${open}c${close}`);
  });

  it('clears multiple formatted spans and removes headings only on selected lines', () => {
    const text = '## One **word** and [wave]two[/wave]\n# Keep';
    const start = text.indexOf('word');
    const cleared = clearMessageFormatting(text, start, text.indexOf('\n'));
    expect(cleared.text).toBe('One word and two\n# Keep');
  });

  it.each([
    '  ordinary text\n\n',
    'unmatched **text and [wave]text',
    '****literal**** ~~literal~~ |literal|',
    '<img src=x onerror="alert(1)"> &lt;literal&gt;',
    '<@12345678-1234-1234-1234-123456789abc> <#12345678-1234-1234-1234-123456789abc> <@&admin>',
    'https://static.klipy.com/example/image.gif',
  ])('preserves literal content: %s', text => {
    expect(clearMessageFormatting(text, 0, text.length).text).toBe(text);
  });

  it('does not alter a message when there is no selection', () => {
    expect(clearMessageFormatting('**word**', 3, 3)).toEqual({text: '**word**', selectionStart: 3, caret: 3});
  });
});
