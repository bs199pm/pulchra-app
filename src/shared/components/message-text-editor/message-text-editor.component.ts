import {EditableCodeBlock} from './editable-code-block';
import {afterNextRender, afterRenderEffect, ChangeDetectionStrategy, Component, ComponentRef, untracked, ElementRef, inject, input, output, viewChild, ViewContainerRef} from '@angular/core';
import {MentionChannelIcons} from '../media-display/mention-channel-icons';
import {MentionUserAvatars} from '../user-display/mention-user-avatars';
import {EditableMarkdown, type EditorRange} from './editable-markdown';
import {EmojiShortcodeService} from '@core/services/emoji-shortcode.service';

export interface MessageTextEditorSelectionEvent {
  readonly value: string;
  readonly selectionStart: number;
  readonly selectionEnd: number;
}
interface Snapshot {readonly value: string; readonly selection: EditorRange;}

@Component({
  selector: 'message-text-editor',
  templateUrl: './message-text-editor.component.html',
  styleUrl: './message-text-editor.component.scss',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: {'(document:selectionchange)': 'emitSelectionChange()'},
})
export class MessageTextEditor {
  private readonly codeViews = inject(ViewContainerRef);
  private codeBlocks: ComponentRef<EditableCodeBlock>[] = [];
  private readonly emojis = inject(EmojiShortcodeService);
  private readonly channelIcons = new MentionChannelIcons(inject(ViewContainerRef));
  private readonly userAvatars = new MentionUserAvatars(inject(ViewContainerRef));
  readonly value = input('');
  readonly placeholder = input('Type something here...');
  readonly ariaLabel = input('New message text');
  readonly disabled = input(false);
  readonly autofocus = input(false);
  readonly submitOnEnter = input(true);
  readonly describedBy = input<string | null>(null);
  readonly invalid = input(false);
  readonly cancel = output<void>();
  readonly mentionUsers = input<readonly {userID: string; displayName?: string}[]>([]);
  readonly mentionChannels = input<readonly {channelID: string; name: string; mentionColor?: string | null; stillMediaID?: string | null; mediaID?: string | null}[]>([]);
  readonly mentionRoles = input<readonly {role: string; displayName: string; color?: string | null; iconUrl?: string | null}[]>([]);
  readonly valueChange = output<string>();
  readonly submit = output<string>();
  readonly editorBlur = output<FocusEvent>();
  readonly editorPaste = output<ClipboardEvent>();
  readonly editorSelectionChange = output<MessageTextEditorSelectionEvent>();
  readonly editorKeydown = output<KeyboardEvent>();
  readonly suggestionsID = input<string | null>(null);
  readonly activeSuggestionID = input<string | null>(null);
  readonly multilineChange = output<boolean>();
  readonly formatShortcut = output<'bold' | 'italic'>();
  private readonly editor = viewChild<ElementRef<HTMLDivElement>>('editor');
  private document?: EditableMarkdown;
  private current = '';
  private externalValue: string | undefined;
  private composing = false;
  private multiline = false;
  private lastSelection: EditorRange = {start: 0, end: 0};
  private readonly undoStack: Snapshot[] = [];
  private readonly redoStack: Snapshot[] = [];

