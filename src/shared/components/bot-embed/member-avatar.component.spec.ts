import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {provideRouter} from '@angular/router';
import {BotEmbed} from './bot-embed.component';
import {BotCommandsService} from '@core/services/bot-commands.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {UserService} from '@core/services/user.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {MediaService} from '@core/services/media.service';
import {OverlayService} from '../../overlay';
import {SDK_REQUEST} from '@core/services/standard-library-bridge';
import {embedProfileId} from '@core/utils/uuid.utils';
import type {BotEmbedNode} from '@core/interfaces/bot-embed';

it('renders a game’s own initials and another account’s avatar without a populated channel roster',async()=>{
  vi.stubGlobal('ResizeObserver',class {observe() {} disconnect() {}});
  const ownHex='11'.repeat(32),botHex='22'.repeat(32),ownID=embedProfileId(ownHex),botID=embedProfileId(botHex);
  const file='blob_'+'a'.repeat(52);
  const own={userID:ownID,displayName:'Player One',profilePicture:{backgroundColor:'#123456'}};
  const bot={userID:botID,displayName:'Morsbot',profilePicture:{imageMediaID:file}};
  const asset=signal<unknown>(undefined),load=vi.fn(async()=>{throw Error('Temporarily unavailable');});
  const retain=vi.fn(()=>()=>{});
  TestBed.configureTestingModule({providers:[provideRouter([]),
    {provide:BotCommandsService,useValue:{}},
    {provide:SDK_REQUEST,useValue:vi.fn()},
    {provide:MessageBoardService,useValue:{communityUsers:()=>[],currentUser:()=>own,userByID:()=>null}},
    {provide:UserService,useValue:{myUser:()=>own,getUserByID:(id:string)=>id===botID?bot:own}},
    {provide:CommunityProfileService,useValue:{retain,accountID:(id:string)=>id,isBot:()=>false}},
    {provide:CommunityRoleIconsService,useValue:{forMember:()=>null}},
    {provide:PresenceService,useValue:{statusForUser:()=> 'offline'}},
    {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
    {provide:MediaService,useValue:{getMediaAssetByID:()=>asset(),APILoadMediaAssetByID:load}},
    {provide:OverlayService,useValue:{}},
  ]});
  const image=(id:string):BotEmbedNode=>({tag:'img',text:'',styles:{width:'32px',height:'32px','border-radius':'999px'},command:null,arguments:{},children:[],image:{asset:{kind:'member_avatar',member_id:id},alt:'Player'}});
  const fixture=TestBed.createComponent(BotEmbed);
  fixture.componentRef.setInput('message',{messageID:'post05_'+'33'.repeat(32),channelID:'channel05_'+'44'.repeat(32),userID:botID,
    message:'',state:'ready',validationState:'committed',embed:{tag:'div',text:'',styles:{display:'flex'},command:null,arguments:{},children:[image(ownHex),image(botHex)]}});
  try {
    await fixture.whenStable();
    const roots=Array.from((fixture.nativeElement as HTMLElement).shadowRoot!.querySelectorAll('embed-member-avatar')).map(el=>el.shadowRoot!);
    expect(roots).toHaveLength(2);
    expect(roots[0].querySelector('.avatar-initials')?.textContent?.trim()).toBe('PO');
    await vi.waitFor(()=>expect(load).toHaveBeenCalledWith(file,{force:false,avatarOwner:botID}));
    expect(retain).toHaveBeenCalledWith(botID);
    asset.set({mediaID:file,url:'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAusB9Wl6mXcAAAAASUVORK5CYII=',mimeType:'image/png',fileSizeBytes:68,uploadStatus:'ready'});
    await fixture.whenStable();
    expect(roots[1].querySelector<HTMLImageElement>('img.full-resolution')?.src).toContain('data:image/png');
    expect(roots[0].querySelector('.status-indicator')).toBeNull();
  } finally {fixture.destroy();TestBed.resetTestingModule();vi.unstubAllGlobals();}
});
