import {VoiceMessageRecorder} from './voice-message-recorder';
import {AppNotificationService} from '@core/services/app-notification.service';
import {FileTypeIcon, fileAppearance} from '../media-display/file-type-icon';
import {Skeleton} from '../skeleton/skeleton';
import {NgTemplateOutlet} from '@angular/common';
import {EmojiShortcodeService} from '@core/services/emoji-shortcode.service';
import {emojiQueryAt} from '../../utils/emoji-shortcodes';
import {fetchPreviewDraft, firstPreviewUrl, type LinkPreviewDraft} from '@core/utils/link-preview';
import {LinkPreviewCard} from '../link-preview/link-preview.component';
import {formatMarkdownSelection} from '../message-text-editor/format-markdown-selection';
import {
  ChangeDetectionStrategy,
  afterNextRender,
  Component,
  computed,
  TemplateRef,
  effect,
  ElementRef,
  inject,
  Injector,
  input,
  linkedSignal,
  OnDestroy,
  output,
  signal,
  viewChild,
  untracked,
} from '@angular/core';
import {NgIcon, provideIcons} from '@ng-icons/core';
import {
  lucideArrowLeft,
  lucideBold,
  lucideUnderline,
  lucideList,
  lucideListOrdered,
  lucideCode,
  lucideCheck,
  lucideEye,
  lucideEyeOff,
  lucideEraser,
  lucideHeading,
  lucideItalic,
  lucidePaintBucket,
  lucideSend,
  lucideSparkles,
  lucideStrikethrough,
  lucideTriangleAlert,
  lucideType,
  lucideX,
} from '@ng-icons/lucide';
import {HlmAlertImports} from '@spartan-ng/helm/alert';
import {HlmButtonImports} from '@spartan-ng/helm/button';
import {HlmInputGroupImports} from '@spartan-ng/helm/input-group';
import {HlmTooltipImports} from '@spartan-ng/helm/tooltip';
import {HlmSpinnerImports} from '@spartan-ng/helm/spinner';
import {GoogleIcon} from '@shared/components/google-icon/google-icon.component';
import {
  MessageTextEditor,
  type MessageTextEditorSelectionEvent,
} from '@shared/components/message-text-editor/message-text-editor.component';
import {clearMessageFormatting} from './clear-message-formatting';
import {CANONICAL_MENTION_PATTERN} from '../../utils/message-mentions';
import {GifDiscovery, GifPicker} from '../gif-picker/gif-picker';
import {EmojiPanelComponent, type EmojiItem} from '../emoji-panel/emoji-panel';
import {ClickPopoverDirective, type OverlayRef} from '../../overlay';

export interface ComposerAttachment {
  readonly galleryDurationMs?: number;
  readonly id: string;
  readonly displayName: string;
  readonly mediaType: string;
  readonly previewDataUrl?: string;
  readonly spoilered?: boolean;
  readonly processing?: boolean;
  readonly uploadProgress?: number;
  readonly uploadStatus?: string;
  readonly previewKind?: 'image' | 'video';
}

interface ActiveMarkdownSelection {
  readonly start: number;
  readonly end: number;
}

type MarkdownInlineFormat = 'underline' | 'bold' | 'italic' | 'strike' | 'spoiler';
type MarkdownTextEffect = 'shake' | 'wave' | 'explode' | 'bloom';

let nextMarkdownToolbarID = 0;

const MARKDOWN_SELECTION_SETTLE_DELAY_MS = 100;
const MARKDOWN_TOOLBAR_INTERACTION_GUARD_MS = 250;

