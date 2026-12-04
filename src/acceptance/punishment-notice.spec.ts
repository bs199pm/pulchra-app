import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {CommunityAppealWorkspaceComponent} from '@pages/community-management/community-appeal-workspace.component';

type Fixture={hostOrigin:string;token:string;username:string;password:string;scopeId:string;removed?:boolean};
describe.skipIf(!fixtureValue('centralFrontend'))('Retained subject notice screen',()=>{
 it('shows the encrypted warning and marks it read',async()=>{
  const f=fixtureValue('centralFrontend') as unknown as Fixture;
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:f.hostOrigin,hostToken:f.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:appStandardLibraryConfig.providers});
  const app=TestBed.createComponent(AppShell);
  try{
   app.detectChanges();await TestBed.inject(Router).navigateByUrl('/login');
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeTruthy(),{timeout:10000});
   for(const [selector,value] of [['#login-username',f.username],['#login-passphrase',f.password]]){const input=document.querySelector<HTMLInputElement>(selector)!;input.value=value;input.dispatchEvent(new Event('input',{bubbles:true}));}
   app.detectChanges();await app.whenStable();document.querySelector<HTMLButtonElement>('.account-form button[type="submit"]')!.click();
   await vi.waitFor(()=>expect(document.querySelector('#login-passphrase')).toBeNull(),{timeout:15000});
   if(f.removed){
    await vi.waitFor(()=>{app.detectChanges();expect(TestBed.inject(Router).url).toBe('/community-hub');},{timeout:15000});
    const path='/community-notices/'+f.scopeId;
    await TestBed.inject(Router).navigateByUrl(path);
    await vi.waitFor(()=>{app.detectChanges();expect(TestBed.inject(Router).url).toBe(path);expect(document.querySelector('app-community-notices')?.textContent).toContain('Removal after moderation');},{timeout:25000});
    return;
   }
   const coordinator=TestBed.inject(PrototypeCoordinator);await coordinator.selectCommunity(f.scopeId);

   const screen=TestBed.createComponent(CommunityAppealWorkspaceComponent);
   screen.componentRef.setInput('scope',{id:f.scopeId,profile:f.username,session:coordinator});
   try{
    const element=screen.nativeElement as HTMLElement;
    const readButton=()=>Array.from(element.querySelectorAll('button')).find(button=>button.textContent?.trim()==='Mark read');
    await vi.waitFor(()=>{screen.detectChanges();expect(element.textContent).toContain('Community warning');expect(readButton()?.disabled).toBe(false);},{timeout:25000});
    readButton()!.click();
    await vi.waitFor(()=>{screen.detectChanges();expect(element.textContent).toContain('Community warning');expect(readButton()).toBeUndefined();},{timeout:25000});
   }finally{screen.destroy();}
  }finally{app.destroy();window.dispatchEvent(new Event('pagehide'));delete window.pulchraDesktop;}
 },150000);
});
