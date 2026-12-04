import {TestBed} from '@angular/core/testing';
import {chooseSelect} from '@pages/community-management/management-controls.testing';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {connectCentralHost} from '@pulchra/standard-library/central';

type Connection={endpoint:string;token:string};
type Fixture={hostOrigin:string;token:string;username:string;password:string;scopeId:string;subjectId:string;subject:Connection};
describe.skipIf(!fixtureValue('centralFrontend'))('Retained direct moderation',()=>{
 it('issues a warning from the member picker and lists it',async()=>{
  const f=fixtureValue('centralFrontend') as unknown as Fixture;
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:f.hostOrigin,hostToken:f.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:appStandardLibraryConfig.providers});
  const app=TestBed.createComponent(AppShell),subject=connectCentralHost(f.subject);
  try{
   app.detectChanges();await TestBed.inject(Router).navigateByUrl('/login');
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeTruthy(),{timeout:10000});
   for(const [selector,value] of [['#login-username',f.username],['#login-passphrase',f.password]]){const input=document.querySelector<HTMLInputElement>(selector)!;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
   app.detectChanges();await app.whenStable();document.querySelector<HTMLButtonElement>('.account-form button[type="submit"]')!.click();
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeNull(),{timeout:45000});
   const coordinator=TestBed.inject(PrototypeCoordinator);await coordinator.selectCommunity(f.scopeId);

   await TestBed.inject(Router).navigateByUrl('/a/c/'+f.scopeId+'/community-management/reports/punishments');
   const button=(text:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()===text);
   const wait=async(assertion:()=>void,timeout=20000)=>vi.waitFor(()=>{app.detectChanges();assertion();},{timeout});
   await wait(()=>expect(document.querySelector('button[aria-label="Add punishment"]')).toBeTruthy());
   document.querySelector<HTMLButtonElement>('button[aria-label="Add punishment"]')!.click();
   await wait(()=>expect(document.querySelector('#punishment-user:enabled')).toBeTruthy());
   await app.whenStable();
   document.querySelector<HTMLButtonElement>('#punishment-user')!.click();
   const member=()=>document.querySelector<HTMLElement>(`[brnComboboxItem][data-value="${f.subjectId}"]`);
   await wait(()=>expect(member(),document.querySelector('hlm-dialog-content')?.textContent??'Dialog closed').toBeTruthy());
   member()!.click();app.detectChanges();
   await chooseSelect(document.querySelector<HTMLElement>('hlm-dialog-content')!,'#punishment-mode','custom');
   const field=document.querySelector<HTMLTextAreaElement>('#new-punishment-reason')!;
   field.value='Rendered direct warning';field.dispatchEvent(new Event('input',{bubbles:true}));app.detectChanges();
   button('Apply punishment')!.click();
   await wait(()=>expect(button('Retry punishment')?.disabled,document.querySelector('.punishment-dialog')?.textContent??'').toBe(false));
   const catalog=await subject.report.catalog({scopeId:f.scopeId,after:'',limit:25});
   for(const item of catalog.items.filter(i=>i.directAction))await subject.report.status({reportId:item.reportId});
   button('Retry punishment')!.click();
   await wait(()=>expect(document.querySelector('#punishment-user')).toBeNull());
   const cases=await subject.report.catalog({scopeId:f.scopeId,after:'',limit:25});
   const notices:string[]=[];
   for(const row of cases.items){
    const state=await subject.report.status({reportId:row.reportId});
    for(const packet of state.packets.filter(p=>p.section===4)){
     const notice=await subject.report.open({reportId:row.reportId,sequence:Number(packet.sequence)});
     if('text'in notice)notices.push(notice.text);
    }
   }
   expect(notices.some(text=>text.includes('Rendered direct warning')),'Delivered warning texts: '+notices.join(', ')).toBe(true);
   const directory=()=>document.querySelector('#punishments-heading')?.closest('section');
   await wait(()=>expect(directory()?.querySelectorAll('tbody tr').length,directory()?.textContent??'Missing directory').toBe(2),60000);
  }finally{app.destroy();subject.disconnect();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;}
 },150000);
});
