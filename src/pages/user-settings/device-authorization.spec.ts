import {TestBed} from '@angular/core/testing';
import {AccountSecurityService} from '@core/services/account-security.service';
import {LOCAL_HOST_ACCOUNT, PULCHRA_AUTHENTICATION_CLIENT} from '@core/services/authentication-client';
import {SecuritySettingsComponent} from './security-settings.component';

it('warns before disabling existing device authorization and requires current MFA', async () => {
  let required = true;
  const vault = vi.fn(async (input: {action:string,required:boolean}) => {
    if (input.action === 'configure') { required = input.required; return {status:'saved'}; }
    return {status:'settings', configured:true, required, requests:[]};
  });
  TestBed.configureTestingModule({providers:[
    {provide:LOCAL_HOST_ACCOUNT, useValue:()=>({vault})},
    {provide:AccountSecurityService, useValue:{status: async () => ({mfa_enabled:true})}},
    {provide:PULCHRA_AUTHENTICATION_CLIENT, useValue:{windowsHelloAvailability:async () => ({kind:'unavailable'})}},
  ]});
  const fixture = TestBed.createComponent(SecuritySettingsComponent);
  await fixture.whenStable();
  const page = fixture.componentInstance;
  expect(page.deviceSettings()?.required).toBe(true);
  page.edit('devices');
  await fixture.whenStable();
  expect(document.body.textContent).toContain('less secure');
  page.fields.update(f => ({...f,password:'example'}));
  expect(page.canVerify()).toBe(false);
  page.fields.update(f => ({...f,code:'123456'}));
  await page.verify(new Event('submit'));
  expect(vault).toHaveBeenCalledWith({action:'configure',required:false,passphrase:'example',code:'123456'});
  expect(page.deviceSettings()?.required).toBe(false);
});
