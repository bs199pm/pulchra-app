import {TestBed} from '@angular/core/testing';
import {AccountSecurityService} from '@core/services/account-security.service';
import {LOCAL_HOST_ACCOUNT, OBSERVE_ACCOUNT_TRANSITION, PULCHRA_AUTHENTICATION_CLIENT} from '@core/services/authentication-client';
import {SecuritySettingsComponent} from './security-settings.component';

it('requires explicit confirmation and MFA before deleting the signed-in server account', async () => {
  const calls: unknown[] = [];
  const account = {
    security: async () => ({mfa_enabled:true, windows_hello:false, pin:false, lock_on_blur:true}),
  };
  TestBed.configureTestingModule({providers: [
    {provide:LOCAL_HOST_ACCOUNT, useValue:() => account},
    {provide:OBSERVE_ACCOUNT_TRANSITION, useValue:(operation: () => Promise<unknown>) => operation()},
    {provide:PULCHRA_AUTHENTICATION_CLIENT, useValue:{windowsHelloAvailability:async () => ({kind:'unavailable'})}},
  ]});
  const service = TestBed.inject(AccountSecurityService);
  service.setAccount('test_local');
  vi.spyOn(service, 'deleteAccount').mockImplementation(async (password, code) => {
    calls.push({password, code});
    throw Object.assign(new Error('Rejected'), {code:'rejected'});
  });
  const fixture = TestBed.createComponent(SecuritySettingsComponent);
  fixture.detectChanges();
  await fixture.whenStable();
  const component = fixture.componentInstance;
  await expect.poll(() => component.busy()).toBe(false);
  fixture.detectChanges();
  fixture.nativeElement.querySelector('[aria-labelledby="security-delete-label"] button').click();
  await fixture.whenStable();
  expect(document.querySelector('#security-delete-confirmation')).toBeTruthy();
  component.fields.update(fields => ({...fields, password:'password'}));
  component.closeVerification();
  expect(component.fields().password).toBe('');
  component.edit('delete-account');
  component.fields.update(fields => ({...fields, password:'password', code:'123456'}));
  await component.verify(new Event('submit'));
  component.fields.update(fields => ({...fields, deletion:'DELETE', code:''}));
  await component.verify(new Event('submit'));
  expect(calls).toEqual([]);
  component.fields.update(fields => ({...fields, code:'123456'}));
  await component.verify(new Event('submit'));
  expect(calls).toEqual([{password:'password', code:'123456'}]);
  expect(component.verificationError()).toContain('Check your password');
  expect(component.fields().password).toBe('');
  expect(component.fields().code).toBe('');
});

it('shows focus unlock only after the lock switch is verified and saved', async () => {
  const saved = {mfa_enabled:false, windows_hello:false, pin:true, lock_on_blur:false};
  TestBed.configureTestingModule({providers: [
    {provide:AccountSecurityService, useValue:{
      status:async () => saved,
      setLockOnBlur:async (enabled:boolean) => ({...saved, lock_on_blur:enabled}),
    }},
    {provide:PULCHRA_AUTHENTICATION_CLIENT, useValue:{windowsHelloAvailability:async () => ({kind:'unavailable'})}},
  ]});
  const fixture = TestBed.createComponent(SecuritySettingsComponent);
  await fixture.whenStable();
  const root: HTMLElement = fixture.nativeElement;
  const component = fixture.componentInstance;
  const options = () => root.querySelector('#security-focus-label');
  expect(options()).toBeNull();
  for (const enabled of [true, false]) {
    root.querySelector<HTMLElement>('#lock-on-blur')!.click();
    await fixture.whenStable();
    expect(component.verifying()).toBe('focus-lock');
    expect(!!options()).toBe(!enabled);
    component.fields.update(fields => ({...fields, password:'Current password 7!'}));
    await component.verify(new Event('submit'));
    await fixture.whenStable();
    expect(!!options()).toBe(enabled);
  }
});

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

it('shows the authenticator QR code and manual key after authorizing MFA setup', async () => {
  const secret = 'A'.repeat(52);
  const uri = 'otpauth://totp/Pulchra:Member?secret=' + secret + '&issuer=Pulchra&algorithm=SHA256&digits=6&period=30';
  TestBed.configureTestingModule({providers: [
    {provide:AccountSecurityService, useValue:{
      status:async () => ({mfa_enabled:false, windows_hello:false, pin:false, lock_on_blur:false}),
      authorize:async () => 'a'.repeat(64), cancel:async () => {},
      updateAuthorized:async () => ({kind:'mfa_pending', secret, otpauth_uri:uri}),
    }},
    {provide:PULCHRA_AUTHENTICATION_CLIENT, useValue:{windowsHelloAvailability:async () => ({kind:'unavailable'})}},
  ]});
  const fixture = TestBed.createComponent(SecuritySettingsComponent);
  await fixture.whenStable();
  const component = fixture.componentInstance;
  component.edit('mfa');
  component.fields.update(fields => ({...fields, password:'Current password 7!'}));
  await component.verify(new Event('submit'));
  await component.save(new Event('submit'));
  await fixture.whenStable();
  const root: HTMLElement = fixture.nativeElement;
  const image = root.querySelector<HTMLImageElement>('app-authenticator-qr img')!;
  await image.decode();
  expect(image.naturalWidth).toBeGreaterThan(100);
  expect(root.querySelector<HTMLInputElement>('#setup-key')?.value).toBe(secret);
});
