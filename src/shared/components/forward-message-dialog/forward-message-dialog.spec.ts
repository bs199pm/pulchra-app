import {MessageForwardingService} from '@core/services/message-forwarding';
import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it } from 'vitest';
import { ForwardMessageDialogComponent, type ForwardMessageDialogData } from './forward-message-dialog';
import { ChannelService, type Channel } from '@core/services/channel.service';
import { ContentSharingService } from '@core/services/content-sharing.service';
import type { Message } from '@core/services/message.service';
import { OVERLAY_DATA, OVERLAY_REF } from '../../overlay';

describe('private forwarded content warning', () => {
  afterEach(() => TestBed.resetTestingModule());

  it('warns when an authorized private snapshot is forwarded again to a public destination', () => {
    const publicChannel = {channelID:'00000000-0000-4000-8000-000000000001', name:'Profile chat', restricted:false} as Channel;
    const privateChannel = {...publicChannel, channelID:'00000000-0000-4000-8000-000000000002', restricted:true} as Channel;
    const message = {channelID:publicChannel.channelID, forwardedMessage:{message:'Private original', originalTimestamp:100,
      source:{restricted:false, privateSource:true, channelID:privateChannel.channelID}}} as Message;
    const data: ForwardMessageDialogData = {content:{kind:'message', message}};
    TestBed.configureTestingModule({imports:[ForwardMessageDialogComponent], providers:[
      {provide:PostShareDestinations, useValue:{}},
      {provide:ChannelService, useValue:{channels:()=>[publicChannel,privateChannel],getChannelByID:(id:string) => id === publicChannel.channelID ? publicChannel : privateChannel}},
      {provide:MessageForwardingService,useValue:{refresh:async()=>{}}}, {provide:ContentSharingService, useValue:{}}, {provide:OVERLAY_DATA, useValue:data}, {provide:OVERLAY_REF, useValue:{}},
    ]});
    TestBed.overrideComponent(ForwardMessageDialogComponent, {set:{template:'', imports:[]}});
    const dialog = TestBed.createComponent(ForwardMessageDialogComponent).componentInstance;
    dialog.selectedChannelID.set(publicChannel.channelID);
    expect(dialog.showsPrivateChannelWarning()).toBe(true);
    dialog.selectedChannelID.set(privateChannel.channelID);
    expect(dialog.showsPrivateChannelWarning()).toBe(false);
  });
});
