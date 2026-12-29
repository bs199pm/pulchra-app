import {ConfirmationService} from '@shared/components/confirmation/confirmation.service';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {afterEach, beforeEach, describe, expect, it, vi} from 'vitest';
import {ChannelService, type Channel, type UpdateChannelRequest} from '@core/services/channel.service';
import {MediaService} from '@core/services/media.service';
import {UserService} from '@core/services/user.service';
import {toUUIDv4} from '@core/utils/uuid.utils';
import {ChannelSettings} from './channel-settings';

const channelID = toUUIDv4('00000000-0000-4000-8000-000000000001');
const mediaID = toUUIDv4('00000000-0000-4000-8000-000000000002');
const permissions = ['channel.name.update', 'channel.description.update', 'channel.icon.update',
  'channel.calling.update', 'channel.anonymous_mode.update', 'channel.nsfw.update'];

function setup(allowed = permissions) {
  const channel = signal<Channel | undefined>({
    channelID, name: 'Chat' as Channel['name'], kind: 'board', position: 0,
    creationTimestamp: 100 as Channel['creationTimestamp'], callingEnabled: false,
    anonymousMode: false, nsfw: false, currentUserPermissions: allowed,
  });
  const update = vi.fn(async (_id: string, request: UpdateChannelRequest) => {
    channel.update(current => ({...current!, ...request} as Channel));
  });
  const remove = vi.fn(async () => undefined);
  const ignore = vi.fn(async () => undefined);
  const leave = vi.fn(async () => undefined);
  const upload = vi.fn(async () => ({mediaID}));
  TestBed.configureTestingModule({providers: [
    {provide: ChannelService, useValue: {updateChannelInApi: update, deleteChannelFromApi: remove,
      ignoreChannelMembershipInApi: ignore, leaveGroupDirectMessageInApi: leave}},
    {provide: MediaService, useValue: {APIUploadMediaFile: upload}},
    {provide: UserService, useValue: {myUser: () => ({userID: 'a'.repeat(64)})}},
  ]});
  const canEdit = signal(true), canDelete = signal(true);
  const settings = TestBed.runInInjectionContext(() => new ChannelSettings(channel, canEdit, canDelete));
  return {settings, channel, canEdit, canDelete, update, remove, ignore, leave, upload};
}

function pickIcon(settings: ChannelSettings) {
  const input = document.createElement('input');
  const file = new File(['image'], 'icon.png', {type: 'image/png'});
  Object.defineProperty(input, 'files', {value: {item: () => file}});
  vi.spyOn(input, 'click').mockImplementation(() => {input.dispatchEvent(new Event('change'));});
  const create = vi.spyOn(document, 'createElement').mockReturnValueOnce(input);
  settings.selectIcon();
  create.mockRestore();
  return file;
}

describe('channel settings ownership', () => {
  beforeEach(() => {
    vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:channel-icon');
    vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.stubGlobal('fetch', vi.fn(async () => ({ok: true})));
  });
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  it('saves permitted fields and keeps restricted fields out of the request', async () => {
    const {settings, update} = setup(['channel.name.update', 'channel.description.update']);
    settings.setName('New name');
    settings.setDescription('  About this channel  ');
    settings.setCallingEnabled(true);
    settings.setNsfw(true);
    expect(settings.hasChanges()).toBe(true);
    await settings.save();
    expect(update).toHaveBeenCalledExactlyOnceWith(channelID, {name: 'New name', description: 'About this channel'});
    expect(settings.hasChanges()).toBe(false);
    expect(settings.notice()).toBe('Channel settings saved.');
    expect(settings.busy()).toBe(false);
  });

  it('retries a failed settings write without uploading the icon a second time', async () => {
    const {settings, upload, update} = setup();
    const file = pickIcon(settings);
    update.mockRejectedValueOnce(new Error('Offline'));
    await settings.save();
    expect(settings.error()).toBe('Offline');
    expect(settings.hasChanges()).toBe(true);
    expect(settings.iconPreviewUrl()).toBe('blob:channel-icon');
    await settings.save();
    expect(upload).toHaveBeenCalledExactlyOnceWith(file, {imageResizePreset: 'compact'});
    expect(update).toHaveBeenLastCalledWith(channelID, expect.objectContaining({mediaID}));
    expect(settings.hasChanges()).toBe(false);
    settings.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledExactlyOnceWith('blob:channel-icon');
  });

  it('clears drafts, feedback, and icon previews when the channel changes', async () => {
    const {settings, channel} = setup();
    settings.setName('Unsaved');
    pickIcon(settings);
    await vi.waitFor(() => expect(settings.iconPreviewUrl()).toBe('blob:channel-icon'));
    settings.openDeleteDialog();
    settings.error.set('Old error');
    channel.set({...channel()!, channelID: mediaID, name: 'Other' as Channel['name']});
    settings.resetForChannel();
    expect(settings.name()).toBe('Other');
    expect(settings.hasChanges()).toBe(false);
    expect(settings.error()).toBeUndefined();
    expect(settings.deleteDialogState()).toBe('closed');
    expect(settings.iconPreviewUrl()).toBeUndefined();
    settings.destroy();
    expect(URL.revokeObjectURL).toHaveBeenCalledTimes(1);
  });

  it('reports deletion only after the backend succeeds and permits retry on failure', async () => {
    const {settings, remove} = setup();
    settings.openDeleteDialog();
    remove.mockRejectedValueOnce(new Error('Offline'));
    expect(await settings.deleteChannel()).toBe(false);
    expect(settings.deleteDialogState()).toBe('open');
    expect(settings.deleteError()).toBe('Offline');
    expect(await settings.deleteChannel()).toBe(true);
    expect(settings.deleteDialogState()).toBe('closed');
  });

  it('respects cancellation and reports which direct conversation was ignored', async () => {
    const {settings, channel, ignore} = setup();
    channel.set({...channel()!, kind: 'dm', dmType: 'direct'});
    const confirm = vi.spyOn(ConfirmationService.prototype, 'confirm').mockResolvedValue(false);
    expect(await settings.ignoreDirectMessage()).toBeUndefined();
    expect(ignore).not.toHaveBeenCalled();
    confirm.mockResolvedValue(true);
    expect(await settings.ignoreDirectMessage()).toBe(channelID);
    expect(ignore).toHaveBeenCalledExactlyOnceWith(channelID);
    expect(settings.busy()).toBe(false);
  });
});
