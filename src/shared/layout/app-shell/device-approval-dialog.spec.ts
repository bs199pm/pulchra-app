import {signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {provideRouter, Router} from '@angular/router';
import {DeviceAuthorizationService} from '@core/services/device-authorization.service';
import {DeviceApprovalDialog} from './device-approval-dialog';

async function openRequest(){
  const requests=signal([{id:'first',device:'macOS (ARM64)',verification:'ab12345678'}]);
  const decide=vi.fn().mockResolvedValue(undefined);
  TestBed.configureTestingModule({providers:[
    {provide:DeviceAuthorizationService,useValue:{requests,decide}},
    provideRouter([]),
  ]});
  const router=TestBed.inject(Router);
  const navigate=vi.spyOn(router,'navigateByUrl').mockResolvedValue(true);
  const fixture=TestBed.createComponent(DeviceApprovalDialog);
  fixture.componentRef.setInput('username','member');
  await fixture.whenStable();
  const button=(label:string)=>Array.from(document.body.querySelectorAll('button')).find(b=>b.textContent.trim()===label)!;
  return {fixture,router,decide,navigate,button};
}

it.each(['Approve','Deny'])('shows the pending device and code and handles %s',async label=>{
  const {button,decide}=await openRequest();
  expect(document.body.textContent).toContain('macOS (ARM64)');
  expect(document.body.textContent).toContain('ab12345678');
  button(label).click();
  expect(decide).toHaveBeenCalledWith('first',label==='Approve');
});

it('opens only Security and leaves the request undecided when Reset password is clicked',async()=>{
  const {fixture,button,navigate,decide}=await openRequest();
  button('Reset password').click();
  await fixture.whenStable();
  expect(navigate.mock.calls[0][0].toString()).toBe('/a/u/member/settings?tab=security');
  expect(decide).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('ab12345678');
});

it('dismisses the prompt when Security is already open',async()=>{
  const {fixture,button,router,navigate}=await openRequest();
  vi.spyOn(router,'isActive').mockReturnValue(true);
  button('Reset password').click();
  await fixture.whenStable();
  expect(navigate).not.toHaveBeenCalled();
  expect(document.body.textContent).not.toContain('ab12345678');
});
