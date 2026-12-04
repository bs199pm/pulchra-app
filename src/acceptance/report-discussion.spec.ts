import {TestBed} from '@angular/core/testing';
import {ApplicationRef,createComponent,createEnvironmentInjector,EnvironmentInjector,signal} from '@angular/core';
import {ActivatedRoute,convertToParamMap,Router} from '@angular/router';
import {Subject,of} from 'rxjs';
import {inject as fixtureValue} from 'vitest';
import {connectCentralHost,newRequestId} from '@pulchra/standard-library/central';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {CommunityManagementContext} from '@pages/community-management/community-management-context';
import {CommunityReportDetailComponent} from '@pages/community-management/community-report-detail.component';
import {BROWSER_FILES_PICKER} from '@core/services/file-access/sdk-opaque-handle-picker';
import {MessageBoardService} from '@core/services/message-board.service';

type Connection={endpoint:string;token:string};
type Fixture={hostOrigin:string;token:string;username:string;password:string;discussion:{scopeId:string;reportId:string;peer:Connection;outsider:Connection}};
describe.skipIf(!fixtureValue('centralFrontend'))('retained private reviewer Discussion',()=>{
 it('sends text, an encrypted attachment and a reply to another authorized reviewer',async()=>{
  const f=fixtureValue('centralFrontend') as unknown as Fixture,d=f.discussion;
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:f.hostOrigin,hostToken:f.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:[...appStandardLibraryConfig.providers,{provide:BROWSER_FILES_PICKER,useValue:async()=>[new File(['Reviewer attachment'],'discussion.txt',{type:'text/plain'})]}]});
  const app=TestBed.createComponent(AppShell),self=connectCentralHost({endpoint:f.hostOrigin,token:f.token}),peer=connectCentralHost(d.peer),outsider=connectCentralHost(d.outsider);
  let cleanup=()=>{};
  try{
   app.detectChanges();await TestBed.inject(Router).navigateByUrl('/login');
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeTruthy(),{timeout:10000});
   for(const [selector,value] of [['#login-username',f.username],['#login-passphrase',f.password]]){const input=document.querySelector<HTMLInputElement>(selector)!;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
   app.detectChanges();await app.whenStable();document.querySelector<HTMLButtonElement>('.account-form button[type="submit"]')!.click();
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeNull(),{timeout:15000});
   const coordinator=TestBed.inject(PrototypeCoordinator);await coordinator.selectCommunity(d.scopeId);
   const parameters=convertToParamMap({reportId:d.reportId}),query=convertToParamMap({});
   const env=createEnvironmentInjector([{provide:CommunityManagementContext,useValue:{prototype:coordinator,scope:signal({id:d.scopeId,profile:f.username}),resyncs:new Subject<void>()}},{provide:ActivatedRoute,useValue:{paramMap:of(parameters),queryParamMap:of(query),snapshot:{paramMap:parameters,queryParamMap:query}}}],TestBed.inject(EnvironmentInjector));
   const element=document.createElement('div');document.body.appendChild(element);const screen=createComponent(CommunityReportDetailComponent,{environmentInjector:env,hostElement:element}),application=TestBed.inject(ApplicationRef);application.attachView(screen.hostView);
   cleanup=()=>{application.detachView(screen.hostView);screen.destroy();env.destroy();element.remove();};
   const detect=()=>{app.detectChanges();screen.changeDetectorRef.detectChanges();};
   await vi.waitFor(()=>{detect();expect(element.querySelector('button[hlmTabsTrigger="discussion"]'),element.textContent??'').toBeTruthy();},{timeout:15000});
   element.querySelector<HTMLButtonElement>('button[hlmTabsTrigger="discussion"]')!.click();
   await vi.waitFor(()=>{detect();expect(element.querySelector('[aria-label="New message text"][contenteditable=true]'),element.textContent??'').toBeTruthy();},{timeout:20000});
   const scopeId=TestBed.inject(MessageBoardService).selectedChannel()!.channelID;
   await expect(outsider.report.discussion({requestId:newRequestId(),reportId:d.reportId})).rejects.toMatchObject({status:403});
   await peer.report.open({reportId:d.reportId});const request={requestId:newRequestId(),reportId:d.reportId};await peer.report.discussion(request);
   await vi.waitFor(async()=>{await self.message.sync(scopeId);expect((await peer.report.discussion(request)).status).toBe('available');},{timeout:15000,interval:1000});
   const send=async(text:string)=>{const editor=element.querySelector<HTMLElement>('[aria-label="New message text"][contenteditable=true]')!;editor.textContent=text;editor.dispatchEvent(new InputEvent('input',{bubbles:true,inputType:'insertText',data:text}));await vi.waitFor(()=>{detect();expect(element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')?.disabled).toBe(false);});element.querySelector<HTMLButtonElement>('[aria-label="Send message"]')!.click();await vi.waitFor(async()=>{detect();await peer.message.sync(scopeId);expect((await peer.message.read(scopeId)).messages.some(row=>row.text===text)).toBe(true);},{timeout:15000,interval:500});};
   await send('Rendered reviewer discussion');
   await vi.waitFor(()=>{detect();expect(element.querySelector('[data-message-id] button[aria-label="Reply"]')).toBeTruthy();},{timeout:10000});
   element.querySelector<HTMLButtonElement>('[data-message-id] button[aria-label="Reply"]')!.click();detect();
   element.querySelector<HTMLButtonElement>('button[aria-label="Add files"]')!.click();
   await vi.waitFor(()=>{detect();expect(element.textContent).toContain('discussion.txt');expect(element.querySelector('.attachment-processing')).toBeNull();},{timeout:15000});
   await send('Rendered attached reply');
   const messages=(await peer.message.read(scopeId)).messages,first=messages.find(row=>row.text==='Rendered reviewer discussion')!,reply=messages.find(row=>row.text==='Rendered attached reply')!;
   expect(reply.replyTo).toBe(first.operationId);expect(reply.attachments).toHaveLength(1);await peer.file.download(reply.attachments[0]);expect(atob((await peer.file.content(reply.attachments[0])).contentBase64)).toBe('Reviewer attachment');
   await expect(outsider.file.download(reply.attachments[0])).rejects.toMatchObject({status:403});
  }finally{cleanup();app.destroy();self.disconnect();peer.disconnect();outsider.disconnect();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;}
 },180000);
});
