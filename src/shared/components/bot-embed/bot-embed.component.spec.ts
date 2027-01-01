import {TestBed} from '@angular/core/testing';
import axe from 'axe-core';
import {BotEmbed} from './bot-embed.component';
import {BotCommandTimelineService} from '@core/services/bot-command-timeline.service';
import {BotCommandsService} from '@core/services/bot-commands.service';
import {BOT_EMBED_POLICY, validateBotEmbed, type BotEmbedNode} from '@core/interfaces/bot-embed';
import type {BoardMessage} from '@core/interfaces/message-board';
import flexibilityTree from '../../../../contracts/bot-embeds/flexibility.tree.json';
import type {createEmbedScriptController} from '@core/interfaces/bot-embed-script-controller';

const node = (tag: string, children: BotEmbedNode[] = [], extra: Partial<BotEmbedNode> = {}): BotEmbedNode =>
  ({tag, text: '', styles: {}, command: null, arguments: {}, children, ...extra});
const text = (value: string) => node('text', [], {text: value});
const bot = 'ab'.repeat(32);
const tree = () => node('div', [node('h2', [text('Custom embed')]),
  node('details', [node('summary', [text('More')]), node('p', [text('Local details')])]),
  node('button', [text('Ping')], {command: 'ping'})], {styles: {'display': 'grid', 'gap': '8px'}});
const message = (embed = tree()): BoardMessage => ({messageID: `post05_${'12'.repeat(32)}`, channelID: `channel05_${'34'.repeat(32)}`,
  userID: `profile05_${bot}`, message: 'Fallback', state: 'ready', validationState: 'committed', embed});

