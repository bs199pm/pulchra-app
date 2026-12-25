import {TestBed} from '@angular/core/testing';
import {PROFILE_EVENT_LISTEN} from '@core/services/realtime.service';
import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {LOCAL_HOST_ACCOUNT} from '@core/services/authentication-client';
import {AccountSecurityService} from '@core/services/account-security.service';
import {ManageDevicesComponent} from './manage-devices.component';

it('keeps the current device, shows requests, and verifies before removing another device', async () => {
  const devices = [
    {id:'desktop',current:true,online:true,signedIn:true,label:'Desktop'},
    {id:'laptop',current:false,online:false,signedIn:true,label:'Laptop'},
  ];
  const vault = vi.fn(async ({action}:{action:string})=>{
    if(action==='devices') return {status:'devices',revision:'3',devices};
    if(action==='status') return {status:'settings',configured:true,required:true,requests:[{id:'one',verification:'456789'}]};
    return {status:'saved'};
  });
  TestBed.configureTestingModule({providers:[
    {provide:LOCAL_HOST_ACCOUNT,useValue:()=>({vault})},
    {provide:AccountSecurityService,useValue:{status:async()=>({mfa_enabled:true})}},
  ]});
  const fixture=TestBed.createComponent(ManageDevicesComponent);
  fixture.detectChanges();
  await fixture.componentInstance.service.refresh();
  fixture.detectChanges();
  const root:HTMLElement=fixture.nativeElement;
  expect(root.textContent).toContain('This device');
  expect(root.textContent).toContain('456789');
  const buttons=Array.from(root.querySelectorAll('button')).filter(b=>b.textContent.includes('Remove device'));
  expect(buttons).toHaveLength(1);
  buttons[0].click();
  await vi.waitFor(()=>expect(fixture.componentInstance.dialog()?.action).toBe('remove'));
  fixture.detectChanges();
  await fixture.whenStable();
  const form=document.body.querySelector<HTMLFormElement>('form:has(input[name=password])')!;
  expect(document.body.textContent).toContain('Removing Laptop ends its session');
  form.querySelector<HTMLInputElement>('[name=password]')!.value='example';
  form.querySelector<HTMLInputElement>('[name=code]')!.value='123456';
  form.dispatchEvent(new Event('submit',{cancelable:true}));
  await fixture.whenStable();
  expect(vault).toHaveBeenCalledWith(expect.objectContaining({action:'remove',deviceId:'laptop',revision:3,passphrase:'example',code:'123456'}));
});

it('announces new devices and clears pending requests on account change',async()=>{
  vi.useFakeTimers();
  const devices=[{id:'desktop',current:true}];
  const requests:{id:string;verification:string}[]=[];
  const vault=async({action}:{action:string})=>action==='devices'
    ? {status:'devices',revision:'3',devices:[...devices]}
    : {status:'settings',configured:true,required:true,requests:[...requests]};
  let changed!: () => void;
  const listen = async (_name:string, callback:()=>void) => {changed=callback;return ()=>{};};
  TestBed.configureTestingModule({providers:[{provide:LOCAL_HOST_ACCOUNT,useValue:()=>({vault})},{provide:PROFILE_EVENT_LISTEN,useValue:listen}]});
  const service=TestBed.inject(DeviceAuthorizationService);
  const notify=vi.fn();
  const stop=service.monitor(notify);
  try {
    await vi.advanceTimersByTimeAsync(1500);
    expect(notify).not.toHaveBeenCalled();
    devices.push({id:'laptop',current:false});
    requests.push({id:'request',verification:'abc'});
    await vi.advanceTimersByTimeAsync(30000);
    expect(service.requests()).toHaveLength(0);
    expect(notify).not.toHaveBeenCalled();
    changed();
    await vi.advanceTimersByTimeAsync(0);
    expect(notify).toHaveBeenCalledTimes(1);
    expect(service.requests()).toHaveLength(1);
  } finally {stop(); vi.useRealTimers();}
  expect(service.list()).toBeNull();
  expect(service.requests()).toHaveLength(0);
});
