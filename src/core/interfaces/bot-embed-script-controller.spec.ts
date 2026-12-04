import {createEmbedScriptController} from './bot-embed-script-controller';
import type {BotEmbedNode} from './bot-embed';
const mock = {run: vi.fn(), dispose: vi.fn()};
const flush = async () => {for (let i = 0; i < 16; i++) await Promise.resolve();};

describe('Script interaction authority and lifetime', () => {
  let visible: (entries: {isIntersecting: boolean}[]) => void;
  const node: BotEmbedNode = {tag: 'button', text: '', styles: {}, command: null, arguments: {}, id: 'go',
    action: {id: 'existing', required_permissions: '0'}, children: [{tag: 'text', text: 'Go', styles: {}, command: null, arguments: {}, children: []}]};
  let tree: BotEmbedNode;
  const apply = vi.fn<(tree: BotEmbedNode) => void>(), error = vi.fn<() => void>();
  beforeEach(() => {
    vi.stubGlobal('location', {href: 'pulchra-ui://app/'});
    vi.stubGlobal('pulchraDesktop', {sandboxOrigin:'pulchra-ui://app'});
    mock.run.mockReset().mockResolvedValue('{"patches":[]}'); mock.dispose.mockReset();
    vi.spyOn(document, 'hasFocus').mockReturnValue(true);
    vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
    vi.stubGlobal('Worker', class {
      constructor() {queueMicrotask(() => this.onmessage?.({data: {sequence: 0, loaded: true}}));}
      onmessage?: (event: {data: unknown}) => void;
      postMessage(request: {sequence: number; source?: string; event?: string}) {
        if (request.source) queueMicrotask(() => this.onmessage?.({data: {sequence: request.sequence, ready: true}}));
        else void mock.run(JSON.parse(request.event!)).then((result: string) => this.onmessage?.({data: {sequence: request.sequence, result}}));
      }
      terminate() {mock.dispose();}
    });
    vi.stubGlobal('IntersectionObserver', class {
      constructor(callback: typeof visible) {visible = callback;} observe() {} disconnect() {}
    });
    tree = {tag: 'div', text: '', styles: {}, command: null, arguments: {}, children: [node], revision: 'ab'.repeat(32),
      script_authorized: true, script: {version: 1, source: 'e=>({patches:[]})', events: {go: ['click']}}};
    apply.mockReset(); error.mockReset();
  });
  afterEach(() => {vi.restoreAllMocks(); vi.unstubAllGlobals();});
  const mount = () => createEmbedScriptController(document.createElement('div'), tree,
    {tree: () => tree, values: () => ({}), apply, error});
  it('keeps private viewer state out of sandbox events', async () => {
    tree.viewer_state = {version: 1, values: {private_preference: 'viewer-only'}};
    const c = mount(); visible([{isIntersecting: true}]); await flush();
    expect(mock.run).toHaveBeenCalledWith({type: 'mount', id: null, values: {}});
    expect(JSON.stringify(mock.run.mock.calls)).not.toContain('viewer-only');
    c.dispose();
  });
  it('requires visibility and trusted input, and permits only the supplied callback', async () => {
    const c = mount(), submit = vi.fn(); expect(mock.run).not.toHaveBeenCalled();
    visible([{isIntersecting: true}]); await flush();
    mock.run.mockClear().mockResolvedValue('{"patches":[],"submit":true}');
    c.dispatch(node, 'click', false, submit); await flush(); expect(mock.run).not.toHaveBeenCalled();
    c.dispatch(node, 'click', true, submit); await flush(); expect(submit).toHaveBeenCalledOnce();
    c.dispose();
  });
  it('delivers canvas coordinates but gives capture cancellation no callback authority', async () => {
    tree.script!.events['go']=['pointermove','pointercancel'];
    const canvas:BotEmbedNode={tag:'canvas',id:'go',text:'',styles:{},command:null,arguments:{},children:[],attributes:{'aria-label':'Drawing'},canvas:{width:320,height:180,commands:[]}};
    tree.children=[canvas];
    const c=mount(),submit=vi.fn();visible([{isIntersecting:true}]);await flush();
    const pointer={x:15,y:20,pointerId:1,pointerType:'pen' as const,buttons:1,pressure:0.5};
    c.dispatch(canvas,'pointermove',true,submit,pointer);await flush();
    expect(mock.run).toHaveBeenLastCalledWith({id:'go',type:'pointermove',values:{},pointer});
    mock.run.mockResolvedValue('{"patches":[],"submit":true}');
    c.dispatch(canvas,'pointercancel',false,submit,pointer);await flush();
    expect(submit).not.toHaveBeenCalled();expect(error).toHaveBeenCalledWith('callback');c.dispose();
  });
  it('rejects callback requests at mount and terminates the card', async () => {
    mock.run.mockResolvedValue('{"patches":[],"submit":true,"optimistic":[{"id":"go","styles":{"opacity":"0.5"}}]}');
    const c = mount(); visible([{isIntersecting: true}]); await flush();
    expect(error).toHaveBeenCalledOnce(); expect(mock.dispose).toHaveBeenCalledOnce(); expect(apply).not.toHaveBeenCalled(); c.dispose();
  });
  it('keeps the drawing interpreter but drops old revision output and callback authority',async()=>{
    const canvas:BotEmbedNode={tag:'canvas',id:'board',text:'',styles:{},command:null,arguments:{},children:[],attributes:{'aria-label':'Drawing'},canvas:{width:320,height:180,commands:[]}};
    tree={...tree,children:[canvas],script:{...tree.script!,events:{board:['pointermove']}}};
    const c=mount(),submit=vi.fn();visible([{isIntersecting:true}]);await flush();apply.mockClear();
    let finish!:(value:string)=>void;
    mock.run.mockImplementationOnce(()=>new Promise<string>(resolve=>{finish=resolve;}));
    c.dispatch(canvas,'pointermove',true,submit);await flush();
    tree={...tree,revision:'cd'.repeat(32)};
    finish('{"patches":[],"submit":true}');await flush();
    expect(apply).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();expect(mock.dispose).not.toHaveBeenCalled();
    mock.run.mockResolvedValue('{"patches":[],"submit":true}');
    c.dispatch(canvas,'pointermove',true,submit);await flush();
    expect(apply).toHaveBeenCalledOnce();expect(submit).toHaveBeenCalledOnce();
    tree={...tree,script_authorized:false};apply.mockClear();submit.mockClear();
    c.dispatch(canvas,'pointermove',true,submit);await flush();
    expect(apply).not.toHaveBeenCalled();expect(submit).not.toHaveBeenCalled();c.dispose();
  });
  it('delivers an empty animation settlement without granting submission authority', async () => {
    mock.run.mockImplementation((event: {type: string}) => Promise.resolve(event.type === 'mount'
      ? '{"patches":[],"waitAnimations":[{"id":"go","request":"intro"}]}' : '{"patches":[],"submit":true}'));
    const element = Object.assign(document.createElement('button'), {getAnimations: () => []});
    const c = createEmbedScriptController(document.createElement('div'), tree,
      {tree: () => tree, values: () => ({}), element: () => element, apply, error});
    visible([{isIntersecting: true}]); await flush();
    expect(mock.run.mock.calls[1][0]).toMatchObject({type: 'animationssettled', id: 'go', request: 'intro', animations: []});
    expect(error).toHaveBeenCalledWith('callback'); expect(apply).toHaveBeenCalledOnce(); c.dispose();
  });
  it('drops late results after disposal, revision change and leaving the viewport', async () => {
    for (const stop of ['dispose', 'revision', 'offscreen', 'revocation']) {
      tree = {...tree, revision: 'ab'.repeat(32), script_authorized: true};
      let resolve!: (value: string) => void;
      mock.run.mockImplementation(() => new Promise<string>(done => {resolve = done;}));
      apply.mockClear(); const c = mount(); visible([{isIntersecting: true}]); await flush();
      if (stop === 'dispose') c.dispose();
      if (stop === 'revision') tree = {...tree, revision: 'cd'.repeat(32)};
      if (stop === 'revocation') tree = {...tree, script_authorized: false};
      if (stop === 'offscreen') visible([{isIntersecting: false}]);
      resolve('{"patches":[]}'); await flush(); expect(apply).not.toHaveBeenCalled(); c.dispose();
    }
  });
});
