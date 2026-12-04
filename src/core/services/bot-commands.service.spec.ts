import {TestBed} from '@angular/core/testing';
import {BotCommandsService, parseCommandChoices} from './bot-commands.service';
import {SDK_REQUEST} from './standard-library-bridge';


describe('Bot command attribution transport', () => {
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
    const invoke = vi.fn(async (_name: string, bytes: {kind: string; channel_id: string; after: string; post_ids: string[]; response_ids: string[]}) => ((bytes).kind === 'catalog' ? {kind: 'page', can_use: true, next: '0', rows: [{actor: bot, id: response,
        action: {kind: 'register', commands: [{name: 'report', description: 'Report', options}]}}]} : {kind: 'usage', next: '0', rows: []}));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    expect((await TestBed.inject(BotCommandsService).catalog(channel)).commands[0].options).toEqual(options);
  });
  const channel = 'a'.repeat(64), response = 'b'.repeat(64), invoker = 'c'.repeat(64), bot = 'd'.repeat(64), invocation = 'e'.repeat(64);
  it('sends a native private-reply dismissal and requires confirmation', async()=>{
    const invoke=vi.fn().mockResolvedValue({kind:'accepted',id:invocation});
    TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke}]});
    const service=TestBed.inject(BotCommandsService);
    await service.dismiss(`channel05_${channel}`,`post05_${response}`);
    expect(invoke).toHaveBeenCalledWith('command.request',{kind:'write',operation_id:response,channel_id:channel,action:{kind:'dismiss_reply',response_id:response}});
    invoke.mockResolvedValue({error:'denied'});
    await expect(service.dismiss(channel,response)).rejects.toThrow();
  });
  it('stops catalog history reads once a visible command has been selected', async () => {
    const controller = new AbortController();
    const invoke = vi.fn(async () => ({kind:'page',can_use:true,next:'100',rows:[{actor:bot,id:response,
      action:{kind:'register',commands:[{name:'music join',description:'Join',options:[]}]}}]}));
    TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke}]});
    const service = TestBed.inject(BotCommandsService);
    await expect(service.catalog(channel, commands => {
      expect(commands[0].name).toBe('music join');
      controller.abort();
    }, false, controller.signal)).rejects.toMatchObject({name:'AbortError'});
    expect(invoke).toHaveBeenCalledTimes(1);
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
  it.each(['dismissed', 'failed'])('accepts terminal %s without exposing private content or fetching attribution', async state => {
    let value: Record<string, unknown> = {kind: 'status', state, response_id: response, ephemeral_reply: null, response_embed: null};
    const invoke = vi.fn(async () => (value));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    const service = TestBed.inject(BotCommandsService);
    expect(await service.status(invocation)).toEqual({state, responseID: `post05_${response}`, reply: null});
    expect(invoke).toHaveBeenCalledTimes(1);
    value = {...value, response_embed: {}};
    await expect(service.status(invocation)).rejects.toThrow('Invalid terminal reply');
  });
  it('joins personal usage to permitted catalog entries across empty history pages and separate bot identities', async () => {
    const otherBot = 'f'.repeat(64);
    const invoke = vi.fn(async (_command: string, bytes: {kind: string; channel_id: string; after: string; post_ids: string[]; response_ids: string[]}) => {
      const request = (bytes);
      expect(request.channel_id).toBe(channel);
      const value = request.kind === 'catalog'
        ? {kind: 'page', can_use: true, next: '0', rows: [bot, otherBot].map(actor => ({actor, id: response,
          action: {kind: 'register', commands: [{name: 'ping', description: 'Ping', options: []}]}}))}
        : request.after === '0' ? {kind: 'usage', next: '100', rows: []}
        : request.after === '100' ? {kind: 'usage', next: '200', rows: [
          {bot, name: 'ping', last_used: '101'}, {bot, name: 'ping', last_used: '103'},
          {bot: otherBot, name: 'ping', last_used: '104'}, {bot, name: 'no_longer_allowed', last_used: '105'}]}
        : {kind: 'usage', next: '200', rows: []};
      return (value);
    });
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    const result = await TestBed.inject(BotCommandsService).catalog(`channel05_${channel}`);
    expect(result.commands).toHaveLength(2);
    expect(result.commands[0]).toMatchObject({bot, name: 'ping', uses: 2n, lastUsed: 103n});
    expect(result.commands[1]).toMatchObject({bot: otherBot, uses: 1n, lastUsed: 104n});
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

  it.each([false, true])('attaches authenticated attribution and a checked private response embed (embed=%s)', async withEmbed => {
    const embed = {tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: []};
    const invoke = vi.fn(async (_command: string, bytes: {kind: string; channel_id: string; after: string; post_ids: string[]; response_ids: string[]}) => {
      const request = (bytes);
      const value = request.kind === 'status'
        ? {kind: 'status', state: 'completed', response_id: response, response_embed: withEmbed ? embed : null, ephemeral_reply: {id: response, actor: bot, channel,
          action: {kind: 'respond', invocation, body: 'Private reply', ephemeral: true}}}
        : {kind: 'attributions', rows: [{response_id: response, invoker, name: 'tag'}]};
      return (value);
    });
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    expect((await TestBed.inject(BotCommandsService).status(invocation)).reply).toEqual({id: response, bot, body: 'Private reply',
      ...(withEmbed ? {embed} : {}), commandInvocation: {userID: `profile05_${invoker}`, name: 'tag'}});
  });

  it('decodes an interaction embed without fabricating slash-command attribution', async () => {
    const embed = {tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: [
      {tag: 'text', text: 'Private result', styles: {}, command: null, arguments: {}, children: []}]};
    const invoke = vi.fn(async () => ({kind: 'status', state: 'completed',
      response_id: response, response_embed: embed, ephemeral_reply: {id: response, actor: bot, channel,
        action: {kind: 'respond', invocation, body: '', ephemeral: true}}}));
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: invoke}]});
    expect((await TestBed.inject(BotCommandsService).status(invocation, true)).reply).toEqual({id: response, bot, body: '', embed});
    expect(invoke).toHaveBeenCalledTimes(1);
  });

  it('uses submitted attribution without an extra read while checking the native reply binding', async () => {
    const reply = {id:response,actor:bot,channel,action:{kind:'respond',invocation,body:'Joined',ephemeral:true}};
    const invoke = vi.fn(async () => ({kind:'status',state:'completed',response_id:response,ephemeral_reply:reply}));
    TestBed.configureTestingModule({providers:[{provide:SDK_REQUEST,useValue:invoke}]});
    const service = TestBed.inject(BotCommandsService);
    const submitted = {bot,attribution:{userID:`profile05_${invoker}`,name:'music join'}};
    expect((await service.status(invocation,false,submitted)).reply?.commandInvocation).toEqual(submitted.attribution);
    expect(invoke).toHaveBeenCalledTimes(1);
    reply.actor = invoker;
    await expect(service.status(invocation,false,submitted)).rejects.toThrow('Invalid private reply author');
    reply.actor = bot; reply.action.invocation = response;
    await expect(service.status(invocation,false,submitted)).rejects.toThrow('Invalid private reply');
  });

  it('rejects attribution for a response that was not requested', async () => {
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: async () => ({kind: 'attributions', rows: [{response_id: invocation, invoker, name: 'tag'}]})}]});
    await expect(TestBed.inject(BotCommandsService).attributions(channel, [response])).rejects.toThrow('Invalid command attribution');
  });

  it('returns the exact public response ID and rejects malformed status correlation', async () => {
    let value: Record<string, unknown> = {kind: 'status', state: 'completed', response_id: response, ephemeral_reply: null};
    TestBed.configureTestingModule({providers: [{provide: SDK_REQUEST, useValue: async () => (value)}]});
    const service = TestBed.inject(BotCommandsService);
    expect(await service.status(invocation)).toEqual({state: 'completed', responseID: `post05_${response}`, reply: null});
    value = {...value, response_id: null};
    await expect(service.status(invocation)).rejects.toThrow('Invalid command completion');
    value = {...value, state: 'pending', response_id: 'invalid'};
    await expect(service.status(invocation)).rejects.toThrow('Invalid command response ID');
  });
});
