import {Subject} from 'rxjs';
import {MESSAGE_BOARD_NATIVE_CHANGES} from './message-board-native-changes';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {AnonymousBoardService,CHANNEL_POSTING_HOST} from './anonymous-board.service';
import {invalidateAccountWork} from './standard-library-bridge';
const channel='scope_'+'a'.repeat(52);
const mode={scopeId:channel,scopeRevision:'2',anonymousOnly:false,canPost:true,canEnable:true};
const flush=()=>new Promise(resolve=>setTimeout(resolve,0));
describe('central channel posting mode',()=>{
 let changes:Subject<void>,read:ReturnType<typeof vi.fn>,enable:ReturnType<typeof vi.fn>;
 beforeEach(()=>{
   changes=new Subject<void>();read=vi.fn().mockResolvedValue(mode);enable=vi.fn().mockResolvedValue({});
   TestBed.configureTestingModule({providers:[{provide:MESSAGE_BOARD_NATIVE_CHANGES,useValue:changes},
     {provide:CHANNEL_POSTING_HOST,useValue:()=>({channel:{postingMode:read,enableAnonymous:enable}})}]});
 });
 afterEach(()=>TestBed.resetTestingModule());
 it('uses current verified mode without peer readiness or idle scheduling',async()=>{
   const service=TestBed.inject(AnonymousBoardService);service.select(channel);await flush();
   expect(service.state()?.enabled).toBe(false);expect(service.unavailable()).toBe(false);
   expect(read).toHaveBeenCalledTimes(1);await flush();expect(read).toHaveBeenCalledTimes(1);
 });
 it('waits for verified board history and keeps host-owned authorship',async()=>{
   read.mockResolvedValue({...mode,anonymousOnly:true});
   const service=TestBed.inject(AnonymousBoardService);service.select(channel);await flush();
   expect(service.enabled()).toBe(true);expect(service.state()?.keys_ready).toBe(false);
   service.acceptMessages(channel,[{operationId:'op_alias',text:'Anonymous text',anonymous:true,anonymousOwned:true,objectRevision:'1'},
     {operationId:'op_named',text:'Named text',anonymous:false,anonymousOwned:false,objectRevision:'1'}]);
   expect(service.state()?.keys_ready).toBe(true);expect(service.state()?.posts).toEqual([{id:'op_alias',text:'Anonymous text',reply_to:null,revision:'1',own:true,pending:false,attachments:[]}]);
   service.invalidateMessages(channel);expect(service.state()?.keys_ready).toBe(false);expect(service.state()?.posts).toEqual([]);
   service.select('');expect(service.state()).toBeNull();service.acceptMessages(channel,[{operationId:'late',text:'Stale',anonymous:true,anonymousOwned:true,objectRevision:'1'}]);expect(service.state()).toBeNull();
 });
 it('cancels old channel reads and discards their result',async()=>{
   let finish!:(v:unknown)=>void;
   read.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
   const service=TestBed.inject(AnonymousBoardService);service.select(channel);
   const other='scope_'+'b'.repeat(51)+'a';read.mockResolvedValue({...mode,scopeId:other});
   service.select(other);expect(read.mock.calls[0][1].signal.aborted).toBe(true);
   finish({...mode,anonymousOnly:true});await flush();
   expect(read).toHaveBeenCalledTimes(2);expect(service.enabled()).toBe(false);
 });
 it('discards account changes during reads',async()=>{
   let finish!:(v:unknown)=>void;read.mockImplementation(()=>new Promise(resolve=>finish=resolve));
   const service=TestBed.inject(AnonymousBoardService);service.select(channel);invalidateAccountWork();finish(mode);await flush();
   expect(service.state()).toBeNull();
 });
 it('reuses an immutable enable request after uncertain acknowledgement',async()=>{
   const service=TestBed.inject(AnonymousBoardService);enable.mockRejectedValueOnce(new Error('uncertain'));
   await expect(service.enableForChannel(channel)).rejects.toThrow('uncertain');
   await service.enableForChannel(channel);
   expect(enable.mock.calls[0][0]).toEqual(enable.mock.calls[1][0]);expect(read).toHaveBeenCalledTimes(1);
   expect(enable.mock.calls[0][0].revision).toBe(2);
 });
 it('denies enable when current policy does not permit it',async()=>{
   read.mockResolvedValue({...mode,canEnable:false});const service=TestBed.inject(AnonymousBoardService);
   await expect(service.enableForChannel(channel)).rejects.toThrow('cannot change');expect(enable).not.toHaveBeenCalled();
 });
 it('coalesces notifications and stops after destruction',async()=>{
   const service=TestBed.inject(AnonymousBoardService);service.select(channel);await flush();
   let finish!:(v:unknown)=>void;read.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
   changes.next();changes.next();changes.next();finish(mode);await flush();expect(read).toHaveBeenCalledTimes(3);
   TestBed.resetTestingModule();changes.next();await flush();expect(read).toHaveBeenCalledTimes(3);
 });
});
