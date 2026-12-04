import {DestroyRef} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {NavigationStart, Router} from '@angular/router';
import {HlmDialogService} from '@spartan-ng/helm/dialog';
import {Subject} from 'rxjs';
import {vi} from 'vitest';
import {ConfirmationService} from './confirmation.service';

describe('Confirmation lifetime',()=>{
  function setup(){
    const events=new Subject(),closed$=new Subject<boolean>();
    const ref={closed$,forceClose:vi.fn((value:boolean)=>{closed$.next(value);closed$.complete();})};
    const open=vi.fn(()=>ref);
    TestBed.configureTestingModule({providers:[{provide:Router,useValue:{events}},{provide:HlmDialogService,useValue:{open}}]});
    return {service:TestBed.inject(ConfirmationService),events,ref,open};
  }
  it('cancels a pending action when another navigation starts and rejects overlapping requests',async()=>{
    const {service,events,open}=setup();
    const pending=service.confirm('Delete role?');
    expect(await service.confirm('Delete another role?')).toBe(false);
    expect(open).toHaveBeenCalledTimes(1);
    events.next(new NavigationStart(2,'/message-boards'));
    expect(await pending).toBe(false);
  });
  it('does not execute a confirmation after its page has been destroyed',async()=>{
    const {service,ref}=setup();let dispose=()=>{};
    const owner={destroyed:false,onDestroy:(callback:()=>void)=>{dispose=callback;return ()=>{};}} as DestroyRef;
    const pending=service.confirm('Delete role?',{},owner);
    Object.defineProperty(owner,'destroyed',{value:true});dispose();
    expect(await pending).toBe(false);expect(ref.forceClose).toHaveBeenCalledWith(false);
    expect(await service.confirm('Delete role?',{},owner)).toBe(false);
  });
});
