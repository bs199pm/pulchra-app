import {TestBed} from '@angular/core/testing';
import {AccountSecurityService} from '@core/services/account-security.service';
import {PULCHRA_AUTHENTICATION_CLIENT} from '@core/services/authentication-client';
import {SecuritySettingsComponent} from './security-settings.component';

it('retains the saved focus options when successful verification closes the popup', async () => {
  TestBed.configureTestingModule({providers: [
    {provide:AccountSecurityService, useValue:{
      status:async () => ({mfa_enabled:false, windows_hello:false, pin:true, lock_on_blur:true}),
      authorize:async () => 'a'.repeat(64), cancel:async () => {},
    }},
    {provide:PULCHRA_AUTHENTICATION_CLIENT, useValue:{windowsHelloAvailability:async () => ({kind:'unavailable'})}},
  ]});
  const fixture = TestBed.createComponent(SecuritySettingsComponent);
  await fixture.whenStable();
  const component = fixture.componentInstance;
  component.edit('focus');
  await fixture.whenStable();
  component.fields.update(fields => ({...fields, password:'Current password 7!'}));
  await component.verify(new Event('submit'));
  await fixture.whenStable();
  expect(component.action()).toBe('focus');
  expect(component.verifying()).toBeNull();
  expect(component.fields().password).toBe('');
  expect(component.fields().usePin).toBe(true);
  fixture.destroy();
});
