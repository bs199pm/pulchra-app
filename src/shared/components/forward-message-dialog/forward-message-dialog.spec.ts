import {MessageForwardingService} from '@core/services/message-forwarding';
import {PostShareDestinations} from '@core/services/posts/post-share-destinations';
import { TestBed } from '@angular/core/testing';
import {NO_ERRORS_SCHEMA, signal} from '@angular/core';
import {HlmToaster} from '@spartan-ng/helm/sonner';
import {MessageComposer} from '../message-composer/message-composer.component';
import type {ProfilePost} from '@core/services/posts/post.service';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ForwardMessageDialogComponent, type ForwardMessageDialogData } from './forward-message-dialog';
import { ChannelService, type Channel } from '@core/services/channel.service';
import { ContentSharingService } from '@core/services/content-sharing.service';
import type { Message } from '@core/services/message.service';
import { OVERLAY_DATA, OVERLAY_REF } from '../../overlay';

describe('forward and share dialog', () => {
  afterEach(() => TestBed.resetTestingModule());

  function renderPostDialog(error = signal('')) {
    const post = {description:'Original caption'} as ProfilePost;
    const data: ForwardMessageDialogData = {content:{kind:'post', post}};
    const destinations = {refresh:vi.fn(), loading:()=>false, destinations:()=>[], error};
    TestBed.configureTestingModule({imports:[ForwardMessageDialogComponent], providers:[
      {provide:PostShareDestinations, useValue:destinations},
      {provide:MessageForwardingService, useValue:{...destinations, directDestinations:()=>[], loadError:()=>undefined}},
      {provide:ChannelService, useValue:{channels:()=>[]}},
      {provide:ContentSharingService, useValue:{}}, {provide:OVERLAY_DATA, useValue:data}, {provide:OVERLAY_REF, useValue:{}},
    ]});
    TestBed.overrideComponent(ForwardMessageDialogComponent, {
      remove:{imports:[MessageComposer]}, add:{schemas:[NO_ERRORS_SCHEMA]},
    });
    const fixture = TestBed.createComponent(ForwardMessageDialogComponent);
    fixture.detectChanges();
    return {fixture, destinations};
  }

  it('shows a retryable toast instead of inline errors or an empty search result when loading fails', async () => {
    const error = signal('');
    const {fixture, destinations} = renderPostDialog(error);
    const toaster = TestBed.createComponent(HlmToaster);
    await toaster.whenStable();
    const calls = destinations.refresh.mock.calls.length;
    error.set('Could not load community channels.');
    fixture.detectChanges();
    const toast = () => toaster.nativeElement.querySelector('[data-sonner-toast][data-type="error"]');
    await vi.waitFor(() => expect(toast()?.textContent).toContain(error()));
    expect(fixture.nativeElement.textContent).not.toMatch(/Could not load|Retry|No matching destinations/);
    const retry = Array.from(toast().querySelectorAll('button') as NodeListOf<HTMLButtonElement>)
      .find(button => button.textContent?.trim() === 'Retry');
    expect(retry).toBeDefined();
    retry!.click();
    expect(destinations.refresh.mock.calls.length).toBeGreaterThan(calls);
    await vi.waitFor(() => expect(toast()).toBeNull());
    error.set('Could not load direct messages.');
    fixture.detectChanges();
    await vi.waitFor(() => expect(toast()?.textContent).toContain(error()));
    await vi.waitFor(() => expect(toast()).toBeNull(), {timeout: 7500});
  }, 12000);

  it('starts post sharing with inline search and keeps the optional message field', () => {
    const {fixture} = renderPostDialog();
    const body = fixture.nativeElement.querySelector('.forward-dialog-body');
    expect(body.firstElementChild.querySelector('input[aria-label="Search destinations"]')).not.toBeNull();
    expect(body.querySelector('.destination-grid')).not.toBeNull();
    expect(body.querySelector('.destination-trigger')).toBeNull();
    expect(body.textContent).not.toContain('Send to');
    expect(body.querySelector('.message-preview')).toBeNull();
    expect(body.textContent).not.toMatch(/Add a message|Optional/);
    expect(body.querySelector('message-composer').getAttribute('ariaLabel')).toBe('Add a message');
  });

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
