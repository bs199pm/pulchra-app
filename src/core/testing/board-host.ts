import {centralHost} from '@core/runtime/central-host.mjs';
import {vi} from 'vitest';

export const boardId = 'scope_'+'b'.repeat(51)+'a';
export const communityId = 'scope_'+'a'.repeat(52);
export const memberId = 'pid_'+'c'.repeat(51)+'a';

export const boardMessage = {
  operationId:'1'.repeat(32), authorIdentity:memberId, text:'Hello world', attachments:[] as string[],
  sequence:'1', objectRevision:1, acceptedAtMs:1700000000000,
};

export function boardHost() {
  vi.stubGlobal('pulchraDesktop',{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)});
  vi.stubGlobal('fetch',vi.fn(async()=>{throw Error('Unexpected network request in board spec');}));
  const host = centralHost();
  const row = {scopeId:boardId,keyStatus:'available',name:'announcements',position:0,permissions:3,
    revision:'1',nsfw:false,callingEnabled:true,groupId:null};
  const list=vi.fn(async (_query:unknown)=>({channels:[row],hasMore:false}));
  const history=vi.fn(async (_query:unknown)=>({messages:[] as typeof boardMessage[],localThrough:'0',nextBefore:null as string|null}));
  const mode=vi.fn(async (scopeId:string)=>({scopeId,scopeRevision:'1',anonymousOnly:false,canPost:true,canEnable:false}));
  const session=vi.fn(async()=>({phase:'authenticated',generation:'a'.repeat(32)+':1'}));
  Object.assign(host.account,{session,async *watch(){yield await session();}});
  Object.assign(host.channel,{list,postingMode:mode,capabilities:async()=>({permissions:8209,communityRevision:1})});
  Object.assign(host.groups,{read:async()=>({items:[],communityRevision:'1',next:null})});
  const send=vi.fn(async (_input:unknown)=>({status:'accepted',sequence:'1'}));
  Object.assign(host.message,{history,send,sync:async()=>({hasMore:false,cursor:'0'}),async *events(){}});
  Object.assign(host.notification,{async *scopeChanges(){}});
  Object.assign(host.signals,{async *watch(){}});
  Object.assign(host.readState,{get:async()=>({unreadState:'available',unreadCount:0})});
  Object.assign(host.inbox,{async *changes(){}});
  Object.assign(host.conversation,{async *watchRequests(){}});
  return {host,row,list,history,mode,session,send};
}

export function closeBoardHost(){
  centralHost().disconnect();
  vi.unstubAllGlobals();
}
