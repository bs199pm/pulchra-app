import {ChannelUsageService} from '@core/services/channel-usage.service';
import {EMPTY} from 'rxjs';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {CommunityCleanupClient} from '@core/services/community-cleanup-client';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {provideRouter} from '@angular/router';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import type {BoardChannel} from '@core/interfaces/message-board';
import {MessageBoardService} from '@core/services/message-board.service';
import {ChannelSettingsTab} from './channel-settings-tab.component';
import {ChannelNotificationPreferencesService} from '@core/services/channel-notification-preferences.service';
import axe from 'axe-core';
import {TRUSTED_OPAQUE_HANDLE_PICKER, type AttachmentPickResult} from '@core/services/file-access/opaque-handle-picker';

describe('ChannelSettingsTab', () => {
  const channel: BoardChannel = {
    channelID: 'channel-general',
    kind: 'board',
    name: 'general',
    description: 'Community conversation',
    nsfw: true,
  };
  let boards: {
    prototype: {activeCommunity: ReturnType<typeof signal<{community_id:string} | null>>};
    boardChannels: ReturnType<typeof signal<readonly BoardChannel[]>>;
    canManageChannel: (id: string) => boolean;
    canShareMedia: (id: string) => boolean;
    canManageChannels: ReturnType<typeof signal<boolean>>;
    updateChannel: ReturnType<typeof vi.fn>;
    deleteChannel: ReturnType<typeof vi.fn>;
    uploadChannelIcon: ReturnType<typeof vi.fn>;
    connected: ReturnType<typeof signal<boolean>>;
    loadMedia: ReturnType<typeof vi.fn>;
  };
  const pickAttachment = vi.fn<() => Promise<AttachmentPickResult>>();
  const mutedUntil = signal<number | undefined>(undefined);
  const setMute = vi.fn(async (_channelID: string, duration: number | null) => {
    mutedUntil.set(duration === null ? undefined : duration === 0 ? 0 : Date.now() + duration);
    return true;
  });

  beforeEach(() => {
    mutedUntil.set(undefined); setMute.mockClear();
    boards = {
      prototype: {activeCommunity: signal({community_id:'alpha'})},
      boardChannels: signal<readonly BoardChannel[]>([channel]),
      canManageChannels: signal(true),
      canManageChannel: id => boards.canManageChannels() && ((boards.boardChannels().find(row => row.channelID === id)?.permissions ?? 511) & 17) === 17,
      canShareMedia: id => ((boards.boardChannels().find(row => row.channelID === id)?.permissions ?? 511) & 129) === 129,
      updateChannel: vi.fn(async () => true),
      deleteChannel: vi.fn(async () => true),
      uploadChannelIcon: vi.fn(async () => ({icon:'attachment-icon',still:null})),
      connected: signal(true),
      loadMedia: vi.fn(async () => null),
    };
    pickAttachment.mockReset();
    TestBed.configureTestingModule({
      imports: [ChannelSettingsTab],
      providers: [provideRouter([]),
        {provide: ChannelUsageService, useValue: {read: async () => 'unauthorized'}},
        {provide: PrototypeCoordinator, useValue: {activeCommunity: signal(null), profile: signal(null)}},
        {provide: CommunityCleanupClient, useValue: {request: async () => ({kind: 'error', code: 'unauthorized'})}},
        {provide: MESSAGE_BOARD_NATIVE_CHANGES, useValue: EMPTY},{provide: MessageBoardService, useValue: boards},
        {provide: ChannelNotificationPreferencesService, useValue: {ready: signal(true), saving: signal(false), error: signal(''),
          load: async () => true, mutedUntil: () => mutedUntil(), setMute}},
        {provide: TRUSTED_OPAQUE_HANDLE_PICKER, useValue: {pickAttachment}}],
    });
  });

  it('preserves an unrelated rename while editing slowmode', async () => {
    const before={...channel,revision:'4',settingsAvailable:true,slowmodeSeconds:0};
    boards.boardChannels.set([before]);
    const fixture=TestBed.createComponent(ChannelSettingsTab);fixture.componentRef.setInput('channelID',channel.channelID);await fixture.whenStable();
    fixture.componentInstance.change({slowmodeSeconds:60});
    boards.boardChannels.set([{...before,name:'Renamed',revision:'5'}]);await fixture.whenStable();
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenCalledWith(channel.channelID,'Renamed',channel.description,true,
      expect.objectContaining({slowmodeSeconds:60,expectedRevision:'5'}));
  });

  it('preserves the draft when another editor changed the same field', async () => {
    boards.boardChannels.set([{...channel,revision:'4',settingsAvailable:false}]);
    const fixture=TestBed.createComponent(ChannelSettingsTab);fixture.componentRef.setInput('channelID',channel.channelID);await fixture.whenStable();
    fixture.componentInstance.change({name:'Draft name'});
    boards.boardChannels.set([{...channel,name:'Newer name',revision:'5',settingsAvailable:false}]);await fixture.whenStable();
    boards.updateChannel.mockResolvedValue(false);await fixture.componentInstance.save();
    expect(boards.updateChannel).not.toHaveBeenCalled();
    expect(fixture.componentInstance.error()).toContain('A setting you edited has changed');
    expect(fixture.componentInstance.draft().name).toBe('Draft name');fixture.componentInstance.reset();
    expect(fixture.componentInstance.draft().name).toBe('Newer name');
  });

  it('defaults capture protection off and saves it with the current channel revision', async () => {
    boards.boardChannels.set([{...channel, revision:'2', settingsAvailable:true, captureProtection:false}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(fixture.componentInstance.draft().captureProtection).toBe(false);
    root.querySelector<HTMLLabelElement>('label[for="channel-settings-capture"]')!.click();
    await fixture.whenStable();
    expect(fixture.componentInstance.draft().captureProtection).toBe(true);
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenCalledWith(channel.channelID, channel.name, channel.description, true,
      expect.objectContaining({captureProtection:true, expectedRevision:'2'}));
  });

  it('keeps history separate from retention and sends a validated window with the channel edit', async () => {
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: true, historyDays: null}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const tab = fixture.componentInstance;
    expect(tab.historyChoice()).toBe('full');
    for (const value of ['0','7','30','90']) {
      tab.setHistory(value);
      expect(tab.draft().historyDays).toBe(Number(value));
    }
    tab.setHistory('custom');
    await fixture.whenStable();
    const days = fixture.nativeElement.querySelector('#channel-history-days') as HTMLInputElement;
    for (const value of ['', '-1', '0', '1.5', '36501']) {
      days.value = value;
      days.dispatchEvent(new Event('input'));
      expect(tab.canSave()).toBe(false);
    }
    days.value = '12';
    days.dispatchEvent(new Event('input'));
    await tab.save();
    expect(boards.updateChannel).toHaveBeenCalledWith(channel.channelID, channel.name, channel.description, true,
      expect.objectContaining({historyDays: 12}));
    tab.setHistory('full');
    expect(tab.draft().historyDays).toBeNull();
  });

  it('saves and discards slowmode through the channel settings footer', async () => {
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: true, slowmodeSeconds: 0}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(root.querySelector('#channel-settings-slowmode')).not.toBeNull();
    fixture.componentInstance.setSlowmode(3600);
    await fixture.whenStable();
    expect(findButton(root, 'Save changes').disabled).toBe(false);
    findButton(root, 'Discard changes').click();
    await fixture.whenStable();
    expect(fixture.componentInstance.draft().slowmodeSeconds).toBe(0);
    fixture.componentInstance.setSlowmode(86400);
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenLastCalledWith(channel.channelID, channel.name, channel.description, true,
      expect.objectContaining({slowmodeSeconds: 86400}));
    fixture.componentInstance.setSlowmode(86401);
    expect(fixture.componentInstance.draft().slowmodeSeconds).not.toBe(86401);
  });

  it('uses the footer for retention-only permission without editing channel details', async () => {
    boards.canManageChannels.set(false);
    let days: number | null = null;
    const request = vi.fn(async (_community: string, op: any) => {
      if (op.kind === 'read_channel_retention') return {kind: 'cleanup', policy_revision: '1', observed_ms: '180000000',
        channels: [{id: channel.channelID, name: 'general'}], retention_days: {[channel.channelID]: days}};
      days = op.older_than_days;
      return {kind: 'saved', operation_id: op.operation_id, policy_revision: '2', exact_replay: false};
    });
    TestBed.overrideProvider(PrototypeCoordinator, {useValue: {activeCommunity: signal({community_id:'alpha'}), profile: signal(null)}});
    TestBed.overrideProvider(CommunityCleanupClient, {useValue: {request}});
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const retention = fixture.componentInstance.retention()!;
    retention.enabled.set(true);retention.dirty.set(true);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    expect(findButton(root, 'Save changes').disabled).toBe(false);
    findButton(root, 'Discard changes').click();await fixture.whenStable();
    expect(retention.enabled()).toBe(false);
    retention.enabled.set(true);retention.dirty.set(true);
    await fixture.whenStable();
    findButton(root, 'Save changes').click();await fixture.whenStable();
    expect(days).toBe(30);
    expect(boards.updateChannel).not.toHaveBeenCalled();
    expect(retention.dirty()).toBe(false);
  });

  it('previews and saves a mention color and restores the default', async () => {
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: true}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const picker = root.querySelector<HTMLInputElement>('#channel-settings-mention-color')!;
    expect(picker.value).toBe('#60a5fa');
    picker.value = '#e879f9'; picker.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(root.querySelector<HTMLElement>('.mention-color-preview')!.style.getPropertyValue('--channel-mention-color')).toBe('#e879f9');
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenLastCalledWith(channel.channelID, channel.name, channel.description, true,
      expect.objectContaining({mentionColor: '#e879f9'}));
    boards.boardChannels.set([{...channel, revision: '3', settingsAvailable: true, mentionColor: '#e879f9'}]);
    await fixture.whenStable();
    findButton(root, 'Use default').click();
    await fixture.whenStable();
    expect(picker.value).toBe('#60a5fa');
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenLastCalledWith(channel.channelID, channel.name, channel.description, true,
      expect.objectContaining({mentionColor: null}));
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });

  it('uses the profile color input for pasted colors, validation, discard and disabled state', async () => {
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: true, mentionColor: '#123456'}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const text = root.querySelector<HTMLInputElement>('app-color-input #channel-settings-mention-color')!;
    const picker = root.querySelector<HTMLInputElement>('app-color-input input[type="color"]')!;
    text.value = 'rgb(236, 72, 153)'; text.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    expect(text.value).toBe('rgb(236, 72, 153)');
    expect(picker.value).toBe('#ec4899');
    expect(fixture.componentInstance.draft().mentionColor).toBe('#ec4899');
    text.value = 'invalid'; text.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    expect(text.getAttribute('aria-invalid')).toBe('true');
    expect(root.querySelector('#mention-color-error')).not.toBeNull();
    expect(findButton(root, 'Save changes').disabled).toBe(true);
    await fixture.componentInstance.save();
    expect(boards.updateChannel).not.toHaveBeenCalled();
    findButton(root, 'Discard changes').click();
    await fixture.whenStable();
    expect(text.value).toBe('#123456');
    expect(root.querySelector('#mention-color-error')).toBeNull();
    picker.value = '#34d399'; picker.dispatchEvent(new Event('input', {bubbles: true}));
    await fixture.whenStable();
    expect(text.value).toBe('#34d399');
    expect(fixture.componentInstance.draft().mentionColor).toBe('#34d399');
    fixture.componentInstance.pending.set(true);
    await fixture.whenStable();
    expect(text.disabled).toBe(true);
    expect(picker.disabled).toBe(true);
    expect(fixture.componentInstance.draft().mentionColor).toBe('#34d399');
  });

  it('uses Spartan fields, switch, and alert dialog controls', async () => {
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;

    expect(root.querySelector('#channel-settings-name')?.getAttribute('data-slot')).toBe('input');
    expect(root.querySelector('#channel-settings-description')?.getAttribute('data-slot')).toBe(
      'textarea',
    );
    expect(root.querySelector('hlm-switch[data-slot="switch"]')).not.toBeNull();

    root.querySelector<HTMLElement>('.advanced-settings summary')!.click();
    await fixture.whenStable();
    findButton(root, 'Delete channel').click();
    await fixture.whenStable();

    expect(fixture.componentInstance.deleteDialogState()).toBe('open');
    expect(document.body.querySelector('[data-slot="alert-dialog-content"]')).not.toBeNull();
  });

  it('passes values from the Spartan controls to the Pulchra operation', async () => {
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const name = root.querySelector('#channel-settings-name');
    const description = root.querySelector('#channel-settings-description');
    if (!(name instanceof HTMLInputElement) || !(description instanceof HTMLTextAreaElement)) {
      throw new Error('Missing Spartan channel settings fields');
    }
    name.value = 'announcements';
    name.dispatchEvent(new Event('input'));
    description.value = 'Community news';
    description.dispatchEvent(new Event('input'));
    await fixture.whenStable();

    findButton(root, 'Save changes').click();
    await fixture.whenStable();

    expect(boards.updateChannel).toHaveBeenCalledWith(
      channel.channelID,
      'announcements',
      'Community news',
      true,
      undefined,
      '',
    );
  });

  it('keeps all draft edits and blocks a conflicting rename before submission', async () => {
    boards.boardChannels.set([{...channel, revision: '4', settingsAvailable: true, callingEnabled: true}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    fixture.componentInstance.change({name: 'My edit', callingEnabled: false});
    boards.boardChannels.set([{...channel, name: 'Remote edit', revision: '5', settingsAvailable: true}]);
    await fixture.whenStable();
    boards.updateChannel.mockResolvedValue(false);
    await fixture.componentInstance.save();
    await fixture.whenStable();
    expect(boards.updateChannel).not.toHaveBeenCalled();
    expect(fixture.componentInstance.draft()).toMatchObject({revision:'4',callingEnabled:false});
    expect(fixture.componentInstance.draft().name).toBe('My edit');
    expect((fixture.nativeElement as HTMLElement).querySelector('[role="alert"]')?.textContent).toContain('Your edits are still here');
    fixture.componentInstance.reset();
    expect(fixture.componentInstance.draft().name).toBe('Remote edit');
  });

  it('resets drafts when switching boards and respects channel-level management permission', async () => {
    const second = {...channel, channelID: 'second', name: 'Second', permissions: 1};
    boards.boardChannels.set([channel, second]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    fixture.componentInstance.change({name: 'Unsaved'});
    fixture.componentRef.setInput('channelID', 'second');
    await fixture.whenStable();
    expect(fixture.componentInstance.draft().name).toBe('Second');
    expect((fixture.nativeElement as HTMLElement).querySelector('#channel-settings-name')).toBeNull();
    await fixture.componentInstance.save();
    expect(boards.updateChannel).not.toHaveBeenCalled();
  });

  it('edits the optional NSFW warning, keeps it when toggled off, and clears it for the default', async () => {
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: true, nsfwMessage: 'Saved warning'}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const input = root.querySelector<HTMLTextAreaElement>('#channel-settings-nsfw-message')!;
    expect(input.value).toBe('Saved warning');
    input.value = '  Custom warning\nSecond line  ';
    input.dispatchEvent(new Event('input'));
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenLastCalledWith(channel.channelID, channel.name, channel.description, true,
      expect.objectContaining({nsfwMessage: 'Custom warning\nSecond line'}));
    fixture.componentInstance.change({nsfw: false, nsfwMessage: 'Keep this draft'});
    await fixture.whenStable();
    expect(root.querySelector('#channel-settings-nsfw-message')).toBeNull();
    fixture.componentInstance.change({nsfw: true});
    await fixture.whenStable();
    expect(root.querySelector<HTMLTextAreaElement>('#channel-settings-nsfw-message')?.value).toBe('Keep this draft');
    fixture.componentInstance.change({nsfwMessage: '   '});
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenLastCalledWith(channel.channelID, channel.name, channel.description, true,
      expect.objectContaining({nsfwMessage: ''}));
    boards.updateChannel.mockClear();
    fixture.componentInstance.change({nsfwMessage: 'x'.repeat(1001)});
    await fixture.componentInstance.save();
    expect(boards.updateChannel).not.toHaveBeenCalled();
    expect(fixture.componentInstance.nsfwMessageError()).not.toBe('');
  });

  it('stages a native image for this channel and removes it without saving until requested', async () => {
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: true}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    pickAttachment.mockResolvedValue({kind: 'selected', handle: 'media_source05_image' as never,
      declaredSize: '1024' as never, mediaType: 'image/webp', displayName: 'icon.webp'});
    await fixture.componentInstance.uploadIcon();
    await fixture.whenStable();
    expect(boards.uploadChannelIcon).toHaveBeenCalledWith(expect.objectContaining({handle:'media_source05_image'}), channel.channelID);
    expect(boards.updateChannel).not.toHaveBeenCalled();
    expect(fixture.componentInstance.draft().icon).toBe('attachment-icon');
    findButton(fixture.nativeElement, 'Remove image').click();
    await fixture.whenStable();
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenCalledWith(channel.channelID, channel.name, channel.description, true,
      {icon: null, iconStill: null, callingEnabled: true, expectedRevision: '2', nsfwMessage: '', mentionColor: null});
  });

  it('lets ordinary members mute and unmute notifications without editing the channel', async () => {
    boards.canManageChannels.set(false);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    const root = fixture.nativeElement as HTMLElement;
    const trigger = root.querySelector<HTMLButtonElement>('[aria-label="Change channel notification mute"]')!;
    expect(trigger.disabled).toBe(false);
    trigger.click(); await fixture.whenStable();
    findButton(document.body, 'For 1 hour').click(); await fixture.whenStable();
    expect(setMute).toHaveBeenLastCalledWith(channel.channelID, 3600_000);
    expect(root.querySelector('.notification-status')?.textContent).toContain('Muted until');
    trigger.click(); await fixture.whenStable();
    findButton(document.body, 'Until I turn it back on').click(); await fixture.whenStable();
    expect(root.querySelector('.notification-status')?.textContent).toContain('Muted indefinitely.');
    trigger.click(); await fixture.whenStable();
    findButton(document.body, 'Turn notifications on').click(); await fixture.whenStable();
    expect(setMute).toHaveBeenLastCalledWith(channel.channelID, null);
    expect(root.querySelector('.notification-status')).toBeNull();
    expect(trigger.textContent).toContain('Mute notifications');
    expect(boards.updateChannel).not.toHaveBeenCalled();
    expect((await axe.run(root, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });

  it('keeps the saved pair when icon processing fails and saves both assets after retry', async () => {
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: true, mediaID: 'old' as never, stillMediaID: 'old-still' as never}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    pickAttachment.mockResolvedValue({kind: 'selected', handle: 'animation-source' as never,
      declaredSize: '100' as never, mediaType: 'image/apng', displayName: 'icon.apng',
      still: {handle: 'still-source' as never, declaredSize: '20' as never, mediaType: 'image/webp', displayName: 'still.webp'}});
    boards.uploadChannelIcon.mockRejectedValueOnce(new Error('The channel image could not be uploaded.'));
    await fixture.componentInstance.uploadIcon();
    expect(fixture.componentInstance.draft().icon).toBe('old');
    expect(fixture.componentInstance.draft().iconStill).toBe('old-still');
    expect(boards.updateChannel).not.toHaveBeenCalled();
    boards.uploadChannelIcon.mockResolvedValueOnce({icon:'animated',still:'still'});
    await fixture.componentInstance.uploadIcon();
    await fixture.componentInstance.save();
    expect(boards.updateChannel).toHaveBeenLastCalledWith(channel.channelID, channel.name, channel.description, true,
      expect.objectContaining({icon: 'animated', iconStill: 'still'}));
  });

  it('does not silently discard icon changes if the extended settings connection fails', async () => {
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: true}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    fixture.componentInstance.change({callingEnabled: false});
    boards.boardChannels.set([{...channel, revision: '2', settingsAvailable: false}]);
    await fixture.whenStable();
    await fixture.componentInstance.save();
    expect(boards.updateChannel).not.toHaveBeenCalled();
    expect(fixture.componentInstance.draft().callingEnabled).toBe(false);
    expect(fixture.componentInstance.error()).toContain('currently unavailable');
  });

  it('rejects non-images and ignores a picker result after switching channels', async () => {
    boards.boardChannels.set([{...channel, settingsAvailable: true}, {...channel, channelID: 'second', settingsAvailable: true}]);
    const fixture = TestBed.createComponent(ChannelSettingsTab);
    fixture.componentRef.setInput('channelID', channel.channelID);
    await fixture.whenStable();
    pickAttachment.mockResolvedValue({kind: 'selected', handle: 'media_source05_video' as never,
      declaredSize: '1024' as never, mediaType: 'video/mp4'});
    await fixture.componentInstance.uploadIcon();
    expect(boards.uploadChannelIcon).not.toHaveBeenCalled();
    let resolve!: (value: AttachmentPickResult) => void;
    pickAttachment.mockImplementation(() => new Promise(done => {resolve = done;}));
    const pending = fixture.componentInstance.uploadIcon();
    fixture.componentRef.setInput('channelID', 'second');
    await fixture.whenStable();
    resolve({kind: 'selected', handle: 'media_source05_image' as never, declaredSize: '1024' as never, mediaType: 'image/webp'});
    await pending;
    expect(boards.uploadChannelIcon).not.toHaveBeenCalled();
    expect(fixture.componentInstance.draft().icon).toBeNull();
  });
});

function findButton(root: ParentNode, label: string): HTMLButtonElement {
  const button = Array.from(root.querySelectorAll('button')).find((value) =>
    value.getAttribute('aria-label') === label || value.textContent?.includes(label),
  );
  if (button === undefined) throw new Error(`Missing button: ${label}`);
  return button;
}
