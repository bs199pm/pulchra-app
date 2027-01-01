import {boardHost,boardId,communityId,memberId,closeBoardHost} from '@core/testing/board-host';
import {TestBed} from '@angular/core/testing';
import {BotCommandsService, CENTRAL_BOT_API, parseCommandChoices} from './bot-commands.service';
import {SDK_REQUEST} from './standard-library-bridge';
import {centralBotForm} from '../interfaces/central-bot-form';


describe('Bot command attribution transport', () => {
  it('reuses a verified public revision only after rechecking the bot and device', async () => {
    const {host}=boardHost();
    try {
      const action={actionId:'action_'+'a'.repeat(52),permissions:0};
      const tree=centralBotForm({format:'pulchra.bot-form.v1',title:'Board',fields:{},values:{}},'1',[action]);
      const blob=new Response(JSON.stringify({tree})).body!.pipeThrough(new CompressionStream('gzip'));
      const presentation=btoa(String.fromCharCode(...new Uint8Array(await new Response(blob).arrayBuffer())));
      const card={text:JSON.stringify({format:'pulchra.bot-form.v1',presentation}),operationId:'one',
        anonymous:false,anonymousOwned:false,attachments:[],authorDevice:'device',authorIdentity:memberId,
        keyEpoch:1,sequence:'1',objectRevision:'1'};
      const list=vi.fn().mockResolvedValue({scopeId:boardId,rootScopeId:communityId,next:null,
        items:[{scopeId:communityId,botIdentity:memberId,botDevice:'device',status:'available'}]});
      const replyState=vi.fn().mockResolvedValue({form:{},objectRevision:'1',controls:[action]});
      Object.assign(host.bot,{replyState});
      TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:vi.fn()},{provide:CENTRAL_BOT_API,useValue:{list}}]});
      const service=TestBed.inject(BotCommandsService);
      const first=await service.publicCardReader(boardId)(card);
      expect(first?.revision).toBe('1');
      expect(await service.publicCardReader(boardId)(card,first!)).toBe(first);
      expect(replyState).toHaveBeenCalledOnce();
      expect(await service.publicCardReader(boardId)({...card,objectRevision:'2'},first!)).toBeNull();
      expect(replyState).toHaveBeenCalledTimes(2);
      list.mockResolvedValue({scopeId:boardId,items:[],next:null});
      expect(await service.publicCardReader(boardId)(card,first!)).toBeNull();
      expect(list).toHaveBeenCalledTimes(4);
    } finally {closeBoardHost();}
  });
  it('shares simultaneous card checks only for the same revision and rechecks later', async () => {
    boardHost();
    try {
      const list = vi.fn().mockResolvedValue({scopeId: boardId, items: [], next: null});
      TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: vi.fn()}, {provide: CENTRAL_BOT_API, useValue: {list}}]});
      const service = TestBed.inject(BotCommandsService);
      const read = () => service.publicCardReader(boardId);
      const card = {text: '{"format":"pulchra.bot-form.v1","title":"example"}', operationId: 'one',
        anonymous: false, anonymousOwned: false, attachments: [], authorDevice: 'device', authorIdentity: memberId,
        keyEpoch: 1, sequence: '1'};
      const check = (revision: number) => read()({...card, objectRevision: String(revision)});
      expect(await Promise.all([check(1), check(1), check(2)])).toEqual([null, null, null]);
      expect(list).toHaveBeenCalledTimes(2);
      await check(1);
      expect(list).toHaveBeenCalledTimes(3);
    } finally {closeBoardHost();}
  });
  it('uses verified membership when the local role list lags channel access',async()=>{
    const {host}=boardHost();
    try{
      TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:vi.fn()}]});
      Object.assign(host.server,{session:async()=>({authenticated:true,identityId:memberId})});
      Object.assign(host.channel,{capabilities:async()=>({scopeId:boardId,permissions:3,communityRevision:'8'})});
      const sync=vi.fn().mockResolvedValue({hasMore:false});
      Object.assign(host.message,{sync});
      Object.assign(host.roles,{list:vi.fn().mockResolvedValueOnce({scopeId:communityId,revision:'7',roles:{}})
        .mockResolvedValue({scopeId:communityId,revision:'8',roles:{['role_'+'a'.repeat(52)]:{members:[memberId]}}})});
      expect(await TestBed.inject(BotCommandsService).viewer(boardId,communityId)).toMatchObject({permissions:'3',role_ids:['0'.repeat(64)]});
      expect(sync).toHaveBeenCalledOnce();
    }finally{closeBoardHost();}
  });
  it('validates fixed choices without coercing integer values or accepting boolean choices', () => {
    expect(parseCommandChoices([{label: 'Week', value: 7}, {label: 'Zero', value: 0}], 'integer')).toEqual([{label: 'Week', value: 7}, {label: 'Zero', value: 0}]);
    for (const value of [null, [], [{label: ' ', value: 7}], [{label: 'Week', value: '7'}], [{label: 'Week', value: 7.5}],
      [{label: 'Week', value: 7}, {label: 'Duplicate', value: 7}]]) expect(() => parseCommandChoices(value, 'integer')).toThrow();
    expect(() => parseCommandChoices([{label: 'Yes', value: 'true'}], 'boolean')).toThrow();
  });
  it('retains choice order and types through catalog parsing', async () => {
    const options = [{name: 'format', description: 'Output', kind: 'string', required: true,
      choices: [{label: 'CSV spreadsheet', value: 'csv'}, {label: 'PDF document', value: 'pdf'}]},
      {name: 'range', description: 'Period', kind: 'integer', required: false, choices: [{label: 'Week', value: 7}]},
      {name: 'member', description: 'Member', kind: 'user', required: false}];
    const list=vi.fn(async()=>({scopeId:scope,rootScopeId:scope,permissions:String(1n<<41n),next:null,
      items:[{scopeId:scope,botIdentity:bot,catalogRevision:'1',commands:[{
        commandId:'command_'+'e'.repeat(51)+'a',permissions:0,name:'report',description:'Report',options,
      }]}]}));
    TestBed.overrideProvider(CENTRAL_BOT_API,{useValue:{list}});
    expect((await TestBed.inject(BotCommandsService).catalog(scope)).commands[0].options).toEqual(options);
  });
  const channel = 'a'.repeat(64), response = 'b'.repeat(64), invoker = 'c'.repeat(64), bot = 'd'.repeat(64), invocation = 'e'.repeat(64);
  const scope='scope_'+'a'.repeat(52);
  function replyFixture(){
    const message={operationId:response,authorIdentity:bot,text:'Private response'};
    const state={scopeId:'scope_'+'b'.repeat(51)+'a',sourceScopeId:scope,botIdentity:bot,
      messages:{messages:[message]},reply:{operationId:response,dismissed:false},historyPending:false,expiresAt:0};
    const status=vi.fn(async()=>state), replyAction=vi.fn(async()=>{});
    TestBed.overrideProvider(CENTRAL_BOT_API,{useValue:{status,replyAction}});
    return {status,replyAction,state,message,service:TestBed.inject(BotCommandsService)};
  }

  it('binds dismissals to the invoking channel and the private response',async()=>{
    const {service,state,replyAction,status}=replyFixture();
    await expect(service.dismiss(scope,invocation,invocation)).rejects.toThrow('Invalid private reply');
    await expect(service.dismiss(channel,response,invocation)).rejects.toThrow('Invalid private reply');
    expect(replyAction).not.toHaveBeenCalled();
    await service.dismiss(scope,response,invocation);
    expect(status).toHaveBeenCalledWith(invocation.slice(0,32));
    expect(replyAction).toHaveBeenCalledExactlyOnceWith({scopeId:state.scopeId,operationId:response,
      requestId:invocation.slice(32),change:{kind:'dismiss'}});
  });

  it('keeps dismissed content private and makes repeated dismissal idempotent',async()=>{
    const {service,state,replyAction}=replyFixture();
    state.reply.dismissed=true;
    expect(await service.status(invocation)).toEqual({state:'dismissed',responseID:response,reply:null});
    await service.dismiss(scope,response,invocation);
    expect(replyAction).not.toHaveBeenCalled();
  });

  it('does not report expiry while history is pending',async()=>{
    const {service,state}=replyFixture();
    state.messages.messages=[];
    state.historyPending=true;
    expect((await service.status(invocation)).state).toBe('pending');
    state.historyPending=false;
    expect((await service.status(invocation)).state).toBe('expired');
  });

  it('preserves submitted attribution only on matching replies',async()=>{
    const {service,message,state}=replyFixture();
    const submitted={bot,attribution:{userID:invoker,name:'ping'}};
    expect((await service.status(invocation,false,submitted)).reply).toMatchObject({
      commandInvocation:submitted.attribution,bot,body:message.text,
    });
    expect((await service.status(invocation,true)).reply?.commandInvocation).toBeUndefined();
    message.authorIdentity=invoker;
    await expect(service.status(invocation)).rejects.toThrow('Invalid private reply');
    message.authorIdentity=bot;
    state.reply.operationId=invocation;
    await expect(service.status(invocation)).rejects.toThrow('Invalid private reply');
  });

  it('only accepts a public reply receipt for the source scope',async()=>{
    const {service,message}=replyFixture();
    const operationId='op_'+'f'.repeat(51)+'a';
    const receipt=(scopeId:string)=>'pulchra.bot-public-reply.v1\n'+JSON.stringify({operationId,scopeId});
    message.text=receipt(scope);
    expect(await service.status(invocation)).toEqual({state:'completed',responseID:operationId,reply:null});
    message.text=receipt('scope_'+'c'.repeat(51)+'a');
    await expect(service.status(invocation)).rejects.toThrow('Invalid public reply receipt');
  });

  it('gives interactive media jobs a bounded fifteen-minute response window', () => {
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: vi.fn()}]});
    const service = TestBed.inject(BotCommandsService);
    const clock = vi.spyOn(Date, 'now').mockReturnValue(1000);
    try {
      const request = service.prepareInteraction(channel, bot, {post_id: response, button: 0, revision: '1'}, 'sync', {});
      expect(request.action.expires_at_ms).toBe(901000);
    } finally {clock.mockRestore();}
  });
  it('loads embeds in bounded batches and refuses unrequested post IDs or active trees', async () => {
    const embed = {tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: []};
    let attack = '';
    const invoke = vi.fn(async (_command: string, bytes: {kind: string; channel_id: string; after: string; post_ids: string[]; response_ids: string[]}) => {
      const request = (bytes);
      expect(request.kind).toBe('embeds'); expect(request.channel_id).toBe(channel);
      expect(request.post_ids.length).toBeLessThanOrEqual(4);
      return ({kind: 'embeds', rows: request.post_ids.map((id: string) =>
        ({post_id: attack === 'foreign' ? invocation : id, embed: attack === 'script' ? {...embed, tag: 'script'} : embed}))});
    });
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    const service = TestBed.inject(BotCommandsService);
    const ids = Array.from({length: 9}, (_, i) => `post05_${i.toString(16).padStart(64, '0')}`);
    expect((await service.embeds(channel, ids)).size).toBe(9);
    expect(invoke).toHaveBeenCalledTimes(3);
    attack = 'foreign'; await expect(service.embeds(channel, [response])).rejects.toThrow();
    attack = 'script'; await expect(service.embeds(channel, [response])).rejects.toThrow();
  });
  it.each(['tag', 'level manage users reset'])('decodes %s attribution in bounded batches for loaded message history', async name => {
    const invoke = vi.fn(async (_command: string, bytes: {kind: string; channel_id: string; after: string; post_ids: string[]; response_ids: string[]}) => {
      const request = (bytes);
      expect(request.kind).toBe('attributions'); expect(request.channel_id).toBe(channel);
      expect(request.response_ids.length).toBeLessThanOrEqual(100);
      return ({kind: 'attributions',
        rows: request.response_ids.map((id: string) => ({response_id: id, invoker, name}))});
    });
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    const ids = Array.from({length: 101}, (_, index) => `post05_${index.toString(16).padStart(64, '0')}`);
    const values = await TestBed.inject(BotCommandsService).attributions(`channel05_${channel}`, ids);
    expect(invoke).toHaveBeenCalledTimes(2);
    expect(values.size).toBe(101);
    expect(values.get(ids[100])).toEqual({userID: `profile05_${invoker}`, name});
  });

  it('rejects attribution for a response that was not requested', async () => {
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: async () => ({kind: 'attributions', rows: [{response_id: invocation, invoker, name: 'tag'}]})}]});
    await expect(TestBed.inject(BotCommandsService).attributions(channel, [response])).rejects.toThrow('Invalid command attribution');
  });

});
