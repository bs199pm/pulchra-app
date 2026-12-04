import {PrototypeCoordinator} from './orchestration/prototype-coordinator';
import {TestBed} from '@angular/core/testing';
import {signal} from '@angular/core';
import {MessageForwardingService} from './message-forwarding';
import {MessageBoardService} from './message-board.service';
import {ChannelService} from './channel.service';
import {UserService} from './user.service';
import {ApiService} from './api.service';
import type {BoardMessage} from '@core/interfaces/message-board';
const send=vi.fn();
const dm='scope_'+'d'.repeat(51)+'a';

describe('board to DM forwarding', () => {
  const channels = signal<unknown[]>([]);
  const load = vi.fn();
  const users = signal<{userID:string; username:string; displayName:string}[]>([]);
  const summaries = vi.fn();
  let session = 'alice';
  const source: BoardMessage = {messageID:'op_'+'a'.repeat(52), channelID:'scope_'+'b'.repeat(51)+'a', userID:'pid_'+'c'.repeat(51)+'a',
    createdAtMs:1788964200123, state:'ready', validationState:null,
    message:'Hello **there**', attachmentIDs:['image', 'spoiler'], spoilerAttachmentIDs:['spoiler']};
  beforeEach(() => {
    session = 'alice'; send.mockReset().mockResolvedValue({}); load.mockReset();
    users.set([]); summaries.mockReset().mockResolvedValue([]);
    channels.set([{channelID:dm, name:'My group', kind:dm, dmType:'group', currentUserAccepted:true, currentUserPermissions:['message.create']}]);
    Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
    vi.stubGlobal('fetch',vi.fn(async(url:unknown,init?:RequestInit)=>{
      expect(new URL(String(url)).pathname).toBe('/v1/messages/forward');
      const body=JSON.parse(String(init?.body));await send(body);
      return new Response(JSON.stringify({requestId:body.requestId,scopeId:body.targetScopeId,operationId:'op_'+'a'.repeat(52),status:'accepted',sequence:'2'}),{headers:{'Content-Type':'application/json'}});
    }));
    TestBed.configureTestingModule({providers:[
      {provide:PrototypeCoordinator,useValue:{activeCommunity:()=>({community_name:'Test community'})}},
      {provide:MessageBoardService,useValue:{forwardChannels:()=>[],ensureChannelCatalog:vi.fn(),loadMedia:load,userByID:()=>({displayName:'Original author'})}},
      {provide:ChannelService,useValue:{dmChannels:channels,refreshDirectChannels:vi.fn()}},
      {provide:UserService,useValue:{getUserByID:(id:string)=>users().find(user=>user.userID===id),loadUserSummaries:summaries}},
      {provide:ApiService,useValue:{sessionToken:()=>session}},
    ]});
  });
  afterEach(()=>{window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});
  it('loads uncached DM peer names through the batched summary cache for search', async () => {
    channels.set([{channelID:dm, name:'Conversation', dmType:'direct', directPeerUserID:'bob', currentUserPermissions:['message.create']}]);
    summaries.mockImplementation(async()=>{users.set([{userID:'bob',username:'bob123',displayName:'Robert'}]);});
    const service = TestBed.inject(MessageForwardingService);
    await service.refresh();
    expect(summaries).toHaveBeenCalledWith(['bob']);
    expect(service.directDestinations()[0]).toMatchObject({name:'Robert',keywords:'bob123',userID:'bob'});
    expect(service.loadError()).toBe('');
  });
  it('retries the same opaque reference without copying text or attachments', async () => {
    const service=TestBed.inject(MessageForwardingService),attempt={};
    send.mockRejectedValueOnce(new Error('Acknowledgement lost')).mockResolvedValue({});
    await expect(service.forwardMessage(source,dm,attempt)).rejects.toMatchObject({uncertain:true});
    await service.forwardMessage(source,dm,attempt);
    expect(send).toHaveBeenCalledTimes(2);expect(send.mock.calls[1]).toEqual(send.mock.calls[0]);
    expect(send.mock.calls[0][0]).toEqual({requestId:expect.any(String),sourceScopeId:source.channelID,sourceOperationId:source.messageID,targetScopeId:dm});
    expect(JSON.stringify(send.mock.calls)).not.toContain(source.message);
    await expect(service.forwardMessage({...source,messageID:'other'},dm,attempt)).rejects.toThrow('source changed');
    expect(send).toHaveBeenCalledTimes(2);
  });
  it('rejects non-writable destinations, already forwarded messages and stale account attempts', async () => {
    const service=TestBed.inject(MessageForwardingService);
    channels.update(rows=>[...rows,{channelID:'anon',anonymousMode:true,currentUserPermissions:['message.create']},{channelID:'read-only',currentUserPermissions:[]}]);
    expect(service.directDestinations().map(item=>item.id)).toEqual([dm]);
    await expect(service.forwardMessage(source,'read-only',{})).rejects.toThrow('no longer available');
    await expect(service.forwardMessage({...source,isForwarded:true},dm,{})).rejects.toThrow('original');
    const attempt={};
    send.mockImplementationOnce(async()=>{session='bob';return {};});
    await expect(service.forwardMessage(source,dm,attempt)).rejects.toThrow('account changed');
    await expect(service.forwardMessage(source,dm,attempt)).rejects.toThrow('account changed');
    expect(send).toHaveBeenCalledTimes(1);
  });
});
