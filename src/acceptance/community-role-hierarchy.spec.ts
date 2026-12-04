import {centralHost} from '@core/runtime/central-host.mjs';
import {newRequestId} from '@pulchra/standard-library/central';
import {TestBed} from '@angular/core/testing';
import {Router} from '@angular/router';
import {inject as fixtureValue} from 'vitest';
import {page} from 'vitest/browser';
import {AppShell} from '@shared/layout/app-shell/app-shell.component';
import {appStandardLibraryConfig} from '@core/providers/app.config.standard-library';
import {PrototypeCoordinator} from '@core/services/orchestration/prototype-coordinator';
describe.skipIf(!fixtureValue('centralFrontend'))('Managed bot role hierarchy',()=>{
 it('shows the bot below Owner and above the roles it can manage',async()=>{
  const f=fixtureValue('centralFrontend') as unknown as {hostOrigin:string;token:string;username:string;password:string;scopeId:string;channelId:string};
  Object.defineProperty(window,'pulchraDesktop',{configurable:true,value:{hostOrigin:f.hostOrigin,hostToken:f.token,onOpenLink:()=>()=>{}}});
  TestBed.configureTestingModule({providers:appStandardLibraryConfig.providers});
  const app=TestBed.createComponent(AppShell),router=TestBed.inject(Router);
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
   const client=centralHost(),scopeId=f.scopeId;
   await client.roles.change({scopeId,requestId:newRequestId(),revision:Number((await client.community.ownership(scopeId)).revision),change:{kind:'put',roleId:'role_'+'c'.repeat(51)+'a',roleRevision:0,position:1,permissions:3,name:'Synced role',appearance:{description:'',color:null,iconImage:null,mentionable:false,displaySeparately:false}}});
   await router.navigateByUrl('/a/c/'+scopeId+'/community-management/roles');
   await wait(()=>expect(document.body.textContent).toContain('Managed bot role'));
   const priorities=()=>Array.from(document.querySelectorAll('span[title="1 is the highest priority"]')).map(cell=>({priority:cell.textContent?.trim(),text:cell.closest('tr')?.textContent??cell.parentElement?.parentElement?.textContent??''}));
   await wait(()=>expect(priorities().find(row=>row.text.includes('Managed bot role'))?.priority).toBe('2'));
   const rows=priorities();
   expect(rows.map(row=>row.priority)).toEqual(['1','2','3','4']);
   expect(rows[0].text).toContain('Owner');
   expect(rows[2].text).toContain('Synced role');
   expect(rows[3].text).toContain('Everyone');
   const roleRow=(label:string)=>Array.from(document.querySelectorAll('span[title="1 is the highest priority"]')).find(cell=>cell.closest('tr')?.textContent?.includes(label))!.closest('tr')!;
   const move=(label:string,direction:string)=>roleRow(label).querySelector<HTMLButtonElement>(`button[aria-label$=" ${direction}"]`)!.click();
   move('Managed bot role','lower');
   await wait(()=>expect(priorities().find(row=>row.text.includes('Managed bot role'))?.priority).toBe('3'));
   move('Managed bot role','higher');
   await wait(()=>expect(priorities().find(row=>row.text.includes('Managed bot role'))?.priority).toBe('2'));
   move('Everyone','higher');
   await wait(()=>expect(priorities().find(row=>row.text.includes('Everyone'))?.priority).toBe('3'));
   move('Everyone','lower');
   await wait(()=>expect(priorities().find(row=>row.text.includes('Everyone'))?.priority).toBe('4'));
   expect(roleRow('Owner').querySelector('button[aria-label$=" lower"]')).toBeNull();

  }finally{app.destroy();Reflect.deleteProperty(window,'pulchraDesktop');}
 },65000);
});