  constructor() {
    afterNextRender(() => { if (this.autofocus()) this.editor()?.nativeElement.focus(); });
    afterRenderEffect(() => {
      const element = this.editor()?.nativeElement;
      const value = this.value();
      // An empty draft has no inline assets to refresh as the catalog arrives.
      if (value || this.current) {
        this.emojis.revision();
        this.mentionUsers(); this.mentionChannels(); this.mentionRoles();
      }
      if (!element) return;
      const externalChanged = value !== this.externalValue;
      this.externalValue = value;
      if (!this.document) this.document = new EditableMarkdown(element, slug => this.emojis.resolve(slug), source => this.resolveMention(source),
        source => (source.startsWith('<@&')
          ? this.mentionRoles().find(role => source === `<@&${role.role}>`)?.color
          : this.mentionChannels().find(channel => source === `<#${channel.channelID}>`)?.mentionColor) ?? undefined,
        source => this.mentionRoles().find(role => source === `<@&${role.role}>`)?.iconUrl ?? undefined,
        source => {
          const channel = this.mentionChannels().find(channel => source === `<#${channel.channelID}>`);
          const mediaID = channel?.stillMediaID ?? channel?.mediaID;
          return channel && mediaID ? this.channelIcons.get(channel.channelID, mediaID) : undefined;
        }, source => {
          const user = this.mentionUsers().find(user => source === `<@${user.userID}>`);
          return user ? this.userAvatars.get(user.userID) : undefined;
        }, (body, language, fence) => {
          const component = untracked(() => this.codeViews.createComponent(EditableCodeBlock, {projectableNodes: [[body]]}));
          let selection = this.lastSelection;
          component.instance.languageOpened.subscribe(() => {
            selection = this.document?.selection() ?? this.lastSelection;
          });
          component.instance.languageChanged.subscribe(nextLanguage => {
            if (nextLanguage === language) return;
            const replacement = '```' + nextLanguage;
            const delta = replacement.length - (fence.end - fence.start);
            const remap = (offset: number) => offset <= fence.start ? offset : offset >= fence.end ? offset + delta : fence.start + replacement.length;
            queueMicrotask(() => this.replaceRange(fence.start, fence.end, replacement, remap(selection.start), remap(selection.end)));
          });
          component.setInput('language', language);
          component.setInput('lineCount', (body.textContent ?? '').split('\n').length);
          component.changeDetectorRef.detectChanges();
          this.codeBlocks.push(component);
          return component.location.nativeElement;
        });
      else if (!externalChanged || value === this.current) {
        if (this.composing) return;
        if (!externalChanged && this.codeBlocks.some(block => block.instance.menuOpen)) return;
        const active = element.ownerDocument.activeElement;
        if (!externalChanged && active instanceof Element && element.contains(active) && active.closest('[data-code-language]')) return;
        // A contenteditable selection can outlive focus. Restoring it in Chromium
        // also focuses the editor, stealing focus from menus and other controls.
        const selection = element.ownerDocument.activeElement === element ? this.document.selection() : null;
        this.renderDocument(this.current);
        if (selection) this.document.select(selection.start, selection.end);
        this.updateMultiline();
        return;
      }
      this.current = value;
      this.renderDocument(value);
      // A new draft (including successful send) must not undo into a sent message.
      this.undoStack.length = 0;
      this.redoStack.length = 0;
      this.updateMultiline();
    });
  }

  beforeInput(event: InputEvent): void {
    if (this.disabled()) {event.preventDefault(); return;}
    if (event.inputType === 'historyUndo' || event.inputType === 'historyRedo') {
      event.preventDefault();
      this.restoreHistory(event.inputType === 'historyRedo');
    } else if (event.inputType === 'formatBold' || event.inputType === 'formatItalic') {
      event.preventDefault();
      this.emitSelectionChange();
      this.formatShortcut.emit(event.inputType === 'formatBold' ? 'bold' : 'italic');
    } else if (!this.composing) {
      this.lastSelection = this.document?.selection() ?? this.lastSelection;
    }
  }

