import {Component,input,signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ChannelUsersTab} from './channel-users-tab.component';
import {UserDisplay} from '../../user-display/user-display.component';
import {ADMIN_HOST} from '../../../../core/services/community-admin-client';
import {MessageBoardService} from '../../../../core/services/message-board.service';
import {PrototypeCoordinator} from '../../../../core/services/orchestration/prototype-coordinator';
import {UiCoordinator} from '../../../../core/services/orchestration/ui-coordinator';
import type {BoardUser} from '../../../../core/interfaces/message-board';

@Component({selector:'user-display',template:'{{userSnapshot()?.displayName}} {{userSnapshot()?.status}}'})
class UserStub {userID=input<string>();userSnapshot=input<BoardUser>();showUsername=input(false);}

async function* watchUntilClosed({signal}:{signal:AbortSignal}): AsyncGenerator<string[] | null> {
  if(!signal.aborted)await new Promise<void>(resolve=>signal.addEventListener('abort',()=>resolve(),{once:true}));
}
function setup(scopeChanges=watchUntilClosed){
  const selected=signal({channelID:'general'}),members=vi.fn();
  const profile=signal({identity_id:'owner'});
  TestBed.configureTestingModule({providers:[
    {provide:ADMIN_HOST,useValue:()=>({community:{members},notification:{scopeChanges}})},
    {provide:MessageBoardService,useValue:{selectedChannel:selected,communityUsers:()=>[{userID:'bot',status:'offline'},{userID:'owner',status:'online'}]}},
    {provide:PrototypeCoordinator,useValue:{activeCommunity:()=>({community_id:'community'}),profile}},
    {provide:UiCoordinator,useValue:{unlocked:()=>true}},
  ]});
  TestBed.overrideComponent(ChannelUsersTab,{remove:{imports:[UserDisplay]},add:{imports:[UserStub]}});
  return {selected,members,create:()=>TestBed.createComponent(ChannelUsersTab)};
}
const page=(scopeId:string,items:unknown[],more=false)=>({scopeId,communityRevision:'1',items,hasMore:more,next:more?'next':null});
const member=(identityId:string,displayName:string)=>({identityId,state:'active',banned:false,profile:{username:identityId,displayName}});

it('renders all authorized pages, including an offline bot, and searches the loaded channel roster',async()=>{
  const {members,create}=setup();
  members.mockResolvedValueOnce(page('general',[member('owner','Owner')],true)).mockResolvedValueOnce(page('general',[member('bot','Morsbot')]));
  const fixture=create();await fixture.whenStable();
  await vi.waitFor(()=>{fixture.detectChanges();expect(fixture.nativeElement.textContent).toContain('Owner online');});
  expect(fixture.nativeElement.textContent).toContain('Morsbot offline');
  expect(members.mock.calls.map(([input])=>input)).toEqual([{scopeId:'general',after:''},{scopeId:'general',after:'next'}]);
  const field = fixture.nativeElement.querySelector('.channel-user-search');
  expect(field.querySelector('ng-icon[name="lucideSearch"] svg')).toBeTruthy();
  const input = field.querySelector('input');
  input.value = 'mors';
  input.dispatchEvent(new Event('input'));
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelectorAll('[role=listitem]')).toHaveLength(1);
  const clear = field.querySelector('button[aria-label="Clear user search"]');
  expect(clear.querySelector('ng-icon[name="lucideX"] svg')).toBeTruthy();
  clear.click();
  await fixture.whenStable();
  expect(fixture.nativeElement.querySelectorAll('[role=listitem]')).toHaveLength(2);
  expect(getComputedStyle(fixture.nativeElement.querySelector('.users-tab')).overflow).toBe('hidden');
  expect(getComputedStyle(fixture.nativeElement.querySelector('.user-list')).overflowY).toBe('auto');
  expect(fixture.nativeElement.querySelector('channel-permissions-editor')).toBeNull();
  fixture.destroy();
});

it('automatically restores the member list after a temporary read failure',async()=>{
  const {members,create}=setup();let reject!:(error:Error)=>void;
  members.mockImplementationOnce(()=>new Promise((_,fail)=>{reject=fail;}));
  const fixture=create();fixture.detectChanges();
  expect(fixture.nativeElement.textContent).toContain('Loading users');
  expect(fixture.nativeElement.textContent).not.toContain('No one currently has access');
  reject(Error('Unavailable'));await fixture.whenStable();
  await vi.waitFor(()=>{fixture.detectChanges();expect(fixture.nativeElement.textContent).toContain('Reconnecting');});
  expect(fixture.nativeElement.textContent).not.toContain('Retry');
  members.mockResolvedValueOnce(page('general',[member('owner','Owner')]));
  await vi.waitFor(()=>{fixture.detectChanges();expect(fixture.nativeElement.textContent).toContain('Owner online');},{timeout:4000});fixture.destroy();
});

it('keeps the roster subscription when login replaces the selected channel metadata',async()=>{
  const {members,selected,create}=setup();
  members.mockResolvedValue(page('general',[member('owner','Owner')]));
  const fixture=create();await fixture.whenStable();
  selected.set({channelID:'general'});await fixture.whenStable();
  expect(members).toHaveBeenCalledOnce();
  fixture.destroy();
});

it('discards an earlier channel response after switching channels',async()=>{
  const {members,selected,create}=setup();let finish!:(value:unknown)=>void;
  members.mockImplementationOnce(()=>new Promise(resolve=>{finish=resolve;})).mockResolvedValueOnce(page('private',[member('owner','Owner')]));
  const fixture=create();fixture.detectChanges();
  selected.set({channelID:'private'});await fixture.whenStable();
  finish(page('general',[member('bot','Morsbot')]));await fixture.whenStable();
  expect(fixture.nativeElement.textContent).toContain('Owner online');
  expect(fixture.nativeElement.textContent).not.toContain('Morsbot');fixture.destroy();
});

it('keeps loaded members visible when the change stream disconnects and refreshes after reconnection',async()=>{
  let subscriptions=0;
  const {members,create}=setup(async function*(options){
    if(++subscriptions===1)throw Error('Disconnected');
    yield null;
    yield* watchUntilClosed(options);
  });
  members.mockResolvedValueOnce(page('general',[member('owner','Owner')]))
    .mockResolvedValueOnce(page('general',[member('bot','Morsbot')]));
  const fixture=create();
  try {
    await fixture.whenStable();
    expect(fixture.nativeElement.textContent).toContain('Owner online');
    await vi.waitFor(()=>{fixture.detectChanges();expect(fixture.nativeElement.textContent).toContain('Morsbot offline');},{timeout:4000});
  } finally { fixture.destroy(); }
});
