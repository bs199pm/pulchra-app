import {TestBed} from '@angular/core/testing';
import {By} from '@angular/platform-browser';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {page} from 'vitest/browser';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {SendMessage} from '@shared/components/send-message/send-message.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
import {EmojiPanelComponent} from '@shared/components/emoji-panel/emoji-panel';
import {SoundboardComponent} from '@shared/components/soundboard.component';
import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/central';

describe.skipIf(!fixtureValue('centralFrontend'))('Live community asset pickers',()=>{
 it('updates mounted emoji and soundbite pickers after external writes',async()=>{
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
   const emojis=TestBed.createComponent(EmojiPanelComponent),soundboard=TestBed.createComponent(SoundboardComponent);
   try {
    emojis.componentRef.setInput('communityEmojisEnabled',true);
    emojis.detectChanges();soundboard.detectChanges();await soundboard.whenStable();
    const search=emojis.nativeElement.querySelector('[aria-label="Search emoji"]') as HTMLInputElement;
    search.value='synced_asset';search.dispatchEvent(new Event('input',{bubbles:true}));emojis.detectChanges();
    expect(emojis.nativeElement.querySelector('[aria-label="synced_asset"]')).toBeNull();
    expect(soundboard.nativeElement.querySelector('[aria-label="Play synced_asset"]')).toBeNull();
    const client=centralHost(),scopeId=f.scopeId;
    const upload=async(filename:string,mimeType:string,contentBase64:string)=>{
     const file=await client.file.create({scopeId,requestId:newRequestId(),filename,mimeType,contentBase64});
     for(let i=0;i<20;i++)if((await client.file.upload(file.fileId)).availableRemotely)return file.fileId;
     throw Error('Test asset upload did not finish');
    };
    const imageId=await upload('emoji.png','image/png','iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+a7NsAAAAASUVORK5CYII=');
    const wav=new Uint8Array(48),view=new DataView(wav.buffer);
    const text=(at:number,value:string)=>[...value].forEach((c,i)=>wav[at+i]=c.charCodeAt(0));
    text(0,'RIFF');view.setUint32(4,40,true);text(8,'WAVE');text(12,'fmt ');view.setUint32(16,16,true);view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,48000,true);view.setUint32(28,96000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);text(36,'data');view.setUint32(40,4,true);
    const audioId=await upload('clip.wav','audio/wav',btoa(String.fromCharCode(...wav)));
    const emoji={id:'ce_'+newRequestId().slice(0,28),name:'synced_asset',aliases:[],imageId,stillId:null};
    const soundbite={id:'sb_'+newRequestId().slice(0,28),name:'synced_asset',audioId,imageId:null};
    await client.emojis.change({scopeId,requestId:newRequestId(),revision:0,change:{kind:'put',emoji}});
    await client.soundbites.change({scopeId,requestId:newRequestId(),revision:0,change:{kind:'put',soundbite}});
    await wait(()=>{emojis.detectChanges();soundboard.detectChanges();expect(emojis.nativeElement.querySelector('[aria-label="synced_asset"]'),JSON.stringify(failedReads)).toBeTruthy();expect(soundboard.nativeElement.querySelector('[aria-label="Play synced_asset"]')).toBeTruthy();});
    await client.emojis.change({scopeId,requestId:newRequestId(),revision:0,change:{kind:'remove',emojiId:emoji.id}});
    await client.soundbites.change({scopeId,requestId:newRequestId(),revision:0,change:{kind:'remove',soundbiteId:soundbite.id}});
    await wait(()=>{emojis.detectChanges();soundboard.detectChanges();expect(emojis.nativeElement.querySelector('[aria-label="synced_asset"]')).toBeNull();expect(soundboard.nativeElement.querySelector('[aria-label="Play synced_asset"]')).toBeNull();});
   }finally{emojis.destroy();soundboard.destroy();}
  }finally{observed.mockRestore();app.destroy();Reflect.deleteProperty(window,'pulchraDesktop');}
 },65000);
});