  private resolveMention(source: string): string | undefined {
    const match = /^<(@&|@|#)([^>]+)>$/u.exec(source);
    if (!match) return undefined;
    const [, kind, id] = match;
    if (kind === '@&') return `@${this.mentionRoles().find(role => role.role === id)?.displayName ?? id}`;
    if (kind === '#') return `#${this.mentionChannels().find(channel => channel.channelID === id)?.name ?? 'channel'}`;
    return this.mentionUsers().find(user => user.userID === id)?.displayName ?? 'user';
  }

  inputValue(): void {
    if (this.composing || this.disabled() || !this.document) return;
    const next = this.document.read();
    const selection = this.document.selection() ?? this.lastSelection;
    this.commit(next, selection);
  }

  compositionStart(): void {
    this.lastSelection = this.document?.selection() ?? this.lastSelection;
    this.composing = true;
  }

  compositionEnd(): void {this.composing = false; this.inputValue();}

  keydown(event: KeyboardEvent): void {
    if (this.disabled() || this.composing || event.isComposing || event.keyCode === 229) return;
    this.editorKeydown.emit(event);
    if (event.defaultPrevented) return;
    if (event.key === 'Escape') {event.preventDefault(); this.cancel.emit(); return;}
    const modifier = event.ctrlKey || event.metaKey;
    const key = event.key.toLowerCase();
    if (modifier && !event.altKey && (key === 'z' || key === 'y')) {
      event.preventDefault();
      this.restoreHistory(key === 'y' || event.shiftKey);
      return;
    }
    if (modifier && !event.altKey && (key === 'b' || key === 'i')) {
      event.preventDefault();
      this.emitSelectionChange();
      this.formatShortcut.emit(key === 'b' ? 'bold' : 'italic');
      return;
    }
    if (event.key !== 'Enter') return;
    event.preventDefault();
    const selection = this.document?.selection();
    const beforeCaret = selection ? this.current.slice(0, selection.start) : '';
    const fence = /^```(?:[a-zA-Z0-9_+-]+)?$/u.test(beforeCaret.split('\n').at(-1) ?? '');
    const anchor = this.editor()?.nativeElement.ownerDocument.getSelection()?.anchorNode;
    const inCode = (anchor instanceof Element ? anchor : anchor?.parentElement)?.closest('pre[data-editor-code-body]');
    if (event.shiftKey || !this.submitOnEnter() || fence || inCode) this.insertText('\n');
    else this.submit.emit(this.current);
  }

  paste(event: ClipboardEvent): void {
    this.editorPaste.emit(event);
    if (event.defaultPrevented) return;
    event.preventDefault();
    if (!this.disabled()) this.insertText(event.clipboardData?.getData('text/plain').replace(/\r\n?/gu, '\n') ?? '');
  }

  copy(event: ClipboardEvent, cut = false): void {
    if (!this.document?.selection() || !event.clipboardData) return;
    const selection = this.editor()?.nativeElement.ownerDocument.getSelection();
    event.preventDefault();
    const fragment = selection?.rangeCount ? selection.getRangeAt(0).cloneContents() : undefined;
    event.clipboardData.setData('text/plain', fragment ? this.clipboardText(fragment) : '');
    if (cut && !this.disabled()) this.insertText('');
  }

  emitSelectionChange(): void {
    if (this.composing || !this.document) return;
    const selection = this.document.selection();
    if (!selection) return;
    this.lastSelection = selection;
    this.editorSelectionChange.emit({value: this.current, selectionStart: selection.start, selectionEnd: selection.end});
  }

  replaceRange(start: number, end: number, replacement: string, selectionStart = start + replacement.length, selectionEnd = selectionStart): void {
    if (!this.document || this.disabled()) return;
    start = Math.max(0, Math.min(start, this.current.length));
    end = Math.max(start, Math.min(end, this.current.length));
    this.commit(this.current.slice(0, start) + replacement + this.current.slice(end), {start: selectionStart, end: selectionEnd});
  }

  private clipboardText(node: Node): string {
    let text = '';
    Array.from(node.childNodes).forEach((child, index) => {
      if (child.nodeType === Node.TEXT_NODE) text += child.textContent ?? '';
      else if (child instanceof HTMLElement && child.hasAttribute('data-editor-code-block')) {
        if (index > 0) text += '\n';
        text += child.querySelector('pre')?.textContent ?? '';
      }
      else if (child instanceof HTMLElement && child.contentEditable === 'false' && child.closest('[data-editor-code-block]')) return;
      else if (child instanceof HTMLImageElement && child.dataset['emojiSlug']) text += child.alt;
      else if (child instanceof HTMLElement && child.dataset['mentionSource']) text += child.dataset['mentionSource'];
      else if (child instanceof HTMLBRElement) {
        if (index < node.childNodes.length - 1) text += '\n';
      } else {
        if (index > 0 && child instanceof HTMLElement && /^(DIV|P|H[1-6]|UL|OL|LI|PRE)$/u.test(child.tagName)) text += '\n';
        text += this.clipboardText(child);
      }
    });
    return text;
  }

  private insertText(text: string): void {
    const selection = this.editor()?.nativeElement.ownerDocument.getSelection();
    if (!selection?.rangeCount || !this.document?.selection()) return;
    this.lastSelection = this.document.selection()!;
    const range = selection.getRangeAt(0);
    range.deleteContents();
    const node = this.editor()!.nativeElement.ownerDocument.createTextNode(text);
    range.insertNode(node);
    range.setStartAfter(node);
    range.collapse(true);
    selection.removeAllRanges();
    selection.addRange(range);
    this.inputValue();
  }

  private commit(value: string, selection: EditorRange, history = true): void {
    if (!this.document) return;
    if (history && value !== this.current) {
      this.undoStack.push({value: this.current, selection: this.lastSelection});
      if (this.undoStack.length > 100) this.undoStack.shift();
      this.redoStack.length = 0;
    }
    this.current = value;
    this.renderDocument(value);
    this.editor()?.nativeElement.focus();
    this.document.select(selection.start, selection.end);
    this.lastSelection = this.document.selection() ?? selection;
    this.valueChange.emit(value);
    this.emitSelectionChange();
    this.updateMultiline();
  }

  private restoreHistory(redo: boolean): void {
    const from = redo ? this.redoStack : this.undoStack;
    const to = redo ? this.undoStack : this.redoStack;
    const snapshot = from.pop();
    if (!snapshot) return;
    to.push({value: this.current, selection: this.document?.selection() ?? this.lastSelection});
    this.commit(snapshot.value, snapshot.selection, false);
  }

  private renderDocument(value: string): void {
    for (const block of this.codeBlocks) block.destroy();
    this.codeBlocks = [];
    this.channelIcons.begin();
    this.userAvatars.begin();
    this.document!.render(value);
    this.channelIcons.end();
    this.userAvatars.end();
  }

  private updateMultiline(): void {
    const editor = this.editor()?.nativeElement;
    if (!editor) return;
    const lineHeight = this.current ? Number.parseFloat(getComputedStyle(editor).lineHeight) : NaN;
    const multiline = this.current.includes('\n') || (Number.isFinite(lineHeight) && editor.scrollHeight > lineHeight * 1.5);
    if (multiline === this.multiline) return;
    this.multiline = multiline;
    this.multilineChange.emit(multiline);
  }
}
