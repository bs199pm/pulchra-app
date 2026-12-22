import {highlightCode} from '../../utils/code-syntax';
import {tokenizeMessageMarkers} from '../../utils/message-markdown-tokens';
import {splitEmojiShortcodes} from '../../utils/emoji-shortcodes';
import {channelMentionPalette, MENTION_SPLIT_PATTERN} from '../../utils/message-mentions';

/** The editable subset of PM message markdown. Source markers never enter the DOM. */
export interface MarkdownPart {
  readonly open: string;
  readonly close: string;
  readonly children: readonly MarkdownPart[];
  readonly text?: string;
}

export function parseInline(value: string): MarkdownPart[] {
  const tokens = tokenizeMessageMarkers(value);
  const pairs = new Map<number, number>();
  const stack: {index: number; key: string; tagged: boolean}[] = [];
  tokens.forEach((token, index) => {
    const delimiter = /^(?:\*{1,3}|__|~|\|\|)$/u.test(token);
    const tagged = /^\[(?:\/?(?:shake|wave|explode|bloom)|(?:fg|bg):#[\da-fA-F]{6}|\/(?:fg|bg))\]$/u.test(token);
    if (!delimiter && !tagged) return;
    const closing = token.startsWith('[/');
    const key = tagged ? token.replace(/^\[\/?|\]$/gu, '').split(':')[0] : token;
    const top = stack.at(-1);
    if (top?.key === key && top.tagged === tagged && (!tagged || closing)) {
      pairs.set(top.index, index);
      stack.pop();
    } else if (!closing) stack.push({index, key, tagged});
  });
  const read = (start: number, end: number): MarkdownPart[] => {
    const result: MarkdownPart[] = [];
    for (let index = start; index < end; index++) {
      const close = pairs.get(index);
      if (close !== undefined && close < end) {
        result.push({open: tokens[index], close: tokens[close], children: read(index + 1, close)});
        index = close;
      } else if (tokens[index]) result.push({open: '', close: '', children: [], text: tokens[index]});
    }
    return result;
  };
  return read(0, tokens.length);
}

interface Boundary {readonly node: Node; readonly offset: number; readonly source: number;}
interface Markers {readonly open: string; readonly close: string;}
export interface EditorRange {readonly start: number; readonly end: number;}

/** Owns only DOM created from text nodes and known style tags, never arbitrary HTML. */
export class EditableMarkdown {
  private markers = new WeakMap<Node, Markers>();
  private atoms = new WeakMap<Node, string>();
  private boundaries: Boundary[] = [];
  private source = '';

  constructor(readonly root: HTMLElement,
    private readonly resolveEmoji: (slug: string) => string | undefined = () => undefined,
    private readonly resolveMention: (source: string) => string | undefined = () => undefined,
    private readonly resolveMentionColor: (source: string) => string | undefined = () => undefined,
    private readonly resolveMentionIcon: (source: string) => string | undefined = () => undefined,
    private readonly resolveChannelIcon: (source: string) => HTMLElement | undefined = () => undefined,
    private readonly resolveUserAvatar: (source: string) => HTMLElement | undefined = () => undefined,
    private readonly renderCodeBlock: (body: HTMLElement, language: string, fence: EditorRange) => HTMLElement = body => body) {}

  render(value: string): void {
    // Rebuilding editable spans must not restart the continuous wave on every
    // keystroke or mention refresh. Keep its browser animation timeline.
    const waveStart = this.root.querySelector('.markdown-effect-wave-character')?.getAnimations?.()[0]?.startTime;
    this.markers = new WeakMap();
    this.atoms = new WeakMap();
    const fragment = this.root.ownerDocument.createDocumentFragment();
    const lines = value.replace(/\r\n?/gu, '\n').split('\n');
    let list: HTMLElement | undefined;
    for (let index = 0; index < lines.length; index++) {
      const line = lines[index];
      if (index + 1 < lines.length && /^```(?:[a-zA-Z0-9_+-]+)?\s*$/u.test(line)) {
        list = undefined;
        const code: string[] = [];
        const opening = line;
        const fenceStart = lines.slice(0, index).reduce((length, line) => length + line.length + 1, 0);
        while (index + 1 < lines.length && !/^```\s*$/u.test(lines[index + 1])) code.push(lines[++index]);
        const closing = index + 1 < lines.length ? '\n' + lines[++index] : '';
        const block = this.element('pre');
        block.className = 'spartan-code-block-content min-h-lh min-w-0 overflow-auto font-mono outline-none whitespace-pre text-sm leading-relaxed';
        block.dataset['slot'] = 'code-block-content';
        block.dataset['editorCodeBody'] = '';
        block.spellcheck = false;
        this.markers.set(block, {open: opening + '\n', close: closing});
        const body = code.join('\n');
        for (const token of highlightCode(body, opening.slice(3).trim())) {
          const text = this.root.ownerDocument.createTextNode(token.text);
          if (token.className) {
            const span = this.element('span'); span.className = token.className; span.append(text); block.append(span);
          } else block.append(text);
        }
        // Chromium needs a caret placeholder after a trailing newline in a pre.
        if (!body || body.endsWith('\n')) block.append(this.element('br'));
        fragment.append(this.renderCodeBlock(block, opening.slice(3).trim(), {start: fenceStart, end: fenceStart + opening.length}));
        continue;
      }
      const prefix = /^(?:#{1,6}|-#|[-+*]|\d+\.) (?=\S)/u.exec(line)?.[0] ?? '';
      const heading = /^#{1,6} $/u.test(prefix);
      const item = /^(?:[-+*]|\d+\.) $/u.test(prefix);
      const block = this.element(item ? 'li' : heading ? `h${prefix.length - 1}` : 'div');
      if (prefix === '-# ') block.className = 'markdown-subtext';
      this.markers.set(block, {open: prefix, close: ''});
      this.appendParts(block, parseInline(line.slice(prefix.length)));
      if (!block.hasChildNodes()) block.append(this.element('br'));
      if (item) {
        const tag = /^\d/u.test(prefix) ? 'ol' : 'ul';
        if (list?.tagName.toLowerCase() !== tag) {
          list = this.element(tag);
          list.className = 'markdown-list';
          if (tag === 'ol') list.setAttribute('start', String(parseInt(prefix, 10)));
          fragment.append(list);
        }
        list!.append(block);
      } else { list = undefined; fragment.append(block); }
    }
    // For ordinary typing the browser has already produced the desired DOM.
    // Keep its text nodes and selection. Rich blocks need the new marker and
    // attachment mappings, even when their visible text happens to match.
    const unchangedText = fragment.childNodes.length === this.root.childNodes.length
      && Array.from(fragment.childNodes).every((line, index) =>
        line instanceof HTMLDivElement && !line.hasAttributes() && !line.childElementCount
        && line.isEqualNode(this.root.childNodes[index]));
    if (!unchangedText) this.root.replaceChildren(fragment);
    if (typeof waveStart === 'number') {
      for (const character of this.root.querySelectorAll('.markdown-effect-wave-character')) {
        for (const animation of character.getAnimations()) animation.startTime = waveStart;
      }
    }
    this.read();
    if (this.root.dataset['empty'] !== String(!value)) this.root.dataset['empty'] = String(!value);
  }

  read(): string {
    this.source = '';
    this.boundaries = [];
    const append = (text: string): void => {this.source += text;};
    const active: {markers: Markers; opened: boolean}[] = [];
    const openStyles = (): void => {
      for (const style of active) {
        if (!style.opened) append(style.markers.open);
        style.opened = true;
      }
    };
    const newline = (): void => {
      for (const style of [...active].reverse()) {
        if (style.opened) append(style.markers.close);
        style.opened = false;
      }
      append('\n');
    };
    const walk = (node: Node): void => {
      const emoji = this.atoms.get(node);
      if (emoji) { openStyles(); append(emoji); return; }
      if (node.nodeType === Node.TEXT_NODE) {
        const text = node.textContent ?? '';
        for (let offset = 0; offset <= text.length; offset++) {
          if (offset < text.length && text[offset] !== '\n') openStyles();
          this.boundaries.push({node, offset, source: this.source.length});
          if (offset === text.length) break;
          if (text[offset] === '\n') newline();
          else append(text[offset]);
        }
        return;
      }
      if (!(node instanceof HTMLElement)) return;
      if (node.hasAttribute('data-editor-code-block')) {
        const body = node.querySelector<HTMLElement>('pre[data-editor-code-body]');
        if (body) walk(body);
        return;
      }
      const markers = this.markers.get(node);
      if (node.tagName === 'PRE' && markers) {
        append(markers.open);
        const literal = (part: Node): void => {
          if (part.nodeType === Node.TEXT_NODE) {
            const text = part.textContent ?? '';
            for (let offset = 0; offset <= text.length; offset++) {
              this.boundaries.push({node: part, offset, source: this.source.length});
              if (offset < text.length) append(text[offset]);
            }
            return;
          }
          Array.from(part.childNodes).forEach((child, offset) => {
            this.boundaries.push({node: part, offset, source: this.source.length});
            literal(child);
          });
          this.boundaries.push({node: part, offset: part.childNodes.length, source: this.source.length});
        };
        literal(node);
        append(markers.close);
        return;
      }
      if (markers?.close) active.push({markers, opened: false});
      else if (node.textContent || node.querySelector('.editor-emoji')) append(markers?.open ?? '');
      const children = Array.from(node.childNodes);
      children.forEach((child, offset) => {
        // Native editing can merge or create paragraph blocks.
        const block = child instanceof HTMLElement && (/^(DIV|P|H[1-6]|UL|OL|LI|PRE)$/u.test(child.tagName) || child.hasAttribute('data-editor-code-block'));
        if (block && offset > 0) newline();
        this.boundaries.push({node, offset, source: this.source.length});
        if (child instanceof HTMLBRElement) {
          // A sole/trailing BR is the browser's empty-line caret placeholder.
          if (offset < children.length - 1) newline();
        } else walk(child);
      });
      this.boundaries.push({node, offset: children.length, source: this.source.length});
      if (markers?.close) {
        const style = active.pop();
        if (style?.opened) append(markers.close);
      }
    };
    walk(this.root);
    return this.source;
  }

  selection(): EditorRange | null {
    const selection = this.root.ownerDocument.getSelection();
    if (!selection?.rangeCount) return null;
    const range = selection.getRangeAt(0);
    if (!this.root.contains(range.startContainer) || !this.root.contains(range.endContainer)) return null;
    const sourceAt = (node: Node, offset: number): number =>
      this.boundaries.find(point => point.node === node && point.offset === offset)?.source ?? 0;
    return {start: sourceAt(range.startContainer, range.startOffset), end: sourceAt(range.endContainer, range.endOffset)};
  }

  select(start: number, end = start): void {
    const pointAt = (offset: number): Boundary => {
      // Prefer text positions to element edges: typing continues in the visible style.
      const points = this.boundaries.filter(point => point.node.nodeType === Node.TEXT_NODE);
      const exactText = points.find(point => point.source === offset);
      if (exactText) return exactText;
      const emptyLine = this.boundaries.find(point => point.source === offset && point.node instanceof HTMLElement && point.node.childNodes.length === 1 && point.node.firstChild instanceof HTMLBRElement);
      if (emptyLine) return emptyLine;
      const exactEdge = this.boundaries.find(point => point.source === offset
        && [point.node.childNodes[point.offset - 1], point.node.childNodes[point.offset]]
          .some(node => node && this.atoms.has(node)));
      if (exactEdge) return exactEdge;
      const candidates = points.length ? points : this.boundaries;
      return candidates.reduce((best, point) => Math.abs(point.source - offset) < Math.abs(best.source - offset) ? point : best);
    };
    const from = pointAt(start);
    const to = start === end ? from : pointAt(end);
    const selection = this.root.ownerDocument.getSelection();
    const current = selection?.rangeCount ? selection.getRangeAt(0) : null;
    if (current?.startContainer === from.node && current.startOffset === from.offset &&
        current.endContainer === to.node && current.endOffset === to.offset) return;
    const range = this.root.ownerDocument.createRange();
    range.setStart(from.node, from.offset);
    range.setEnd(to.node, to.offset);
    selection?.removeAllRanges();
    selection?.addRange(range);
  }

  private element(tag: string): HTMLElement {return this.root.ownerDocument.createElement(tag);}

  private appendParts(parent: Node, parts: readonly MarkdownPart[]): void {
    for (const part of parts) {
      if (part.text !== undefined) {
        for (const text of part.text.split(MENTION_SPLIT_PATTERN)) {
          const mention = this.resolveMention(text);
          if (mention !== undefined) {
            const chip = this.element('span');
            chip.className = 'editor-mention';
            chip.contentEditable = 'false';
            chip.dataset['mentionSource'] = text;
            chip.textContent = mention;
            const userAvatar = this.resolveUserAvatar(text);
            if (userAvatar) chip.replaceChildren(userAvatar, mention);
            const channelIcon = this.resolveChannelIcon(text);
            if (channelIcon) chip.replaceChildren('#', channelIcon, mention.slice(1));
            const iconUrl = this.resolveMentionIcon(text);
            if (iconUrl && text.startsWith('<@&')) {
              const icon = this.root.ownerDocument.createElement('img');
              icon.className = 'editor-role-icon';
              icon.src = iconUrl;
              icon.alt = '';
              icon.width = icon.height = 14;
              icon.draggable = false;
              chip.replaceChildren('@', icon, mention.slice(1));
            }
            const palette = channelMentionPalette(this.resolveMentionColor(text));
            if (palette) {
              chip.style.setProperty('--channel-mention-color', palette.color);
              chip.style.setProperty('--channel-mention-background', palette.background);
              chip.style.setProperty('--channel-mention-hover-background', palette.hoverBackground);
            }
            this.atoms.set(chip, text);
            parent.appendChild(chip);
            continue;
          }
          for (const token of splitEmojiShortcodes(text)) {
            const source = token.slug ? this.resolveEmoji(token.slug) : undefined;
            if (source === undefined) {
              parent.appendChild(this.root.ownerDocument.createTextNode(token.text));
            } else {
              const image = this.root.ownerDocument.createElement('img');
              image.className = 'editor-emoji';
              image.alt = token.text;
              image.dataset['emojiSlug'] = token.slug;
              image.contentEditable = 'false';
              image.draggable = false;
              if (source) image.src = source;
              this.atoms.set(image, token.text);
              parent.appendChild(image);
            }
          }
        }
        continue;
      }
      const tag = part.open === '__' ? 'u' : part.open === '**' || part.open === '***' ? 'strong' : part.open === '*' ? 'em' : part.open === '~' ? 'del' : 'span';
      const element = this.element(tag);
      this.markers.set(element, part);
      if (part.open === '***') element.style.fontStyle = 'italic';
      if (part.open === '||') element.className = 'editor-spoiler';
      const color = /^\[(fg|bg):(#[\da-fA-F]{6})\]$/u.exec(part.open);
      if (color) element.style.setProperty(color[1] === 'fg' ? 'color' : 'background-color', color[2]);
      this.appendParts(element, part.children);
      const effect = /^\[(shake|wave|explode|bloom)\]$/u.exec(part.open)?.[1];
      if (effect) {
        element.className = `markdown-effect markdown-effect-${effect}`;
        element.dataset['effect'] = effect;
        if (effect !== 'shake') this.animateCharacters(element, effect);
      }
      parent.appendChild(element);
    }
  }

  private animateCharacters(element: HTMLElement, effect: string): void {
    const walker = this.root.ownerDocument.createTreeWalker(element, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {
      acceptNode: node => this.atoms.has(node.parentNode!) ? NodeFilter.FILTER_REJECT : NodeFilter.FILTER_ACCEPT
    });
    const characters: Node[] = [];
    while (walker.nextNode()) {
      if (walker.currentNode.nodeType === Node.TEXT_NODE || this.atoms.has(walker.currentNode)) characters.push(walker.currentNode);
    }
    let index = 0;
    const directions = [['-0.65em', '-0.5em', '-14deg'], ['-0.15em', '-0.8em', '7deg'], ['0.55em', '-0.55em', '13deg'], ['0.7em', '0.25em', '10deg'], ['-0.5em', '0.35em', '-9deg'], ['0.2em', '0.55em', '6deg']];
    const segmenter = new Intl.Segmenter(undefined, {granularity: 'grapheme'});
    const createCharacter = (): HTMLElement => {
      const span = this.element('span');
      span.className = `markdown-effect-${effect}-character`;
      const delay = effect === 'wave' ? -index * 70 : effect === 'bloom' ? index * 45 : Math.min(index * 30, 360);
      span.style.setProperty('--markdown-effect-delay', `${delay}ms`);
      if (effect === 'explode') {
        const [x, y, rotation] = directions[index % directions.length];
        span.style.setProperty('--markdown-explode-x', x);
        span.style.setProperty('--markdown-explode-y', y);
        span.style.setProperty('--markdown-explode-rotation', rotation);
      }
      return span;
    };
    for (const node of characters) {
      if (this.atoms.has(node)) {
        // Keep the original atomic node and its trusted shortcode mapping.
        const span = createCharacter();
        node.parentNode?.replaceChild(span, node);
        span.appendChild(node);
        index++;
        continue;
      }
      const fragment = this.root.ownerDocument.createDocumentFragment();
      for (const {segment} of segmenter.segment(node.textContent ?? '')) {
        if (/\s/u.test(segment)) fragment.append(this.root.ownerDocument.createTextNode(segment));
        else {
          const span = createCharacter();
          span.textContent = segment;
          fragment.append(span);
        }
        index++;
      }
      node.parentNode?.replaceChild(fragment, node);
    }
  }
}
