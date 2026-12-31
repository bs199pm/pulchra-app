import {NO_ERRORS_SCHEMA, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {PROTOTYPE_CLIENT} from '@core/interfaces/prototype-api';
import {DeepLinkInbox} from '@core/services/deep-link-inbox';
import {serverConfigurationLink, readServerConfiguration} from '@core/utils/server-configuration-link';
import {firstPreviewUrl} from '@core/utils/link-preview';
import {By} from '@angular/platform-browser';
import {vi} from 'vitest';
import axe from 'axe-core';
import {MessageActions} from '../../message-actions/message-actions.component';
import {MessageSurface} from '../../message-surface/message-surface.component';
import {MessageComposer} from '../../message-composer/message-composer.component';
import {UserService} from '@core/services/user.service';
import {MessageService} from '@core/services/message.service';
import {ChannelService} from '@core/services/channel.service';
import {PermissionService} from '@core/services/permission.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {ReportDialogService} from '../../report-dialog/report-dialog.service';
import {UserDisplayComponent} from '../../user-display/user-display';
import {MediaDisplayComponent} from '../../media-display/media-display';
import {EmojiDisplayComponent} from '../../emoji-display/emoji-display';
import {EmojiSelectorComponent} from '../../emoji-selector/emoji-selector';
import {EmojiPanelComponent} from '../../emoji-panel/emoji-panel';
import {ForwardedMessageCardComponent} from '../../forwarded-message-card/forwarded-message-card';
import {MobileForwardMessageDrawerComponent} from '../../mobile-forward-message-drawer/mobile-forward-message-drawer';
import {MarkdownRendererComponent} from '../../markdown-renderer/markdown-renderer';
import {PostEmbedCardComponent} from '../../post-embed-card/post-embed-card';
import {DiscordMessageFormatComponent} from './discord-message-format';
import {OverlayHostComponent} from '../../../overlay';

describe('direct message shared presentation', () => {
  const message = {
    messageID: '00000000-0000-7000-8000-000000000001',
    channelID: '00000000-0000-4000-8000-000000000001',
    userID: 'a'.repeat(64), message: 'Hello', timestamp: 100, deliveryStatus: 'delivered',
  };
  const permissions = signal(['message.reply.create', 'message.forward', 'message.reaction.create']);

  beforeEach(() => {
    permissions.set(['message.reply.create', 'message.forward', 'message.reaction.create']);
    TestBed.configureTestingModule({providers: [
      {provide: UserService, useValue: {myUser: () => ({userID: 'b'.repeat(64)})}},
      {provide: MessageService, useValue: {}},
      {provide: ChannelService, useValue: {getChannelByID: () => ({kind: 'dm', currentUserPermissions: permissions()})}},
      {provide: PermissionService, useValue: {can: () => true}},
      {provide: RoleCatalogService, useValue: {}},
      {provide: ReportDialogService, useValue: {}},
    ]}).overrideComponent(DiscordMessageFormatComponent, {
      remove: {imports: [UserDisplayComponent, MediaDisplayComponent, EmojiDisplayComponent,
        EmojiSelectorComponent, EmojiPanelComponent, ForwardedMessageCardComponent,
        MobileForwardMessageDrawerComponent, MarkdownRendererComponent, PostEmbedCardComponent, MessageComposer]},
      add: {schemas: [NO_ERRORS_SCHEMA]},
    });
  });

  it('renders a standalone DM invite as a community card and opens the original invite', async () => {
    const uri = 'https://pulchra.mors/join/#' + 'a'.repeat(21) + 'Q';
    const previewCommunityInvite = vi.fn(async () => ({community_name:'Garden',description:'Welcome'}));
    const open = vi.fn();
    TestBed.overrideProvider(PROTOTYPE_CLIENT,{useValue:{previewCommunityInvite}});
    TestBed.overrideProvider(DeepLinkInbox,{useValue:{open}});
    const fixture = TestBed.createComponent(DiscordMessageFormatComponent);
    fixture.componentRef.setInput('message',{...message,message:'  '+uri+'  '});
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('community-card h3')?.textContent).toBe('Garden');
    expect(root.querySelector('.message-text,link-preview-card')).toBeNull();
    root.querySelector<HTMLAnchorElement>('community-invite-card a')!.click();
    expect(open).toHaveBeenCalledExactlyOnceWith(uri);
    fixture.componentRef.setInput('message',{...message,message:'join '+uri});
    await fixture.whenStable();
    expect(root.querySelector('community-invite-card')).toBeNull();
    fixture.componentRef.setInput('message',{...message,message:uri,isBlocked:true});
    await fixture.whenStable();
    expect(root.querySelector('community-invite-card')).toBeNull();
    expect(previewCommunityInvite).toHaveBeenCalledTimes(1);
  });

  it('reviews a shared server in a DM and only saves after Apply', async () => {
    const entry = {nickname: 'New ??', url: 'https://primary.example', mirrors: ['https://z.example', 'https://a.example']};
    const link = serverConfigurationLink(entry);
    expect(firstPreviewUrl(link)).toBeUndefined();
    expect(readServerConfiguration(link + ' more')).toBeNull();
    expect(readServerConfiguration(link.split('#')[0] + '#' + btoa(JSON.stringify({
      version: 1, name: 'Test', routes: ['https://user:pass@example.org'],
    })).replace(/=+$/, ''))).toBeNull();
    const serverChange = vi.fn().mockResolvedValue([entry]);
    const serverList = vi.fn().mockResolvedValue([{nickname: 'Previous', url: entry.url}]);
    vi.stubGlobal('pulchraDesktop', {serverList, serverChange});
    try {
      const fixture = TestBed.createComponent(DiscordMessageFormatComponent);
      fixture.componentRef.setInput('message', {...message, message: link});
      await fixture.whenStable();
      const root: HTMLElement = fixture.nativeElement;
      const review = root.querySelector<HTMLButtonElement>('server-configuration-card button')!;
      expect(root.textContent).not.toContain(entry.url);
      expect(root.textContent).toContain('3 connections');
      expect(review.textContent).toContain('Review configuration');
      expect(root.querySelector('.message-markdown')).toBeNull();
      expect(serverList).not.toHaveBeenCalled();
      const button = (label: string) => Array.from(document.querySelectorAll('hlm-dialog-content button'))
        .find(node => node.textContent?.trim() === label) as HTMLButtonElement;
      review.click();
      await vi.waitFor(() => expect(button('Keep existing')).toBeTruthy());
      const dialog = document.querySelector('hlm-dialog-content')!;
      expect(dialog.textContent).toContain('Previous');
      expect(dialog.textContent).toContain(entry.nickname);
      expect(dialog.textContent).not.toContain('https://');
      button('Show addresses').click();
      await fixture.whenStable();
      expect(Array.from(dialog.querySelectorAll('bdi'), node => node.textContent)).toEqual([entry.url, entry.url, ...entry.mirrors]);
      button('Keep existing').click();
      await vi.waitFor(() => expect(document.querySelector('hlm-dialog-content')).toBeNull());
      expect(serverChange).not.toHaveBeenCalled();
      serverList.mockResolvedValue([]);
      review.click();
      await vi.waitFor(() => expect(button('Apply')).toBeTruthy());
      expect(document.querySelector('hlm-dialog-content')?.textContent).not.toContain('https://');
      button('Apply').click();
      await vi.waitFor(() => expect(document.querySelector('hlm-dialog-content')?.textContent).toContain('configuration saved'));
      expect(serverChange).toHaveBeenCalledExactlyOnceWith('save', entry.url, entry.nickname, entry.mirrors);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('shows disappearing DM details on the grouped timer without a footer', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormatComponent);
    fixture.componentRef.setInput('message', {...message, expiresAtMs: Date.now()+60000});
    fixture.componentRef.setInput('sameUserAbove', true);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('.user-pfp .message-expiry')?.getAttribute('aria-label')).toContain('Disappears');
    expect(root.textContent).not.toContain('Disappears');
  });

  it('renders shared rows and actions, forwards replies, and applies permission changes', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormatComponent);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    expect(fixture.debugElement.query(By.directive(MessageSurface))).not.toBeNull();
    expect(fixture.debugElement.query(By.directive(MessageActions))).not.toBeNull();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[aria-label="Edit message"]')).toBeNull();
    const reply = vi.fn();
    fixture.componentInstance.replyActionClick.subscribe(reply);
    root.querySelector<HTMLButtonElement>('[aria-label="Reply"]')!.click();
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({messageID: message.messageID}));
    permissions.set([]);
    await fixture.whenStable();
    expect(root.querySelector('[aria-label="Reply"]')).toBeNull();
    expect(root.querySelector('[aria-label="Forward message"]')).toBeNull();
    expect(root.querySelector('[aria-label="Add reaction"]')).toBeNull();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });

  it('announces a pending text DM without adding a visible status line', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormatComponent);
    fixture.componentRef.setInput('message', {...message, userID: 'b'.repeat(64), deliveryStatus: 'pending'});
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[role="status"].sr-only')?.textContent).toContain('Sending…');
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    expect(root.querySelector('[role="status"].sr-only')).toBeNull();
  });

  it('shows the local gallery status and retries a failed photo-only DM from its row', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormatComponent);
    const pending = {...message, messageID: undefined, userID: 'b'.repeat(64), message: '',
      deliveryStatus: 'pending', localGalleryCount: 5};
    fixture.componentRef.setInput('message', pending);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    expect(root.querySelector('[role="status"].sr-only')?.textContent).toContain('Sending…');
    const button = root.querySelector<HTMLButtonElement>('once-gallery .open')!;
    expect(button.textContent).toContain('View 5 attachments');
    expect(button.querySelector('.mark')).not.toBeNull();
    expect(button.disabled).toBe(true);
    expect(root.querySelector('media-display')).toBeNull();
    const retryDelivery = vi.fn();
    fixture.componentRef.setInput('message', {...pending, deliveryStatus: 'failed', retryDelivery});
    await fixture.whenStable();
    expect(root.textContent).toContain('Failed to deliver');
    root.querySelector<HTMLButtonElement>('.message-failure button')!.click();
    expect(retryDelivery).toHaveBeenCalledTimes(1);
    fixture.componentRef.setInput('message', {...message, galleryIDs: ['a','b','c','d','e']});
    await fixture.whenStable();
    expect(root.querySelector('once-gallery .open:enabled')?.textContent).toContain('View 5 attachments');
  });

  it('never exposes actions for blocked messages', async () => {
    const fixture = TestBed.createComponent(DiscordMessageFormatComponent);
    fixture.componentRef.setInput('message', {...message, isBlocked: true});
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Message blocked');
    expect(fixture.debugElement.query(By.directive(MessageActions))).toBeNull();
  });

  it('uses the same actions after a touch long press and closes them after replying', async () => {
    const overlayHost = TestBed.createComponent(OverlayHostComponent);
    const fixture = TestBed.createComponent(DiscordMessageFormatComponent);
    fixture.componentRef.setInput('message', message);
    await fixture.whenStable();
    const container = fixture.nativeElement.querySelector('.message-container');
    fixture.componentInstance.onMessagePointerDown({
      pointerType: 'touch', isPrimary: true, button: 0, pointerId: 1,
      clientX: 20, clientY: 20, currentTarget: container, target: container,
    } as PointerEvent);
    await vi.waitFor(() => expect(fixture.componentInstance.longPressActionsOpen()).toBe(true));
    await Promise.all([fixture.whenStable(), overlayHost.whenStable()]);
    expect(fixture.debugElement.query(By.directive(MessageActions))).toBeNull();
    const actions = overlayHost.debugElement.query(By.directive(MessageActions));
    expect(actions.componentInstance.floating()).toBe(true);
    expect(actions.componentInstance.overlayParent()).toBeDefined();
    const reply = vi.fn();
    fixture.componentInstance.replyActionClick.subscribe(reply);
    actions.nativeElement.querySelector('[aria-label="Reply"]').click();
    await vi.waitFor(() => expect(fixture.componentInstance.longPressActionsOpen()).toBe(false));
    expect(reply).toHaveBeenCalledWith(expect.objectContaining({messageID: message.messageID}));
    fixture.componentInstance.onMessagePointerEnd({pointerId: 1} as PointerEvent);
    await fixture.whenStable();
    expect(fixture.debugElement.query(By.directive(MessageActions))).not.toBeNull();
  });
});