describe('Bot embed security boundary', () => {
  it('accepts every hex format outside the old palette and rejects malformed whole values', () => {
    for (const property of ['color', 'background-color', 'border-color']) {
      for (const value of ['#abc', '#AbC8', '#123456', '#12abEF80']) {
        expect(() => validateBotEmbed(node('div', [], {styles: {[property]: value}}))).not.toThrow();
      }
      for (const value of ['#ab', '#abcd1', '#1234567', '#123456789', '#ggg', '#abc;color:#fff', 'url(x)', 'expression(x)', '#fff\n', '#fff\r', '#fff\u2028', '#fff\u2029']) {
        expect(() => validateBotEmbed(node('div', [], {styles: {[property]: value}}))).toThrow();
      }
    }
  });
  const command = {bot, revision: 'cd'.repeat(32), name: 'ping', description: 'Ping', options: []};
  let commands: {watch: ReturnType<typeof vi.fn>; embeds: ReturnType<typeof vi.fn>; prepareInteraction: ReturnType<typeof vi.fn>; status: ReturnType<typeof vi.fn<(...args: unknown[]) => Promise<unknown>>>; catalog: ReturnType<typeof vi.fn>; prepare: ReturnType<typeof vi.fn>; submit: ReturnType<typeof vi.fn>; embedChannels: ReturnType<typeof vi.fn>};
  beforeEach(() => {
    commands = {watch: vi.fn(async function*(invocation: string, interaction: boolean, _submitted: unknown, signal: AbortSignal) {
      yield await commands.status(invocation, interaction);
      await new Promise<void>(resolve => {
        if (signal.aborted) resolve();
        else signal.addEventListener('abort', () => resolve(), {once: true});
      });
    }), embeds: vi.fn().mockResolvedValue(new Map()), prepareInteraction: vi.fn().mockImplementation((_channel, bot, source, action_id, arguments_) =>
      ({kind: 'write', operation_id: 'interaction', action: {kind: 'interact', bot, source, action_id, arguments: arguments_, expires_at_ms: Date.now() + 60_000}})),
      status: vi.fn().mockResolvedValue({state: 'completed', responseID: 'updated', reply: null}), catalog: vi.fn().mockResolvedValue({canUse: true, commands: [command]}),
      prepare: vi.fn().mockImplementation((_channel, _command, values) => ({operation_id: 'stable-attempt', action: {kind: 'invoke', arguments: values, expires_at_ms: Date.now() + 60_000}})),
      submit: vi.fn().mockResolvedValue('accepted'), embedChannels: vi.fn().mockResolvedValue({rows: [{id: '34'.repeat(32), name: 'General'}], next: null})};
    TestBed.configureTestingModule({providers: [{provide: BotCommandsService, useValue: commands}, {provide: BotCommandTimelineService, useValue: {track: vi.fn(), trackInteraction: vi.fn(), refreshCard: vi.fn().mockResolvedValue(undefined)}}]});
  });
  const mount = async (value = message()) => {
    const fixture = TestBed.createComponent(BotEmbed);
    fixture.componentRef.setInput('message', value);
    await fixture.whenStable();
    return {fixture, root: (fixture.nativeElement as HTMLElement).shadowRoot!};
  };
  it.each(['frame','binding','revocation'])('revalidates a queued stroke end after a %s update',async change=>{
    vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);
    vi.stubGlobal('IntersectionObserver',class {observe() {} disconnect() {}});
    const pending:((value:{state:string})=>void)[]=[];
    commands.status.mockImplementation(()=>new Promise(resolve=>pending.push(resolve)));
    const canvas=node('canvas',[],{id:'board',attributes:{'aria-label':'Drawing'},canvas:{width:320,height:180,commands:[]},
      events:{pointermove:{id:'save',required_permissions:'0'},pointerup:{id:'save',required_permissions:'0'}}});
    const card=node('div',[canvas],{revision:'ab'.repeat(32),script_authorized:true,
      script:{version:1,source:'e=>({patches:[]})',events:{board:['pointermove','pointerup']}}});
    const {fixture}=await mount(message(card));
    try {
      const rendered=fixture.componentInstance['checked']!.children[0];
      fixture.componentInstance['enqueue'](rendered,'pointermove');await fixture.whenStable();
      expect(commands.prepareInteraction).toHaveBeenCalledOnce();
      fixture.componentInstance['enqueue'](rendered,'pointerup');
      const next={...card,revision:'cd'.repeat(32),script_authorized:change!=='revocation',
        children:change==='binding'?[{...canvas,events:{...canvas.events,pointerup:{id:'different',required_permissions:'0'}}}]:[canvas]};
      fixture.componentRef.setInput('message',message(next));await fixture.whenStable();
      expect(commands.prepareInteraction).toHaveBeenCalledTimes(change==='frame'?2:1);
      if(change==='frame') expect(commands.prepareInteraction.mock.calls[1][2]).toMatchObject({event:'pointerup',revision:'cd'.repeat(32)});
    } finally {fixture.destroy();for(const resolve of pending)resolve({state:'completed'});vi.unstubAllGlobals();}
  });
  it('keeps a pending callback busy through unchanged private-card refreshes until the reset preview arrives', async () => {
    let receiptEvent!: () => void;
    commands.watch.mockImplementation(async function*() {
      yield await commands.status();
      await new Promise<void>(resolve => {receiptEvent = resolve;});
      yield {state: 'completed'};
    });
    let pending!: (value: {state: string}) => void;
    commands.status.mockReturnValueOnce(new Promise(resolve => {pending = resolve;}));
    const card = node('div', [node('button', [text('Reset community')], {id: 'reset', action: {id: 'reset', required_permissions: '0'}})],
      {revision: 'ab'.repeat(32)});
    const preview = node('div', [node('h2', [text('Review reset')])], {revision: 'cd'.repeat(32)});
    vi.mocked(TestBed.inject(BotCommandTimelineService).refreshCard).mockResolvedValue(preview);
    const {fixture, root} = await mount({...message(card), ephemeral: true});
    try {
      root.querySelector<HTMLButtonElement>('button')!.click(); await fixture.whenStable();
      expect(fixture.componentInstance.busy()).toBe(true);
      fixture.componentRef.setInput('message', {...message(structuredClone(card)), ephemeral: true});
      await fixture.whenStable();
      pending({state: 'pending'});
      for (let i = 0; i < 12; i++) await Promise.resolve();
      await fixture.whenStable();
      expect(fixture.componentInstance.busy()).toBe(true);
      expect(root.querySelector<HTMLButtonElement>('button')!.disabled).toBe(true);
      receiptEvent();
      await vi.waitFor(() => expect(root.textContent).toContain('Review reset'));
      expect(fixture.componentInstance.busy()).toBe(false);
    } finally {fixture.destroy();}
  });
  it('resets the category sync button when the completed private card arrives before its receipt', async () => {
    const receipts: ((value: {state: string}) => void)[] = [];
    commands.status.mockImplementation(() => new Promise(resolve => receipts.push(resolve)));
    const card = node('div', [node('p', [text('Categories: 0% synced')]),
      node('button', [text('Sync')], {id: 'sync-categories', attributes: {'data-loading': 'true'},
        action: {id: 'community.sync', required_permissions: '0'}, arguments: {section: 'categories'}}),
      node('button', [text('Unavailable')], {id: 'unavailable', attributes: {disabled: 'disabled'},
        action: {id: 'community.sync', required_permissions: '0'}, arguments: {section: 'channels'}})],
      {revision: 'ab'.repeat(32)});
    const {fixture, root} = await mount({...message(card), ephemeral: true});
    try {
      const button = root.querySelector<HTMLButtonElement>('#embed-sync-categories')!;
      button.click(); await fixture.whenStable();
      expect(button.disabled).toBe(true);
      fixture.componentRef.setInput('message', {...message(structuredClone(card)), ephemeral: true});
      await fixture.whenStable();
      expect(button.disabled).toBe(true); // An unchanged poll is not completion.
      const completed = structuredClone(card);
      completed.revision = 'cd'.repeat(32);
      completed.children[0].children = [text('Categories: 100% synced')];
      fixture.componentRef.setInput('message', {...message(completed), ephemeral: true});
      await fixture.whenStable();
      expect(root.textContent).toContain('Categories: 100% synced');
      expect(root.querySelector('#embed-sync-categories')).toBe(button);
      expect(fixture.componentInstance.busy()).toBe(false);
      expect(button.disabled).toBe(false);
      expect(root.querySelector<HTMLButtonElement>('#embed-unavailable')!.disabled).toBe(true);
      button.click(); await fixture.whenStable();
      expect(commands.prepareInteraction).toHaveBeenCalledTimes(2);
      expect(button.disabled).toBe(true);
      receipts[0]({state: 'completed'}); await fixture.whenStable();
      expect(button.disabled).toBe(true); // A late receipt must not clear the new attempt.
    } finally {fixture.destroy(); receipts.forEach(resolve => resolve({state: 'completed'}));}
  });
  it.each([false, true])('reconciles optimistic interaction outcomes and ignores stale replies (private=%s)', async ephemeral => {
    vi.stubGlobal('location', {href: 'pulchra-ui://app/'});
    vi.stubGlobal('pulchraDesktop', {sandboxOrigin: 'pulchra-ui://app'});
    vi.spyOn(document, 'hasFocus').mockReturnValue(true); vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let visible!: (entries: {isIntersecting: boolean}[]) => void;
    vi.stubGlobal('IntersectionObserver', class {constructor(cb: typeof visible) {visible = cb;} observe() {} disconnect() {}});
    vi.stubGlobal('Worker', class {
      onmessage?: (event: {data: unknown}) => void;
      constructor() {queueMicrotask(() => this.onmessage?.({data: {sequence: 0, loaded: true}}));}
      postMessage(request: {sequence: number; source?: string; event?: string}) {
        const result = request.event && JSON.parse(request.event).type === 'click'
          ? {patches: [], submit: true, optimistic: [{id: 'out', text: 'Saving'}]} : {patches: []};
        queueMicrotask(() => this.onmessage?.({data: {sequence: request.sequence, ...(request.source ? {ready: true} : {result: JSON.stringify(result)})}}));
      }
      terminate() {}
    });
    try {
      for (const outcome of ['completed', 'failed', 'unconfirmed', 'replacement']) {
        let resolve!: (value: unknown) => void, reject!: () => void;
        commands.status.mockImplementation(() => new Promise((yes, no) => {resolve = yes; reject = () => no(new Error('Disconnected'));}));
        const embed = node('div', [node('p', [text('Before')], {id: 'out'}), node('button', [text('Save')], {id: 'save', action: {id: 'save', required_permissions: '0'}})],
          {revision: 'ab'.repeat(32), script_authorized: true, script: {version: 1, source: 'e=>({patches:[]})', events: {save: ['click']}}});
        const {fixture, root} = await mount({...message(embed), ephemeral});
        // Unit-test the trusted-event boundary; the production harness supplies real clicks.
        const controller = (fixture.componentInstance as unknown as {scripts: ReturnType<typeof createEmbedScriptController>}).scripts;
        const dispatch = controller.dispatch;
        controller.dispatch = (node, event, _trusted, submit) => dispatch(node, event, true, submit);
        visible([{isIntersecting: true}]); for (let i = 0; i < 24; i++) await Promise.resolve();
        root.querySelector<HTMLButtonElement>('#embed-save')!.click();
        for (let i = 0; i < 24; i++) await Promise.resolve();
        expect(root.querySelector('#embed-out')?.textContent).toBe('Saving');
        const confirmed = {...embed, revision: 'cd'.repeat(32), children: [node('p', [text('Confirmed')], {id: 'out'}), embed.children[1]]};
        commands.embeds.mockResolvedValue(new Map([[message().messageID, confirmed]]));
        vi.mocked(TestBed.inject(BotCommandTimelineService).refreshCard).mockResolvedValue(confirmed);
        if (outcome === 'replacement') {fixture.componentRef.setInput('message', {...message(confirmed), ephemeral}); await fixture.whenStable();}
        if (outcome === 'unconfirmed') reject(); else resolve({state: outcome === 'replacement' ? 'failed' : outcome});
        for (let i = 0; i < 32; i++) await Promise.resolve(); await fixture.whenStable();
        expect(root.querySelector('#embed-out')?.textContent).toBe(outcome === 'failed' ? 'Before' : outcome === 'unconfirmed' ? 'Saving' : 'Confirmed');
        if (outcome === 'unconfirmed') expect(root.querySelector('section + [role=status]')?.textContent).toContain('not confirmed');
        fixture.destroy();
      }
    } finally {vi.restoreAllMocks(); vi.unstubAllGlobals();}
  });
  it('starts only natively authorized scripts and stops on lock and revocation without attached controls', async () => {
    vi.stubGlobal('location', {href: 'pulchra-ui://app/'});
    vi.stubGlobal('pulchraDesktop', {sandboxOrigin: 'pulchra-ui://app'});
    let visible!: (entries: {isIntersecting: boolean}[]) => void;
    const terminate = vi.fn();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.stubGlobal('IntersectionObserver', class {constructor(cb: typeof visible) {visible = cb;} observe() {} disconnect() {}});
    const worker = vi.fn();
    vi.stubGlobal('Worker', class {
      constructor() {worker(); queueMicrotask(() => this.onmessage?.({data: {sequence: 0, loaded: true}}));}
      onmessage?: (event: {data: unknown}) => void;
      postMessage(request: {sequence: number; source?: string}) {
        queueMicrotask(() => this.onmessage?.({data: {sequence: request.sequence, ...(request.source
          ? {ready: true} : {result: '{"patches":[{"id":"out","text":"Calculated"}]}'})}}));
      }
      terminate() {terminate();}
    });
    const value = message(node('div', [node('p', [text('Waiting')], {id: 'out'})], {
      revision: 'ab'.repeat(32), script: {version: 1, source: 'e=>({patches:[]})', events: {}}, script_authorized: true}));
    try {
      const {fixture, root} = await mount({...value, embed: {...value.embed!, script_authorized: false}});
      expect(worker).not.toHaveBeenCalled();
      fixture.componentRef.setInput('message', value); await fixture.whenStable(); visible([{isIntersecting: true}]);
      for (let i = 0; i < 24; i++) await Promise.resolve(); await fixture.whenStable();
      expect(root.querySelector('#embed-out')?.textContent, JSON.stringify({status:root.querySelector('[role=status]')?.textContent,workers:worker.mock.calls.length,terminated:terminate.mock.calls.length})).toBe('Calculated');
      expect(commands.submit).not.toHaveBeenCalled();
      expect((await axe.run(fixture.nativeElement, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
      fixture.componentRef.setInput('message', {...value, state: 'pending'}); await fixture.whenStable();
      expect(terminate).toHaveBeenCalledOnce(); expect(root.querySelector('#embed-out')).toBeNull();
      fixture.componentRef.setInput('message', value); await fixture.whenStable(); visible([{isIntersecting: true}]);
      for (let i = 0; i < 24; i++) await Promise.resolve(); await fixture.whenStable();
      expect([...root.querySelectorAll('button')].some(b => b.textContent === 'Stop script')).toBe(false);
      fixture.componentRef.setInput('message', {...value, embed: {...value.embed!, script_authorized: false}}); await fixture.whenStable();
      expect(terminate).toHaveBeenCalledTimes(2); expect(root.querySelector('#embed-out')?.textContent).toBe('Waiting');
      fixture.destroy();
    } finally {vi.restoreAllMocks(); vi.unstubAllGlobals();}
  });
  it.each(['action', 'command'])('keeps a native %s receipt current when a local script patch arrives', async kind => {
    vi.stubGlobal('location', {href: 'pulchra-ui://app/'});
    vi.stubGlobal('pulchraDesktop', {sandboxOrigin: 'pulchra-ui://app'});
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    let visible!: (entries: {isIntersecting: boolean}[]) => void;
    let patch!: () => void, complete!: (result: unknown) => void;
    vi.stubGlobal('IntersectionObserver', class {constructor(cb: typeof visible) {visible = cb;} observe() {} disconnect() {}});
    vi.stubGlobal('Worker', class {
      onmessage?: (event: {data: unknown}) => void;
      constructor() {queueMicrotask(() => this.onmessage?.({data: {sequence: 0, loaded: true}}));}
      postMessage(request: {sequence: number; source?: string}) {
        if (request.source) queueMicrotask(() => this.onmessage?.({data: {sequence: request.sequence, ready: true}}));
        else patch = () => this.onmessage?.({data: {sequence: request.sequence, result: '{"patches":[{"id":"out","text":"Calculated"}]}'}});
      }
      terminate() {}
    });
    (kind === 'action' ? commands.status : commands.catalog).mockImplementation(() => new Promise(resolve => {complete = resolve;}));
    try {
      const value = message(node('div', [node('p', [text('Waiting')], {id: 'out'}),
        node('button', [text('Save')], kind === 'action' ? {action: {id: 'save', required_permissions: '0'}} : {command: 'ping'})], {
        revision: 'ab'.repeat(32), script: {version: 1, source: 'e=>({patches:[]})', events: {}}, script_authorized: true}));
      const {fixture, root} = await mount(value);
      visible([{isIntersecting: true}]);
      for (let i = 0; i < 24; i++) await Promise.resolve();
      root.querySelector<HTMLButtonElement>('button')!.click();
      await fixture.whenStable(); expect(kind === 'action' ? commands.status : commands.catalog).toHaveBeenCalledOnce();
      patch(); for (let i = 0; i < 24; i++) await Promise.resolve();
      expect(root.querySelector('#embed-out')?.textContent).toBe('Calculated');
      complete(kind === 'action' ? {state: 'completed'} : {canUse: true, commands: [command]}); await fixture.whenStable();
      expect(commands.submit).toHaveBeenCalledOnce();
      if (kind === 'action') await vi.waitFor(() => expect(TestBed.inject(BotCommandTimelineService).refreshCard).toHaveBeenCalledOnce());
      fixture.destroy();
    } finally {vi.restoreAllMocks(); vi.unstubAllGlobals();}
  });
  it('renders in a bounded shadow root, expands locally and passes accessibility checks', async () => {
    const {fixture, root} = await mount();
    expect(fixture.nativeElement.style.maxHeight).toBe('480px');
    expect(root.querySelector('h2')?.textContent).toBe('Custom embed');
    expect(root.textContent).not.toContain('Command recipient:');
    expect(root.textContent).not.toContain(bot);
    root.querySelector('summary')!.click();
    expect(root.querySelector('details')!.open).toBe(true);
    expect(commands.catalog).not.toHaveBeenCalled();
    expect((await axe.run(fixture.nativeElement, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
  });
  it('treats markup-looking text as text without creating active elements or links', async () => {
    const literal = '<img src="https://attacker.invalid" onerror="window.pwned=1"><script>attack()</script>';
    const {root} = await mount(message(node('div', [text(literal)])));
    expect(root.textContent).toContain(literal);
    expect(root.querySelector('img,script,iframe,a,object')).toBeNull();
  });
  it('requires an app-owned reveal for warnings and spoilers and resets it when locked', async () => {
    const value = {...message(), contentWarning: 'Sensitive content', spoilerAttachmentIDs: ['attachment05_' + '12'.repeat(32)]};
    const {fixture, root} = await mount(value);
    expect(root.querySelector('h2')).toBeNull();
    expect(root.textContent).toContain('Sensitive content');
    root.querySelector('button')!.click(); await fixture.whenStable();
    expect(root.querySelector('h2')?.textContent).toBe('Custom embed');
    fixture.componentRef.setInput('message', {...value,state:'pending'}); await fixture.whenStable();
    fixture.componentRef.setInput('message', value); await fixture.whenStable();
    expect(root.querySelector('h2')).toBeNull();
    expect(root.querySelector('button')?.textContent).toBe('Show card');
  });
  it('counts JSON escaping and tree metadata toward the serialized budget', () => {
    expect(() => validateBotEmbed(node('div', [text('"'.repeat(65525))]))).toThrow();
    expect(validateBotEmbed(node('div', [text('"'.repeat(30000))])).children[0].text.length).toBe(30000);
  });
  it('accepts bounded settings control definitions', () => {
    const value = node('div', [
      {...node('channel-picker'), field: {name: 'channel', label: 'Channel', required: true}},
      {...node('input'), field: {name: 'enabled', label: 'Enabled', kind: 'checkbox', value: true}},
      node('button', [text('Save')], {command: 'settings save'}),
    ]);
    expect(() => validateBotEmbed(value)).not.toThrow();
  });
  const settings = () => node('div', [
    node('channel-picker', [], {field: {name: 'channel', label: 'Channel', required: true}}),
    node('input', [], {field: {name: 'enabled', label: 'Enabled', kind: 'checkbox', value: true}}),
    node('button', [text('Save')], {command: 'ping'}),
  ]);
  const callback = () => node('div', [
    node('input', [], {field: {name: 'enabled', label: 'Enabled', kind: 'checkbox', value: true}}),
    node('button', [text('Save')], {action: {id: 'welcome_leave.save', required_permissions: '0'}}),
  ], {revision: '56'.repeat(32)});
  it('submits the rich desktop form with multiline text, decimals, radio choice and twelve checkboxes', async () => {
    const value = validateBotEmbed(structuredClone(flexibilityTree));
    value.children.splice(-1, 0, ...Array.from({length: 12}, (_, i) => node('input', [], {
      field: {name: `f${i}`, label: `Field ${i}`, kind: 'checkbox', value: false},
    })));
    const {fixture, root} = await mount(message(value));
    root.querySelector('textarea')!.value = 'Desktop draft\nSecond line';
    root.querySelector<HTMLInputElement>('input[type=number]')!.value = '1.25';
    root.querySelector<HTMLInputElement>('input[type=radio][value=b]')!.click();
    root.querySelector<HTMLButtonElement>('button[data-action]')!.click();
    await fixture.whenStable();
    expect(root.querySelector('[role=status]')?.textContent).toBe('');
    expect(commands.submit).toHaveBeenCalledOnce();
    expect(commands.submit.mock.calls[0][0].action.arguments).toEqual({notes: 'Desktop draft\nSecond line',
      amount: 1.25, volume: 25, day: '2026-09-23', mode: 'b',
      ...Object.fromEntries(Array.from({length: 12}, (_, i) => [`f${i}`, false]))});
  });
  const binding = (id: string) => ({id, required_permissions: '0'});
  const eventCard = () => node('div', [
    node('input', [], {id: 'query', events: {input: binding('search'), focus: binding('load'), blur: binding('leave'), change: binding('changed')},
      field: {name: 'query', label: 'Query', kind: 'text', required: true}, styles: {'color': '#AbC8', 'background-color': '#123456', 'border-color': '#12abEF80'}}),
    node('input', [], {id: 'draft', field: {name: 'draft', label: 'Draft', kind: 'text'}}),
    node('p', [text('Waiting')], {id: 'result', events: {click: binding('inspect')}}),
    node('details', [node('summary', [text('More')])], {id: 'more', events: {expand: binding('open'), collapse: binding('close')}}),
  ], {revision: '56'.repeat(32)});
  it('delivers named events with bounded drafts through authenticated interactions', async () => {
    const {fixture, root} = await mount(message(eventCard()));
    const query = root.querySelector<HTMLInputElement>('[data-embed-id=query]')!;
    expect(query.style.color).toBe('rgba(170, 187, 204, 0.533)');
    expect(query.style.backgroundColor).toBe('rgb(18, 52, 86)');
    for (const event of ['focus', 'input', 'change', 'blur']) {
      query.dispatchEvent(new Event(event)); await fixture.whenStable();
      expect(commands.prepareInteraction.mock.lastCall?.[2]).toEqual({post_id: '12'.repeat(32), button: 0, revision: '56'.repeat(32), element: 'query', event});
      expect(commands.prepareInteraction.mock.lastCall?.[4]).toEqual({query: '', draft: ''});
      expect(query.disabled).toBe(false);
    }
    root.querySelector<HTMLElement>('[data-embed-id=result]')!.click(); await fixture.whenStable();
    expect(commands.prepareInteraction.mock.lastCall?.[3]).toBe('inspect');
    const details = root.querySelector('details')!;
    details.open = true; details.dispatchEvent(new Event('toggle')); await fixture.whenStable();
    expect(commands.prepareInteraction.mock.lastCall?.[3]).toBe('open');
    details.open = false; details.dispatchEvent(new Event('toggle')); await fixture.whenStable();
    expect(commands.prepareInteraction.mock.lastCall?.[3]).toBe('close');
    expect(commands.catalog).not.toHaveBeenCalled();
  });
  it.each(['event', 'callback', 'command'])('uses aria-busy without routine text for a pending %s', async kind => {
    let resolve!: () => void;
    commands.submit.mockReturnValueOnce(new Promise<void>(r => {resolve = r;}));
    const {fixture, root} = await mount(message(kind === 'event' ? eventCard() : kind === 'callback' ? callback() : tree()));
    const section = root.querySelector('section')!, status = root.querySelector('[role=status]')!;
    expect(section.getAttribute('aria-busy')).toBe('false');
    if (kind === 'event') root.querySelector('input')!.dispatchEvent(new Event('input'));
    else root.querySelector('button')!.click();
    await fixture.whenStable();
    expect(commands.submit).toHaveBeenCalledOnce();
    expect(section.getAttribute('aria-busy')).toBe('true');
    expect(status.textContent).toBe('');
    resolve();
    await expect.poll(async () => {await fixture.whenStable(); return section.getAttribute('aria-busy');}).toBe('false');
    expect(status.textContent).toBe('');
  });
  it.each(['event', 'callback', 'command'])('shows only errors and clears them on %s retry', async kind => {
    commands.submit.mockRejectedValueOnce(new Error('Lost response'));
    const {fixture, root} = await mount(message(kind === 'event' ? eventCard() : kind === 'callback' ? callback() : tree()));
    const trigger = () => kind === 'event' ? root.querySelector('input')!.dispatchEvent(new Event('input')) : root.querySelector('button')!.click();
    trigger(); await fixture.whenStable();
    expect(root.querySelector('section')!.getAttribute('aria-busy')).toBe('false');
    expect(root.querySelector('[role=status]')!.textContent).toContain('unavailable or not confirmed');
    let resolve!: () => void;
    commands.submit.mockReturnValueOnce(new Promise<void>(r => {resolve = r;}));
    trigger(); await fixture.whenStable();
    expect(root.querySelector('section')!.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('[role=status]')!.textContent).toBe('');
    resolve();
    await expect.poll(async () => {await fixture.whenStable(); return root.querySelector('section')!.getAttribute('aria-busy');}).toBe('false');
    expect(root.querySelector('[role=status]')!.textContent).toBe('');
  });
  it.each(['event', 'callback', 'command'])('keeps the current card busy when an older %s completes', async kind => {
    let resolveOld!: () => void, resolveCurrent!: () => void;
    commands.submit.mockReturnValueOnce(new Promise<void>(r => {resolveOld = r;}))
      .mockReturnValueOnce(new Promise<void>(r => {resolveCurrent = r;}));
    const card = kind === 'event' ? eventCard() : kind === 'callback' ? callback() : tree();
    const {fixture, root} = await mount(message(card));
    const trigger = () => kind === 'event' ? root.querySelector('input')!.dispatchEvent(new Event('input')) : root.querySelector('button')!.click();
    trigger(); await fixture.whenStable();
    expect(root.querySelector('section')!.getAttribute('aria-busy')).toBe('true');
    fixture.componentRef.setInput('message', {...message(card), messageID: `post05_${'78'.repeat(32)}`});
    await fixture.whenStable();
    expect(root.querySelector('section')!.getAttribute('aria-busy')).toBe('false');
    trigger(); await fixture.whenStable();
    expect(commands.submit).toHaveBeenCalledTimes(2);
    resolveOld(); await fixture.whenStable();
    expect(root.querySelector('section')!.getAttribute('aria-busy')).toBe('true');
    resolveCurrent();
    await expect.poll(async () => {await fixture.whenStable(); return root.querySelector('section')!.getAttribute('aria-busy');}).toBe('false');
    expect(root.querySelector('[role=status]')!.textContent).toBe('');
  });
  it('finishes a public acknowledgement without rereading the unchanged card', async () => {
    const messageID='op_'+'a'.repeat(52);
    commands.status.mockResolvedValueOnce({state:'completed',responseID:messageID,reply:null});
    const {fixture,root}=await mount({...message(eventCard()),messageID});
    root.querySelector('input')!.dispatchEvent(new Event('input'));
    await fixture.whenStable();
    expect(TestBed.inject(BotCommandTimelineService).refreshCard).toHaveBeenCalledOnce();
    expect(commands.embeds).not.toHaveBeenCalled();
    expect(root.querySelector('section')!.getAttribute('aria-busy')).toBe('false');
  });
  it('stays busy until the callback response has updated the displayed card', async () => {
    let resolve!: (value: Map<string, BotEmbedNode>) => void;
    commands.embeds.mockReturnValueOnce(new Promise(r => {resolve = r;}));
    const {fixture, root} = await mount(message(eventCard()));
    root.querySelector('input')!.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(commands.embeds).toHaveBeenCalledOnce();
    expect(root.querySelector('section')!.getAttribute('aria-busy')).toBe('true');
    expect(root.querySelector('[role=status]')!.textContent).toBe('');
    const updated = eventCard(); updated.children[2].children = [text('Results loaded')];
    resolve(new Map([[message().messageID, updated]]));
    await expect.poll(async () => {await fixture.whenStable(); return root.querySelector('section')!.getAttribute('aria-busy');}).toBe('false');
    expect(root.querySelector('[data-embed-id=result]')!.textContent).toBe('Results loaded');
    expect(root.querySelector('[role=status]')!.textContent).toBe('');
  });
  it('updates text, attributes and styles while preserving focused controls, selection and unrelated drafts', async () => {
    const card = eventCard(), updated = eventCard();
    updated.revision = '78'.repeat(32);
    updated.children[2].children = [text('Results loaded')];
    updated.children[0].attributes = {title: 'Updated hint'};
    updated.children[0].styles = {color: '#f23'};
    updated.presentation = {rules: [{selector: '#result:hover', styles: {opacity: '0.7'}}], keyframes: {}};
    commands.embeds.mockResolvedValue(new Map([[message().messageID, updated]]));
    const {fixture, root} = await mount(message(card));
    const query = root.querySelector<HTMLInputElement>('[data-embed-id=query]')!, draft = root.querySelector<HTMLInputElement>('[data-embed-id=draft]')!;
    query.value = 'editing'; draft.value = 'Unsubmitted draft'; query.setSelectionRange(2, 5);
    query.focus(); await fixture.whenStable();
    expect(root.querySelector('[data-embed-id=query]')).toBe(query);
    expect(root.activeElement).toBe(query);
    expect([query.value, query.selectionStart, query.selectionEnd]).toEqual(['editing', 2, 5]);
    expect(draft.value).toBe('Unsubmitted draft');
    expect(query.title).toBe('Updated hint');
    expect(query.style.color).toBe('rgb(255, 34, 51)');
    expect(root.querySelector('[data-embed-id=result]')?.textContent).toBe('Results loaded');
    expect([...root.querySelectorAll('style')].some(style => style.textContent?.includes('opacity:0.7'))).toBe(true);
    updated.children[0].value_revision = 'reset';
    fixture.componentRef.setInput('message', message(updated)); await fixture.whenStable();
    expect(query.value).toBe('');
    expect(draft.value).toBe('Unsubmitted draft');
  });
  it('retains select drafts when options change and applies an explicit same-default reset', async () => {
    const card = node('div', [node('select', [], {id: 'choice', field: {name: 'choice', label: 'Choice', value: 'a', options: [{value: 'a', label: 'A'}, {value: 'b', label: 'B'}]}})]);
    const {fixture, root} = await mount(message(card)), select = root.querySelector('select')!;
    select.value = 'b'; select.focus();
    const next = structuredClone(card); next.children[0].field!.options!.push({value: 'c', label: 'C'});
    fixture.componentRef.setInput('message', message(next)); await fixture.whenStable();
    expect(root.querySelector('select')).toBe(select); expect(select.value).toBe('b'); expect(root.activeElement).toBe(select);
    const reset = structuredClone(next); reset.children[0].value_revision = 'reply';
    fixture.componentRef.setInput('message', message(reset)); await fixture.whenStable();
    expect(select.value).toBe('a');
  });
  it('waits for a receipt event without polling a pending interaction', async () => {
    const {fixture, root} = await mount(message(eventCard()));
    let complete!: () => void;
    let watching!: AbortSignal;
    commands.watch.mockImplementation(async function*(_id: string, _interaction: boolean, _submitted: unknown, signal: AbortSignal) {
      watching = signal;
      yield {state: 'pending'};
      await new Promise<void>(resolve => {complete = resolve;});
      yield {state: 'completed', responseID: 'updated', reply: null};
    });
    vi.useFakeTimers();
    try {
      root.querySelector('input')!.dispatchEvent(new Event('input'));
      await vi.advanceTimersByTimeAsync(5_000);
      expect(commands.watch).toHaveBeenCalledTimes(1);
      expect(commands.status).not.toHaveBeenCalled();
      expect(TestBed.inject(BotCommandTimelineService).refreshCard).not.toHaveBeenCalled();
      complete();
      await vi.advanceTimersByTimeAsync(0);
      expect(TestBed.inject(BotCommandTimelineService).refreshCard).toHaveBeenCalledOnce();
      fixture.destroy();
      expect(watching.aborted).toBe(true);
    } finally {fixture.destroy(); vi.useRealTimers();}
  });
  it('rejects an event response from an invalidated instance after its message becomes ready again', async () => {
    let resolve!: (value: unknown) => void;
    commands.status.mockReturnValueOnce(new Promise(r => {resolve = r;}));
    const card = eventCard(), {fixture, root} = await mount(message(card));
    root.querySelector('input')!.dispatchEvent(new Event('input')); await fixture.whenStable();
    fixture.componentRef.setInput('message', {...message(card), state: 'partial'}); await fixture.whenStable();
    expect(root.querySelector('input')).toBeNull();
    fixture.componentRef.setInput('message', message(card)); await fixture.whenStable();
    resolve({state: 'completed', responseID: 'stale', reply: null}); await fixture.whenStable();
    expect(TestBed.inject(BotCommandTimelineService).refreshCard).not.toHaveBeenCalled();
  });
  it('rejects duplicate identities, unsupported events and executable attributes', () => {
    for (const mutate of [(v: BotEmbedNode) => v.children[1].id = 'query',
      (v: BotEmbedNode) => v.children[2].events = {input: binding('bad')},
      (v: BotEmbedNode) => v.children[0].attributes = {onclick: 'attack()'},
      (v: BotEmbedNode) => delete v.children[0].id]) {
      const card = eventCard(); mutate(card); expect(() => validateBotEmbed(card)).toThrow();
    }
  });
  it('keeps rapid input ordered behind the response revision and coalesces consecutive drafts', async () => {
    let resolve!: () => void;
    commands.submit.mockReturnValueOnce(new Promise<void>(r => {resolve = r;}));
    const next = eventCard(); next.revision = '78'.repeat(32);
    commands.embeds.mockResolvedValue(new Map([[message().messageID, next]]));
    const {fixture, root} = await mount(message(eventCard()));
    const query = root.querySelector<HTMLInputElement>('[data-embed-id=query]')!;
    for (const value of ['a', 'ab', 'abc']) {query.value = value; query.dispatchEvent(new Event('input'));}
    expect(commands.submit).toHaveBeenCalledTimes(1);
    expect(query.disabled).toBe(false);
    resolve(); await fixture.whenStable();
    expect(commands.submit).toHaveBeenCalledTimes(2);
    expect(commands.prepareInteraction.mock.lastCall?.[2].revision).toBe('78'.repeat(32));
    expect(commands.prepareInteraction.mock.lastCall?.[4].query).toBe('abc');
  });
  it('drops queued embed actions when their container becomes inert', async () => {
    let resolve!: () => void;
    commands.submit.mockReturnValueOnce(new Promise<void>(r => {resolve = r;}));
    const card = eventCard(), {fixture, root} = await mount(message(card));
    const query = root.querySelector<HTMLInputElement>('[data-embed-id=query]')!;
    query.value = 'first'; query.dispatchEvent(new Event('input'));
    query.value = 'queued'; query.dispatchEvent(new Event('input'));
    expect(commands.submit).toHaveBeenCalledOnce();
    const locked = structuredClone(card); locked.attributes = {inert: 'inert'};
    fixture.componentRef.setInput('message', message(locked)); await fixture.whenStable();
    resolve(); await fixture.whenStable();
    expect(commands.submit).toHaveBeenCalledOnce();
    fixture.destroy();
  });
  it('does not reuse an old callback receipt after a signed scripted-card replacement', async () => {
    let complete!: (result: {state: string}) => void;
    commands.status.mockReturnValueOnce(new Promise(resolve => {complete = resolve;}));
    const card = node('div', [node('button', [text('Save')], {id: 'save', action: {id: 'save', required_permissions: '0'}})],
      {revision: 'ab'.repeat(32), script: {version: 1, source: 'e=>({patches:[]})', events: {}}, script_authorized: false});
    const {fixture, root} = await mount(message(card));
    root.querySelector<HTMLButtonElement>('button')!.click(); await fixture.whenStable();
    const next = {...card, revision: 'cd'.repeat(32)};
    fixture.componentRef.setInput('message', message(next)); await fixture.whenStable();
    complete({state: 'completed'}); await fixture.whenStable();
    root.querySelector<HTMLButtonElement>('button')!.click(); await fixture.whenStable();
    expect(commands.prepareInteraction).toHaveBeenCalledTimes(2);
    expect(commands.prepareInteraction.mock.lastCall?.[2].revision).toBe(next.revision);
    fixture.destroy();
  });
  it('preserves focus through keyed reordering without sending synthetic focus callbacks', async () => {
    const card = eventCard(), {fixture, root} = await mount(message(card));
    const query = root.querySelector<HTMLInputElement>('[data-embed-id=query]')!;
    query.value = 'typing'; query.focus(); await fixture.whenStable(); query.setSelectionRange(1, 3);
    const calls = commands.submit.mock.calls.length, next = structuredClone(card);
    [next.children[0], next.children[1]] = [next.children[1], next.children[0]];
    fixture.componentRef.setInput('message', message(next)); await fixture.whenStable();
    expect(root.activeElement).toBe(query);
    expect([query.selectionStart, query.selectionEnd]).toEqual([1, 3]);
    expect(commands.submit).toHaveBeenCalledTimes(calls);
  });
  it('retains an unrelated form draft by field name when a response inserts preceding content', async () => {
    const card = node('div', [node('input', [], {field: {name: 'draft', label: 'Draft', kind: 'text'}})]);
    const {fixture, root} = await mount(message(card)), input = root.querySelector('input')!;
    input.value = 'Keep editing'; input.focus(); input.setSelectionRange(2, 4);
    const next = structuredClone(card); next.children.unshift(node('p', [text('New content')]));
    fixture.componentRef.setInput('message', message(next)); await fixture.whenStable();
    expect(root.querySelector('input')).toBe(input); expect(root.activeElement).toBe(input);
    expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(['Keep editing', 2, 4]);
  });
  it('applies disabled and open response attributes without generating callbacks', async () => {
    const card = eventCard(), {fixture, root} = await mount(message(card));
    const next = structuredClone(card); next.children[0].attributes = {disabled: 'disabled'};
    next.children[3].attributes = {open: 'open'}; next.children[3].value_revision = 'opened';
    fixture.componentRef.setInput('message', message(next)); await fixture.whenStable();
    root.querySelector('details')!.dispatchEvent(new Event('toggle'));
    root.querySelector('input')!.dispatchEvent(new Event('input')); await fixture.whenStable();
    expect(root.querySelector('input')!.disabled).toBe(true);
    expect(root.querySelector('details')!.open).toBe(true);
    expect(commands.submit).not.toHaveBeenCalled();
  });
  it('submits a source-bound callback without catalog lookup or another timeline message', async () => {
    const {fixture, root} = await mount(message(callback()));
    root.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    expect(commands.submit).not.toHaveBeenCalled();
    root.querySelector<HTMLButtonElement>('button[data-action]')!.click(); await fixture.whenStable();
    expect(commands.catalog).not.toHaveBeenCalled();
    expect(commands.prepare).not.toHaveBeenCalled();
    expect(commands.prepareInteraction).toHaveBeenCalledWith(message().channelID, bot,
      {post_id: '12'.repeat(32), button: 0, revision: '56'.repeat(32)}, 'welcome_leave.save', {enabled: false});
    expect(TestBed.inject(BotCommandTimelineService).track).not.toHaveBeenCalled();
    expect(TestBed.inject(BotCommandTimelineService).refreshCard).toHaveBeenCalledWith(message().messageID, expect.anything(), expect.objectContaining({state: 'completed'}));
    expect(root.querySelector('[role=status]')?.textContent).toBe('');
  });
  it('retries the same callback after an unconfirmed submission', async () => {
    commands.submit.mockRejectedValueOnce(new Error('Lost response'));
    const {fixture, root} = await mount(message(callback()));
    const save = root.querySelector<HTMLButtonElement>('button[data-action]')!;
    save.click(); await fixture.whenStable();
    expect(root.querySelector('input')!.disabled).toBe(true);
    save.click(); await fixture.whenStable();
    expect(commands.prepareInteraction).toHaveBeenCalledTimes(1);
    expect(commands.submit.mock.calls[0][0]).toBe(commands.submit.mock.calls[1][0]);
    expect(root.querySelector('input')!.disabled).toBe(false);
  });
  it('does not refresh protected content after a callback component is destroyed', async () => {
    let resolve!: (value: unknown) => void;
    commands.status.mockReturnValue(new Promise(r => {resolve = r;}));
    const {fixture, root} = await mount(message(callback()));
    root.querySelector<HTMLButtonElement>('button[data-action]')!.click(); await fixture.whenStable();
    fixture.destroy();
    resolve({state: 'completed', responseID: 'updated', reply: null}); await Promise.resolve();
    expect(TestBed.inject(BotCommandTimelineService).refreshCard).not.toHaveBeenCalled();
  });
  it('rejects callbacks with missing versions, executable IDs or mixed command targets', () => {
    for (const mutate of [(v: BotEmbedNode) => delete v.revision,
      (v: BotEmbedNode) => v.children[1].action!.id = 'https://evil.invalid',
      (v: BotEmbedNode) => v.children[1].command = 'save']) {
      const value = callback(); mutate(value); expect(() => validateBotEmbed(value)).toThrow();
    }
  });
  it('keeps settings local, searches permitted channels, and sends typed values only on Save', async () => {
    const {fixture, root} = await mount(message(settings()));
    const query = root.querySelector<HTMLInputElement>('input[type=search]')!;
    query.focus(); await fixture.whenStable();
    expect(commands.embedChannels).toHaveBeenCalledWith(message().channelID, bot, '', null);
    root.querySelector('select')!.value = '34'.repeat(32);
    root.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    expect(commands.submit).not.toHaveBeenCalled();
    expect((await axe.run(fixture.nativeElement, {rules: {'color-contrast': {enabled: false}}})).violations).toEqual([]);
    root.querySelector<HTMLButtonElement>('button[data-command]')!.click(); await fixture.whenStable();
    expect(commands.prepare).toHaveBeenCalledWith(message().channelID, command, {channel: '34'.repeat(32), enabled: false});
    expect(commands.submit.mock.calls[0][0].action.embed).toEqual({post_id: '12'.repeat(32), button: 0});
  });
  it('rejects incomplete or forged field values before calling the command API', async () => {
    const {fixture, root} = await mount(message(settings()));
    root.querySelector<HTMLButtonElement>('button[data-command]')!.click(); await fixture.whenStable();
    expect(commands.catalog).not.toHaveBeenCalled();
    expect(root.querySelector('section + p[role=status]')?.textContent).toContain('Check Channel');
  });
  it('pages channel results without losing the draft selection', async () => {
    commands.embedChannels.mockResolvedValueOnce({rows: [{id: '34'.repeat(32), name: 'General'}], next: '34'.repeat(32)})
      .mockResolvedValueOnce({rows: [{id: '56'.repeat(32), name: 'Other'}], next: null});
    const {fixture, root} = await mount(message(settings()));
    root.querySelector<HTMLInputElement>('input[type=search]')!.focus(); await fixture.whenStable();
    root.querySelector('select')!.value = '34'.repeat(32);
    root.querySelector<HTMLButtonElement>('button:not([data-command])')!.click(); await fixture.whenStable();
    expect(commands.embedChannels).toHaveBeenLastCalledWith(message().channelID, bot, '', '34'.repeat(32));
    expect(root.querySelector('select')!.value).toBe('34'.repeat(32));
    expect(root.querySelector('select')!.options).toHaveLength(3);
    expect(commands.submit).not.toHaveBeenCalled();
  });
  it('preserves the local draft when a routine message refresh returns the same embed', async () => {
    const value = message(settings());
    const {fixture, root} = await mount(value);
    root.querySelector<HTMLInputElement>('input[type=search]')!.focus(); await fixture.whenStable();
    root.querySelector('select')!.value = '34'.repeat(32);
    root.querySelector<HTMLInputElement>('input[type=checkbox]')!.click();
    fixture.componentRef.setInput('message', structuredClone(value)); await fixture.whenStable();
    expect(root.querySelector('select')!.value).toBe('34'.repeat(32));
    expect(root.querySelector<HTMLInputElement>('input[type=checkbox]')!.checked).toBe(false);
  });
  it('freezes an unconfirmed settings draft and retries the exact submission', async () => {
    commands.submit.mockRejectedValueOnce(new Error('Lost response'));
    const {fixture, root} = await mount(message(settings()));
    root.querySelector<HTMLInputElement>('input[type=search]')!.focus(); await fixture.whenStable();
    root.querySelector('select')!.value = '34'.repeat(32);
    const save = root.querySelector<HTMLButtonElement>('button[data-command]')!;
    save.click(); await fixture.whenStable();
    expect(root.querySelector('select')!.disabled).toBe(true);
    save.click(); await fixture.whenStable();
    expect(commands.prepare).toHaveBeenCalledTimes(1);
    expect(commands.submit.mock.calls[0][0]).toBe(commands.submit.mock.calls[1][0]);
    expect(root.querySelector('select')!.disabled).toBe(false);
  });
  it('supports text, bounded integers and allowlisted selects', async () => {
    const embed = node('div', [
      node('input', [], {field: {name: 'title', label: 'Title', kind: 'text', max_length: 4, required: true}}),
      node('input', [], {field: {name: 'count', label: 'Count', kind: 'number', min: 1, max: 5}}),
      node('select', [], {field: {name: 'mode', label: 'Mode', options: [{value: 'daily', label: 'Daily'}]}}),
      node('button', [text('Save')], {command: 'ping'}),
    ]);
    const {fixture, root} = await mount(message(embed));
    root.querySelector<HTMLInputElement>('input[type=text]')!.value = 'Test';
    root.querySelector<HTMLInputElement>('input[type=number]')!.value = '6';
    root.querySelector('select')!.value = 'daily';
    root.querySelector<HTMLButtonElement>('button[data-command]')!.click(); await fixture.whenStable();
    expect(commands.submit).not.toHaveBeenCalled();
    root.querySelector<HTMLInputElement>('input[type=number]')!.value = '5';
    root.querySelector<HTMLButtonElement>('button[data-command]')!.click(); await fixture.whenStable();
    expect(commands.prepare).toHaveBeenCalledWith(message().channelID, command, {title: 'Test', count: 5, mode: 'daily'});
  });
  it.each(['script', 'iframe', 'img', 'svg', 'math', 'a', 'object', 'style', 'form', 'input', 'link', 'meta'])('refuses a forged %s node before inserting it', async tag => {
    const {root} = await mount(message(node('div', [node(tag)])));
    expect(root.querySelector('[role=status]')?.textContent).toContain('could not be displayed');
    expect(root.querySelector('section')!.children[0].childNodes).toHaveLength(0);
  });
  it.each([
    {'background-image': 'url(https://attacker.invalid)'}, {'background-color': 'u\\72l(https://attacker.invalid)'},
    {'position': 'fixed'}, {'width': '641px'}, {'height': '481px'}, {'padding': '999999999999999999px'},
    {'color': 'expression(alert(1))'}, {'display': 'block!important'}, {'--x': 'url(x)'}, {'animation': 'spin 1ms infinite'},
  ] as Record<string, string>[])('rejects malicious CSS %j', styles => expect(() => validateBotEmbed(node('div', [], {styles}))).toThrow());
  it('rejects excessive depth, serialized content and unexpected attributes', () => {
    let deep = node('div');
    for (let i = 0; i < 16; i++) deep = node('div', [deep]);
    for (const value of [deep, node('div', Array.from({length: 1000}, () => node('br'))), node('div', [text('💥'.repeat(16385))]),
      {...tree(), onclick: 'attack()'}, node('div', [], {styles: JSON.parse('{"__proto__":"evil"}')})]) {
      expect(() => validateBotEmbed(value)).toThrow();
    }
  });
  it('pins command targets to the signed message author and blocks duplicate clicks while pending', async () => {
    const {fixture, root} = await mount();
    const button = root.querySelector('button')!;
    button.click(); button.click();
    await fixture.whenStable();
    expect(commands.catalog).toHaveBeenCalledWith(message().channelID);
    expect(commands.prepare).toHaveBeenCalledWith(message().channelID, command, {});
    expect(commands.submit).toHaveBeenCalledTimes(1);
    expect(root.querySelector('[role=status]')?.textContent).toBe('');
  });
  it('invokes the complete nested path with its typed arguments', async () => {
    const nested = {...command, name: 'level manage users reset'};
    commands.catalog.mockResolvedValue({canUse: true, commands: [nested]});
    const {fixture, root} = await mount(message(node('div', [node('button', [text('Reset')],
      {command: nested.name, arguments: {user: 'sample_user'}})])));
    root.querySelector('button')!.click();
    await fixture.whenStable();
    expect(commands.prepare).toHaveBeenCalledWith(message().channelID, nested, {user: 'sample_user'});
    expect(commands.submit).toHaveBeenCalledTimes(1);
  });
  it.each([false, 'wrong-bot'])('does not invoke commands without permission or for another bot (%s)', async mode => {
    commands.catalog.mockResolvedValue({canUse: mode !== false, commands: [{...command, bot: mode === 'wrong-bot' ? 'ef'.repeat(32) : bot}]});
    const {fixture, root} = await mount();
    root.querySelector('button')!.click(); await fixture.whenStable();
    expect(commands.submit).not.toHaveBeenCalled();
    expect(root.querySelector('[role=status]')?.textContent).toContain('unavailable');
  });
  it('reuses an unconfirmed operation on retry', async () => {
    commands.submit.mockRejectedValueOnce(new Error('Lost response'));
    const {fixture, root} = await mount();
    root.querySelector('button')!.click(); await fixture.whenStable();
    root.querySelector('button')!.click(); await fixture.whenStable();
    expect(commands.prepare).toHaveBeenCalledTimes(1);
    expect(commands.submit.mock.calls[0][0]).toBe(commands.submit.mock.calls[1][0]);
  });
  it('does not submit after the displayed message changes while permissions load', async () => {
    let resolve!: (v: unknown) => void;
    commands.catalog.mockReturnValue(new Promise(r => {resolve = r;}));
    const {fixture, root} = await mount();
    root.querySelector('button')!.click();
    fixture.componentRef.setInput('message', {...message(), messageID: `post05_${'56'.repeat(32)}`});
    await fixture.whenStable();
    resolve({canUse: true, commands: [command]}); await fixture.whenStable();
    expect(commands.submit).not.toHaveBeenCalled();
  });
});
