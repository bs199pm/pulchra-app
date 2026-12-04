import {commandSpan, commandTrace} from './command-trace';

describe('command trace', () => {
  beforeEach(() => {commandTrace.start(); vi.spyOn(console, 'debug').mockImplementation(() => {});});
  afterEach(() => commandTrace.stop());
  it('counts repeated calls, completes each span once, and isolates capture sessions', () => {
    const first = commandSpan('commands.request', {invocationId:'one'});
    first({outcome:'success'}); first();
    commandSpan('commands.request', {invocationId:'two'})({outcome:'error'});
    expect(commandTrace.snapshot().summary[0].calls).toBe(2);
    const stale = commandSpan('commands.request');
    commandTrace.start(); stale();
    expect(commandTrace.snapshot().entries).toEqual([]);
  });
  it('bounds retained events while keeping full call counts', () => {
    for (let index=0; index<4002; index++) commandSpan('commands.request')();
    const capture = commandTrace.stop();
    commandSpan('commands.request')();
    expect(capture.entries.length).toBe(4000);
    expect(capture.dropped).toBe(2);
    expect(capture.summary[0].calls).toBe(4002);
    expect(commandTrace.snapshot().summary[0].calls).toBe(4002);
  });
  it('supports larger captures and preserves ring-buffer order', () => {
    commandTrace.start({maxEvents:10000});
    for (let index=0; index<10002; index++) commandSpan('commands.request', {invocationId:String(index)})();
    const capture = commandTrace.snapshot();
    expect(capture.entries.length).toBe(10000);
    expect(capture.entries[0].invocationId).toBe('2');
    expect(capture.entries.at(-1)?.invocationId).toBe('10001');
    expect(capture.summary[0].calls).toBe(10002);
  });
});
