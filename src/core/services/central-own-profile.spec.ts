import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {EMPTY,Subject} from 'rxjs';
import {UserService} from './user.service';
import {ApiService} from './api.service';
import {LoginService} from './login.service';
import {RealtimeService} from './realtime.service';
import {centralConnectionRevision} from './standard-library-bridge';

describe('central own profile presentation',()=>{
 afterEach(()=>{TestBed.resetTestingModule();centralConnectionRevision.set(0);window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;vi.unstubAllGlobals();});
 const identity='pid_'+'a'.repeat(52);
 function setup(own:unknown, publicProfile?:unknown){
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:'http://127.0.0.1:43210',hostToken:'b'.repeat(64)}});
  vi.stubGlobal('fetch',vi.fn(async(url:unknown)=>{
   const pathname=new URL(String(url)).pathname;
   const publicRead=publicProfile !== undefined && pathname==='/v1/identities/'+identity;
   if(!publicRead)expect(pathname).toBe('/v1/account/profile');
   return new Response(JSON.stringify(publicRead?publicProfile:own),{headers:{'Content-Type':'application/json'}});
  }));
  TestBed.configureTestingModule({providers:[{provide:ApiService,useValue:{sessionChanged:new Subject<void>()}},{provide:LoginService,useValue:{authenticated:signal(true),sessionActive:signal(true),authStateChanges:EMPTY}},{provide:RealtimeService,useValue:{onEvent:()=>EMPTY}}]});
  return TestBed.inject(UserService);
 }
 it('keeps local-only account private without inventing an identity',async()=>{
  const service=setup({phase:'not_enrolled',username:'local_owner',identityId:null,registeredAtUnixMs:null,profile:null,avatarState:'unknown'});
  expect(await service.loadMyUser()).toBeNull();expect(service.myUserError()).toBeNull();
 });
 it('presents unpublished local name with actual central registration time',async()=>{
  const service=setup({phase:'unpublished',username:'local_owner',identityId:identity,registeredAtUnixMs:1700000000123,profile:null,avatarState:'absent'});
  expect(await service.loadMyUser()).toMatchObject({userID:identity,username:'local_owner',displayName:'local_owner',creationTimestamp:1700000000,profilePicture:{backgroundColor:'#0f766e'}});
 });
 it('uses the verified published identity rather than the device-local label',async()=>{
  const profile={identityId:identity,deviceId:'pdev_'+'a'.repeat(52),username:'public_owner',displayName:'Public Owner',bio:'Profile bio',revision:'1',listed:false,keyBindingVerified:true,authorization:'requires_server_operation'};
  const service=setup({phase:'published',username:'local_device',identityId:identity,registeredAtUnixMs:1700000000123,profile,avatarState:'absent'},profile);
  expect(await service.loadMyUser()).toMatchObject({userID:identity,username:'public_owner',displayName:'Public Owner',description:'Profile bio'});
  expect(await service.getUserProfile(identity,undefined,{force:true})).toMatchObject({creationTimestamp:1700000000});
  expect(service.myUser()?.creationTimestamp).toBe(1700000000);
 });
});
