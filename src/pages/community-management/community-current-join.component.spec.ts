import {PendingJoinRequests} from './pending-join-requests';
import {MESSAGE_BOARD_NATIVE_CHANGES} from '@core/services/message-board-native-changes';
import {AppNotificationService} from '@core/services/app-notification.service';
import {HlmToaster} from '@spartan-ng/helm/sonner';
import {Component,input,signal} from '@angular/core';
import {By} from '@angular/platform-browser';
import {provideRouter} from '@angular/router';
import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {vi} from 'vitest';
import axe from 'axe-core';
import type {BoardUser} from '@core/interfaces/message-board';
import {CommunityJoinRequestsClient,PendingCommunityJoin} from '@core/services/community-join-requests-client';
import {UserDisplay, type UserDisplayPreview} from '@shared/components/user-display/user-display.component';
import {MessageBoardService} from '@core/services/message-board.service';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {defaultAvatarColor} from '@core/utils/profile-color';
import {MediaService} from '@core/services/media.service';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
import {CommunityCurrentJoinComponent} from './community-current-join.component';
import {CommunityManagementContext} from './community-management-context';
@Component({selector:'user-display',template:'{{userSnapshot()?.displayName}}'})
class UserStub {userSnapshot=input<BoardUser>();showUsername=input(false);showActivityStatus=input(false);clickable=input(false);profilePreview=input<UserDisplayPreview|null>();}
describe('Shared pending join review',()=>{
  const scope=signal<object|null>({id:'alpha'}),capabilities=signal<object>({kind:'capabilities',effective_permissions:String(1<<17)});
  const resyncs=new Subject<void>();
  const changes=new Subject<void>();
  const list=vi.fn(),review=vi.fn();
  const request=():PendingCommunityJoin=>({host_device:'a'.repeat(64),request_id:'b'.repeat(64),identity_id:'c'.repeat(64),device_id:'d'.repeat(64),username:'River',identity_created_at_unix_ms:1,expires_at_unix_ms:Date.now()+600000,decision:null});
  beforeEach(()=>{
    vi.restoreAllMocks();scope.set({id:'alpha'});capabilities.set({kind:'capabilities',effective_permissions:String(1<<17)});
    list.mockReset().mockResolvedValue({rows:[request()],can_review:true});review.mockReset().mockResolvedValue(true);
    TestBed.configureTestingModule({providers:[{provide:MESSAGE_BOARD_NATIVE_CHANGES,useValue:changes},provideRouter([]),{provide:CommunityManagementContext,useValue:{scope,capabilities,resyncs}},{provide:CommunityJoinRequestsClient,useValue:{list,review}}]});
    TestBed.overrideComponent(CommunityCurrentJoinComponent,{remove:{imports:[UserDisplay]},add:{providers:[PendingJoinRequests],imports:[UserStub]}});
  });
  afterEach(()=>vi.restoreAllMocks());
  const button=(text:string)=>Array.from(document.querySelectorAll('button')).find(b=>b.textContent?.trim()===text)!;
  it('preserves the applicant font on just the name in the decision dialog',async()=>{
    const name='\uf8ff_APPLES_\uf8ff';
    list.mockResolvedValue({rows:[{...request(),profile:{display_name:name,
      display_name_style:{font:'unifrakturcook',effect:'solid',colorStop1:'#ff00ff',letterSpacing:0}}}],can_review:true});
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);
    await f.whenStable();
    button('Approve join').click();
    await f.whenStable();
    const title=document.querySelector('h2[hlmAlertDialogTitle]')!;
    expect(title.textContent).toBe('Approve '+name+'?');
    expect(title.querySelector('span')?.style.fontFamily).toContain('Pulchra UnifrakturCook');
    f.destroy();
  });
  it.each([
    [true, true, 'Join request approved.'],
    [false, true, 'Rejection recorded.'],
    [false, false, 'The decision could not be confirmed. The list will update automatically.'],
  ])('shows review feedback in a toast instead of the table layout (%s, %s)',async(approve,queued,message)=>{
    const toaster=TestBed.createComponent(HlmToaster);
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();await toaster.whenStable();
    try {
      review.mockResolvedValue(queued);
      button(approve?'Approve join':'Reject join').click();await f.whenStable();
      list.mockResolvedValue({rows:[],can_review:true});
      button('Confirm decision').click();await f.whenStable();
      expect(f.nativeElement.textContent).not.toContain(message);
      await vi.waitFor(async()=>{
        await toaster.whenStable();
        expect(toaster.nativeElement.querySelector('[data-sonner-toast]')?.textContent).toContain(message);
      });
      expect(f.nativeElement.textContent).toContain('No pending join requests.');
    } finally {TestBed.inject(AppNotificationService).dismissAppNotification();toaster.destroy();}
  });
  it.each([false, true])('renders the signed applicant preview before membership (bot=%s), searches and confirms its name',async(isBot)=>{
    const avatar='UklGRiIAAABXRUJQVlA4IBYAAAAwAQCdASoBAAEADsD+JaQAA3AAAAAA';
    list.mockResolvedValue({rows:[{...request(),username:'applicant-id',bot_channel:isBot ? 'e'.repeat(64) : null,
      profile:{display_name:'Hello Bot',display_name_style:{effect:'solid',colorStop1:'#22d3ee',letterSpacing:0},profilePicture:{imageMediaID:'blob_'+'a'.repeat(52),backgroundColor:'#be185d'}}}],can_review:true});
    TestBed.overrideComponent(CommunityCurrentJoinComponent,{remove:{imports:[UserStub]},add:{imports:[UserDisplay]}});
    TestBed.configureTestingModule({providers:[
      {provide:MediaService,useValue:{getMediaAssetByID:(mediaID:string)=>({mediaID,url:'data:image/webp;base64,'+avatar,mimeType:'image/webp',fileSizeBytes:42,uploadStatus:'ready'}),APILoadMediaAssetByID:vi.fn()}},
      {provide:UserService,useValue:{myUser:()=>null,getUserByID:()=>undefined}},
      {provide:MessageBoardService,useValue:{currentUser:()=>null}},
      {provide:CommunityProfileService,useValue:{isBot:()=>false,accountID:()=>undefined,retain:()=>()=>{}}},
      {provide:CommunityRoleIconsService,useValue:{forMember:()=>null}},
      {provide:PresenceService,useValue:{statusForUser:()=> 'offline'}},
      {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
    ]});
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();
    const root=f.nativeElement as HTMLElement;
    expect(root.querySelector('.display-name')?.textContent).toContain('Hello Bot');
    expect(root.querySelector('.display-name .bot-indicator')?.getAttribute('aria-label') ?? null).toBe(isBot ? 'Bot (automated system)' : null);
    expect(root.querySelector<HTMLImageElement>('.pfp img')?.src).toBe('data:image/webp;base64,'+avatar);
    expect(root.querySelector<HTMLElement>('.pfp')?.style.backgroundColor).toBe('transparent');
    expect(root.querySelector('.display-name-fill')?.getAttribute('style')).toContain('34, 211, 238');
    const search=root.querySelector<HTMLInputElement>('#join-search')!;search.value='Hello Bot';search.dispatchEvent(new Event('input'));await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);
    button('Approve join').click();await f.whenStable();
    expect(document.querySelector('hlm-alert-dialog-content')?.textContent).toContain('Approve Hello Bot?');
  });
  it.each([false,true])('assigns the account palette color before a profile is published (bot=%s)',async isBot=>{
    const identity='pid_'+'a'.repeat(52);
    list.mockResolvedValue({rows:[{...request(),identity_id:identity,bot_channel:isBot?'alpha':null}],can_review:true});
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);
    await f.whenStable();
    const display=f.debugElement.query(By.directive(UserStub)).componentInstance as UserStub;
    expect(display.profilePreview()?.userID).toBe(identity);
    expect(display.profilePreview()?.profilePicture?.backgroundColor).toBe(defaultAvatarColor(identity));
  });
  it('shows the requested bot permissions and approves the exact displayed set',async()=>{
    list.mockResolvedValue({rows:[{...request(),username:'Morsbot',bot_channel:'alpha',bot_role:{name:'Morsbot',permissions:'3'}}],can_review:true});
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();
    button('Approve join').click();await f.whenStable();
    const dialog=document.querySelector('hlm-alert-dialog-content')!;
    expect(dialog.textContent).toContain('Requested permissions');
    expect(dialog.querySelectorAll('li')).toHaveLength(2);
    button('Confirm decision').click();await f.whenStable();
    expect(review).toHaveBeenCalledWith('alpha',expect.objectContaining({approve:true,botPermissions:3}));
  });
  it('searches and sorts all requests before paging, excludes decided requests, and clamps pages after live removals',async()=>{
    const rows=Array.from({length:60},(_,i)=>({...request(),request_id:(i+1).toString(16).padStart(64,'0'),username:i===58?'Ada':`Person ${String(i).padStart(3,'0')}`,decision:i===59?true:null,expires_at_unix_ms:Date.now()+600000+i*1000}));
    list.mockResolvedValue({rows,can_review:true});
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();const root=f.nativeElement as HTMLElement;
    expect(root.querySelector('#current-join-heading')?.textContent).toBe('Pending join requests');
    expect(root.querySelector('table[hlmTable]')).not.toBeNull();expect(root.querySelector('nav[hlmPagination]')).not.toBeNull();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(25);
    root.querySelector<HTMLButtonElement>('button[aria-label="Sort User ascending"]')!.click();await f.whenStable();
    expect(root.querySelector('tbody tr')?.textContent).toContain('Ada');
    root.querySelector<HTMLButtonElement>('button[aria-label="Sort Expires ascending"]')!.click();await f.whenStable();
    expect(root.querySelector('tbody tr')?.textContent).toContain('Person 000');
    root.querySelector<HTMLButtonElement>('button[aria-label="Sort Expires descending"]')!.click();await f.whenStable();
    expect(root.querySelector('tbody tr')?.textContent).toContain('Ada');
    const search=root.querySelector<HTMLInputElement>('#join-search')!;
    search.value='ada pending';search.dispatchEvent(new Event('input',{bubbles:true}));await f.whenStable();
    expect(root.querySelectorAll('tbody tr')).toHaveLength(1);expect(root.querySelector('.pagination-range')?.textContent).toMatch(/of 1\b/);
    search.value='';search.dispatchEvent(new Event('input',{bubbles:true}));await f.whenStable();
    expect(root.querySelector('.pagination-range')?.textContent).toMatch(/of 59\b/);
    button('Next page').click();await f.whenStable();button('Next page').click();await f.whenStable();
    expect(root.querySelector('nav')?.textContent).toContain('51\u201359 of 59');expect(root.querySelectorAll('tbody tr')).toHaveLength(9);
    list.mockResolvedValue({rows:[rows[0]],can_review:true});resyncs.next();await f.whenStable();
    expect(root.querySelector('nav')?.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);expect(root.querySelector('.pagination-range')?.textContent).toMatch(/of 1\b/);
    expect(button('Previous page').disabled).toBe(true);expect(button('Next page').disabled).toBe(true);
  });
  it('loads without a refresh button and keeps multiple requests from the same host separate',async()=>{
    list.mockResolvedValue({rows:[request(),{...request(),request_id:'f'.repeat(64),username:'Lake'}],can_review:true});
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();
    expect(list).toHaveBeenCalledExactlyOnceWith('alpha');expect(f.nativeElement.querySelectorAll('tbody tr')).toHaveLength(2);
    expect(button('Refresh requests')).toBeUndefined();expect(button('Approve join').disabled).toBe(false);
    expect(f.nativeElement.textContent).not.toContain('on this device');
    expect((await axe.run(f.nativeElement,{rules:{'color-contrast':{enabled:false}}})).violations.map(v=>v.id)).toEqual([]);
  });
  it('keeps displayed applicants separate when different hosts use the same request identifier',async()=>{
    list.mockResolvedValue({rows:[request(),{...request(),host_device:'e'.repeat(64),identity_id:'f'.repeat(64),username:'Lake'}],can_review:true});
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();
    const rows=Array.from(f.nativeElement.querySelectorAll('tbody tr')) as HTMLElement[];
    expect(rows.map(row=>row.querySelector('user-display')?.textContent)).toEqual(['River','Lake']);
    rows[1].querySelector<HTMLButtonElement>('button')!.click();await f.whenStable();
    expect(document.querySelector('hlm-alert-dialog-content')?.textContent).toContain('Approve Lake?');
    button('Confirm decision').click();await f.whenStable();
    expect(review).toHaveBeenCalledExactlyOnceWith('alpha',expect.objectContaining({host_device:'e'.repeat(64),request_id:'b'.repeat(64),identity_id:'f'.repeat(64),approve:true}));
  });
  it('confirms the exact displayed user/device and reports a queued decision without claiming membership',async()=>{
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();
    button('Approve join').click();await f.whenStable();expect(review).not.toHaveBeenCalled();
    list.mockResolvedValue({rows:[{...request(),decision:true}],can_review:true});
    button('Confirm decision').click();await f.whenStable();
    expect(review).toHaveBeenCalledExactlyOnceWith('alpha',{host_device:'a'.repeat(64),request_id:'b'.repeat(64),identity_id:'c'.repeat(64),device_id:'d'.repeat(64),approve:true});
    expect(f.nativeElement.textContent).toContain('No pending join requests.');expect(button('Approve join')).toBeUndefined();
  });
  it('automatically adds and removes requests, pauses when hidden, and releases its subscription',async()=>{
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();
    const visibility=vi.spyOn(document,'visibilityState','get').mockReturnValue('hidden');changes.next();await f.whenStable();expect(list).toHaveBeenCalledTimes(1);
    list.mockResolvedValue({rows:[],can_review:true});visibility.mockReturnValue('visible');document.dispatchEvent(new Event('visibilitychange'));await f.whenStable();
    expect(f.nativeElement.textContent).toContain('No pending join requests');
    list.mockResolvedValue({rows:[request()],can_review:true});changes.next();await f.whenStable();expect(f.nativeElement.textContent).toContain('River');
    f.destroy();changes.next();const count=list.mock.calls.length;document.dispatchEvent(new Event('visibilitychange'));expect(list).toHaveBeenCalledTimes(count);
  });
  it('dismisses stale confirmations when another admin acts or access is revoked',async()=>{
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();
    button('Approve join').click();await f.whenStable();
    list.mockResolvedValue({rows:[{...request(),decision:false}],can_review:true});resyncs.next();await f.whenStable();expect(button('Confirm decision')).toBeUndefined();
    capabilities.set({kind:'capabilities',effective_permissions:'0'});await f.whenStable();expect(f.nativeElement.textContent).not.toContain('River');expect(review).not.toHaveBeenCalled();
  });
  it('does not let a view-only role submit decisions',async()=>{
    capabilities.set({kind:'capabilities',effective_permissions:String(1<<16)});list.mockResolvedValue({rows:[request()],can_review:false});
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();expect(button('Approve join').disabled).toBe(true);expect(button('Reject join').disabled).toBe(true);
  });
  it('drops delayed results after a community switch and coalesces invalidations',async()=>{
    let finish!:(v:unknown)=>void;list.mockImplementationOnce(()=>new Promise(resolve=>finish=resolve));
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);f.detectChanges();resyncs.next();resyncs.next();scope.set({id:'beta'});f.detectChanges();
    list.mockResolvedValue({rows:[],can_review:true});finish({rows:[request()],can_review:true});await f.whenStable();
    expect(list).toHaveBeenCalledTimes(2);expect(list).toHaveBeenLastCalledWith('beta');expect(f.nativeElement.textContent).not.toContain('River');
  });
  it('retries failed reads automatically and reports uncertain decisions truthfully',async()=>{
    const f=TestBed.createComponent(CommunityCurrentJoinComponent);await f.whenStable();
    const notify=vi.spyOn(TestBed.inject(AppNotificationService),'sendAppNotification');
    review.mockResolvedValue(false);button('Reject join').click();await f.whenStable();button('Confirm decision').click();await f.whenStable();
    expect(review.mock.calls[0][1].approve).toBe(false);
    expect(notify).toHaveBeenCalledWith({level:'error',message:'The decision could not be confirmed. The list will update automatically.'});
    expect(f.nativeElement.textContent).not.toContain('The decision could not be confirmed');
    // The next successful read confirms the still-pending row; it never claims rejection.
    expect(f.nativeElement.textContent).not.toContain('Rejection recorded');
    list.mockResolvedValueOnce(null);resyncs.next();await f.whenStable();expect(f.nativeElement.textContent).toContain('Retrying automatically');expect(f.nativeElement.textContent).not.toContain('River');
    resyncs.next();await f.whenStable();expect(f.nativeElement.textContent).toContain('River');
  });
});
