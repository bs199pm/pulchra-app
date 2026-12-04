import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {connectCentralHost} from '@pulchra/standard-library/central';

type Connection={endpoint:string;token:string};
type Fixture={hostOrigin:string;token:string;username:string;password:string;scopeId:string;reviewer:Connection;reviewer2:Connection};
describe.skipIf(!fixtureValue('centralFrontend'))('Retained punishment configuration editor',()=>{
 it('creates a private template and delivers the saved guidance to eligible managers',async()=>{
  const f=fixtureValue('centralFrontend') as unknown as Fixture;
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:f.hostOrigin,hostToken:f.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:appStandardLibraryConfig.providers});
  const app=TestBed.createComponent(AppShell),first=connectCentralHost(f.reviewer),second=connectCentralHost(f.reviewer2);
  try{
   app.detectChanges();await TestBed.inject(Router).navigateByUrl('/login');
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeTruthy(),{timeout:10000});
   for(const [selector,value] of [['#login-username',f.username],['#login-passphrase',f.password]]){const input=document.querySelector<HTMLInputElement>(selector)!;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
   app.detectChanges();await app.whenStable();document.querySelector<HTMLButtonElement>('.account-form button[type="submit"]')!.click();
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeNull(),{timeout:15000});
   const coordinator=TestBed.inject(PrototypeCoordinator);await coordinator.selectCommunity(f.scopeId);

   await TestBed.inject(Router).navigateByUrl('/a/c/'+f.scopeId+'/community-management/reports/definitions');
   const add=()=>document.querySelector<HTMLButtonElement>('button[aria-label="Add default punishment"]');
   await vi.waitFor(()=>{app.detectChanges();expect(add()?.disabled,document.body.textContent??'').toBe(false);},{timeout:20000});
   add()!.click();app.detectChanges();
   await vi.waitFor(()=>expect(document.querySelector('#definition-name')).toBeTruthy());
   for(const [selector,value] of [['#definition-name','Rendered warning'],['#default-reason','Public reason'],['#default-guidance','Managers only']]){
    const field=document.querySelector<HTMLInputElement>(selector)!;field.value=value;field.dispatchEvent(new Event('input',{bubbles:true}));
   }
   await first.punishmentTemplates.read(f.scopeId);await second.punishmentTemplates.read(f.scopeId);
   app.detectChanges();
   const submit=document.querySelector('#definition-name')!.closest('form')!.querySelector<HTMLButtonElement>('button[type="submit"]')!;
   expect(submit.textContent?.trim()).toBe('Add default punishment');expect(submit.disabled).toBe(false);submit.click();
   await vi.waitFor(()=>{app.detectChanges();expect(document.querySelector('#definition-name'),document.body.textContent??'').toBeNull();expect(document.body.textContent).toContain('Rendered warning');},{timeout:20000});
   expect((await first.punishmentTemplates.read(f.scopeId)).items.find(r=>r.name==='Rendered warning')?.privateGuidance).toBe('Managers only');
  }finally{app.destroy();first.disconnect();second.disconnect();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;}
 },150000);
});
