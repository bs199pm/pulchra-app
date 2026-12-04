import {highlightCode, highlightedCodeLines} from './code-syntax';

describe('bundled code syntax', () => {
  it.each(['bash', 'sh', 'powershell', 'js', 'ts', 'jsx', 'tsx', 'python', 'html', 'css', 'scss', 'json', 'sql', 'rust', 'go', 'java', 'c', 'cpp', 'csharp', 'yaml', 'markdown'])('preserves literal source for %s', language => {
    const source = 'const value = 42; // comment\n<script>"literal"</script>\n\n';
    expect(highlightCode(source, language).map(token => token.text).join('')).toBe(source);
    expect(highlightedCodeLines(source, language).map(line => line.map(token => token.text).join('')).join('\n')).toBe(source);
  });
  it('shares semantic colors across languages', () => {
    for (const [language, source] of [['js', 'const value = "hello"; // comment'], ['python', 'return "hello" # comment']]) {
      const tokens = highlightCode(source, language);
      expect(tokens.some(token => token.className === 'code-token-keyword')).toBe(true);
      expect(tokens.some(token => token.className === 'code-token-string')).toBe(true);
      expect(tokens.some(token => token.className === 'code-token-comment')).toBe(true);
    }
  });
  it.each(['', 'text', 'unknown'])('keeps %s unhighlighted', language => {
    expect(highlightCode('const x = 1;', language)).toEqual([{text: 'const x = 1;', className: ''}]);
  });
});
