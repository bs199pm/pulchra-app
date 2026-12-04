import {createEmbedScriptRunner} from './bot-embed-script-runner';
const script = {version: 1 as const, source: 'e=>({patches:[]})', events: {}};
const event = {id: null, type: 'mount', values: {}};

describe('Worker channel fails closed', () => {
  const terminate = vi.fn();
  const sent = vi.fn();
  let mode: 'ok' | 'wrong-sequence' | 'hang' | 'startup-hang' | 'initialization-hang';
  beforeEach(() => {
    mode = 'ok'; terminate.mockReset(); sent.mockReset(); vi.useFakeTimers();
    vi.stubGlobal('location', {href: 'pulchra-ui://app/'});
    vi.stubGlobal('window', {pulchraDesktop:{sandboxOrigin:'pulchra-ui://app'}});
    vi.stubGlobal('fetch', vi.fn());
    vi.stubGlobal('Worker', class {
      constructor() {if (mode !== 'startup-hang') queueMicrotask(() => this.onmessage?.({data: {sequence: 0, loaded: true}}));}
      onmessage?: (event: {data: unknown}) => void;
      postMessage(request: {sequence: number; source?: string}) {
        sent(request);
        if (mode === 'initialization-hang' && request.source) return;
        if (mode === 'startup-hang') return;
        if (!request.source && mode === 'hang') return;
        void Promise.resolve().then(() => this.onmessage?.({data: {
          sequence: request.source || mode === 'ok' ? request.sequence : request.sequence + 1,
          ...(request.source ? {ready: true} : {result: '{"patches":[]}'})}}));
      }
      terminate() {terminate();}
    });
  });
  afterEach(() => {vi.useRealTimers(); vi.unstubAllGlobals();});
  it('rejects development and remote asset origins before starting a worker', async () => {
    vi.stubGlobal('location', {href: 'http://localhost:4200/'});
    const runner = createEmbedScriptRunner(script);
    await expect(runner.ready).rejects.toThrow('Sandbox policy unavailable');
    runner.dispose();
  });
  it('rejects lookalike custom origins and missing desktop authorization',async()=>{
    for(const href of ['pulchra-ui://other/','pulchra-ui://app.evil/','pulchra-ui://user@app/','http://127.0.0.1:43180/']){
      vi.stubGlobal('location',{href});
      const runner=createEmbedScriptRunner(script);
      await expect(runner.ready).rejects.toThrow('Sandbox policy unavailable');runner.dispose();
    }
    vi.stubGlobal('location',{href:'pulchra-ui://app/'});vi.stubGlobal('window',{});
    const runner=createEmbedScriptRunner(script);
    await expect(runner.ready).rejects.toThrow('Sandbox policy unavailable');runner.dispose();
  });
  it('bounds simultaneous workers and releases slots after disposal', async () => {
    const runners = Array.from({length: 4}, () => createEmbedScriptRunner(script));
    try {
      await Promise.all(runners.map(r => r.ready));
      expect(fetch).not.toHaveBeenCalled();
      expect(() => createEmbedScriptRunner(script)).toThrow('Too many active');
    } finally {runners.forEach(r => r.dispose());}
    const next = createEmbedScriptRunner(script); await next.ready; next.dispose();
    expect(terminate).toHaveBeenCalledTimes(5);
  });
  it('terminates the worker on forged sequence numbers', async () => {
    const runner = createEmbedScriptRunner(script); await runner.ready; mode = 'wrong-sequence';
    await expect(runner.run(event)).rejects.toThrow(); expect(terminate).toHaveBeenCalledOnce(); runner.dispose();
  });
  it('terminates an unresponsive worker independently of interpreter interrupts', async () => {
    const runner = createEmbedScriptRunner(script); await runner.ready; mode = 'hang';
    const rejected = expect(runner.run(event)).rejects.toThrow();
    await vi.advanceTimersByTimeAsync(251); await rejected;
    expect(terminate).toHaveBeenCalledOnce(); runner.dispose();
  });
  it('bounds cold startup separately and releases its worker slot on timeout', async () => {
    mode = 'startup-hang';
    const runner = createEmbedScriptRunner(script);
    const rejected = expect(runner.ready).rejects.toThrow('startup timed out');
    await vi.advanceTimersByTimeAsync(4999);
    expect(terminate).not.toHaveBeenCalled();
    expect(sent).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2); await rejected;
    expect(terminate).toHaveBeenCalledOnce();
    mode = 'ok';
    const next = createEmbedScriptRunner(script); await next.ready; next.dispose();
  });
  it('starts a separate hard guest initialization deadline only after engine readiness', async () => {
    mode = 'initialization-hang';
    const runner = createEmbedScriptRunner(script);
    const rejected = expect(runner.ready).rejects.toThrow('Script initialization timed out');
    await vi.advanceTimersByTimeAsync(499);
    expect(sent).toHaveBeenCalledExactlyOnceWith({sequence: 1, source: script.source});
    expect(terminate).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(2); await rejected;
    expect(terminate).toHaveBeenCalledOnce();
  });
  it('stops event floods and rejects oversized inputs before sending them', async () => {
    const runner = createEmbedScriptRunner(script); await runner.ready;
    for (let i = 0; i < 30; i++) await runner.run(event);
    await expect(runner.run(event)).rejects.toThrow('event limit'); runner.dispose();
    const next = createEmbedScriptRunner(script); await next.ready;
    await expect(next.run({...event, values: {text: 'x'.repeat(8192)}})).rejects.toThrow('input limit'); next.dispose();
  });
});
