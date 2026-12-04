import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import axe from 'axe-core';
import {MessageComposer} from '../message-composer/message-composer.component';
import {MessageTextEditor} from '../message-text-editor/message-text-editor.component';
import {ChannelService} from '@core/services/channel.service';
import {MessageService} from '@core/services/message.service';
import {PermissionService} from '@core/services/permission.service';
import {PunishmentService} from '@core/services/punishment.service';
import {RoleCatalogService} from '@core/services/role-catalog.service';
import {UserService} from '@core/services/user.service';
import {SendMessageComponent} from './send-message';

describe('profile chat composer', () => {
  const channelID = '12345678-1234-4234-8234-123456789012';
  const allowed = ['message.create', 'message.reply.create', 'message.attachment.add', 'media.attach', 'media.spoiler.set'];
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
