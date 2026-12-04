import {createComponent,createEnvironmentInjector,EnvironmentInjector} from '@angular/core';
import {CommunityAppealWorkspaceComponent} from '@pages/community-management/community-appeal-workspace.component';
import {CommunityReportsClient,COMMUNITY_REPORTS_API} from '@core/services/community-reports-client';
import {CommunityAppealsClient} from '@core/services/community-appeals-client';
import {TestBed} from '@angular/core/testing';
import {chooseSelect} from '@pages/community-management/management-controls.testing';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {connectCentralHost} from '@pulchra/standard-library/central';

type Connection={endpoint:string;token:string};
type Fixture={hostOrigin:string;token:string;username:string;password:string;scopeId:string;reportId:string;appealOnly?:boolean;revokeOnly?:boolean;other:Connection;subject:Connection};
describe.skipIf(!fixtureValue('centralFrontend'))('Report moderation',()=>{
 it('hides a reported post through the retained sustain dialog',async()=>{
  const f=fixtureValue('centralFrontend') as unknown as Fixture;
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:f.hostOrigin,hostToken:f.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:appStandardLibraryConfig.providers});
  const calls=vi.spyOn(CommunityReportsClient.prototype,'request'),appeals=vi.spyOn(CommunityAppealsClient.prototype,'request');
  const trace=()=>{
   for(const spy of [calls,appeals])console.info('moderation operations',spy.mock.calls.map((x,i)=>[x[1].kind,spy.mock.settledResults[i]?.type,spy.mock.settledResults[i]?.type==='fulfilled'?(spy.mock.settledResults[i]?.value as {kind?:string;code?:string})?.kind:null,spy.mock.settledResults[i]?.type==='fulfilled'?(spy.mock.settledResults[i]?.value as {code?:string})?.code:null]));
  };
  const app=TestBed.createComponent(AppShell),subject=connectCentralHost(f.subject);
  try{
   app.detectChanges();await TestBed.inject(Router).navigateByUrl('/login');
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeTruthy(),{timeout:10000});
   for(const [selector,value] of [['#login-username',f.username],['#login-passphrase',f.password]]){const input=document.querySelector<HTMLInputElement>(selector)!;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
   app.detectChanges();await app.whenStable();document.querySelector<HTMLButtonElement>('.account-form button[type="submit"]')!.click();
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeNull(),{timeout:45000});
   const coordinator=TestBed.inject(PrototypeCoordinator);await coordinator.selectCommunity(f.scopeId);

   if(f.appealOnly){
    const issuer=connectCentralHost(f.other);
    const parent=TestBed.inject(EnvironmentInjector);
    const env=createEnvironmentInjector([{provide:COMMUNITY_REPORTS_API,useValue:subject.report},{provide:CommunityAppealsClient,useFactory:()=>new CommunityAppealsClient()}],parent);
    const personal=createComponent(CommunityAppealWorkspaceComponent,{environmentInjector:env});
    const review=TestBed.createComponent(CommunityAppealWorkspaceComponent);
    const receipt={id:f.scopeId,profile:f.username,session:coordinator};
    const root=personal.location.nativeElement as HTMLElement,reviewRoot=review.nativeElement as HTMLElement;
    const draw=()=>{app.detectChanges();personal.changeDetectorRef.detectChanges();review.detectChanges();};
    const button=(el:ParentNode,label:string)=>Array.from(el.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent?.trim()===label&&!b.disabled);
    const ready=(fn:()=>void)=>vi.waitFor(()=>{draw();fn();},{timeout:22000});
    const fill=(el:HTMLElement,value:string)=>{const area=el.querySelector('textarea')!;area.value=value;area.dispatchEvent(new Event('input',{bubbles:true}));draw();};
    personal.setInput('scope',receipt);review.componentRef.setInput('scope',receipt);review.componentRef.setInput('reviewMode',true);
    try{
     await ready(()=>expect(button(root,'Mark read')).toBeTruthy());button(root,'Mark read')!.click();
     await ready(()=>expect(button(root,'Appeal action')).toBeTruthy());button(root,'Appeal action')!.click();draw();
     fill(root,'Please restore this hidden post');button(root,'Submit appeal')!.click();
     await ready(()=>expect(button(root,'Retry')||root.textContent?.includes('Appeal submitted.')||root.textContent?.includes('Appeal: pending'),root.textContent).toBeTruthy());
     if(button(root,'Retry')){await issuer.report.status({reportId:f.reportId});const independent=connectCentralHost({endpoint:f.hostOrigin,token:f.token});try{await independent.report.status({reportId:f.reportId});}finally{independent.disconnect();}button(root,'Retry')!.click();}
     await vi.waitFor(async()=>{draw();expect((await subject.report.status({reportId:f.reportId})).appeal,root.textContent).toBe(1);},{timeout:22000});
     expect((await issuer.report.status({reportId:f.reportId})).canDecideAppeal).toBe(false);
     button(reviewRoot,'Refresh')!.click();
     await ready(()=>expect(button(reviewRoot,'Review appeal')).toBeTruthy());button(reviewRoot,'Review appeal')!.click();draw();
     fill(reviewRoot,'Independent reviewer restores the post');button(reviewRoot,'Overturn action')!.click();
     await ready(()=>expect(button(document,'Overturn appeal')).toBeTruthy());button(document,'Overturn appeal')!.click();
     await ready(()=>expect(button(reviewRoot,'Retry')||reviewRoot.textContent?.includes('Appeal decision saved.')).toBeTruthy());
     if(button(reviewRoot,'Retry')){await issuer.report.status({reportId:f.reportId});await subject.report.status({reportId:f.reportId});button(reviewRoot,'Retry')!.click();}
     await vi.waitFor(async()=>{draw();expect((await subject.report.status({reportId:f.reportId})).appeal).toBe(3);},{timeout:25000});
    }finally{review.destroy();personal.destroy();env.destroy();issuer.disconnect();}
    return;
   }
   await TestBed.inject(Router).navigateByUrl('/a/c/'+f.scopeId+'/community-management/reports/'+f.reportId);
   const wait=(fn:()=>void)=>vi.waitFor(()=>{app.detectChanges();fn();},{timeout:45000});
   const button=(label:string)=>Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(b=>b.textContent?.trim()===label&&!b.disabled);
   if(f.revokeOnly){
    await wait(()=>expect(button('Revoke'),document.querySelector('app-community-report-detail')?.textContent?.slice(-1000)).toBeTruthy());button('Revoke')!.click();
    await wait(()=>expect(document.querySelector('#reversal-reason')).toBeTruthy());
    const reason=document.querySelector<HTMLTextAreaElement>('#reversal-reason')!;
    reason.value='Restore reported post';reason.dispatchEvent(new Event('input',{bubbles:true}));
    await wait(()=>expect(button('Confirm revocation')).toBeTruthy());button('Confirm revocation')!.click();
    const peer=connectCentralHost(f.other);
    try{
     await wait(()=>expect(button('Retry revocation')||document.querySelector('.action-record')?.textContent?.includes('Revocation reason: Restore reported post')).toBeTruthy());
     if(button('Retry revocation')){await subject.report.status({reportId:f.reportId});await peer.report.status({reportId:f.reportId});button('Retry revocation')!.click();}
     await wait(()=>expect(document.querySelector('.action-record')?.textContent,document.querySelector('app-community-case-actions')?.textContent).toContain('Revocation reason: Restore reported post'));
    }finally{peer.disconnect();}
    return;
   }
   await wait(()=>expect(button('Sustain report')).toBeTruthy());button('Sustain report')!.click();
   const custom=()=>Array.from(document.querySelectorAll<HTMLLabelElement>('label')).find(el=>el.textContent?.includes('Create a custom punishment'));
   await wait(()=>expect(custom()).toBeTruthy());custom()!.querySelector('input')!.click();app.detectChanges();
   await wait(()=>expect(custom()!.querySelector('input')!.checked).toBe(true));button('Continue')!.click();
   await wait(()=>expect(document.querySelector('#punishment-kind'),document.querySelector('[role=dialog]')?.textContent?.slice(-1400)??document.body.innerText.slice(-900)).toBeTruthy());
   await chooseSelect(document.body,'#punishment-kind','hide_content');
   const reason=document.querySelector<HTMLTextAreaElement>('#punishment-reason')!;
   reason.value='Hide this reported post';reason.dispatchEvent(new Event('input',{bubbles:true}));
   await wait(()=>expect(button('Review decision')).toBeTruthy());button('Review decision')!.click();
   await wait(()=>expect(button('Sustain and apply punishment')).toBeTruthy());button('Sustain and apply punishment')!.click();
   const peer=connectCentralHost(f.other);
   try{
    for(let step=0;step<5;step++){
     await wait(()=>expect(button('Retry action')||!document.querySelector('#punishment-reason')&&!button('Sustain and apply punishment')&&!document.querySelector('hlm-dialog-content'),document.querySelector('hlm-dialog-content')?.textContent?.slice(-1300)??document.body.innerText.slice(-700)).toBeTruthy());
     if(!button('Retry action'))break;
     await subject.report.status({reportId:f.reportId});await peer.report.status({reportId:f.reportId});
     button('Retry action')!.click();
     await app.whenStable();
    }
    await vi.waitFor(async()=>expect((await peer.report.status({reportId:f.reportId})).packets.some(packet=>packet.section===4)).toBe(true),{timeout:25000});
   }finally{peer.disconnect();}
  }catch(error){trace();throw error;}finally{calls.mockRestore();appeals.mockRestore();app.destroy();subject.disconnect();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;}
 },180000);
});
