import {tokenizeMessageMarkers} from '../../utils/message-markdown-tokens';

interface Piece {
  readonly text: string;
  readonly selected: boolean;
}

interface Token {
  readonly text: string;
  readonly start: number;
  readonly key?: string;
  readonly kind?: 'delimiter' | 'open' | 'close';
}

/** Edit PM's supported formatting syntax without converting mentions, URLs or
 * literal markup to display text. Unmatched markers remain literal, just as in PM.
 */
export function clearMessageFormatting(value: string, start: number, end: number): {
  readonly text: string;
  readonly caret: number;
  readonly selectionStart: number;
} {
  start = Math.max(0, Math.min(start, value.length));
  end = Math.max(start, Math.min(end, value.length));
  if (start === end) return {text: value, selectionStart: start, caret: end};

  const splitText = (text: string, offset: number): Piece[] => {
    const from = Math.max(0, Math.min(text.length, start - offset));
    const to = Math.max(from, Math.min(text.length, end - offset));
    return [
      {text: text.slice(0, from), selected: false},
      {text: text.slice(from, to), selected: true},
      {text: text.slice(to), selected: false},
    ].filter(piece => piece.text.length > 0);
  };

  const pieces: Piece[] = [];
  let offset = 0;
  // PM parses inline styles independently on each line. Keep original line endings.
  for (const line of value.split(/(\r\n|\r|\n)/u)) {
    const heading = /^((?:#{1,6}|-#|[-+*]|\d+\.) )(?=\S)/u.exec(line)?.[0] ?? '';
    const headingSelected = heading.length > 0 && start < offset + line.length && end > offset;
    if (!headingSelected && heading) pieces.push({text: heading, selected: false});
    const body = line.slice(heading.length);
    const bodyOffset = offset + heading.length;
    const tokens: Token[] = [];
    let consumed = 0;
    // These are the exact marker runs and paired tags accepted by PM's formatter.
    for (const text of tokenizeMessageMarkers(body)) {
      const index = consumed;
      const position = bodyOffset + index;
      if (/^(?:\*{1,3}|__|~|\|\|)$/u.test(text)) {
        tokens.push({text, start: position, key: text, kind: 'delimiter'});
      } else if (/^\[(?:\/?(?:shake|wave|explode|bloom)|(?:fg|bg):#[\da-fA-F]{6}|\/(?:fg|bg))\]$/u.test(text)) {
        tokens.push({text, start: position, key: text.replace(/^\[\/?|\]$/gu, '').split(':')[0], kind: text.startsWith('[/') ? 'close' : 'open'});
      } else {
        tokens.push({text, start: position});
      }
      consumed = index + text.length;
    }
    if (consumed < body.length) tokens.push({text: body.slice(consumed), start: bodyOffset + consumed});

    const pairs = new Map<number, number>();
    const stack: number[] = [];
    tokens.forEach((token, index) => {
      if (!token.kind) return;
      const openIndex = stack.at(-1);
      const open = openIndex === undefined ? undefined : tokens[openIndex];
      if (openIndex !== undefined && open !== undefined && open.key === token.key && (
        (token.kind === 'delimiter' && open.kind === 'delimiter') ||
        (token.kind === 'close' && open.kind === 'open')
      )) {
        pairs.set(openIndex, index);
        stack.pop();
      } else if (token.kind !== 'close') {
        stack.push(index);
      }
    });

    const render = (from: number, to: number): Piece[] => {
      const result: Piece[] = [];
      for (let index = from; index < to;) {
        const token = tokens[index];
        const closeIndex = pairs.get(index);
        if (closeIndex === undefined || closeIndex >= to) {
          result.push(...splitText(token.text, token.start));
          index++;
          continue;
        }
        const close = tokens[closeIndex];
        const content = render(index + 1, closeIndex);
        if (!content.some(piece => piece.selected)) {
          result.push({text: token.text, selected: false}, ...content, {text: close.text, selected: false});
        } else {
          // Reopen the style around unselected portions on either side. This
          // also handles selections inside nested colors, effects and emphasis.
          for (const piece of mergePieces(content)) {
            result.push(piece.selected ? piece : {text: token.text + piece.text + close.text, selected: false});
          }
        }
        index = closeIndex + 1;
      }
      return result;
    };
    pieces.push(...render(0, tokens.length));
    offset += line.length;
  }

  let text = '';
  let caret = 0;
  let selectionStart: number | undefined;
  for (const piece of pieces) {
    if (piece.selected) selectionStart ??= text.length;
    text += piece.text;
    if (piece.selected) caret = text.length;
  }
  return {text, selectionStart: selectionStart ?? Math.min(start, text.length), caret: caret || Math.min(end, text.length)};
}

function mergePieces(pieces: readonly Piece[]): Piece[] {
  const result: Piece[] = [];
  for (const piece of pieces) {
    const previous = result.at(-1);
    if (previous?.selected === piece.selected) {
      result[result.length - 1] = {text: previous.text + piece.text, selected: piece.selected};
    } else {
      result.push(piece);
    }
  }
  return result;
}
