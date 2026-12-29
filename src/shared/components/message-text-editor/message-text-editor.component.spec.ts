import {onTestFinished} from 'vitest';
import {MentionUserAvatars} from '../user-display/mention-user-avatars';
import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {CommunityEmojiService} from '@core/services/community-emoji.service';
import {MessageTextEditor} from './message-text-editor.component';
import {EditableMarkdown} from './editable-markdown';
import {markdownToHtml} from '@core/utils/markdown.utils';
import {channelMentionPalette} from '../../utils/message-mentions';

describe('rich message editor', () => {
  it('keeps the browser text node and caret through native input and the draft echo', async () => {
    const {root, fixture, value} = await setup('helo');
    root.focus();
    const text = root.firstChild!.firstChild as Text;
    select(text, 2);
    root.dispatchEvent(new InputEvent('beforeinput', {inputType: 'insertText'}));
    text.insertData(2, 'l');
    select(text, 3);
    const selection = document.getSelection()!;
    const range = selection.getRangeAt(0);
    root.dispatchEvent(new InputEvent('input', {inputType: 'insertText'}));
    expect(value()).toBe('hello');
    fixture.componentRef.setInput('value', value());
    await fixture.whenStable();
    expect(root.firstChild!.firstChild).toBe(text);
    expect(selection.getRangeAt(0)).toBe(range);
    expect(selection.anchorOffset).toBe(3);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true}));
    expect(value()).toBe('helo');
    expect(selection.anchorOffset).toBe(2);
  });

  it('renders Unicode as images while copying and sending the original characters', async () => {
    const source = '😍👍🏽';
    const {root, editor, value} = await setup(source);
    expect([...root.querySelectorAll('img')].map(image => image.getAttribute('src')))
      .toEqual(['/twemoji/svg/1f60d.svg', '/twemoji/svg/1f44d-1f3fd.svg']);
    select(root.firstChild!, 0, 2);
    const setData = vi.fn();
    const copy = new Event('copy', {bubbles: true, cancelable: true});
    Object.defineProperty(copy, 'clipboardData', {value: {setData}});
    root.dispatchEvent(copy);
    expect(setData).toHaveBeenCalledWith('text/plain', source);
    expect(value()).toBe(source);
    let submitted = '';
    editor.submit.subscribe(text => submitted = text);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    expect(submitted).toBe(source);
  });
  it('does not restore a stale editor selection after focus moves to another control', async () => {
    const {root, fixture, value} = await setup('Keep this draft');
    const button = document.createElement('button');
    document.body.append(button);
    const restoreSelection = vi.spyOn(EditableMarkdown.prototype, 'select');
    try {
      root.focus();
      select(root.firstChild!.firstChild!, 4);
      button.focus();
      // Chromium retains the contenteditable selection after a menu takes focus.
      // jsdom moves it to the button, so restore that browser state explicitly.
      select(root.firstChild!.firstChild!, 4);
      expect(document.getSelection()?.anchorNode).toBe(root.firstChild!.firstChild);
      fixture.componentRef.setInput('mentionUsers', [{userID: 'someone', displayName: 'Someone'}]);
      await fixture.whenStable();
      expect(restoreSelection).not.toHaveBeenCalled();
      expect(document.activeElement).toBe(button);
      expect(root.textContent).toBe('Keep this draft');
      expect(value()).toBe('Keep this draft');
    } finally {
      restoreSelection.mockRestore();
      button.remove();
    }
  });

  it('preserves the caret when mention labels refresh while the editor has focus', async () => {
    const {root, fixture} = await setup('Keep this draft');
    root.focus();
    select(root.firstChild!.firstChild!, 4);
    fixture.componentRef.setInput('mentionUsers', [{userID: 'someone', displayName: 'Someone'}]);
    await fixture.whenStable();
    expect(document.activeElement).toBe(root);
    expect(document.getSelection()?.anchorOffset).toBe(4);
    expect(document.getSelection()?.anchorNode).toBe(root.firstChild!.firstChild);
  });

  it('updates channel mention color without changing its canonical source', async () => {
    const channelID = `scope_${'b'.repeat(51)}a`;
    const source = `<#${channelID}>`;
    const {root, fixture, value} = await setup(source);
    for (const color of ['#e879f9', '#282524', null, 'url(https://example.com)']) {
      fixture.componentRef.setInput('mentionChannels', [{channelID, name: 'General', mentionColor: color}]);
      await fixture.whenStable();
      const chip = root.querySelector<HTMLElement>('.editor-mention')!;
      expect(chip.textContent).toBe('#General');
      const palette = channelMentionPalette(color);
      expect(chip.style.getPropertyValue('--channel-mention-color')).toBe(palette?.color ?? '');
      expect(chip.style.getPropertyValue('--channel-mention-background')).toBe(palette?.background ?? '');
      expect(chip.style.getPropertyValue('--channel-mention-hover-background')).toBe(palette?.hoverBackground ?? '');
      expect(chip.dataset['mentionSource']).toBe(source);
      expect(value()).toBe(source);
    }
  });
  it.each(['12345678-1234-4234-8234-123456789012', `pid_${'a'.repeat(51)}a`])('preserves %s mentions as atoms through effects, copy, edits and undo', async (id) => {
    const source = `[explode]<@${id}>![/explode]`;
    const avatar = vi.spyOn(MentionUserAvatars.prototype, 'get').mockImplementation(() => document.createElement('span'));
    onTestFinished(() => avatar.mockRestore());
    const {root, fixture, value} = await setup(source, [{userID: id, displayName: 'Alex'}]);
    await fixture.whenStable();
    const chip = root.querySelector<HTMLElement>('.editor-mention')!;
    expect(chip.textContent).toBe('Alex');
    expect(chip.contentEditable).toBe('false');
    expect(root.querySelectorAll('.markdown-effect-explode-character')).toHaveLength(2);
    expect(chip.querySelector('.markdown-effect-explode-character')).toBeNull();
    const effect = root.querySelector<HTMLElement>('[data-effect="explode"]')!;
    select(effect, 0, 1);
    const setData = vi.fn();
    const event = new Event('copy', {bubbles: true, cancelable: true});
    Object.defineProperty(event, 'clipboardData', {value: {setData}});
    root.dispatchEvent(event);
    expect(setData).toHaveBeenCalledWith('text/plain', `<@${id}>`);
    select(effect.lastChild!.firstChild!, 1);
    type(root, '?');
    expect(value()).toBe(`[explode]<@${id}>!?[/explode]`);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true}));
    expect(value()).toBe(source);
    expect(root.querySelector('.editor-mention')?.textContent).toBe('Alex');
  });
  it.each([['wave', '-70ms'], ['explode', '30ms'], ['bloom', '45ms']])('animates emoji atoms with %s and keeps their editable source', async (effect, delay) => {
    const source = `[${effect}]A:rocket:B[/${effect}]`;
    const {root, value} = await setup(source);
    const characters = root.querySelectorAll<HTMLElement>(`.markdown-effect-${effect}-character`);
    expect(characters).toHaveLength(3);
    expect(characters[1].querySelector('img')?.getAttribute('alt')).toBe(':rocket:');
    expect(characters[1].style.getPropertyValue('--markdown-effect-delay')).toBe(delay);
    select(characters[2].firstChild!, 1);
    type(root, '!');
    expect(value()).toBe(`[${effect}]A:rocket:B![/${effect}]`);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true}));
    expect(value()).toBe(source);
    expect(root.querySelector(`.markdown-effect-${effect}-character img`)).not.toBeNull();
  });
  it('updates community emoji images without losing a draft, selection or undo history', async () => {
    const id = `ce_${'a'.repeat(28)}`;
    const entries = signal([{id, name: 'Happy_Cat42'}]);
    const images = signal(new Map<string, string>());
    TestBed.configureTestingModule({providers: [{provide: CommunityEmojiService,
      useValue: {entries, images, imageUrl: (key: string) => images().get(key) ?? ''}}]});
    const {root, value, fixture} = await setup(':Happy_Cat42:');
    select(root.firstChild!, 1);
    type(root, '!');
    images.set(new Map([[id, 'data:image/png;base64,aWNvbg==']]));
    await fixture.whenStable();
    expect(root.querySelector('img')?.getAttribute('src')).toBe('data:image/png;base64,aWNvbg==');
    type(root, '?');
    expect(value()).toBe(':Happy_Cat42:!?');
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true}));
    expect(value()).toBe(':Happy_Cat42:!');
    entries.set([]);
    images.set(new Map());
    await fixture.whenStable();
    expect(root.querySelector('img')).toBeNull();
    expect(root.textContent).toBe(':Happy_Cat42:!');
  });
  it('turns a completed shortcode into an atomic emoji while preserving source, caret, copy and undo', async () => {
    const {root, value} = await setup('Hi :rocket');
    select(root.firstChild!.firstChild!, 'Hi :rocket'.length);
    type(root, ':');
    expect(root.querySelector('img')?.getAttribute('src')).toBe('/twemoji/svg/1f680.svg');
    expect(value()).toBe('Hi :rocket:');
    type(root, '!');
    expect(value()).toBe('Hi :rocket:!');
    const line = root.firstChild!;
    select(line, 1, 2);
    const setData = vi.fn();
    const event = new Event('copy', {bubbles: true, cancelable: true});
    Object.defineProperty(event, 'clipboardData', {value: {setData}});
    root.dispatchEvent(event);
    expect(setData).toHaveBeenCalledWith('text/plain', ':rocket:');
    type(root, '');
    expect(value()).toBe('Hi !');
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true}));
    expect(value()).toBe('Hi :rocket:!');
    expect(root.querySelectorAll('img')).toHaveLength(1);
  });

  it('round-trips styled, adjacent, unknown and literal emoji shortcodes', async () => {
    const source = '# :rocket:\n**:rocket::heart:** :unknown: `:rocket:` \\:rocket: https://example.com/:rocket:';
    const {root, editor} = await setup(source);
    expect(root.querySelectorAll('img')).toHaveLength(3);
    let submitted = '';
    editor.submit.subscribe(value => submitted = value);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    expect(submitted).toBe(source);
  });
  async function setup(value = '', users: {userID: string, displayName: string}[] = []) {
    const fixture = TestBed.createComponent(MessageTextEditor);
    fixture.componentRef.setInput('mentionUsers', users);
    fixture.componentRef.setInput('value', value);
    await fixture.whenStable();
    const root = fixture.nativeElement.querySelector('[role="textbox"]') as HTMLElement;
    const editor = fixture.componentInstance;
    let emitted = value;
    editor.valueChange.subscribe(value => emitted = value);
    return {fixture, root, editor, value: () => emitted};
  }
  function select(node: Node, start: number, end = start) {
    const range = document.createRange();
    range.setStart(node, start);
    range.setEnd(node, end);
    const selection = document.getSelection()!;
    selection.removeAllRanges();
    selection.addRange(range);
  }
  function type(root: HTMLElement, text: string) {
    root.dispatchEvent(new InputEvent('beforeinput', {inputType: 'insertText', bubbles: true}));
    const selection = document.getSelection()!;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const node = document.createTextNode(text);
    range.insertNode(node);
    select(node, text.length);
    root.dispatchEvent(new InputEvent('input', {inputType: 'insertText', bubbles: true}));
  }

  it('renders every toolbar style as editable text and preserves the sent source', async () => {
    const source = '# **Bold** *italic* ~strike~ ||spoiler||\n[fg:#123456][bg:#ABCDEF]color[/bg][/fg] ' +
      '[shake]shake[/shake] [wave]wave[/wave] [explode]explode[/explode] [bloom]bloom[/bloom]';
    const {root, editor} = await setup(source);
    expect(root.textContent).toBe('Bold italic strike spoilercolor shake wave explode bloom');
    expect(root.querySelector('h1 strong')?.textContent).toBe('Bold');
    expect(root.querySelector('em')?.textContent).toBe('italic');
    expect(root.querySelector('del')?.textContent).toBe('strike');
    expect(root.querySelector('.editor-spoiler')?.textContent).toBe('spoiler');
    expect(root.querySelectorAll('[data-effect]')).toHaveLength(4);
    let sent = '';
    editor.submit.subscribe(value => sent = value);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', bubbles: true}));
    expect(sent).toBe(source);
  });

  it('keeps the caret and style when inserting, deleting, undoing and redoing', async () => {
    const {root, value} = await setup('**hello**');
    select(root.querySelector('strong')!.firstChild!, 2, 4);
    type(root, 'y');
    expect(root.textContent).toBe('heyo');
    expect(value()).toBe('**heyo**');
    expect(document.getSelection()?.anchorNode?.textContent).toBe('heyo');
    expect(document.getSelection()?.anchorOffset).toBe(3);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true}));
    expect(root.textContent).toBe('hello');
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, shiftKey: true, bubbles: true}));
    expect(root.textContent).toBe('heyo');
  });

  it('maps a visual selection inside nested styling to source indices', async () => {
    const source = '[wave]**hello**[/wave]';
    const {root, editor} = await setup(source);
    const nodes = root.querySelectorAll('.markdown-effect-wave-character');
    const range = document.createRange();
    range.setStart(nodes[1].firstChild!, 0);
    range.setEnd(nodes[3].firstChild!, 1);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    let selected: unknown;
    editor.editorSelectionChange.subscribe(value => selected = value);
    editor.emitSelectionChange();
    expect(selected).toEqual({value: source, selectionStart: source.indexOf('hello') + 1, selectionEnd: source.indexOf('hello') + 4});
  });

  it('keeps new lines editable and continues formatting across Shift+Enter', async () => {
    const {root, value} = await setup('**hello**');
    select(root.querySelector('strong')!.firstChild!, 2);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', shiftKey: true, bubbles: true}));
    expect(value()).toBe('**he**\n**llo**');
    type(root, 'X');
    expect(value()).toBe('**he**\n**Xllo**');
    expect(root.querySelectorAll('strong')).toHaveLength(2);
  });

  it('can type on a trailing empty line', async () => {
    const {root, value} = await setup('hello');
    select(root.firstChild!.firstChild!, 5);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', shiftKey: true, bubbles: true}));
    type(root, 'next');
    expect(value()).toBe('hello\nnext');
  });

  it.each([0, 5])('inserts a blank line at styled text boundary %s without leaking markers', async (offset) => {
    const {root, value} = await setup('**hello**');
    select(root.querySelector('strong')!.firstChild!, offset);
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', shiftKey: true, bubbles: true}));
    expect(value()).toBe(offset === 0 ? '\n**hello**' : '**hello**\n');
    expect(root.textContent).toBe('hello');
  });

  it('deletes an entire styled run without leaving visible markers', async () => {
    const {root, value} = await setup('[wave]**hello**[/wave]');
    const range = document.createRange();
    range.selectNodeContents(root.querySelector('strong')!);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    type(root, '');
    expect(value()).toBe('');
    expect(root.textContent).toBe('');
    expect(root.dataset['empty']).toBe('true');
  });

  it('does not submit or rebuild the DOM during IME composition', async () => {
    const {root, editor, value} = await setup('**a**');
    let submitted = false;
    editor.submit.subscribe(() => submitted = true);
    select(root.querySelector('strong')!.firstChild!, 1);
    root.dispatchEvent(new CompositionEvent('compositionstart', {bubbles: true}));
    const original = root.querySelector('strong');
    type(root, '?');
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'Enter', isComposing: true, bubbles: true}));
    expect(root.querySelector('strong')).toBe(original);
    expect(value()).toBe('**a**');
    expect(submitted).toBe(false);
    root.dispatchEvent(new CompositionEvent('compositionend', {bubbles: true}));
    expect(value()).toBe('**a?**');
  });

  it('pastes plain text safely and displays pasted markdown without HTML execution', async () => {
    const {root, editor, value} = await setup('');
    select(root.firstChild!, 0);
    const event = new Event('paste', {cancelable: true}) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {value: {getData: (type: string) => type === 'text/plain' ? '**hello** <img src=x onerror=alert(1)>' : '<script>alert(1)</script>'}});
    editor.paste(event);
    expect(root.querySelector('strong')?.textContent).toBe('hello');
    expect(root.querySelector('img, script')).toBeNull();
    expect(value()).toBe('**hello** <img src=x onerror=alert(1)>');
    expect(event.defaultPrevented).toBe(true);
  });

  it('copies visible text with its line breaks and cuts without copying style syntax', async () => {
    const {root, editor, value} = await setup('# **Heading**\n[wave]next[/wave]');
    const range = document.createRange();
    range.selectNodeContents(root);
    document.getSelection()!.removeAllRanges();
    document.getSelection()!.addRange(range);
    let copied = '';
    const event = new Event('cut', {cancelable: true}) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {value: {setData: (_type: string, value: string) => copied = value}});
    editor.copy(event, true);
    expect(copied).toBe('Heading\nnext');
    expect(value()).toBe('');
  });

  it('resets undo when the draft is cleared after sending', async () => {
    const {root, fixture} = await setup('hello');
    select(root.firstChild!.firstChild!, 5);
    type(root, '!');
    fixture.componentRef.setInput('value', '');
    await fixture.whenStable();
    root.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true}));
    expect(root.textContent).toBe('');
    expect(root.dataset['empty']).toBe('true');
  });

  it.each(['***both***', '**bold *nested* text**', '[wave][fg:#123456]hello[/fg][/wave]', '**unmatched', '****literal****', '[fg][/fg]', '[shake:#123456][/shake]', '<@&admin> & <script>x</script>', '# Heading\n\nlast\n'])(
    'round-trips supported and literal text: %s', (source) => {
      const root = document.createElement('div');
      const model = new EditableMarkdown(root);
      model.render(source);
      expect(model.read()).toBe(source);
      expect(markdownToHtml(model.read())).toBe(markdownToHtml(source));
    });
});
