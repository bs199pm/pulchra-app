import {BROWSER_FILE_PICKER} from '@core/services/file-access/sdk-opaque-handle-picker';
import {TestBed} from '@angular/core/testing';
import {Subject,of} from 'rxjs';
import {CommunityManagementContext} from '@pages/community-management/community-management-context';
import {CommunityAppealsClient} from '@core/services/community-appeals-client';
import {CommunityAppealWorkspaceComponent} from '@pages/community-management/community-appeal-workspace.component';
import {CommunityStandingComponent} from '@pages/message-boards/community-standing.component';
import {CommunityReportDetailComponent} from '@pages/community-management/community-report-detail.component';
import {ActivatedRoute,convertToParamMap,Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {connectCentralHost} from '@pulchra/standard-library/central';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '@core/services/orchestration/ui-coordinator';
import {CommunityReportFormComponent} from '@shared/components/community-report-form/community-report-form.component';
import {ApplicationRef,createComponent,signal,createEnvironmentInjector,EnvironmentInjector,runInInjectionContext} from '@angular/core';
import {CommunityReportsClient,COMMUNITY_REPORTS_API} from '@core/services/community-reports-client';
import {reportOperationId} from '@core/interfaces/community-reports-api';

type ReportFixture={hostOrigin:string;token:string;username:string;password:string;reportForm:{scopeId:string;operationId:string;revision:string;reviewer:{endpoint:string;token:string};reviewer2:{endpoint:string;token:string};subject:{endpoint:string;token:string;identityId:string}}};
describe.skipIf(!fixtureValue('centralFrontend'))('retained report form with real host custody',()=>{
 it('retains a pending report and retries the same encrypted submission',async()=>{
  const fixture=fixtureValue('centralFrontend') as unknown as ReportFixture,context=fixture.reportForm;
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:fixture.hostOrigin,hostToken:fixture.token,onOpenLink:()=>()=>{}}});
  const canvas=document.createElement('canvas');canvas.width=32;canvas.height=32;canvas.getContext('2d')!.fillRect(0,0,32,32);
  const image=await new Promise<Blob>(resolve=>canvas.toBlob(value=>resolve(value!),'image/png'));
  TestBed.configureTestingModule({providers:[...appStandardLibraryConfig.providers,{provide:BROWSER_FILE_PICKER,useValue:async()=>new File([image],'selected-evidence.png',{type:'image/png'})}]});
  const app=TestBed.createComponent(AppShell),reviewer=connectCentralHost(context.reviewer),subject=connectCentralHost(context.subject),reviewer2=connectCentralHost(context.reviewer2),owner=connectCentralHost({endpoint:fixture.hostOrigin,token:fixture.token});
  const reviewerInjector=createEnvironmentInjector([{provide:COMMUNITY_REPORTS_API,useValue:{...reviewer.report,download:reviewer.file.download,content:reviewer.file.content}}],TestBed.inject(EnvironmentInjector));
  const reviewerCatalog=runInInjectionContext(reviewerInjector,()=>new CommunityReportsClient());
  let form:ReturnType<typeof TestBed.createComponent<CommunityReportFormComponent>>|undefined;
  try{
   app.detectChanges();await TestBed.inject(Router).navigateByUrl('/login');
   await vi.waitFor(()=>expect(document.querySelector('#account-title')?.textContent?.trim()).toBe('Sign in'),{timeout:10000});
   for(const [selector,value] of [['#login-username',fixture.username],['#login-passphrase',fixture.password]]){
    const input=document.querySelector<HTMLInputElement>(selector)!;expect(input).toBeTruthy();input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
   }
   app.detectChanges();await app.whenStable();(document.querySelector('.account-form button[type="submit"]') as HTMLButtonElement).click();
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeNull(),{timeout:15000});
   const coordinator=TestBed.inject(PrototypeCoordinator);await coordinator.selectCommunity(context.scopeId);
   await vi.waitFor(()=>{app.detectChanges();expect(TestBed.inject(UiCoordinator).unlocked()).toBe(true);expect(coordinator.activeCommunity()?.community_id).toBe(context.scopeId);},{timeout:10000});
   form=TestBed.createComponent(CommunityReportFormComponent);
   // Angular's test renderer replaces existing root elements when creating a
   // second fixture. Keep the live application mounted beside the report form.
   if(!app.nativeElement.isConnected)document.body.appendChild(app.nativeElement);
   form.componentRef.setInput('communityId',context.scopeId);
   form.componentRef.setInput('target',{kind:'post',id:context.operationId,scope_id:context.scopeId,expected_revision:context.revision});
   let completed='';form.componentInstance.completed.subscribe(id=>completed=id);form.detectChanges();
   const button=()=>form!.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;
   await vi.waitFor(()=>{form!.detectChanges();expect(button().disabled,form!.nativeElement.textContent).toBe(false);},{timeout:10000});
   (form.nativeElement.querySelector('#report-offence') as HTMLElement).click();await form.whenStable();
   const option=Array.from(document.querySelectorAll<HTMLElement>('hlm-select-item')).find(item=>item.textContent?.trim()==='Selected offence');expect(option).toBeTruthy();option!.click();
   const editor=form.nativeElement.querySelector('[contenteditable="true"]') as HTMLElement;expect(editor).toBeTruthy();editor.textContent='Explicit reporter reason';editor.dispatchEvent(new Event('input',{bubbles:true}));
   (form.nativeElement.querySelector('[aria-label="Add images"]') as HTMLButtonElement).click();
   await vi.waitFor(()=>{form!.detectChanges();expect(form!.nativeElement.textContent).toContain('selected-evidence.png');expect(button().disabled).toBe(false);});
   form.detectChanges();await form.whenStable();button().click();
   await vi.waitFor(()=>{form!.detectChanges();expect(button()?.textContent?.trim(),form!.nativeElement.textContent).toBe('Retry report');expect(button().disabled).toBe(false);},{timeout:15000});
   expect(completed).toBe('');expect((await subject.report.catalog({scopeId:context.scopeId})).items).toEqual([]);
   // The real production catalog adapter prepares reviewer offers during reads.
   // This actor uses an independent authenticated SDK connection, not fake keys.
   await reviewer2.report.prepare(context.scopeId);expect(await reviewerCatalog.request(context.scopeId,{kind:'list',mine:false,state:null,subject:null,cursor:null,limit:25})).toMatchObject({kind:'cases',rows:[]});
   button().click();await vi.waitFor(()=>{form!.detectChanges();expect(button()?.textContent?.trim()).toBe('Retry report');expect(button().disabled).toBe(false);},{timeout:15000});
   expect(completed).toBe('');
   expect((await reviewer.report.catalog({scopeId:context.scopeId})).items[0].canReview).toBe(false);
   await reviewer2.report.prepare(context.scopeId);await reviewerCatalog.request(context.scopeId,{kind:'list',mine:false,state:null,subject:null,cursor:null,limit:25});
   button().click();await vi.waitFor(()=>{form!.detectChanges();expect(completed).toMatch(/^report_/);},{timeout:15000});
   expect(form.nativeElement.querySelector('form')).toBeNull();
   const catalog=await reviewer.report.catalog({scopeId:context.scopeId});expect(catalog.items).toHaveLength(1);expect(catalog.items[0].reportId).toBe(completed);
   const opened=await reviewer.report.open({reportId:completed});if(!('sources' in opened))throw Error('Expected initial disclosure');expect(opened.reason).toBe('Explicit reporter reason');expect(opened.offence?.name).toBe('Selected offence');expect(opened.sources).toHaveLength(1);expect(opened.sources[0].text).toBe('Explicitly selected report source');
   await expect(subject.report.open({reportId:completed})).rejects.toMatchObject({status:403});
   const evidence=await reviewer.report.open({reportId:completed,sequence:2});if(!('files' in evidence))throw Error('Expected image evidence');expect(evidence.files).toHaveLength(1);
   await reviewer.file.download(evidence.files[0]);expect((await reviewer.file.content(evidence.files[0])).mimeType).toBe('image/webp');
   await expect(subject.file.download(evidence.files[0])).rejects.toMatchObject({status:403});
   const submission={kind:'submit' as const,operation_id:reportOperationId(),report_id:reportOperationId(),offence:{id:opened.offence!.id,version:String(opened.offence!.version)},target:{kind:'post' as const,id:context.operationId,scope_id:context.scopeId,expected_revision:context.revision},information:'Second allegation about the same content',evidence:[]};
   const reporterCatalog=TestBed.inject(CommunityReportsClient);
   expect(await reporterCatalog.request(context.scopeId,submission)).toEqual({kind:'error',code:'commit_ambiguous'});
   await reviewer2.report.prepare(context.scopeId);await reviewerCatalog.request(context.scopeId,{kind:'list',mine:false,state:null,subject:null,cursor:null,limit:25});
   const second=await reporterCatalog.request(context.scopeId,submission);if(second.kind!=='saved')throw Error('Second report failed: '+JSON.stringify(second));
   const related=await reporterCatalog.request(context.scopeId,{kind:'list',mine:true,state:null,subject:null,cursor:null,limit:25,related_to:completed});
   if(related.kind!=='cases')throw Error('Related report read failed');expect(related.rows).toHaveLength(2);expect(new Set(related.rows.map(row=>row.case_key)).size).toBe(1);
   await reviewer2.report.open({reportId:completed});await reviewer2.report.status({reportId:completed});const detail=await reviewerCatalog.request(context.scopeId,{kind:'detail',report_id:completed});
   expect(detail.kind).toBe('detail');if(detail.kind!=='detail')throw Error('Report detail unavailable');expect(detail.images).toHaveLength(1);expect(detail.can_review).toBe(true);
   const subjectInjector=createEnvironmentInjector([{provide:COMMUNITY_REPORTS_API,useValue:{...subject.report,download:subject.file.download,content:subject.file.content}}],TestBed.inject(EnvironmentInjector));
   try{const subjectClient=runInInjectionContext(subjectInjector,()=>new CommunityReportsClient());expect(await subjectClient.request(context.scopeId,{kind:'detail',report_id:completed})).toEqual({kind:'error',code:'unauthorized'});}finally{subjectInjector.destroy();}
   const parameters=convertToParamMap({reportId:completed}),query=convertToParamMap({});
   const env=createEnvironmentInjector([{provide:CommunityReportsClient,useValue:reviewerCatalog},{provide:CommunityManagementContext,useValue:{prototype:coordinator,scope:signal({id:context.scopeId,profile:'reviewer'}),resyncs:new Subject<void>()}},{provide:ActivatedRoute,useValue:{paramMap:of(parameters),queryParamMap:of(query),snapshot:{paramMap:parameters,queryParamMap:query}}}],TestBed.inject(EnvironmentInjector));
   const element=document.createElement('div');document.body.appendChild(element);const screen=createComponent(CommunityReportDetailComponent,{environmentInjector:env,hostElement:element}),application=TestBed.inject(ApplicationRef);application.attachView(screen.hostView);
   try{
    await vi.waitFor(()=>{screen.changeDetectorRef.detectChanges();expect(element.textContent).toContain('Explicit reporter reason');expect(element.textContent).toContain('Explicitly selected report source');},{timeout:15000});
    await vi.waitFor(()=>{screen.changeDetectorRef.detectChanges();const picture=element.querySelector<HTMLImageElement>('.report-images img');expect(picture?.complete).toBe(true);expect(picture?.naturalWidth).toBeGreaterThan(0);},{timeout:15000});
    const dismiss=Array.from(element.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Dismiss report');expect(dismiss).toBeTruthy();dismiss!.click();
    await vi.waitFor(()=>{app.detectChanges();expect(document.body.textContent).toContain('This decision will also apply to future reports.');});
    const confirm=Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Dismiss reports');expect(confirm).toBeTruthy();confirm!.click();
    await vi.waitFor(()=>{screen.changeDetectorRef.detectChanges();expect(element.textContent).toContain('This action is unconfirmed.');expect(Array.from(element.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Retry action')?.disabled).toBe(false);},{timeout:15000});
    await subject.report.status({reportId:completed});
    Array.from(element.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Retry action')!.click();
    await vi.waitFor(()=>{screen.changeDetectorRef.detectChanges();expect(element.textContent).toContain('Report dismissed.');},{timeout:15000});
    expect((await reviewer.report.status({reportId:second.report_id})).state).toBe(2);
    const grouped=await reviewerCatalog.request(context.scopeId,{kind:'detail',report_id:second.report_id});expect(grouped).toMatchObject({kind:'detail',case_report_id:completed,decision_reason:'Report dismissed.',row:{state:'dismissed'}});

   }finally{application.detachView(screen.hostView);screen.destroy();env.destroy();element.remove();}

   // A separate content item exercises sustain -> subject UI appeal -> an
   // independently authorized reviewer. No trusted membership or key seeding.
   console.info('FE-P08 checkpoint: dismissal-complete');
   await subject.message.send({requestId:reportOperationId().slice(0,32),scopeId:context.scopeId,text:'Appealable source'});
   for(const client of [owner,subject,reviewer,reviewer2])await client.message.sync(context.scopeId);
   const posted=(await owner.message.read(context.scopeId)).messages.find(message=>message.text==='Appealable source');if(!posted?.operationId)throw Error('Delivered appeal source missing');
   const allegation={...submission,operation_id:reportOperationId(),target:{kind:'post' as const,id:posted.operationId,scope_id:context.scopeId,expected_revision:'1'},information:'Appealable allegation'};
   expect(await reporterCatalog.request(context.scopeId,allegation)).toEqual({kind:'error',code:'commit_ambiguous'});
   await reviewer.report.prepare(context.scopeId);await reviewer2.report.prepare(context.scopeId);
   const submitted=await reporterCatalog.request(context.scopeId,allegation);if(submitted.kind!=='saved')throw Error(JSON.stringify(submitted));const appealReport=submitted.report_id;
   await reviewer2.report.open({reportId:appealReport});await reviewer2.report.status({reportId:appealReport});await reviewer.report.status({reportId:appealReport});
   const sustain={kind:'review' as const,operation_id:reportOperationId(),report_id:appealReport,expected_head:'1',action:{kind:'resolve' as const,sustained:true,reason:'Reason disclosed to the subject'}};
   expect(await reviewerCatalog.request(context.scopeId,sustain)).toEqual({kind:'error',code:'commit_ambiguous'});
   await subject.report.status({reportId:appealReport});await reviewer2.report.status({reportId:appealReport});
   expect(await reviewerCatalog.request(context.scopeId,sustain)).toMatchObject({kind:'saved'});
   console.info('FE-P08 checkpoint: sustained-outcome-complete');
   const subjectEnv=createEnvironmentInjector([{provide:COMMUNITY_REPORTS_API,useValue:{...subject.report,download:subject.file.download,content:subject.file.content}},{provide:CommunityReportsClient,useFactory:()=>new CommunityReportsClient()},{provide:CommunityAppealsClient,useFactory:()=>new CommunityAppealsClient()},{provide:PrototypeCoordinator,useValue:{profile:signal({state:'ready',identity_id:context.subject.identityId}),activeCommunity:signal({community_id:context.scopeId})}},{provide:UiCoordinator,useValue:{unlocked:()=>true,unlockReceipt:()=>null}}],TestBed.inject(EnvironmentInjector));
   const subjectElement=document.createElement('div');document.body.appendChild(subjectElement);const standing=createComponent(CommunityStandingComponent,{environmentInjector:subjectEnv,hostElement:subjectElement});application.attachView(standing.hostView);
   try{
    await vi.waitFor(()=>{standing.changeDetectorRef.detectChanges();expect(subjectElement.textContent).toContain('Selected offence');},{timeout:15000});
    subjectElement.querySelector<HTMLButtonElement>('.report-link')!.click();
    await vi.waitFor(()=>{standing.changeDetectorRef.detectChanges();expect(document.querySelector('[role="dialog"] [contenteditable="true"]')).toBeTruthy();},{timeout:15000});
    const area=document.querySelector<HTMLElement>('[role="dialog"] [contenteditable="true"]')!;area.textContent='Please reconsider this decision';area.dispatchEvent(new Event('input',{bubbles:true}));standing.changeDetectorRef.detectChanges();
    const submit=Array.from(document.querySelectorAll<HTMLButtonElement>('[role="dialog"] button')).find(button=>button.textContent?.trim()==='Submit appeal');expect(submit).toBeTruthy();
    await vi.waitFor(()=>{standing.changeDetectorRef.detectChanges();expect(submit!.disabled,document.querySelector('[role="dialog"]')?.textContent??'dialog absent').toBe(false);},{timeout:15000});submit!.click();
    await vi.waitFor(()=>{standing.changeDetectorRef.detectChanges();expect(subjectElement.textContent,document.querySelector('[role="dialog"]')?.textContent??'dialog absent').toContain('Appeal pending');},{timeout:15000});
    expect(subjectElement.textContent).not.toContain('Explicit reporter reason');
   }finally{application.detachView(standing.hostView);standing.destroy();subjectEnv.destroy();subjectElement.remove();}
   console.info('FE-P08 checkpoint: subject-appeal-complete');
   expect((await reviewer.report.status({reportId:appealReport})).canDecideAppeal).toBe(false);
   const independentEnv=createEnvironmentInjector([{provide:COMMUNITY_REPORTS_API,useValue:{...reviewer2.report,download:reviewer2.file.download,content:reviewer2.file.content}},{provide:CommunityAppealsClient,useFactory:()=>new CommunityAppealsClient()}],TestBed.inject(EnvironmentInjector));
   const independentElement=document.createElement('div');document.body.appendChild(independentElement);const appeals=createComponent(CommunityAppealWorkspaceComponent,{environmentInjector:independentEnv,hostElement:independentElement});appeals.setInput('scope',{id:context.scopeId,profile:'independent-reviewer',session:null});appeals.setInput('reviewMode',true);application.attachView(appeals.hostView);
   try{
    await vi.waitFor(()=>{appeals.changeDetectorRef.detectChanges();expect(independentElement.textContent).toContain('Please reconsider this decision');},{timeout:15000});
    const review=Array.from(independentElement.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Review appeal');expect(review).toBeTruthy();review!.click();appeals.changeDetectorRef.detectChanges();
    const area=independentElement.querySelector<HTMLTextAreaElement>('textarea')!;area.value='Independent review reverses the decision';area.dispatchEvent(new Event('input',{bubbles:true}));appeals.changeDetectorRef.detectChanges();
    const overturn=Array.from(independentElement.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Overturn action');expect(overturn).toBeTruthy();overturn!.click();
    await vi.waitFor(()=>{app.detectChanges();expect(document.body.textContent).toContain('Overturn this appeal');});
    Array.from(document.querySelectorAll<HTMLButtonElement>('button')).find(button=>button.textContent?.trim()==='Overturn appeal')!.click();
    await vi.waitFor(async()=>expect((await subject.report.status({reportId:appealReport})).appeal).toBe(3),{timeout:15000});
    await expect(subject.report.open({reportId:appealReport,sequence:1})).rejects.toMatchObject({status:403});
   }finally{application.detachView(appeals.hostView);appeals.destroy();independentEnv.destroy();independentElement.remove();}
   console.info('FE-P08 checkpoint: independent-appeal-complete');
   form.destroy();form=undefined;
   await TestBed.inject(Router).navigateByUrl('/a/c/'+context.scopeId+'/community-management/reports?mine=1');
   await vi.waitFor(()=>{app.detectChanges();expect(document.querySelector('app-community-reports tbody')?.textContent,JSON.stringify({route:TestBed.inject(Router).url,mounted:app.nativeElement.isConnected,alerts:Array.from(document.querySelectorAll('[role="alert"]')).map(node=>node.textContent)})).toContain('Selected offence');},{timeout:15000});
   expect(document.querySelector('app-community-reports tbody')?.textContent).toContain('Dismissed');
   const links=document.querySelectorAll('app-community-reports tbody a[data-report-id]');expect(links).toHaveLength(2);expect(Array.from(links).map(link=>link.getAttribute('data-report-id'))).toContain(appealReport);
  }finally{form?.destroy();app.destroy();reviewerInjector.destroy();reviewer.disconnect();subject.disconnect();reviewer2.disconnect();owner.disconnect();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;}
 },180000);
});
