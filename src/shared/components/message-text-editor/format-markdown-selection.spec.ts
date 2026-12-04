import {formatMarkdownSelection} from './format-markdown-selection';
import {markdownToHtml} from '@core/utils/markdown.utils';
import {EditableMarkdown} from './editable-markdown';

describe('visual formatting across style boundaries', () => {
  it('keeps the same selected word through consecutive styles and toggling', () => {
    let value = 'before target after', start = 7, end = 13;
    for (const marker of ['**', '~', '**']) {
      const result = formatMarkdownSelection(value, start, end, marker, marker);
      expect(result.text.slice(result.selectionStart, result.caret)).toBe('target');
      value = result.text; start = result.selectionStart; end = result.caret;
    }
    expect(value).toBe('before ~target~ after');
  });
  it('preserves visible text when extending or toggling every style across another style', () => {
    const styles = [['**', '**'], ['*', '*'], ['***', '***'], ['~', '~'], ['||', '||'], ['[wave]', '[/wave]'], ['[fg:#123456]', '[/fg]']];
    for (const [outer, outerClose] of styles) {
      const source = `a${outer}bc${outerClose}d`;
      for (const [open, close] of styles.filter(style => style[0] !== '***')) {
        const result = formatMarkdownSelection(source, source.indexOf('bc') + 1, source.length, open, close);
        const editor = document.createElement('div');
        new EditableMarkdown(editor).render(result.text);
        const sent = new DOMParser().parseFromString(markdownToHtml(result.text), 'text/html').body;
        expect(editor.textContent, result.text).toBe('abcd');
        expect(sent.textContent, result.text).toBe('abcd');
      }
    }
  });

  it.each([
    ['**bold** plain', 4, 12, '*', '*', 'ld pla'],
    ['***both*** more', 5, 15, '*', '*', 'both more'],
    ['**first second**', 2, 7, '*', '*', 'first'],
    ['[fg:#123456]color[/fg] plain', 15, 28, '**', '**', 'or plain'],
  ])('keeps editor and sent formatting identical for %s', (source, start, end, open, close, styled) => {
    const result = formatMarkdownSelection(source, start, end, open, close);
    const editor = document.createElement('div');
    const model = new EditableMarkdown(editor);
    model.render(result.text);
    const sent = new DOMParser().parseFromString(markdownToHtml(result.text), 'text/html').body;
    expect(editor.textContent).toBe(sent.textContent);
    expect(editor.querySelectorAll(open === '*' ? 'em' : 'strong').length).toBeGreaterThan(0);
    expect(Array.from(sent.querySelectorAll(open === '*' ? 'em' : 'strong')).map(node => node.textContent).join('')).toBe(styled);
    expect(model.read()).toBe(result.text);
  });
});