@Component({
  selector: 'message-composer',
  imports: [
    Skeleton, FileTypeIcon,
    LinkPreviewCard,
    NgIcon,
    HlmAlertImports,
    HlmButtonImports,
    HlmInputGroupImports,
    HlmTooltipImports,
    HlmSpinnerImports,
    GoogleIcon,
    MessageTextEditor,
    NgTemplateOutlet,
    GifPicker,
    EmojiPanelComponent,
    ClickPopoverDirective,
  ],
  providers: [provideIcons({
    lucideArrowLeft,
    lucideBold,
    lucideUnderline,
    lucideList,
    lucideListOrdered,
    lucideCode,
    lucideCheck,
    lucideEye,
    lucideEyeOff,
    lucideEraser,
    lucideHeading,
    lucideItalic,
    lucidePaintBucket,
    lucideSend,
    lucideSparkles,
    lucideStrikethrough,
    lucideTriangleAlert,
    lucideType,
    lucideX,
  })],
  templateUrl: './message-composer.component.html',
  styleUrl: './message-composer.component.scss',
  host: {
    '[class.edit-mode]': 'editing()',
    '(document:pointerdown)': 'onDocumentPointerDown($event)',
    '(document:pointerup)': 'onMarkdownToolbarPointerEnd()',
    '(document:pointercancel)': 'onMarkdownToolbarPointerEnd()',
  },
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class MessageComposer implements OnDestroy {
  readonly fileAppearance = fileAppearance;

  readonly gifs = inject(GifDiscovery);
  readonly emojiShortcodes = inject(EmojiShortcodeService);
  readonly emojiQuery = signal<ReturnType<typeof emojiQueryAt>>(null);
  readonly emojiIndex = signal(0);
  readonly emojiListID = `emoji-suggestions-${crypto.randomUUID()}`;
  private dismissedEmojiSelection = '';
  readonly emojiOptions = computed(() => {
    const query = this.emojiQuery();
    return query && !this.draftDisabled() && !this.editorTemplate()
      ? this.emojiShortcodes.suggestions(query.query, this.communityEmojisEnabled()) : [];
  });

  selectEmojiSuggestion(name: string): void {
    const query = this.emojiQuery();
    if (!query || this.draftDisabled()) return;
    this.emojiQuery.set(null);
    this.replaceRange(query.start, query.end, `:${name}:`);
  }

  onEditorKeydown(event: KeyboardEvent): void {
    const options = this.emojiOptions();
    if (options.length && !event.isComposing && !event.ctrlKey && !event.metaKey && !event.altKey) {
      if (event.key === 'Escape') {
        event.preventDefault();
        this.dismissedEmojiSelection = JSON.stringify(this.lastEditorSelection);
        this.emojiQuery.set(null);
        return;
      }
      if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
        event.preventDefault();
        this.emojiIndex.set((this.emojiIndex() + (event.key === 'ArrowDown' ? 1 : -1) + options.length) % options.length);
        return;
      }
      if ((event.key === 'Enter' || event.key === 'Tab') && !event.shiftKey) {
        event.preventDefault();
        this.selectEmojiSuggestion(options[Math.min(this.emojiIndex(), options.length - 1)]);
        return;
      }
    }
    this.editorKeydown.emit(event);
  }

  readonly linkPreviewsEnabled = input(false);
  readonly previewDraft = signal<LinkPreviewDraft | null>(null);
  private readonly dismissedPreview = signal('');
  private readonly previewUrl = computed(() => this.linkPreviewsEnabled() && !this.editing() ? firstPreviewUrl(this.messageText()) : undefined);
  removeLinkPreview(): void {this.dismissedPreview.set(this.previewDraft()?.preview.url ?? '');this.previewDraft.set(null);}
  readonly value = input('');
  readonly embedded = input(false);
  readonly placeholder = input('Type something here...');
  readonly ariaLabel = input<string | null>(null);
  readonly describedBy = input<string | null>(null);
  readonly invalid = input(false);
  readonly attachmentLabel = input('Add files');
  readonly editing = input(false);
  readonly communityEmojisEnabled = input(false);
  readonly allowEmptyEdit = input(false);
  readonly maxTextLength = input(4096);
  readonly autofocus = input(false);
  readonly disabled = input(false);
  readonly canCreateMessage = input(true);
  readonly checkingPermissions = input(false);
  // Keep local drafting stable during a refresh, never permission to submit.
  readonly messageCreationRestricted = linkedSignal<{allowed: boolean; checking: boolean}, boolean>({
    source: () => ({allowed: this.canCreateMessage(), checking: this.checkingPermissions()}),
    computation: ({allowed, checking}, previous) => checking ? (previous?.value ?? false) : !allowed,
  });
  readonly draftDisabled = computed(() => this.disabled() || (!this.editing() && this.messageCreationRestricted()));
  readonly canSend = input(false);
  readonly canAddAttachments = input(true);
  readonly canSetSpoiler = input(true);
  readonly attachmentLimitReached = input(false);
  readonly importingAttachment = input(false);
  readonly attachments = input<readonly ComposerAttachment[]>([]);
  readonly attachmentPreview = input<TemplateRef<{$implicit: ComposerAttachment}> | null>(null);
  readonly editorTemplate = input<TemplateRef<unknown> | null>(null);
  readonly recordingContext = input<string | null>(null);
  readonly audioRecorded = output<File>();
  readonly recorder = new VoiceMessageRecorder(this.recordingContext, file => this.audioRecorded.emit(file),
    message => this.injector.get(AppNotificationService).sendAppNotification({level: 'error', message, important: true}));
  readonly customActionsOnly = computed(() => this.recorder.recording() !== 'idle');
  readonly hasReply = input(false);
  readonly restrictionDescription = input("You don't have permission to send messages in this channel.");
  readonly mentionUsers = input<readonly {userID: string; displayName?: string}[]>([]);
  readonly mentionChannels = input<readonly {channelID: string; name: string; mentionColor?: string | null; stillMediaID?: string | null; mediaID?: string | null}[]>([]);
  readonly mentionRoles = input<readonly {role: string; displayName: string; color?: string | null; iconUrl?: string | null}[]>([]);
  readonly silentMentions = input(false);
  readonly silentMentionsEnabled = input(false);
  readonly silentMentionsChange = output<boolean>();
  readonly hasMentions = computed(() => [...this.messageText().matchAll(CANONICAL_MENTION_PATTERN)]
    .some(match => !!match[1] || match[2] === '@'));
  readonly valueChange = output<string>();
  readonly messageSubmit = output<string>();
  readonly editCancelled = output<void>();
  readonly replyCancelled = output<void>();
  readonly attachmentRequested = output<void>();
  readonly attachmentRemoved = output<string>();
  readonly attachmentSpoilerChanged = output<{id: string; spoilered: boolean}>();
  readonly editorSelectionChange = output<MessageTextEditorSelectionEvent>();
  readonly editorKeydown = output<KeyboardEvent>();
  readonly suggestionsID = input<string | null>(null);
  readonly activeSuggestionID = input<string | null>(null);
  readonly editorBlur = output<void>();
  readonly editorPaste = output<ClipboardEvent>();
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly injector = inject(Injector);
  private readonly messageTextEditor = viewChild(MessageTextEditor);
  private lastEditorSelection: MessageTextEditorSelectionEvent | null = null;
  private markdownSelectionClearTimer: ReturnType<typeof setTimeout> | null = null;
  private markdownToolbarInteractionResetTimer: ReturnType<typeof setTimeout> | null = null;
  private markdownToolbarInteractionActive = false;
  readonly messageText = signal('');
  readonly canSaveEdit = computed(() => (this.allowEmptyEdit() || !!this.messageText().trim()) && this.messageText().length <= this.maxTextLength());
  readonly messageEditorMultiline = signal(false);
  readonly markdownSelection = signal<ActiveMarkdownSelection | null>(null);
  readonly markdownToolbarID = `message-formatting-toolbar-${nextMarkdownToolbarID++}`;
  readonly markdownToolbarPinned = signal(false);
  readonly markdownToolbarVisible = computed(() => !this.customActionsOnly() && !this.editorTemplate() && (this.markdownToolbarPinned() || this.markdownSelection() !== null));
  readonly markdownToolbarToggleLabel = computed(() => this.markdownToolbarPinned()
    ? 'Hide formatting toolbar'
    : this.markdownSelection() !== null ? 'Keep formatting toolbar open' : 'Show formatting toolbar');
  readonly markdownToolbarPage = signal<'main' | 'effects' | 'headings'>('main');
  readonly markdownForegroundColor = signal('#E5484D');
  readonly markdownBackgroundColor = signal('#F5E642');
  readonly markdownHeadings = [1, 2, 3, 4, 5, 6] as const;
  readonly markdownTextEffects: readonly {name: MarkdownTextEffect; label: string}[] = [
    {name: 'shake', label: 'Shake'},
    {name: 'wave', label: 'Wave'},
    {name: 'explode', label: 'Explode'},
    {name: 'bloom', label: 'Bloom'},
  ];

  constructor() {
    effect(onCleanup => {
      this.recordingContext();
      onCleanup(() => this.recorder.cancelRecording());
    });
    effect(onCleanup => {
      const url = this.previewUrl();
      const dismissed = this.dismissedPreview();
      this.previewDraft.set(null);
      if (!url) {this.dismissedPreview.set('');return;}
      if (url === dismissed) return;
      const controller = new AbortController();
      const timer = setTimeout(() => {
        void fetchPreviewDraft(url,controller.signal).then(value=>{
          if (!controller.signal.aborted) this.previewDraft.set(value);
        }).catch(()=>{ /* Preview failures never disable sending. */ });
      },500);
      onCleanup(()=>{clearTimeout(timer);controller.abort();});
    });
    effect(() => {
      const value = this.value();
      untracked(() => {
        if (value !== this.messageText()) {
          this.emojiQuery.set(null);
          this.messageText.set(value);
          if (!value) this.clearMarkdownSelection();
        }
      });
    });
  }

  updateMessageText(value: string): void {
    this.messageText.set(value);
    this.valueChange.emit(value);
  }

  submitMessage(message = this.messageText()): void {
    if (this.customActionsOnly() || this.disabled() || (!this.editing() && !this.canCreateMessage())) return;
    if (this.editing() ? (!message.trim() && !this.allowEmptyEdit()) || message.length > this.maxTextLength() : !this.canSend()) return;
    console.log("[TRACE] message-composer.component - submitMessage()");
    this.messageSubmit.emit(message);
  }

  cancelEditing(): void { if (this.editing() && !this.disabled()) this.editCancelled.emit(); }

  replaceRange(start: number, end: number, replacement: string, caret?: number): void {
    this.messageTextEditor()?.replaceRange(start, end, replacement, caret);
  }

  insertEmoji(emoji: EmojiItem, overlay?: OverlayRef): void {
    this.insertMediaText(emoji.group === 'Community' ? `:${emoji.name}:` : emoji.emoji, overlay);
  }

  insertMediaText(text: string, overlay?: OverlayRef, link = false): void {
    const insert = () => {
      if (this.draftDisabled()) return;
      const value = this.messageText();
      const selection = this.lastEditorSelection;
      const start = selection?.value === value ? selection.selectionStart : value.length;
      const end = selection?.value === value ? selection.selectionEnd : value.length;
      const before = link && /\S$/.test(value.slice(0,start)) ? ' ' : '';
      const after = link && /^\S/.test(value.slice(end)) ? ' ' : '';
      this.messageTextEditor()?.replaceRange(start, end, before + text + after);
    };
    // Insert after the overlay releases focus, so typing resumes at the new caret.
    if (overlay) {
      overlay.afterClosed.subscribe(() => afterNextRender(insert, {injector: this.injector}));
      overlay.close();
    }
    else insert();
  }

  focusEmojiSearch(overlay: OverlayRef): void {
    afterNextRender(() => this.host.nativeElement.ownerDocument.getElementById(overlay.id)
      ?.querySelector<HTMLInputElement>('[aria-label="Search emoji"]')?.focus(), {injector: this.injector});
  }

  restoreEmojiTrigger(trigger: HTMLButtonElement): void {
    afterNextRender(() => {
      const document = trigger.ownerDocument;
      // Outside clicks may have moved focus to another field; keep that choice.
      if (!document.activeElement || document.activeElement === document.body || !document.activeElement.isConnected) trigger.focus();
    }, {injector: this.injector});
  }

  ngOnDestroy(): void { this.recorder.cancelRecording(); this.clearMarkdownSelection(); }

  onMessageEditorSelectionChange(event: MessageTextEditorSelectionEvent): void {
    this.lastEditorSelection = event;
    const query = event.selectionStart === event.selectionEnd && JSON.stringify(event) !== this.dismissedEmojiSelection
      ? emojiQueryAt(event.value, event.selectionStart) : null;
    if (query?.query !== this.emojiQuery()?.query || query?.start !== this.emojiQuery()?.start) this.emojiIndex.set(0);
    this.emojiQuery.set(query);
    this.editorSelectionChange.emit(event);
    if (event.selectionStart === event.selectionEnd) {
      if (!this.markdownToolbarInteractionActive && this.markdownSelectionClearTimer === null && this.markdownSelection() !== null) {
        this.markdownSelectionClearTimer = setTimeout(() => {
          this.markdownSelectionClearTimer = null;
          if (!this.markdownToolbarInteractionActive) this.clearMarkdownSelection();
        }, MARKDOWN_SELECTION_SETTLE_DELAY_MS);
      }
      return;
    }
    this.cancelPendingMarkdownSelectionClear();
    // PM keeps the current submenu while an existing selection is refreshed.
    if (!this.markdownToolbarVisible()) this.markdownToolbarPage.set('main');
    this.markdownSelection.set({start: event.selectionStart, end: event.selectionEnd});
  }

  toggleMarkdownToolbar(): void {
    const pinned = !this.markdownToolbarPinned();
    this.markdownToolbarPinned.set(pinned);
    if (!pinned) this.clearMarkdownSelection();
  }

  onMarkdownToolbarPointerDown(event?: PointerEvent): void {
    // Buttons act on the editor range; focusing them collapses that range in
    // Chromium. Leave native color inputs free to open their picker.
    if (event?.target instanceof Element && event.target.closest('button')) event.preventDefault();
    this.markdownToolbarInteractionActive = true;
    this.cancelPendingMarkdownSelectionClear();
    this.cancelMarkdownToolbarInteractionReset();
  }

  onMarkdownToolbarPointerEnd(): void {
    if (!this.markdownToolbarInteractionActive) return;
    this.cancelMarkdownToolbarInteractionReset();
    // Preserve the range through the click and its delayed selection events,
    // using the same interaction window as PM's composer.
    this.markdownToolbarInteractionResetTimer = setTimeout(() => {
      this.markdownToolbarInteractionResetTimer = null;
      this.markdownToolbarInteractionActive = false;
    }, MARKDOWN_TOOLBAR_INTERACTION_GUARD_MS);
  }

  applyInlineMarkdown(format: MarkdownInlineFormat): void {
    const delimiters: Record<MarkdownInlineFormat, string> = {
      underline: '__',
      bold: '**',
      italic: '*',
      strike: '~',
      spoiler: '||',
    };
    this.wrapMarkdownSelection(delimiters[format], delimiters[format]);
  }

  applyMarkdownEffect(effect: MarkdownTextEffect): void {
    this.wrapMarkdownSelection(`[${effect}]`, `[/${effect}]`);
  }

  clearSelectedFormatting(): void {
    const selection = this.markdownSelection();
    const editor = this.messageTextEditor();
    if (selection === null || editor === undefined) return;
    const value = this.messageText();
    const cleared = clearMessageFormatting(value, selection.start, selection.end);
    editor.replaceRange(0, value.length, cleared.text, cleared.selectionStart, cleared.caret);
  }

  applyMarkdownColor(kind: 'fg' | 'bg', color: string): void {
    if (!/^#[0-9a-f]{6}$/iu.test(color)) return;
    const normalizedColor = color.toUpperCase();
    if (kind === 'fg') this.markdownForegroundColor.set(normalizedColor);
    else this.markdownBackgroundColor.set(normalizedColor);
    this.wrapMarkdownSelection(`[${kind}:${normalizedColor}]`, `[/${kind}]`);
  }

  applyMarkdownHeading(level: 0 | 1 | 2 | 3 | 4 | 5 | 6 | 'subtext' | 'ul' | 'ol'): void {
    const selection = this.markdownSelection();
    const editor = this.messageTextEditor();
    const value = this.messageText();
    if (selection === null || editor === undefined) return;
    const lineStart = value.lastIndexOf('\n', Math.max(0, selection.start - 1)) + 1;
    const selectedEnd = selection.end > selection.start && value[selection.end - 1] === '\n'
      ? selection.end - 1
      : selection.end;
    const nextNewline = value.indexOf('\n', selectedEnd);
    const lineEnd = nextNewline === -1 ? value.length : nextNewline;
    const prefixes: {start: number; before: number; after: number}[] = [];
    let offset = lineStart;
    const replacement = value.slice(lineStart, lineEnd)
      .split('\n')
      .map((line, index) => {
        const content = line.replace(/^(?:#{1,6}|-#|[-+*]|\d+\.) /u, '');
        const prefix = !content || level === 0 ? '' : level === 'subtext' ? '-# ' : level === 'ul' ? '- ' : level === 'ol' ? `${index + 1}. ` : `${'#'.repeat(level)} `;
        prefixes.push({start: offset, before: line.length - content.length, after: prefix.length});
        offset += line.length + 1;
        return prefix + content;
      })
      .join('\n');
    const remap = (position: number) => position + prefixes.reduce((delta, prefix) =>
      position < prefix.start ? delta : delta + prefix.after - Math.min(prefix.before, position - prefix.start), 0);
    editor.replaceRange(lineStart, lineEnd, replacement, remap(selection.start), remap(selection.end));
  }

  applyMarkdownCodeBlock(): void {
    const selection = this.markdownSelection();
    const editor = this.messageTextEditor();
    if (!selection || !editor) return;
    const value = this.messageText();
    const start = value.lastIndexOf('\n', Math.max(0, selection.start - 1)) + 1;
    const next = value.indexOf('\n', selection.end);
    const end = next < 0 ? value.length : next;
    editor.replaceRange(start, end, '```\n' + value.slice(start, end) + '\n```', selection.start + 4, selection.end + 4);
  }

  onDocumentPointerDown(event: PointerEvent): void {
    const target = event.target;
    if (
      this.markdownSelection() === null ||
      (target instanceof Element &&
        this.host.nativeElement.contains(target) &&
        target.closest('message-text-editor, .markdown-selection-toolbar, .markdown-toolbar-toggle, [data-markdown-format-menu]'))
    ) {
      return;
    }
    this.clearMarkdownSelection();
  }

  private wrapMarkdownSelection(opening: string, closing: string): void {
    const selection = this.markdownSelection();
    const editor = this.messageTextEditor();
    const value = this.messageText();
    if (selection === null || editor === undefined) return;
    const formatted = formatMarkdownSelection(value, selection.start, selection.end, opening, closing);
    editor.replaceRange(0, value.length, formatted.text, formatted.selectionStart, formatted.caret);
  }

  private clearMarkdownSelection(): void {
    this.cancelPendingMarkdownSelectionClear();
    this.cancelMarkdownToolbarInteractionReset();
    this.markdownToolbarInteractionActive = false;
    this.markdownSelection.set(null);
    if (!this.markdownToolbarPinned()) this.markdownToolbarPage.set('main');
  }

  private cancelPendingMarkdownSelectionClear(): void {
    if (this.markdownSelectionClearTimer === null) return;
    clearTimeout(this.markdownSelectionClearTimer);
    this.markdownSelectionClearTimer = null;
  }

  private cancelMarkdownToolbarInteractionReset(): void {
    if (this.markdownToolbarInteractionResetTimer === null) return;
    clearTimeout(this.markdownToolbarInteractionResetTimer);
    this.markdownToolbarInteractionResetTimer = null;
  }
}
