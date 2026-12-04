import {TestBed} from '@angular/core/testing';
import {embedProfileId} from '../utils/uuid.utils';
import {vi} from 'vitest';
import {BotCommandsService,CENTRAL_BOT_API} from './bot-commands.service';
import {SDK_REQUEST,invalidateAccountWork} from './standard-library-bridge';
const scope='scope_'+'a'.repeat(52),bot='pid_'+'b'.repeat(51)+'a';
const command={commandId:'command_'+'c'.repeat(51)+'a',permissions:0,name:'ping',description:'Encrypted command'};
describe('central bot catalog',()=>{
 it('completes public replies without rendering a private confirmation',async()=>{
   const response={botIdentity:bot,scopeId:scope,sourceScopeId:scope,historyPending:false,
     messages:{messages:[{operationId:'op_receipt',authorIdentity:bot,text:'pulchra.bot-public-reply.v1\n'+JSON.stringify({scopeId:scope,operationId:'op_'+'a'.repeat(52)})}]},
     reply:{operationId:'op_receipt',dismissed:false,controls:[]}};
   const status=vi.fn(async()=>response);
   TestBed.configureTestingModule({providers:[{provide:CENTRAL_BOT_API,useValue:{status}},{provide:SDK_REQUEST,useValue:vi.fn()}]});
   const service=TestBed.inject(BotCommandsService);
   expect(await service.status('1'.repeat(64))).toEqual({state:'completed',responseID:'op_'+'a'.repeat(52),reply:null});
   response.messages.messages[0].authorIdentity='pid_'+'c'.repeat(51)+'a';
   await expect(service.status('1'.repeat(64))).rejects.toThrow('Invalid private reply');
   response.messages.messages[0].authorIdentity=bot;
   response.sourceScopeId='scope_'+'b'.repeat(51)+'a';
   await expect(service.status('1'.repeat(64))).rejects.toThrow('Invalid public reply receipt');
 });
 it('uses the central identity for the member encoded in an XP card',()=>{
   const member='ff'.repeat(32),identity='pid_'+'7'.repeat(51)+'q';
   expect(embedProfileId(member)).toBe(identity);
   expect(embedProfileId('profile05_'+member)).toBe(identity);
   expect(()=>embedProfileId('123')).toThrow();
 });
 afterEach(()=>TestBed.resetTestingModule());
 it('displays a signed read-only card and rejects authored viewer state or actions',async()=>{
   const node={tag:'div',text:'',styles:{},arguments:{},command:null,children:[],revision:'a'.repeat(64)};
   const response=(tree:unknown)=>({botIdentity:bot,scopeId:scope,historyPending:false,
     messages:{messages:[{operationId:'op_1',authorIdentity:bot,text:'pulchra.bot-card.v1\n'+JSON.stringify({text:'Level progress',tree})}]},
     reply:{operationId:'op_1',dismissed:false,controls:[]}});
   const status=vi.fn(async()=>response(node));
   TestBed.configureTestingModule({providers:[{provide:CENTRAL_BOT_API,useValue:{status}},{provide:SDK_REQUEST,useValue:vi.fn()}]});
   const service=TestBed.inject(BotCommandsService),invocation='1'.repeat(64);
   expect((await service.status(invocation)).reply).toMatchObject({body:'Level progress',embed:{tag:'div'}});
   status.mockResolvedValue(response({...node,children:[{tag:'button',text:'',styles:{},arguments:{},command:'test',children:[]}]}));
   await expect(service.status(invocation)).rejects.toThrow();
   status.mockResolvedValue(response({...node,script_authorized:true}));
   await expect(service.status(invocation)).rejects.toThrow();
 });
 function setup(list:ReturnType<typeof vi.fn>){const legacy=vi.fn();TestBed.configureTestingModule({providers:[{provide:CENTRAL_BOT_API,useValue:{list}},{provide:SDK_REQUEST,useValue:legacy}]});return {service:TestBed.inject(BotCommandsService),legacy};}
 const page=()=>({scopeId:scope,rootScopeId:scope,permissions:String(3+2**41),items:[{status:'available',scopeId:scope,botIdentity:bot,catalogRevision:'1',commands:[command]}],next:null});
 it('uses real central identifiers and filters command-specific grants',async()=>{const data=page();data.items[0].commands.push({...command,commandId:'command_'+'d'.repeat(51)+'a',permissions:8,name:'restricted'});const list=vi.fn(async()=>data),{service,legacy}=setup(list);const result=await service.catalog(scope);expect(result.commands).toEqual([{bot,revision:'1',commandId:command.commandId,rootScopeId:scope,name:'ping',description:'Encrypted command',options:[]}]);expect(result.canUse).toBe(true);expect(legacy).not.toHaveBeenCalled();});
 it('does not expose stale catalog data after an account transition',async()=>{const {service}=setup(vi.fn(async()=>{invalidateAccountWork();return page();}));await expect(service.catalog(scope)).rejects.toThrow('Account changed');});
 it('passes cancellation to the SDK and rejects repeating cursors',async()=>{const list=vi.fn(async()=>({...page(),next:bot})),{service}=setup(list);const controller=new AbortController();await expect(service.catalog(scope,undefined,false,controller.signal)).rejects.toThrow('continuation');expect(list.mock.calls).toHaveLength(2);expect(list.mock.calls[0]).toEqual([{scopeId:scope,after:''},{signal:controller.signal}]);});
});
