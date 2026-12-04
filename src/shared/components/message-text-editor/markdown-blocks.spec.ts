import {EditableMarkdown} from './editable-markdown';
import {markdownToHtml} from '@core/utils/markdown.utils';

describe('message markdown blocks', () => {
  it.each([
    '```', '__under__', '- first\n- second', '3. first\n4. second', '-# small',
    'before\n- one\n- two\nafter',
    'before\n```ts\n**literal** <script>\n\nlast\n```\nafter',
    '```\n\n```', '```\nunfinished',
  ])('round trips source and selection: %s', source => {
    const root = document.createElement('div');
    document.body.append(root);
    try {
      const model = new EditableMarkdown(root);
      model.render(source);
      expect(model.read()).toBe(source);
      expect(root.querySelector('script')).toBeNull();
      const text = root.querySelector('pre')?.firstChild ?? root.querySelector('u')?.firstChild;
      if (text?.textContent) {
        const offset = source.indexOf(text.textContent);
        model.select(offset, offset + text.textContent.length);
        expect(document.getSelection()?.toString()).toBe(text.textContent);
      }
    } finally {root.remove();}
  });
  it('maps a caret after inserted code text to its source offset', () => {
    const root = document.createElement('div'); document.body.append(root);
    try {
      const model = new EditableMarkdown(root); model.render('```\nfirst line\n');
      const pre = root.querySelector('pre')!;
      const range = document.createRange(); range.setStart(pre, 1); range.collapse(true);
      document.getSelection()!.removeAllRanges(); document.getSelection()!.addRange(range);
      expect(model.selection()).toEqual({start: 15, end: 15});
    } finally {root.remove();}
  });
  it('escapes code and leaves unmatched underline literal', () => {
    expect(markdownToHtml('```\n__x__ <script>\n```')).toContain('__x__ &lt;script&gt;');
    expect(markdownToHtml('__unclosed')).toBe('__unclosed');
  });
});
