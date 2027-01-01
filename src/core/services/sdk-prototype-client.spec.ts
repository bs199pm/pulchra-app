import { TestBed } from '@angular/core/testing';
import { PROTOTYPE_CLIENT, PrototypeClient, PrototypeNodeStatus } from '@core/interfaces/prototype-api';
import {SDK_REQUEST, SdkRequest} from '@core/services/standard-library-bridge';

import {
  MAX_PROTOTYPE_REQUEST_BYTES,
  MAX_PROTOTYPE_RESPONSE_BYTES,
  PrototypeBoundaryError,
  REALTIME_HOST, COMMUNITY_CATALOG_HOST,
  provideSdkPrototypeClient,
  isAutomaticSetupState,
} from '@core/services/sdk-prototype-client';

const DEFAULT_CHANNEL_ID = `resource_${'a'.repeat(64)}`;

const OFFLINE: PrototypeNodeStatus = {
  phase: 'offline',
  transport: null,
  last_error: null,
  local_peer_id: 'peer_public-local',
  listen_endpoint: '192.0.2.1:47821',
  peer_configured: false,
  relay: { phase: 'not_configured', expires_at_unix_ms: null },
  bootstrap: {
    phase: 'not_started',
    next_action: 'choose_create_or_import_offer',
    disposable: true,
  },
};
const SYNC_EVIDENCE = {
  status: OFFLINE,
  received_records: '1',
  retained_records: '2',
  converged_root: 'b'.repeat(64),
};
const CONNECTION_DIAGNOSTICS = {
  stage: 'searching',
  listener_ready: true,
  other_computer_found: false,
  worker_running: true,
  attempt_count: 2,
  last_attempt_started_unix_ms: 1_700_000_000_000,
  last_attempt_finished_unix_ms: null,
  last_failure: 'other_computer_not_found',
} as const;

function clientWith(invoke: SdkRequest): PrototypeClient {
  TestBed.configureTestingModule({
    providers: [...provideSdkPrototypeClient(), { provide: SDK_REQUEST, useValue: invoke }, {provide: COMMUNITY_CATALOG_HOST, useValue: () => ({})}],
  });
  return TestBed.inject(PROTOTYPE_CLIENT);
}

