import {signal} from '@angular/core';
import {provideRouter} from '@angular/router';
import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import axe from 'axe-core';
import {MessageComposer} from '../message-composer/message-composer.component';
import {MessageTextEditor} from '../message-text-editor/message-text-editor.component';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {AccountPresenceService} from '@core/services/account-presence.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {ChannelService} from '@core/services/channel.service';
import {MessageService} from '@core/services/message.service';
import {PermissionService} from '@core/services/permission.service';
import {PunishmentService} from '@core/services/punishment.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {UserService} from '@core/services/user.service';
import {SendMessageComponent} from './send-message';
import {ApiService} from '@core/services/api.service';
import {ProtocolMediaTransferService} from '@core/services/protocol-media-transfer.service';
import {EMPTY} from 'rxjs';

describe('profile chat composer', () => {
  const channelID = '12345678-1234-4234-8234-123456789012';
  const allowed = ['message.create', 'message.reply.create', 'message.attachment.add', 'media.attach', 'media.upload.image', 'media.spoiler.set'];
  beforeEach(() => {
    TestBed.configureTestingModule({providers: [
      {provide: ChannelService, useValue: {boardChannels: signal([]), getChannelByID: () => ({kind: 'profile_chat', currentUserPermissions: allowed})}},
      {provide: MessageService, useValue: {getMessageByID: () => undefined}},
      {provide: PermissionService, useValue: {can: () => true, canAny: (actions: string[]) => !actions[0].startsWith('gif.')}},
      {provide: PunishmentService, useValue: {ownPunishments: signal([])}},
      {provide: RoleCatalogService, useValue: {roles: signal([])}},
      {provide: UserService, useValue: {users: signal([])}}
    ]});
  });

  async function setup(text = '') {
    const fixture = TestBed.createComponent(SendMessageComponent);
    fixture.componentRef.setInput('channelID', channelID);
    fixture.componentRef.setInput('messageDraft', {channelID, messageText: text, attachments: []});
    await fixture.whenStable();
    const element = fixture.nativeElement as HTMLElement;
    return {fixture, element, composer: fixture.componentInstance};
  }

  it.each([
    ['photo.jpg', 'image/jpeg', 'photo.webp', 'image/webp'],
    ['IMG_0253.MOV', 'video/quicktime', 'IMG_0253.mp4', 'video/mp4'],
  ])('prepares %s locally before Send, displays the host format and cancels removed media', async (name, type, filename, mimeType) => {
    const scopeId = 'scope_' + 'a'.repeat(52), fileId = 'blob_' + 'a'.repeat(52);
    TestBed.overrideProvider(ChannelService, {useValue: {
      boardChannels: signal([]), getChannelByID: () => ({kind: 'dm', currentUserPermissions: [...allowed,'media.upload.video']}),
    }});
    TestBed.overrideProvider(ApiService, {useValue: {sessionToken: () => 'test', sessionChanged: EMPTY}});
    TestBed.overrideProvider(ProtocolMediaTransferService, {useValue: {}});
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    const routes: string[] = [];
    let requestId = '';
    vi.stubGlobal('fetch', vi.fn(async (url: URL, init: RequestInit) => {
      const path = url.pathname;
      routes.push(path);
      if (path.endsWith('/staging')) requestId = JSON.parse(String(init.body)).requestId;
      if (path.endsWith('/finish')) return Response.json({scopeId, fileId, ciphertextBytes:42,
        ciphertextHash:'hash', status:'prepared', availableRemotely:false});
      if (path.endsWith('/description')) return Response.json({scopeId, fileId, filename, mimeType, plaintextBytes:12});
      if (path.endsWith('/content/0')) return new Response(null, {status:404});
      return Response.json({requestId, receivedPieces: path.endsWith('/staging') ? 0 : 1,
        totalPieces:1, cancelled:path.endsWith('/cancel'), finished:false});
    }));
    try {
      vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
      const fixture = TestBed.createComponent(SendMessageComponent);
      fixture.componentRef.setInput('channelID',scopeId);
      const composer = fixture.componentInstance;
      composer.draftChange.subscribe(draft => fixture.componentRef.setInput('messageDraft',draft));
      await fixture.whenStable();
      const bytes = new TextEncoder().encode('photo');
      const file = Object.assign(new File([bytes],name,{type}), {
        slice: () => ({arrayBuffer:async()=>bytes.buffer}),
      });
      await composer.addSelectedAttachments([file]);
      expect(routes).toContain('/v1/files/staging');
      await vi.waitFor(() => expect(composer.composerAttachments()[0]).toMatchObject({displayName:filename, mediaType:mimeType}));
      await fixture.whenStable();
      expect(fixture.nativeElement.textContent).toContain(filename);
      expect(routes.some(path => path.includes('upload'))).toBe(false);
      composer.toggleGallery();
      expect(composer.attachments()[0]).toMatchObject({viewOnce:true, preparation:{requestId}});
      composer.removeComposerAttachment(composer.composerAttachments()[0].id);
      await vi.waitFor(() => expect(routes).toContain('/v1/files/staging/'+requestId+'/cancel'));
    } finally {
      window.dispatchEvent(new Event('pagehide'));
      delete window.pulchraDesktop;
      vi.unstubAllGlobals();
    }
  });

  it('selects View once before adding media in a DM and sends the entire gallery once', async () => {
    TestBed.overrideProvider(ChannelService, {useValue: {
      boardChannels: signal([]), getChannelByID: () => ({kind: 'dm', currentUserPermissions: [...allowed, 'media.upload.video']}),
    }});
    const fixture = TestBed.createComponent(SendMessageComponent);
    fixture.componentRef.setInput('channelID', 'scope_' + 'a'.repeat(52));
    await fixture.whenStable();
    const element: HTMLElement = fixture.nativeElement;
    const composer = fixture.componentInstance;
    composer.draftChange.subscribe(draft => fixture.componentRef.setInput('messageDraft', draft));
    const sent = vi.fn();
    composer.messageSubmit.subscribe(sent);
    element.querySelector<HTMLButtonElement>('button[aria-label="Message privacy"]')!.click();
    await fixture.whenStable();
    const option = Array.from(document.querySelectorAll<HTMLButtonElement>('[role="menuitemcheckbox"]'))
      .find(item => item.textContent?.trim() === 'View once');
    expect(option).toBeDefined();
    option!.click();
    await fixture.whenStable();
    expect(composer.viewOnce()).toBe(true);
    composer.messageText.set('Caption');
    expect(composer.canSend()).toBe(false);
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    for (const name of ['first.mp4', 'second.mp4']) {
      await composer.addSelectedAttachments([new File(['video'], name, {type: 'video/mp4'})]);
      await fixture.whenStable();
    }
    element.querySelector<HTMLButtonElement>('button[aria-label="Send message"]')!.click();
    expect(sent.mock.calls[0][0].attachments.map((item: {viewOnce?: boolean}) => item.viewOnce)).toEqual([true, true]);
    expect(composer.viewOnce()).toBe(false);
  });

  it.skipIf(typeof MediaRecorder === 'undefined')('records and sends a playable voice-only DM', async () => {
    const scope = 'scope_' + 'a'.repeat(52);
    TestBed.overrideProvider(ChannelService, {useValue: {
      boardChannels: signal([]), getChannelByID: () => ({kind: 'dm', currentUserPermissions: [
        'message.create', 'message.attachment.add', 'media.attach',
      ]}),
    }});
    const fixture = TestBed.createComponent(SendMessageComponent);
    fixture.componentRef.setInput('channelID', scope);
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const button = (label: string) => root.querySelector<HTMLButtonElement>(`button[aria-label="${label}"]`);
    expect(button('Record audio message')).toBeTruthy();
    const context = new AudioContext();
    const source = context.createOscillator();
    const microphone = context.createMediaStreamDestination();
    source.connect(microphone);
    const getMicrophone = vi.spyOn(navigator.mediaDevices, 'getUserMedia').mockResolvedValue(microphone.stream);
    try {
      const {userEvent} = await import('vitest/browser');
      source.start();
      await userEvent.click(button('Record audio message')!);
      await context.resume();
      await vi.waitFor(() => expect(button('Stop recording')?.disabled).toBe(false));
      await new Promise(resolve => setTimeout(resolve, 250));
      button('Stop recording')!.click();
      await vi.waitFor(() => expect(button('Send message')?.disabled).toBe(false));
      const sent = vi.fn();
      fixture.componentInstance.messageSubmit.subscribe(sent);
      button('Send message')!.click();
      const [message] = sent.mock.calls[0];
      expect(message.channelID).toBe(scope);
      expect(message.messageText).toBe('');
      const file = message.attachments[0].file as File;
      expect(file.type.startsWith('audio/')).toBe(true);
      expect((await context.decodeAudioData(await file.arrayBuffer())).length).toBeGreaterThan(0);
      expect(microphone.stream.getAudioTracks()[0].readyState).toBe('ended');
    } finally {
      source.stop();
      microphone.stream.getTracks().forEach(track => track.stop());
      getMicrophone.mockRestore();
      await context.close();
    }
  });

  it('offers the direct peer while typing and preserves the selection through draft updates', async () => {
    const scope = 'scope_' + 'a'.repeat(52);
    const peer = {userID: 'pid_' + 'b'.repeat(51) + 'a', username: 'testuser', displayName: 'Test User'};
    TestBed.configureTestingModule({providers: [provideRouter([])]});
    TestBed.overrideProvider(MessageBoardService, {useValue: {currentUser: () => undefined, userByID: () => undefined}});
    TestBed.overrideProvider(CommunityProfileService, {useValue: {accountID: () => peer.userID, isBot: () => false, retain: () => () => {}}});
    TestBed.overrideProvider(CommunityRoleIconsService, {useValue: {}});
    TestBed.overrideProvider(PresenceService, {useValue: {statusForUser: () => 'offline'}});
    TestBed.overrideProvider(AccountPresenceService, {useValue: {}});
    TestBed.overrideProvider(BlockService, {useValue: {isInteractionBlocked: () => false}});
    TestBed.overrideProvider(ChannelService, {useValue: {
      boardChannels: signal([]), channelMembers: signal([]),
      getChannelByID: () => ({channelID: scope, kind: 'dm', dmType: 'direct', directPeerUserID: peer.userID, currentUserPermissions: ['message.create']}),
      directMessagePictureUserID: () => peer.userID,
    }});
    TestBed.overrideProvider(PermissionService, {useValue: {can: () => false, canAny: () => false}});
    TestBed.overrideProvider(UserService, {useValue: {
      users: signal([peer]), myUser: signal(undefined), getUserByID: () => peer,
    }});
    const fixture = TestBed.createComponent(SendMessageComponent);
    fixture.componentRef.setInput('channelID', scope);
    fixture.componentInstance.draftChange.subscribe(draft => fixture.componentRef.setInput('messageDraft', draft));
    await fixture.whenStable();
    const root: HTMLElement = fixture.nativeElement;
    const editor = root.querySelector<HTMLElement>('[role="textbox"]')!;
    editor.focus();
    for (const chunk of ['hey @', 't', 'e']) {
      if (document.execCommand) {
        document.execCommand('insertText', false, chunk);
      } else {
        editor.textContent += chunk;
        document.getSelection()!.collapse(editor.firstChild, editor.textContent.length);
        editor.dispatchEvent(new Event('input', {bubbles: true}));
      }
      await fixture.whenStable();
      expect(root.querySelector('mention-user-search button')?.textContent).toContain('Test User');
    }
    root.querySelector<HTMLButtonElement>('mention-user-search button')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.messageText()).toBe('hey <@' + peer.userID + '> ');
    expect(root.querySelector('mention-user-search')).toBeNull();
    expect(root.querySelector<HTMLButtonElement>('[aria-label="Send message"]')?.disabled).toBe(false);
  });

  it('opens and closes the inline toolbar without selecting text', async () => {
    const {fixture, element} = await setup();
    const toggle = element.querySelector<HTMLButtonElement>('[aria-label="Show formatting toolbar"]')!;
    expect(fixture.debugElement.query(By.directive(MessageTextEditor))).not.toBeNull();
    toggle.click();
    await fixture.whenStable();
    expect(element.querySelector('[role="toolbar"]')?.id).toBe(toggle.getAttribute('aria-controls'));
    expect(toggle.getAttribute('aria-expanded')).toBe('true');
    expect(element.querySelector<HTMLButtonElement>('[aria-label="Bold"]')?.disabled).toBe(true);
    expect((await axe.run(element)).violations).toEqual([]);
    toggle.click();
    await fixture.whenStable();
    expect(element.querySelector('[role="toolbar"]')).toBeNull();
  });

  it('sends all user and role mentions silently and restores the choice with the draft', async () => {
    const text = '<@00000000-0000-4000-8000-000000000001> <@&member>';
    const {fixture, element, composer} = await setup(text);
    const submitted = vi.fn();
    const changed = vi.fn();
    composer.messageSubmit.subscribe(submitted);
    composer.draftChange.subscribe(changed);
    element.querySelector<HTMLButtonElement>('[aria-label="Silent mentions"]')!.click();
    await fixture.whenStable();
    expect(changed).toHaveBeenLastCalledWith({channelID, messageText: text, attachments: [], silentMentions: true});
    element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();
    await fixture.whenStable();
    expect(submitted).toHaveBeenLastCalledWith({channelID, messageText: text, attachments: [], silentMentions: true});
    expect(composer.silentMentions()).toBe(false);
    fixture.componentRef.setInput('messageDraft', {channelID, messageText: text, attachments: [], silentMentions: true});
    await fixture.whenStable();
    expect(element.querySelector('[aria-label="Silent mentions"]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('renders formatting in the shared editor and submits its markdown through profile chat', async () => {
    const {fixture, element, composer} = await setup('hello');
    const submitted = vi.fn();
    composer.messageSubmit.subscribe(submitted);
    element.querySelector<HTMLButtonElement>('.markdown-toolbar-toggle')!.click();
    (fixture.debugElement.query(By.directive(MessageComposer)).componentInstance as MessageComposer).onMessageEditorSelectionChange({value: 'hello', selectionStart: 0, selectionEnd: 5});
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('[aria-label="Bold"]')!.click();
    await fixture.whenStable();
    expect(element.querySelector('[role="textbox"] strong')?.textContent).toBe('hello');
    element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();
    await fixture.whenStable();
    expect(submitted).toHaveBeenCalledWith({channelID, messageText: '**hello**', attachments: []});
    expect(element.querySelector('[role="textbox"]')?.textContent).toBe('');
    expect(element.querySelector('[role="toolbar"]')).not.toBeNull();
  });

  it('keeps image-only replies and attachment spoiler controls working', async () => {
    const {fixture, element, composer} = await setup();
    const file = new File(['image'], 'photo.png', {type: 'image/png'});
    const replyToMessageID = '12345678-1234-7234-8234-123456789012';
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:preview');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {});
    const submitted = vi.fn();
    composer.messageSubmit.subscribe(submitted);
    fixture.componentRef.setInput('messageDraft', {channelID, messageText: '', replyToMessageID, attachments: [{file, spoilered: false}]});
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('[aria-label="Mark as spoiler"]')!.click();
    await fixture.whenStable();
    element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();
    expect(submitted).toHaveBeenCalledWith({channelID, messageText: '', replyToMessageID, attachments: [{file, spoilered: true}]});
    expect(revoke).toHaveBeenCalledWith('blob:preview');
  });
});
