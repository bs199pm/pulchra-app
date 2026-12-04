import {centralHost} from '@core/runtime/central-host.mjs';
import {CommunityMembersComponent} from '@pages/community-management/community-members.component';
import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {RouterTestingHarness} from '@angular/router/testing';
import {inject as fixtureValue} from 'vitest';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {CommunityManagementComponent} from '@pages/community-management/community-management.component';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityCurrentJoinComponent} from '@pages/community-management/community-current-join.component';

describe.skipIf(!fixtureValue('centralFrontend'))('Morsbot applicant profile',()=>{
 it('displays the published gradient and decodes the encrypted picture while approval is pending',async()=>{
   const data=fixtureValue('centralFrontend') as unknown as {scopeId:string;hostOrigin:string;token:string};
   Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:data.hostOrigin,hostToken:data.token,onOpenLink:()=>()=>{}}});
   TestBed.configureTestingModule({providers:appStandardLibraryConfig.providers});
   TestBed.overrideComponent(CommunityManagementComponent,{add:{providers:[
     {provide:PrototypeCoordinator,useValue:{activeCommunity:signal({community_id:data.scopeId,community_name:'Invited community'}),
       communityRealtime:signal([]),profile:signal({state:'ready',identity_id:'reviewer',device_id:'owner-device'})}},
     {provide:UiCoordinator,useValue:{unlocked:signal(true),unlockReceipt:signal('owner-session')}}
   ]}});
   const router=TestBed.inject(Router);
   router.resetConfig([{path:'a/c/:communityId/community-management',component:CommunityManagementComponent,
     children:[{path:'invites',component:CommunityCurrentJoinComponent},{path:'members',component:CommunityMembersComponent}]}]);
   const route='/a/c/'+data.scopeId+'/community-management/invites';
   const f=await RouterTestingHarness.create(route);
   const root=()=>f.routeNativeElement!;
   let interrupt=false;
   const traffic=new Set<string>();
   const fetch=window.fetch.bind(window);
   const observe=vi.spyOn(window,'fetch').mockImplementation(async(...args)=>{
     const url=args[0] instanceof Request?args[0].url:String(args[0]);
     if(interrupt && url.endsWith('/capabilities')){interrupt=false;return new Response(null,{status:503});}
     const response=await fetch(...args);
     traffic.add(new URL(response.url,location.href).pathname.replace(/(?:pid|blob|scope)_[a-z2-7]+/g,'id')+' '+response.status);
     return response;
   });
   try {
     f.detectChanges();
     await vi.waitFor(()=>{
       f.detectChanges();
       const row=root().querySelector('tbody tr');
       expect(row?.querySelector('.bot-indicator')).toBeTruthy();
       expect(row?.querySelector('.status-indicator')?.getAttribute('data-status')).toBe('online');
       expect(row?.querySelector('.display-name-fill')?.getAttribute('style')).toContain('gradient');
       const img=row?.querySelector('.pfp img') as HTMLImageElement|null;
       expect(img?.naturalWidth ?? 0,[...traffic].join(', ')).toBeGreaterThan(0);
     },{timeout:30000,interval:200});
     const button=(label:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()===label);
     button('Approve join')!.click();
     await vi.waitFor(()=>{f.detectChanges();expect(button('Confirm decision')).toBeTruthy();});
     button('Confirm decision')!.click();
     const approved=()=>expect(root().querySelector('tbody')?.textContent).toContain('No pending join requests.');
     await vi.waitFor(()=>{f.detectChanges();approved();},{timeout:15000});
     interrupt=true;
     await router.navigateByUrl(route+'?review=complete');
     await vi.waitFor(()=>{f.detectChanges();expect(interrupt).toBe(false);expect(root().textContent).toContain('Retrying automatically');});
     await vi.waitFor(()=>{f.detectChanges();approved();},{timeout:5000});
     await vi.waitFor(async()=>{
       const page=await centralHost().community.members({scopeId:data.scopeId,details:true});
       expect(page.items.some(member=>member.isBot && member.managedBotRole)).toBe(true);
     },{timeout:15000,interval:500});
     await router.navigateByUrl(route.replace('/invites','/members'));
     await vi.waitFor(()=>{
       f.detectChanges();
       const rows=Array.from(root().querySelectorAll('tbody tr'));
       expect(rows).toHaveLength(2);
       const bot=rows.find(row=>row.querySelector('[title="Managed bot role"]'));
       expect(bot?.querySelector('[title="Managed bot role"]')?.textContent?.trim()).toBeTruthy();
       for(const row of rows) expect(row.querySelectorAll('time[datetime]')).toHaveLength(2);
       expect(root().textContent).not.toContain('Sync status');
     },{timeout:10000});
     const members=await centralHost().community.members({scopeId:data.scopeId,details:true});
     const botIdentity=members.items.find(member=>member.isBot)!.identityId;
     const botProfile=await centralHost().identity.get(botIdentity);
     await vi.waitFor(()=>{
       f.detectChanges();
       const botRow=Array.from(root().querySelectorAll('tbody tr')).find(row=>row.querySelector('[title="Managed bot role"]'));
       expect(botRow?.textContent).toContain(botProfile.username);
       expect(botRow?.querySelector('.bot-indicator')).toBeTruthy();
       expect(botRow?.querySelector('.status-indicator')?.getAttribute('data-status')).toBe('online');
     },{timeout:10000,interval:200});
     await vi.waitFor(async()=>{
       const presence=await centralHost().signals.list({scopeId:botIdentity,kind:'presence'});
       expect(presence.items.some(item=>item.identityId===botIdentity&&item.presence==='online')).toBe(true);
     },{timeout:20000,interval:500});

   } finally {observe.mockRestore();f.fixture.destroy();Reflect.deleteProperty(window,'pulchraDesktop');}
 },65000);
});