describe('SdkPrototypeClient', () => {
  const scope='scope_'+'a'.repeat(52);
  function catalogClient() {
    const host={community:{appearance:vi.fn()},message:{sync:vi.fn()},invite:{
      catalog:vi.fn().mockResolvedValue({scopeId:scope,items:[],next:null}),
      policy:vi.fn().mockResolvedValue({scopeId:scope,revision:'1'}),
      change:vi.fn().mockResolvedValue({scopeId:scope,revision:'2'}),
    }};
    TestBed.configureTestingModule({providers:[...provideSdkPrototypeClient(),{provide:COMMUNITY_CATALOG_HOST,useValue:()=>host}]});
    return {client:TestBed.inject(PROTOTYPE_CLIENT),host};
  }
  it('checks current membership on login without waiting for community summaries or artwork', async () => {
    const {client,host}=catalogClient();
    const community={scopeId:scope,kind:'community',status:'accepted',name:'Current',description:'',createdAtUnixMs:1,visibility:'private'};
    const get=vi.fn().mockResolvedValue(community);
    const summary=vi.fn();
    Object.assign(host.community,{
      list:async()=>({communities:[{...community,name:'Cached'},{...community,scopeId:'other'}]}),
      selection:async()=>({scopeId:scope}),get,summary,
    });
    let finish!: (value:unknown)=>void;
    host.community.appearance.mockResolvedValue({scopeId:scope,details:{}}).mockReturnValueOnce(new Promise(resolve=>{finish=resolve;}));
    const content=vi.fn().mockResolvedValue({mimeType:'image/webp',contentBase64:'YWJj'});
    const download=vi.fn();
    Object.assign(host,{file:{content,download}});
    const [card]=await client.listCommunities(undefined,true);
    expect(card).toMatchObject({community_name:'Current',active:true});
    finish({scopeId:scope,details:{themeColor:'#ea3434',avatarFileId:'avatar'}});
    expect(await client.loginBranding!(card)).toMatchObject({theme_color:'#ea3434',avatar_url:'data:image/webp;base64,YWJj'});
    expect(content).toHaveBeenCalledWith('avatar');
    expect(download).not.toHaveBeenCalled();
    expect(host.community.appearance).toHaveBeenCalledTimes(1);
    expect(get).toHaveBeenCalledWith(scope);
    expect(summary).not.toHaveBeenCalled();
    expect(host.community.appearance).toHaveBeenCalledWith(scope);
    host.community.appearance.mockResolvedValueOnce({scopeId:scope,details:{bannerFileId:'remote'}});
    content.mockRejectedValueOnce({status:403});
    download.mockResolvedValueOnce({availableLocally:true});
    const [remote]=await client.listCommunities(undefined,true);
    expect(await client.loginBranding!(remote)).toMatchObject({banner_url:'data:image/webp;base64,YWJj'});
    expect(download).toHaveBeenCalledWith('remote');
    host.community.appearance.mockRejectedValueOnce({status:503});
    expect(await client.listCommunities(undefined,true)).toMatchObject([{community_name:'Current',active:true}]);
    get.mockRejectedValueOnce({status:403});
    await expect(client.listCommunities(undefined,true)).rejects.toMatchObject({status:403});
  });

  it('collects bounded central pages and rejects a repeated cursor',async()=>{
    const {client,host}=catalogClient();
    function page(start:number){
      const items=Array.from({length:4},(_,i)=>({inviteId:'invite-'+(start+i),issued:start+i+1,expires:null,maxUses:null,uses:3,revoked:false,invite:null,issuerIdentity:'issuer',automatic:true}));
      return {scopeId:scope,items,next:items[3].inviteId};
    }
    for(let start=0;start<68;start+=4)host.invite.catalog.mockResolvedValueOnce(page(start));
    const rows=await client.listCommunityInvites(scope);
    expect(rows).toHaveLength(68);
    expect(rows[0]).toMatchObject({invite_id:'invite-67',use_limit:null,expires_at_unix_ms:null,route_scope:'internet'});
    host.invite.catalog.mockResolvedValue(page(0));
    await expect(client.listCommunityInvites(scope)).rejects.toBeInstanceOf(PrototypeBoundaryError);
  });
  it('checks branding revision before writing and rejects malformed revisions',async()=>{
    const {client,host}=catalogClient();
    host.community.appearance.mockResolvedValue({brandingRevision:'2',canManage:true});
    const update={community_id:scope,expected_revision:'1',name:'Garden',description:'',avatar:null,banner:null,keep_avatar:true,keep_banner:true};
    await expect(client.updateCommunityBranding!(update)).rejects.toMatchObject({kind:'conflict'});
    for(const revision of ['', '01','a'.repeat(64),'9223372036854775808']){
      await expect(client.updateCommunityBranding!({...update,expected_revision:revision})).rejects.toMatchObject({kind:'invalid_input'});
    }
    expect(host.community.appearance).toHaveBeenCalledOnce();
  });
  it('sends requested approval, use and expiry limits to the authorized scope',async()=>{
    const {client,host}=catalogClient();
    // A host-verified receipt can advance from a newer signed base.
    host.invite.change.mockResolvedValue({scopeId:scope,revision:'5'});
    const expiry=(Math.floor(Date.now()/1000)+120)*1000;
    await client.createCommunityInvite(scope,5,expiry,'automatic');
    expect(host.invite.change.mock.calls[0][0]).toMatchObject({scopeId:scope,revision:1,change:{kind:'create',maxUses:5,automatic:true}});
    expect(host.invite.change.mock.calls[0][0].change.duration).toBeGreaterThan(0);
    await client.createCommunityInvite(scope,null,null,'approval_required');
    expect(host.invite.change.mock.calls[1][0].change).toEqual({kind:'create',duration:null,maxUses:null,automatic:false});
    await client.removeCommunityInvite(scope,'invite-'+1);
    expect(host.invite.change.mock.calls[2][0].change).toEqual({kind:'remove',inviteId:'invite-1'});
    await expect(client.createCommunityInvite(scope,0,null)).rejects.toBeInstanceOf(PrototypeBoundaryError);
    await expect(client.createCommunityInvite(scope,5,expiry+1)).rejects.toBeInstanceOf(PrototypeBoundaryError);
    await expect(client.createCommunityInvite(scope,5,null,'unknown' as 'automatic')).rejects.toBeInstanceOf(PrototypeBoundaryError);
    expect(host.invite.change).toHaveBeenCalledTimes(3);
  });

  describe('central realtime',()=>{
    function setup(){
      const host={server:{session:vi.fn(async()=>({identityId:'pid_alice'}))},community:{selection:vi.fn(async()=>({scopeId:'scope_current'})),members:vi.fn(async()=>({scopeId:'scope_current',communityRevision:'1',items:[{identityId:'pid_alice',isBot:false,profile:{username:'Alice',displayName:'Alice Example',revision:'1'}},{identityId:'pid_bob',isBot:true,profile:null}],next:'pid_bob',hasMore:false}))},signals:{list:vi.fn(async()=>({items:[],next:null} as {items:Array<{identityId:string;presence:'busy';remainingSeconds:number}>;next:string|null})),publish:vi.fn(async()=>({}))}};
      TestBed.configureTestingModule({providers:[...provideSdkPrototypeClient(),{provide:REALTIME_HOST,useValue:()=>host},{provide:SDK_REQUEST,useValue:vi.fn(()=>{throw new Error('Legacy transport used');})}]});
      return {host,client:TestBed.inject(PROTOTYPE_CLIENT)};
    }
    it('maps verified profiles without deriving account presence from membership',async()=>{
      const {client}=setup();const rows=await client.communityRealtimeSnapshot();
      expect(rows[0]).toMatchObject({identity_id:'pid_alice',username:'Alice',display_name:'Alice Example',presence:'unknown'});
      expect(rows[1]).toMatchObject({identity_id:'pid_bob',username:'',is_bot:true,presence:'unknown',profile_revision:null});
      expect(rows[0].sync_status).toBeUndefined();expect(rows[0].last_active_at_unix_ms).toBeUndefined();
    });
    it('does not subscribe to every account in a community roster',async()=>{
      const {host,client}=setup();await client.communityRealtimeSnapshot();
      expect(host.signals.list).not.toHaveBeenCalled();
    });
    it('keeps paging across unrelated community changes',async()=>{
      const {host,client}=setup(),page=await host.community.members();
      const roster={...page,totalMatches:2};
      host.community.members.mockResolvedValueOnce({...roster,items:[page.items[0]],next:'pid_alice',hasMore:true})
        .mockResolvedValueOnce({...roster,items:[page.items[1]],communityRevision:'2'});
      expect((await client.communityRealtimeSnapshot()).map(row=>row.identity_id)).toEqual(['pid_alice','pid_bob']);
    });
    it('rejects an unstable membership snapshot rather than presenting a partial roster',async()=>{
      const {host,client}=setup();const page=await host.community.members();host.community.members.mockResolvedValueOnce({...page,hasMore:true}).mockResolvedValueOnce({...page,communityRevision:'2'});
      await expect(client.communityRealtimeSnapshot()).rejects.toBeInstanceOf(PrototypeBoundaryError);
    });
    it('publishes through typed signals and refuses unimplemented channel-location disclosure',async()=>{
      const {host,client}=setup();await client.updateCommunityPresence('online');expect(host.signals.publish).toHaveBeenCalledWith({scopeId:'pid_alice',kind:'presence',active:true,presence:'online'});
      await expect(client.updateCommunityPresence('online','scope_private')).rejects.toBeInstanceOf(PrototypeBoundaryError);
      await client.updateCommunityTyping('scope_channel',true);expect(host.signals.publish).toHaveBeenLastCalledWith({scopeId:'scope_channel',kind:'typing',active:true});
    });
  });

  it('uses the central directory and keeps admission credentials out of search cards',async()=>{
    const scopeId = 'scope_'+'a'.repeat(52);
    const row = {scopeId,name:'Garden',description:'',memberCount:1,createdAtUnixMs:1,approvalRequired:true,
      authorization:'requires_server_admission',invite:{scopeId,token:'private'}};
    const search = vi.fn().mockResolvedValueOnce({items:[row],nextScanCursor:scopeId})
      .mockResolvedValueOnce({items:[],nextScanCursor:null});
    const preview = vi.fn().mockResolvedValue(row);
    TestBed.configureTestingModule({providers:[provideSdkPrototypeClient(),
      {provide:COMMUNITY_CATALOG_HOST,useValue:()=>({community:{search,preview}})}]});
    const client = TestBed.inject(PROTOTYPE_CLIENT);
    expect((await client.searchPublicCommunities!('Garden')).listings).toEqual([{listing_id:scopeId,
      community_name:'Garden',description:'',member_count:1,created_at_unix_ms:1}]);
    expect(search).toHaveBeenLastCalledWith({after:scopeId,limit:2,q:'Garden'});
    expect((await client.joinPublicCommunity!(scopeId)).phase).toBe('invite_preview');
    await expect(client.joinPublicCommunity!('../private')).rejects.toThrow(PrototypeBoundaryError);
    expect(preview).toHaveBeenCalledTimes(1);
  });

  // Central catalog response/range validation is exercised through the installed
  // SDK transport in central-catalog.spec.ts.

  it('rejects malformed outbound values without invoking native code', async () => {
    let invocations = 0;
    const client = clientWith(async <T>(): Promise<T> => {
      invocations += 1;
      return (OFFLINE) as T;
    });

    await expect(
      client.createLocalCommunity({display_name:'x'.repeat(MAX_PROTOTYPE_REQUEST_BYTES),description:'',visibility:'private',avatar:null,banner:null}),
    ).rejects.toBeInstanceOf(PrototypeBoundaryError);
    expect(invocations).toBe(0);

    await expect(client.joinAutomaticInvite('https://example.com/invite')).rejects.toBeInstanceOf(
      PrototypeBoundaryError,
    );
    expect(invocations).toBe(0);
  });

  it('accepts only bounded invite output and coherent automatic setup phases', async () => {
    const valid = {
      phase: 'invite_ready',
      invite_uri: `https://pulchra.mors/join/${'a'.repeat(128)}`,
      expires_at_unix_ms: 9_999_999_999,
      preview: null,
      pending_request: null,
    };
    expect(isAutomaticSetupState(valid)).toBe(true);

    for (const hostile of [
      { ...valid, capability: 'secret' },
      { ...valid, invite_uri: 'https://example.com' },
      { ...valid, invite_uri: `https://pulchra.mors/join/${'a'.repeat(12 * 1024)}` },
      { ...valid, expires_at_unix_ms: null },
      { phase: 'complete', invite_uri: valid.invite_uri, expires_at_unix_ms: null },
      { phase: 'waiting_for_join', invite_uri: null, expires_at_unix_ms: 9_999_999_999 },
    ]) {
      expect(isAutomaticSetupState(hostile)).toBe(false);
    }
  });

  it('checks the selected community through its host cursor and preserves pending history',async()=>{
    const host={community:{selection:vi.fn().mockResolvedValue({scopeId:scope})},message:{sync:vi.fn().mockResolvedValue({scopeId:scope,received:3,hasMore:true,cursor:'3'})}};
    TestBed.configureTestingModule({providers:[...provideSdkPrototypeClient(),{provide:COMMUNITY_CATALOG_HOST,useValue:()=>host}]});
    const client=TestBed.inject(PROTOTYPE_CLIENT);
    expect(await client.requestSync()).toEqual({received_records:'3',hasMore:true});
    host.message.sync.mockResolvedValue({scopeId:scope,status:'history_unavailable',received:0});
    await expect(client.requestSync()).rejects.toBeInstanceOf(PrototypeBoundaryError);
  });
  // Central profile responses never expose relay fields; see central-profile.spec.ts.

  it('validates serialized bytes and rejects inherited toJSON substitution', async () => {
    let invocations = 0;
    const client = clientWith(async <T>(): Promise<T> => {
      invocations += 1;
      return (OFFLINE) as T;
    });
    const prototype = Object.create(null) as { toJSON: () => unknown };
    Object.defineProperty(prototype, 'toJSON', {
      enumerable: false,
      value: () => ({
        display_name: 'Host A',
        secret: 'x',
      }),
    });
    const displayName = Object.assign(Object.create(prototype) as String, 'Host A');

    await expect(
      client.createLocalCommunity({display_name:displayName as unknown as string,description:'',visibility:'private',avatar:null,banner:null}),
    ).rejects.toBeInstanceOf(PrototypeBoundaryError);
    expect(invocations).toBe(0);
  });
});
