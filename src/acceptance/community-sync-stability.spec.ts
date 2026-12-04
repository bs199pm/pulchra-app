import {effect} from '@angular/core';
import {MessageBoardService} from '@core/services/message-board.service';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/central';
import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {page} from 'vitest/browser';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
describe.skipIf(!fixtureValue('centralFrontend'))('Category and role sync stability',()=>{
 it('keeps the composer mounted through category read failures and role/category commits',async()=>{
  const f=fixtureValue('centralFrontend') as unknown as {hostOrigin:string;token:string;username:string;password:string;scopeId:string;channelId:string};
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:f.hostOrigin,hostToken:f.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:appStandardLibraryConfig.providers});
  const app=TestBed.createComponent(AppShell),router=TestBed.inject(Router);
  const failedReads:string[]=[];
  let rejectGroups=false;
  const fetch=window.fetch.bind(window);
  const observed=vi.spyOn(window,'fetch').mockImplementation(async(...args)=>{
   const url=args[0] instanceof Request?args[0].url:String(args[0]);
   if(rejectGroups && new URL(url,location.href).pathname.endsWith('/groups'))return new Response(JSON.stringify({error:'rejected'}),{status:403,headers:{'Content-Type':'application/json'}});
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
   const boards=TestBed.inject(MessageBoardService),client=centralHost(),scopeId=f.scopeId;
   await wait(()=>expect(app.debugElement.query(By.directive(SendMessage))).toBeTruthy());
   const composer=app.debugElement.query(By.directive(SendMessage)).componentInstance as SendMessage;
   composer.updateMessageText('keep this draft');
   const channel=boards.selectedChannel()!.channelID;
   const interruptions:string[]=[];
   const monitor=TestBed.runInInjectionContext(()=>effect(()=>{
    if(boards.selectedChannel()?.channelID!==channel || boards.channelLoadState()!=='ready')interruptions.push(boards.channelLoadState());
   }));
   try {
    rejectGroups=true;
    await boards.refreshChannels(true);app.detectChanges();
    expect(boards.selectedChannel()?.channelID,'category metadata failure must not discard authorized channels').toBe(channel);
    expect(boards.channelLoadState()).toBe('ready');
    rejectGroups=false;
    for(let i=0;i<3;i++){
     await client.groups.change({scopeId,requestId:newRequestId(),revision:Number((await client.community.ownership(scopeId)).revision),change:{kind:'put',group:{id:'cg_'+newRequestId(),name:'Synced category '+i,description:'',position:i}}});
     await client.roles.change({scopeId,requestId:newRequestId(),revision:Number((await client.community.ownership(scopeId)).revision),change:{kind:'put',roleId:'role_'+String.fromCharCode(97+i).repeat(51)+'a',roleRevision:0,position:i+1,permissions:3,name:'Synced role '+i,appearance:{description:'',color:null,iconImage:null,mentionable:false,displaySeparately:false}}});
     app.detectChanges();
    }
    await wait(()=>expect(boards.channelGroups().filter(group=>group.name.startsWith('Synced category'))).toHaveLength(3));
    expect(interruptions).toEqual([]);
    expect(app.debugElement.query(By.directive(SendMessage)).componentInstance).toBe(composer);
    expect(composer.messageText()).toBe('keep this draft');
    await composer.submitMessage();
    await wait(()=>expect(boards.messages().some(message=>message.message==='keep this draft')).toBe(true));
    // Actual channel removal must still remove access, not preserve stale UI.
    const current=(await client.channel.list({parentScopeId:scopeId,after:0})).channels.find(row=>row.scopeId===channel)!;
    if(!('revision' in current))throw Error('Channel metadata is not ready for deletion');
    await client.channel.delete({scopeId:channel,requestId:newRequestId(),revision:Number(current.revision)});
    await boards.refreshChannels(true);app.detectChanges();
    await wait(()=>expect(boards.selectedChannel()).toBeNull());
   }finally{monitor.destroy();}
  }finally{observed.mockRestore();app.destroy();Reflect.deleteProperty(window,'pulchraDesktop');}
 },65000);
});
