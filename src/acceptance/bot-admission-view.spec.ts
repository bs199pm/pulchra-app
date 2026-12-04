import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {page,commands} from 'vitest/browser';
import {newRequestId} from '@pulchra/standard-library/central';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {centralHost} from '@core/runtime/central-host.mjs';
declare module 'vitest/internal/browser' {interface BrowserCommands {waitForBotConnected():Promise<void>}}

describe.skipIf(!fixtureValue('centralFrontend'))('Admission in the open initial channel',()=>{
 it('updates the sidebar and discovers and runs commands without reopening the community',async()=>{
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
   await wait(()=>expect(app.debugElement.query(By.directive(SendMessage))).toBeTruthy());
   const composer=app.debugElement.query(By.directive(SendMessage)).componentInstance as SendMessage;
   await wait(()=>expect(composer.commandsLoading()).toBe(false));
   expect(composer.commands()).toEqual([]);
   await wait(()=>expect(document.querySelector('[aria-label="Show community members"]')).toBeTruthy());
   document.querySelector<HTMLButtonElement>('[aria-label="Show community members"]')!.click();
   await wait(()=>expect(document.querySelectorAll('.community-member-row')).toHaveLength(1));
   const client=centralHost();
   const review=(await client.invite.pending({scopeId:f.scopeId,after:0})).requests[0];
   const policy=await client.invite.policy(f.scopeId);
   await client.invite.change({requestId:newRequestId(),scopeId:f.scopeId,revision:Number(policy.revision),change:{kind:'decide',identityId:review.identityId,deviceId:review.deviceId,operationId:review.operationId,approve:true,botPermissions:review.botPermissions}});
   await wait(()=>expect(document.querySelectorAll('.community-member-row')).toHaveLength(2));
   await commands.waitForBotConnected();
   await vi.waitFor(async()=>expect((await client.bot.list({scopeId:f.channelId,after:''})).items.some(item=>item.status==='available')).toBe(true),{timeout:15000,interval:250});
   composer.updateMessageText('/');
   await wait(()=>expect(composer.commands().some(command=>command.name==='morsbot ping')).toBe(true));
   expect(app.debugElement.query(By.directive(SendMessage)).componentInstance).toBe(composer);
   composer.selectCommand(composer.commands().find(command=>command.name==='morsbot ping')!);
   await composer.submitMessage();
   await wait(()=>expect(document.body.textContent,JSON.stringify(failedReads)).toContain('Morsbot received:'));
  }finally{observed.mockRestore();app.destroy();Reflect.deleteProperty(window,'pulchraDesktop');}
 },65000);
});
