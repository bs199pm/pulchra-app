import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {page} from 'vitest/browser';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
describe.skipIf(!fixtureValue('centralFrontend'))('Offline member count',()=>{
 it('counts the offline bot on the channel without depending on User Management',async()=>{
  const f=fixtureValue('centralFrontend') as unknown as {hostOrigin:string;token:string;username:string;password:string;scopeId:string;channelId:string};
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:f.hostOrigin,hostToken:f.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:appStandardLibraryConfig.providers});
  const app=TestBed.createComponent(AppShell),router=TestBed.inject(Router);
  const failedReads:string[]=[];
  const fetch=window.fetch.bind(window);
  const observed=vi.spyOn(window,'fetch').mockImplementation(async(...args)=>{
   const response=await fetch(...args);
   if(!response.ok)failedReads.push(new URL(response.url,location.href).pathname.replace(/(?:scope|pid|pdev)_[a-z2-7]+/g,':id')+' '+response.status);
   return response;
  });
  const wait=(check:()=>void)=>vi.waitFor(()=>{app.detectChanges();check();},{timeout:15000,interval:100});
  try{
   await page.viewport(1440,900);
   app.detectChanges();await router.navigateByUrl('/login');
   await wait(()=>expect(document.querySelector('#login-passphrase')).toBeTruthy());
   for(const [selector,value] of [['#login-username',f.username],['#login-passphrase',f.password]]){
    const input=document.querySelector<HTMLInputElement>(selector)!;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));
   }
   app.detectChanges();await app.whenStable();document.querySelector<HTMLButtonElement>('.account-form button[type="submit"]')!.click();
   await wait(()=>expect(document.querySelector('#login-passphrase')).toBeNull());
   await TestBed.inject(PrototypeCoordinator).selectCommunity(f.scopeId);
   await router.navigateByUrl('/a/c/'+f.scopeId);
   const offline=()=>document.querySelector('.community-card__status[data-status="offline"]')?.textContent?.trim();
   await wait(()=>expect(offline()).toBe('1'));
   expect(document.querySelectorAll('.community-member-row')).toHaveLength(0);
   await router.navigateByUrl('/a/c/'+f.scopeId+'/community-management/members');
   await wait(()=>expect(document.querySelectorAll('tbody tr')).toHaveLength(2));
   await wait(()=>expect(offline()).toBe('1'));
   await router.navigateByUrl('/a/c/'+f.scopeId);
   await wait(()=>expect(app.debugElement.query(By.directive(SendMessage))).toBeTruthy());
   await wait(()=>expect(offline()).toBe('1'));
   // Let management rows destroy their presence readers before checking again.
   await app.whenStable();
   expect(offline()).toBe('1');
  }finally{observed.mockRestore();app.destroy();Reflect.deleteProperty(window,'pulchraDesktop');}
 },65000);
});
