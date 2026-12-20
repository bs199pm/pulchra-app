import {TestBed} from '@angular/core/testing';
import axe from 'axe-core';
import {MessageComposer} from './message-composer.component';
import {CommunityEmojiService} from '@core/services/community-emoji.service';
import {emojiQueryAt} from '../../utils/emoji-shortcodes';

describe('shared message composer', () => {
  it('suggests at most three local names, including community emoji only when enabled', async () => {
    const fixture = TestBed.createComponent(MessageComposer);
    const community = TestBed.inject(CommunityEmojiService);
    community.entries.set([{id: 'ce_' + 'a'.repeat(28), name: 'fresh_custom'}]);
    await fixture.whenStable();
    const composer = fixture.componentInstance;
    composer.onMessageEditorSelectionChange({value: ':fresh', selectionStart: 6, selectionEnd: 6});
    expect(composer.emojiOptions()).not.toContain('fresh_custom');
    fixture.componentRef.setInput('communityEmojisEnabled', true);
    await fixture.whenStable();
    expect(composer.emojiOptions()).toContain('fresh_custom');
    composer.onMessageEditorSelectionChange({value: ':face', selectionStart: 5, selectionEnd: 5});
    expect(composer.emojiOptions()).toHaveLength(3);
    const escape = new KeyboardEvent('keydown', {key: 'Escape', cancelable: true});
    composer.onEditorKeydown(escape);
    composer.onMessageEditorSelectionChange({value: ':face', selectionStart: 5, selectionEnd: 5});
    expect(composer.emojiOptions()).toEqual([]);
    expect(escape.defaultPrevented).toBe(true);
  });

  it('finds unfinished emoji at the caret without suggesting URLs, code, escaped or completed shortcodes', () => {
    expect(emojiQueryAt('Before :fre after', 11)).toEqual({start: 7, end: 11, query: 'fre'});
    expect(emojiQueryAt(':face suffix', 3)).toEqual({start: 0, end: 5, query: 'fa'});
    for (const text of ['https://example.org/:face', '`code :face', String.raw`\:face`, ':face:', '12:30']) {
      expect(emojiQueryAt(text, text.length)).toBeNull();
    }
  });

  it('resolves once per URL and lets a new message preview a previously dismissed URL', async () => {
    const preview = {url:'https://example.org/article',title:'Article',description:'Description'};
    const request = vi.fn(async () => preview);
    vi.stubGlobal('pulchraDesktop',{linkPreview:request});
    const fixture = TestBed.createComponent(MessageComposer);
    try {
      fixture.componentRef.setInput('linkPreviewsEnabled',true);
      fixture.componentRef.setInput('value','https://static1.klipy.com/cats/hello.gif');
      await fixture.whenStable();
      await new Promise(resolve=>setTimeout(resolve,550));
      expect(request).not.toHaveBeenCalled();
      fixture.componentRef.setInput('value',preview.url);
      await fixture.whenStable();
      await new Promise(resolve=>setTimeout(resolve,550));await fixture.whenStable();
      expect(fixture.componentInstance.previewDraft()?.preview.title).toBe('Article');
      fixture.componentRef.setInput('value',preview.url+' extra text');await fixture.whenStable();
      expect(request).toHaveBeenCalledTimes(1);
      const card = fixture.nativeElement.querySelector('.send-message-container .message-content link-preview-card');
      expect(card).not.toBeNull();
      const remove = fixture.nativeElement.querySelector('button[aria-label="Remove link preview"]') as HTMLButtonElement;
      expect(remove.querySelector('ng-icon')).not.toBeNull();
      expect(remove.textContent?.trim()).toBe('');
      remove.click();await fixture.whenStable();
      expect(fixture.componentInstance.previewDraft()).toBeNull();
      expect(fixture.nativeElement.querySelector('link-preview-card')).toBeNull();
      fixture.componentRef.setInput('value','');await fixture.whenStable();
      fixture.componentRef.setInput('value',preview.url);await fixture.whenStable();
      await new Promise(resolve=>setTimeout(resolve,550));await fixture.whenStable();
      expect(request).toHaveBeenCalledTimes(2);
    } finally {fixture.destroy();vi.unstubAllGlobals();}
  });

  it('offers one accessible silent toggle for user and role mentions without changing the text', async () => {
    const fixture = TestBed.createComponent(MessageComposer);
    fixture.componentRef.setInput('silentMentionsEnabled', true);
    const text = `<@profile05_${'a'.repeat(64)}> <@&member>`;
    fixture.componentRef.setInput('value', text);
    fixture.componentRef.setInput('canSend', true);
    const changed = vi.fn();
    const submitted = vi.fn();
    fixture.componentInstance.silentMentionsChange.subscribe(changed);
    fixture.componentInstance.messageSubmit.subscribe(submitted);
    await fixture.whenStable();
    const toggle = fixture.nativeElement.querySelector('button[aria-label="Silent mentions"]') as HTMLButtonElement;
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    toggle.click();
    expect(changed).toHaveBeenCalledWith(true);
    fixture.componentRef.setInput('silentMentions', true);
    await fixture.whenStable();
    expect(toggle.getAttribute('aria-pressed')).toBe('true');
    fixture.componentInstance.submitMessage();
    expect(submitted).toHaveBeenCalledWith(text);
    fixture.componentRef.setInput('silentMentions', false);
    fixture.componentRef.setInput('value', '<@&member>');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button[aria-label="Silent mentions"]')).not.toBeNull();
    fixture.componentRef.setInput('value', 'Plain text');
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('button[aria-label="Silent mentions"]')).toBeNull();
  });

  it('allows local emoji insertion during permission checks but blocks submission and respects revocation', async () => {
    const fixture = TestBed.createComponent(MessageComposer);
    fixture.componentRef.setInput('value', 'Draft');
    fixture.componentRef.setInput('canSend', true);
    await fixture.whenStable();
    const submitted = vi.fn();
    const changed = vi.fn();
    fixture.componentInstance.messageSubmit.subscribe(submitted);
    fixture.componentInstance.valueChange.subscribe(changed);
    const editor = fixture.nativeElement.querySelector('[role="textbox"]');
    fixture.componentRef.setInput('checkingPermissions', true);
    fixture.componentRef.setInput('canCreateMessage', false);
    await fixture.whenStable();
    const emoji = {emoji: '😀', name: 'grinning', slug: 'grinning', group: 'Smileys & Emotion',
      emoji_version: '', unicode_version: '', skin_tone_support: false};
    fixture.componentInstance.insertEmoji(emoji);
    await fixture.whenStable();
    expect(fixture.nativeElement.querySelector('[role="textbox"]')).toBe(editor);
    expect(editor.getAttribute('contenteditable')).toBe('true');
    expect(changed).toHaveBeenLastCalledWith('Draft😀');
    fixture.componentInstance.submitMessage();
    expect(submitted).not.toHaveBeenCalled();
    fixture.componentRef.setInput('checkingPermissions', false);
    await fixture.whenStable();
    const count = changed.mock.calls.length;
    fixture.componentInstance.insertEmoji(emoji);
    expect(changed).toHaveBeenCalledTimes(count);
    expect(fixture.nativeElement.querySelector('[role="textbox"]')).toBeNull();
    fixture.componentInstance.submitMessage();
    expect(submitted).not.toHaveBeenCalled();
  });

  it('inserts picked emojis at the saved selection, keeps focus, and supports undo', async () => {
    const fixture = TestBed.createComponent(MessageComposer);
    fixture.componentRef.setInput('value', 'Before after');
    fixture.componentRef.setInput('canCreateMessage', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const changed = vi.fn();
    fixture.componentInstance.valueChange.subscribe(changed);
    fixture.componentInstance.onMessageEditorSelectionChange({value: 'Before after', selectionStart: 7, selectionEnd: 7});
    fixture.componentInstance.insertEmoji({emoji: '👍🏽', name: 'thumbs up', slug: 'thumbs_up', group: 'People & Body',
      emoji_version: '', unicode_version: '', skin_tone_support: true});
    await fixture.whenStable();
    expect(changed).toHaveBeenLastCalledWith('Before 👍🏽after');
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    expect(document.activeElement).toBe(editor);
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'z', ctrlKey: true, bubbles: true}));
    await fixture.whenStable();
    expect(changed).toHaveBeenLastCalledWith('Before after');
    fixture.componentInstance.onMessageEditorSelectionChange({value: 'Before after', selectionStart: 7, selectionEnd: 12});
    fixture.componentInstance.insertEmoji({emoji: `ce_${'a'.repeat(28)}`, name: 'custom_cat', slug: `ce_${'a'.repeat(28)}`,
      group: 'Community', emoji_version: '', unicode_version: '', skin_tone_support: false});
    expect(changed).toHaveBeenLastCalledWith('Before :custom_cat:');
    fixture.componentRef.setInput('disabled', true);
    await fixture.whenStable();
    const count = changed.mock.calls.length;
    fixture.componentInstance.insertEmoji({emoji: '😀', name: 'grinning', slug: 'grinning', group: 'Smileys & Emotion',
      emoji_version: '', unicode_version: '', skin_tone_support: false});
    expect(changed).toHaveBeenCalledTimes(count);
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Insert emoji"]')?.disabled).toBe(true);
  });
  it('works without a chat transport and enforces supplied capabilities', async () => {
    const fixture = TestBed.createComponent(MessageComposer);
    fixture.componentRef.setInput('value', 'Draft');
    fixture.componentRef.setInput('canAddAttachments', false);
    fixture.componentRef.setInput('canSend', true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const submit = vi.fn();
    fixture.componentInstance.messageSubmit.subscribe(submit);
    expect(root.querySelector('[aria-label="Add files"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();
    expect(submit).toHaveBeenCalledWith('Draft');
    // Transport owns acknowledgement: emitting a request must not clear a draft.
    expect(root.querySelector('[role="textbox"]')?.textContent).toBe('Draft');
    fixture.componentRef.setInput('canCreateMessage', false);
    fixture.componentRef.setInput('restrictionDescription', 'Messaging returns in 2m.');
    await fixture.whenStable();
    expect(root.querySelector('[role="textbox"]')).toBeNull();
    expect(root.textContent).toContain('Messaging returns in 2m.');
    fixture.componentInstance.submitMessage();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('uses the same toolbar in edit mode, preserves drafts, and supports Escape', async () => {
    const fixture = TestBed.createComponent(MessageComposer);
    fixture.componentRef.setInput('editing', true);
    fixture.componentRef.setInput('autofocus', true);
    fixture.componentRef.setInput('value', '**Original**');
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    const save = vi.fn();
    const cancel = vi.fn();
    fixture.componentInstance.messageSubmit.subscribe(save);
    fixture.componentInstance.editCancelled.subscribe(cancel);
    expect(document.activeElement).toBe(editor);
    expect(editor.querySelector('strong')?.textContent).toBe('Original');
    expect(root.querySelector('[aria-label="Add files"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('.markdown-toolbar-toggle')!.click();
    await fixture.whenStable();
    expect((await axe.run(root)).violations).toEqual([]);
    root.querySelector<HTMLButtonElement>('[aria-label="Save changes"]')!.click();
    expect(save).toHaveBeenCalledWith('**Original**');
    fixture.componentRef.setInput('disabled', true);
    await fixture.whenStable();
    expect(editor.getAttribute('contenteditable')).toBe('false');
    fixture.componentInstance.submitMessage();
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    expect(cancel).not.toHaveBeenCalled();
    expect(save).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('disabled', false);
    await fixture.whenStable();
    editor.dispatchEvent(new KeyboardEvent('keydown', {key: 'Escape', bubbles: true}));
    expect(cancel).toHaveBeenCalledOnce();
  });

  it('keeps selections and toolbar IDs isolated between simultaneous composers', async () => {
    const first = TestBed.createComponent(MessageComposer);
    const second = TestBed.createComponent(MessageComposer);
    first.componentRef.setInput('value', 'First');
    second.componentRef.setInput('value', 'Second');
    await Promise.all([first.whenStable(), second.whenStable()]);
    first.componentInstance.onMessageEditorSelectionChange({value: 'First', selectionStart: 0, selectionEnd: 5});
    second.componentInstance.toggleMarkdownToolbar();
    await Promise.all([first.whenStable(), second.whenStable()]);
    expect(first.componentInstance.markdownToolbarID).not.toBe(second.componentInstance.markdownToolbarID);
    second.nativeElement.querySelector('.markdown-selection-toolbar').dispatchEvent(new MouseEvent('pointerdown', {bubbles: true}));
    expect(first.componentInstance.markdownSelection()).toBeNull();
    expect(second.componentInstance.markdownToolbarPinned()).toBe(true);
  });

  it('allows clearing captions only when the adapter permits an empty edit', async () => {
    const fixture = TestBed.createComponent(MessageComposer);
    fixture.componentRef.setInput('editing', true);
    const save = vi.fn();
    fixture.componentInstance.messageSubmit.subscribe(save);
    await fixture.whenStable();
    const button = fixture.nativeElement.querySelector('[aria-label="Save changes"]') as HTMLButtonElement;
    expect(button.disabled).toBe(true);
    fixture.componentInstance.submitMessage();
    expect(save).not.toHaveBeenCalled();
    fixture.componentRef.setInput('allowEmptyEdit', true);
    await fixture.whenStable();
    expect(button.disabled).toBe(false);
    button.click();
    expect(save).toHaveBeenCalledWith('');
  });
});
