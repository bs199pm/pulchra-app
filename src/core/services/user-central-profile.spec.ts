import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {vi} from 'vitest';
import {ApiService} from './api.service';
import {LoginService} from './login.service';
import {RealtimeService} from './realtime.service';
import {UserService,USER_PROFILE_HOST} from './user.service';
import {toUUID} from '../utils/uuid.utils';
const id=(n=0)=>'pid_'+String.fromCharCode(97+n)+'a'.repeat(51);
const profile=(identityId=id(),displayName='Person')=>({identityId,deviceId:'pdev_'+'a'.repeat(52),username:'person',displayName,bio:'Verified bio',revision:'1',listed:true,keyBindingVerified:true});
describe('central public user presentation',()=>{
 let get:ReturnType<typeof vi.fn>,session:Subject<void>,service:UserService;
 beforeEach(()=>{
   get=vi.fn(async(identity:string)=>profile(identity));session=new Subject<void>();
   TestBed.configureTestingModule({providers:[
     {provide:USER_PROFILE_HOST,useValue:()=>({get})},
     {provide:ApiService,useValue:{sessionChanged:session}},
     {provide:LoginService,useValue:{authenticated:signal(false),sessionActive:signal(true),authStateChanges:new Subject<boolean>()}},
     {provide:RealtimeService,useValue:{onEvent:()=>new Subject()}}
   ]});service=TestBed.inject(UserService);
 });
 afterEach(()=>TestBed.resetTestingModule());
 it('stores another account’s registration time in seconds on a direct profile read',async()=>{
   get.mockResolvedValue({...profile(),registeredAtUnixMs:1700000000123});
   await service.getUserProfile(id());
   expect(service.getUserByID(toUUID(id()))?.creationTimestamp).toBe(1700000000);
 });
 it('uses verified names without inventing a join date or image',async()=>{
   const value=await service.getUserProfile(id());expect(value.displayName).toBe('Person');expect(value.creationTimestamp).toBeNull();
   expect(value.profilePicture?.imageMediaID).toBeUndefined();expect(service.getUserByID(toUUID(id()))?.description).toBe('Verified bio');
   expect(value.profilePicture?.backgroundColor).toBe('#0f766e');
 });
 it('uses all six account colors and preserves explicitly saved gray',async()=>{
   const colors=new Set<string>();
   for(let n=0;n<26;n++)colors.add((await service.getUserProfile(id(n))).profilePicture!.backgroundColor);
   expect(colors).toEqual(new Set(['#7c3aed','#2563eb','#0f766e','#15803d','#b45309','#be185d']));
   get.mockResolvedValue({...profile(),appearance:{profilePicture:{backgroundColor:'#64748b'}}});
   expect((await service.getUserProfile(id(),undefined,{force:true})).profilePicture?.backgroundColor).toBe('#64748b');
 });
 it('accepts empty and bounded UTF-8 bios from the verified producer',async()=>{
   for(const bio of ['', ' ', '\u00e9'.repeat(1024)]){
     get.mockResolvedValue({...profile(),bio});
     expect((await service.getUserProfile(id(),undefined,{force:true})).description).toBe(bio);
   }
   for(const bio of ['\u00e9'.repeat(1025),'bad\u0000bio']){
     get.mockResolvedValue({...profile(),bio});
     await expect(service.getUserProfile(id(),undefined,{force:true})).rejects.toThrow('central profile limits');
   }
 });
 it('coalesces summary and profile requests through the same read',async()=>{
   let finish!:(value:unknown)=>void;get.mockImplementation(()=>new Promise(resolve=>finish=resolve));
   const a=service.loadUserSummaries([id()]),b=service.getUserProfile(id());expect(get).toHaveBeenCalledTimes(1);
   finish(profile());await Promise.all([a,b]);expect(get).toHaveBeenCalledTimes(1);
 });
 it('bounds summary concurrency to four',async()=>{
   let active=0,peak=0;get.mockImplementation(async(identity:string)=>{active++;peak=Math.max(peak,active);await new Promise(resolve=>setTimeout(resolve,1));active--;return profile(identity);});
   const values=await service.loadUserSummaries(Array.from({length:9},(_,i)=>id(i)));expect(values).toHaveLength(9);expect(peak).toBe(4);
 });
 it('loads later inbox peers even when an earlier profile is unavailable',async()=>{
   get.mockRejectedValueOnce(Object.assign(Error('Unavailable'),{status:403}));
   await expect(service.loadUserSummaries(Array.from({length:5},(_,i)=>id(i)))).rejects.toThrow('Unavailable');
   expect(service.getUserByID(toUUID(id(4)))?.displayName).toBe('Person');
 });
 it('rejects wrong identities and unverified key bindings',async()=>{
   get.mockResolvedValue(profile(id(1)));await expect(service.getUserProfile(id())).rejects.toThrow('Invalid verified');
   get.mockResolvedValue({...profile(),keyBindingVerified:false});await expect(service.getUserProfile(id())).rejects.toThrow('Invalid verified');
   expect(service.users()).toEqual([]);
 });
 it('discards reads after account change',async()=>{
   let finish!:(value:unknown)=>void;get.mockImplementation(()=>new Promise(resolve=>finish=resolve));
   const pending=service.getUserProfile(id());session.next();finish(profile());await expect(pending).rejects.toMatchObject({status:409});expect(service.users()).toEqual([]);
 });
 it('does not let an old read overwrite a forced refresh',async()=>{
   const pending:((value:unknown)=>void)[]=[];get.mockImplementation(()=>new Promise(resolve=>pending.push(resolve)));
   const older=service.getUserProfile(id());const check=expect(older).rejects.toMatchObject({status:409});
   const newer=service.getUserProfile(id(),undefined,{force:true});pending[1](profile(id(),'New name'));await newer;
   pending[0](profile(id(),'Old name'));await check;expect(service.getUserByID(toUUID(id()))?.displayName).toBe('New name');
 });
 it('removes cached profile on current authorization denial',async()=>{
   await service.getUserProfile(id());get.mockRejectedValue({status:403});await expect(service.getUserProfile(id(),undefined,{force:true})).rejects.toMatchObject({status:403});
   expect(service.getUserByID(toUUID(id()))).toBeUndefined();
 });
});
