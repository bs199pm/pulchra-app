import {CommunityRoleCatalogService} from '@core/services/community-role-catalog.service';
import {CommunityRoleIconsService} from '@core/services/community-role-icons.service';
import {chooseSelect, openSelect, optionValue} from './management-controls.testing';
import {ApplicationRef, signal} from '@angular/core';
import {TestBed} from '@angular/core/testing';
import {ActivatedRoute, convertToParamMap, provideRouter} from '@angular/router';
import {BehaviorSubject, Subject} from 'rxjs';
import {vi} from 'vitest';
import axe from 'axe-core';
import {CommunityAuditComponent} from './community-audit.component';
import {CommunityManagementContext} from './community-management-context';
import {AuditResult,CommunityAuditClient} from '@core/services/community-audit-client';
import {CommunityProfileService} from '@core/services/community-profile.service';
import {MessageBoardService} from '@core/services/message-board.service';
import {BoardChannel} from '@core/interfaces/message-board';
import {OverlayService} from '@shared/overlay';
import {UserService} from '@core/services/user.service';
import {PresenceService} from '@core/services/presence.service';
import {BlockService} from '@core/services/block.service';
describe('Community History',()=>{
  const policyChanges=new Subject<void>(),resyncs=new Subject<void>(),parameters=new BehaviorSubject(convertToParamMap({}));
  const scope=signal<object|null>({id:'alpha'}),read=vi.fn<(...args:unknown[])=>Promise<AuditResult>>();
  const page:AuditResult={kind:'audit',rows:[{operation_id:'a'.repeat(64),actor_id:('pid_'+'b'.repeat(52)),action:'invite.policy',target_id:null,target_label:'Community-wide'}],next_cursor:'next-token',coverage_limited:true,total_matches:1,actor_ids:[('pid_'+'b'.repeat(52))]};
  const account = signal<{displayName:string;username:string}|undefined>({displayName:'Garden Keeper',username:'gardener'});
  const channels = signal<BoardChannel[]>([]);
  const loadMedia = vi.fn(async () => null);
  beforeEach(() => {channels.set([]); loadMedia.mockClear();});
  beforeEach(()=>{account.set({displayName:'Garden Keeper',username:'gardener'});parameters.next(convertToParamMap({}));scope.set({id:'alpha'});read.mockReset();read.mockResolvedValue(page);TestBed.configureTestingModule({providers:[provideRouter([]),{provide:ActivatedRoute,useValue:{queryParamMap:parameters,snapshot:{queryParamMap:parameters.value}}},{provide:CommunityManagementContext,useValue:{scope,resyncs,policyChanges,prototype:{communityRealtime:()=>[],profile:()=>null}}},{provide:CommunityAuditClient,useValue:{read}},
    {provide:CommunityRoleCatalogService,useValue:{getRole:()=>undefined}},
    {provide: CommunityRoleIconsService, useValue: {forMember: () => null}},
  {provide:CommunityProfileService,useValue:{isBot: () => false, retain:()=>()=>{},accountID:(identity:string)=>identity===('pid_'+'b'.repeat(52))?'linked-account':undefined}},
    {provide:UserService,useValue:{myUser:()=>null,getUserByID:()=>account()}},
    {provide:PresenceService,useValue:{statusForUser:()=> 'offline'}},
    {provide:BlockService,useValue:{isInteractionBlocked:()=>false}},
    {provide:MessageBoardService,useValue:{boardChannels:channels,ensureChannelCatalog:async()=>{},connected:()=>true,loadMedia}},
    {provide:OverlayService,useValue:{}},
  ]});});
  async function openFilter(root: HTMLElement, column: string): Promise<HTMLElement> {
    if (!globalThis.ResizeObserver) vi.stubGlobal('ResizeObserver', class { observe() {} unobserve() {} disconnect() {} });
    root.querySelector<HTMLButtonElement>(`button[aria-label="Filter ${column}"]`)!.click();
    await TestBed.inject(ApplicationRef).whenStable();
    return document.querySelector<HTMLElement>('hlm-popover-content')!;
  }
  it('keeps loading and failures inside the empty table and retries in place', async () => {
    let finish!: (value: AuditResult) => void;
    read.mockImplementationOnce(() => new Promise(resolve => finish = resolve));
    const f=TestBed.createComponent(CommunityAuditComponent); await f.whenStable();
    const root=f.nativeElement as HTMLElement;
    expect(root.querySelector('tbody app-skeleton-layout app-skeleton')).not.toBeNull();
    expect(root.textContent).not.toContain('Loading');
    finish({kind:'error',code:'unavailable'}); await f.whenStable();
    await vi.waitFor(async () => {await f.whenStable(); f.detectChanges(); expect(root.querySelector('app-skeleton-layout')).toBeNull();});
    expect(root.querySelector('tbody [role="alert"]')?.textContent).toContain('could not be loaded');
    expect(root.querySelector(':scope > [role="alert"]')).toBeNull();
    root.querySelector<HTMLButtonElement>('tbody button')!.click(); await f.whenStable();
    expect(read).toHaveBeenCalledTimes(2);
    expect(root.querySelector('[role="alert"]')).toBeNull();
    expect(root.querySelector('tbody')?.textContent).toContain('Updated');
  });
  it('shows readable bot approval and revocation records in Community History',async()=>{
    read.mockResolvedValue({...page,rows:[
      {...page.rows[0],action:'bot.install_member',target_label:'Bot identity'},
      {...page.rows[0],operation_id:('pid_'+'c'.repeat(52)),action:'bot.revoke',target_label:'Bot identity'},
    ],total_matches:2});
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();
    const text=f.nativeElement.querySelector('tbody').textContent;
    expect(text).toContain('Approved');expect(text).toContain('Revoked');
    expect(text).not.toContain('install_member');
  });
  it('shows bot badges for actors and filter options and follows bot identity updates',async()=>{
    const actor=('pid_'+'b'.repeat(52)), human=('pid_'+'c'.repeat(52)), bot=signal(false);
    TestBed.overrideProvider(CommunityProfileService,{useValue:{
      isBot:(identity:string)=>identity===actor && bot(), retain:()=>()=>{},
      accountID:(identity:string)=>identity===actor?'linked-account':undefined,
    }});
    read.mockResolvedValue({...page,rows:[page.rows[0],
      {...page.rows[0],operation_id:'d'.repeat(64),actor_id:human},
    ],actor_ids:[actor,human],total_matches:2});
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();
    const root=f.nativeElement as HTMLElement;
    const badge='[aria-label="Bot (automated system)"]';
    const actorRow=(identity:string)=>root.querySelector(`tbody a[href$="member=${identity}"]`)!;
    expect(root.querySelector(badge)).toBeNull();
    bot.set(true);await f.whenStable();
    expect(actorRow(actor).querySelector(badge)).not.toBeNull();
    expect(actorRow(human).querySelector(badge)).toBeNull();
    const options=await openSelect(await openFilter(root,'User'),'#audit-actor');
    const botOption=options.find(option=>optionValue(option)===actor)!;
    const humanOption=options.find(option=>optionValue(option)===human)!;
    expect(botOption.querySelector(badge)).not.toBeNull();
    expect(humanOption.querySelector(badge)).toBeNull();
    bot.set(false);await f.whenStable();
    expect(actorRow(actor).querySelector(badge)).toBeNull();
    expect(botOption.querySelector(badge)).toBeNull();
  });
  it('renders bounded records with coverage and accessible filters without polling',async()=>{
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();const root=f.nativeElement as HTMLElement;
    expect(root.textContent).toContain('Invite policy');expect(root.textContent).toContain('Updated');expect(root.textContent).toContain('were omitted');expect(read).toHaveBeenCalledTimes(1);
    expect(root.querySelector('table[hlmTable]')).not.toBeNull();
    expect(root.querySelector('nav[hlmPagination]')).not.toBeNull();
    expect(root.querySelector('#history-heading')?.textContent).toBe('History');
    expect(root.querySelector('#audit-search')?.closest('[hlmInputGroup]')?.parentElement).toBe(root.querySelector('#history-heading')?.parentElement);
    expect(root.querySelector('thead hlm-select-trigger')).toBeNull();
    expect(root.textContent).not.toMatch(/Apply filters|Refresh/);
    expect((await axe.run(root,{rules:{'color-contrast':{enabled:false}}})).violations.map(v=>v.id)).toEqual([]);
    read.mockResolvedValueOnce({kind:'error',code:'unauthorized'});Array.from(root.querySelectorAll('button')).find(b=>b.textContent?.includes('Next page'))!.click();await f.whenStable();expect(read).toHaveBeenLastCalledWith('alpha',{actor_id:null,category:'all'},'next-token');expect(root.querySelector('tbody a')).toBeNull();expect(root.textContent).toContain('does not allow');
  });
  it('sorts each column in both directions and preserves sorting through Previous and Next',async()=>{
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();const root=f.nativeElement as HTMLElement;
    for (const column of ['Type','Action','User','Target']) {
      const ascending=root.querySelector<HTMLButtonElement>(`button[aria-label="Sort ${column} ascending"]`)!;
      ascending.click();await f.whenStable();
      expect(ascending.closest('th')?.getAttribute('aria-sort')).toBe('ascending');
      expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({query:expect.objectContaining({sort_by:column.toLowerCase(),sort_descending:false})}),null);
      root.querySelector<HTMLButtonElement>(`button[aria-label="Sort ${column} descending"]`)!.click();await f.whenStable();
      expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({query:expect.objectContaining({sort_by:column.toLowerCase(),sort_descending:true})}),null);
    }
    const button=(text:string)=>[...root.querySelectorAll<HTMLButtonElement>('nav button')].find(b=>b.textContent?.includes(text))!;
    expect(button('Previous').disabled).toBe(true);
    button('Next').click();await f.whenStable();expect(root.querySelector('nav')?.textContent).toMatch(/26\u2013\d+ of \d+/);
    expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({query:expect.objectContaining({sort_by:'target',sort_descending:true})}),'next-token');
    button('Previous').click();await f.whenStable();expect(root.querySelector('nav')?.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);
    expect(button('Previous').disabled).toBe(true);
  });
  it('searches the full history with profile labels and keeps search active on live updates',async()=>{
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();const root=f.nativeElement as HTMLElement;
    const input=root.querySelector<HTMLInputElement>('#audit-search')!;
    input.value='gardener updated';input.dispatchEvent(new Event('input',{bubbles:true}));
    await vi.waitFor(()=>expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({query:expect.objectContaining({search:'gardener updated',actor_labels:[{member_id:('pid_'+'b'.repeat(52)),text:'Garden Keeper gardener'}]})}),null));
    await f.whenStable();
    let resolve!:(v:AuditResult)=>void;read.mockImplementationOnce(()=>new Promise(done=>resolve=done));
    policyChanges.next();await f.whenStable();
    input.value='community';input.dispatchEvent(new Event('input',{bubbles:true}));
    await new Promise(done=>setTimeout(done,300));
    read.mockResolvedValueOnce({...page,rows:[],next_cursor:null,total_matches:0});resolve(page);await f.whenStable();
    expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({query:expect.objectContaining({search:'community'})}),null);
    await vi.waitFor(()=>{f.detectChanges();expect(root.textContent).toContain('No history matches these filters.');});
    expect(root.querySelector('.pagination-range')?.textContent).toMatch(/of 0$/);
  });
  it('opens accessible filters beside column names and automatically restarts stale cursors',async()=>{
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();const root=f.nativeElement as HTMLElement;
    const popup=await openFilter(root,'Type');
    expect(root.querySelector('button[aria-label="Filter Type"]')?.closest('th')?.textContent).toContain('Type');
    expect((await axe.run(popup,{rules:{'color-contrast':{enabled:false}}})).violations.map(v=>v.id)).toEqual([]);
    await chooseSelect(popup,'#audit-category','roles');
    read.mockResolvedValueOnce({kind:'error',code:'conflict'});
    [...root.querySelectorAll<HTMLButtonElement>('nav button')].find(b=>b.textContent?.includes('Next'))!.click();await f.whenStable();
    expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({category:'roles'}),null);
    expect(root.querySelector('nav')?.textContent).toMatch(/(?:0\u20130|1\u2013\d+) of \d+/);expect(root.querySelector('[role="alert"]')).toBeNull();
  });
  it('restarts pagination on filter changes and ignores delayed results after scope loss',async()=>{
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();const root=f.nativeElement as HTMLElement;
    await chooseSelect(await openFilter(root, 'Type'), '#audit-category', 'invites');await f.whenStable();expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({actor_id:null,category:'invites'}),null);
    let resolve!:(v:AuditResult)=>void;read.mockImplementationOnce(()=>new Promise(done=>resolve=done));policyChanges.next();scope.set(null);await f.whenStable();resolve(page);await f.whenStable();expect(root.querySelector('tbody a')).toBeNull();
  });
  it('shows the authorized target name instead of its internal identity',async()=>{
    read.mockResolvedValue({...page,rows:[{...page.rows[0],target_id:'d'.repeat(64),target_label:'Message board: General'}]});
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();
    const target=f.nativeElement.querySelector('tbody td:nth-child(4)');
    expect(target.textContent.trim()).toBe('General');
    expect(target.textContent).not.toContain('d'.repeat(64));
  });

  it('loads a board target icon through its channel and follows catalog updates',async()=>{
    const id='scope_'+'d'.repeat(52),channelID=id;
    read.mockResolvedValue({...page,rows:[{...page.rows[0],action:'channel.create',target_id:id,target_label:'Message board: General'}]});
    channels.set([{channelID,kind:'board',name:'General',description:null,nsfw:false,mediaID:'animated-icon',stillMediaID:'still-icon'} as BoardChannel]);
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();
    expect(loadMedia).toHaveBeenCalledWith(channelID,'still-icon',false, undefined, true, expect.any(Function), undefined);
    expect(f.nativeElement.querySelector('tbody td:nth-child(4) media-display')).not.toBeNull();
    channels.set([]);await f.whenStable();
    expect(f.nativeElement.querySelector('tbody td:nth-child(4) media-display')).toBeNull();
    expect(f.nativeElement.querySelector('tbody td:nth-child(4)').textContent.trim()).toBe('General');
  });

  it('opens actor links, resets on query changes and rejects malformed filters without reading',async()=>{
    const actor=('pid_'+'b'.repeat(52));parameters.next(convertToParamMap({actor,category:'invites'}));
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();
    expect(read).toHaveBeenLastCalledWith('alpha',{actor_id:actor,category:'invites'},null);
    expect((await openFilter(f.nativeElement, 'User')).querySelector('#audit-actor')?.textContent).toContain('Garden Keeper');
    expect(f.nativeElement.querySelector('tbody a').textContent).toContain('Garden Keeper');
    expect(f.nativeElement.querySelector('tbody a').textContent).not.toContain(actor);
    expect(f.nativeElement.querySelector('tbody a').getAttribute('href')).toBe(`/a/c/alpha/community-management/members?member=${actor}`);
    read.mockClear();parameters.next(convertToParamMap({actor:'invalid'}));await f.whenStable();
    expect(read).not.toHaveBeenCalled();expect(f.nativeElement.querySelector('tbody a')).toBeNull();
    expect(f.nativeElement.textContent).toContain('Choose a valid category');
    parameters.next(convertToParamMap({category:'roles'}));await f.whenStable();
    expect(read).toHaveBeenLastCalledWith('alpha',{actor_id:null,category:'roles'},null);
  });
  it('filters by the selected user identity and updates profile names without exposing raw IDs',async()=>{
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();const root=f.nativeElement as HTMLElement;
    const popup=await openFilter(root,'User');await chooseSelect(popup,'#audit-actor',('pid_'+'b'.repeat(52)));
    await f.whenStable();
    expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({actor_id:('pid_'+'b'.repeat(52)),category:'all'}),null);
    account.set({displayName:'New name',username:'gardener'});await f.whenStable();
    expect(root.querySelector('tbody a')?.textContent).toContain('New name');
    account.set(undefined);await f.whenStable();
    const actor=root.querySelector('tbody a')!;
    expect(actor.textContent).toContain('Unknown Account');
    expect(actor.textContent).not.toContain('pid_');
    expect(actor.getAttribute('aria-label')).toBe('View user Unknown Account');
    expect(actor.querySelector('.pfp--unknown')).not.toBeNull();
    expect(actor.querySelector('.avatar-initials, .status-indicator')).toBeNull();
    account.set({displayName:'Garden Keeper',username:'gardener'});await f.whenStable();
    expect(root.querySelector('tbody a')?.textContent).toContain('Garden Keeper');
    await chooseSelect(popup,'#audit-actor','');
    await f.whenStable();
    expect(read).toHaveBeenLastCalledWith('alpha',expect.objectContaining({actor_id:null,category:'all'}),null);
  });
  it('coalesces resync and retains existing rows until the replacement arrives',async()=>{
    const f=TestBed.createComponent(CommunityAuditComponent);await f.whenStable();
    const existing=f.nativeElement.querySelector('tbody tr');
    let resolve!:(v:AuditResult)=>void;read.mockImplementationOnce(()=>new Promise(done=>resolve=done));
    resyncs.next();await f.whenStable();expect(f.nativeElement.querySelector('tbody tr')).toBe(existing);
    expect(f.nativeElement.querySelector('app-skeleton-layout')).toBeNull();
    resyncs.next();resyncs.next();expect(read).toHaveBeenCalledTimes(2);
    read.mockResolvedValueOnce({kind:'audit',rows:[],next_cursor:null,coverage_limited:false,total_matches:0,actor_ids:[]});
    resolve(page);await f.whenStable();expect(read).toHaveBeenCalledTimes(3);
    await vi.waitFor(()=>{f.detectChanges();expect(f.nativeElement.textContent).toContain('No history matches these filters.');});expect(f.nativeElement.querySelector('tbody a')).toBeNull();
  });
  it('ignores an old actor response after same-community navigation',async()=>{
    let resolve!:(v:AuditResult)=>void;read.mockImplementationOnce(()=>new Promise(done=>resolve=done));
    const f=TestBed.createComponent(CommunityAuditComponent);f.detectChanges();
    parameters.next(convertToParamMap({actor:('pid_'+'c'.repeat(52))}));
    read.mockResolvedValueOnce({kind:'audit',rows:[],next_cursor:null,coverage_limited:false,total_matches:0,actor_ids:[]});
    await f.whenStable();resolve(page);await f.whenStable();expect(f.nativeElement.querySelector('tbody a')).toBeNull();
    expect(f.nativeElement.textContent).toContain('No history matches these filters.');
  });
});
