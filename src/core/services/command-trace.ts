/** Opt-in renderer timing. No command arguments, message bodies, or credentials. */
type Fields = {invocationId?: string; responseId?: string; kind?: string; action?: string;
  outcome?: string; rows?: number; elapsedMs?: number};
type Entry = Fields & {stage: string; at: number; durationMs: number};
let limit = 4000;
let enabled = false, generation = 0, dropped = 0, cursor = 0;
let logEvents = false;
let startedAt: number | null = null, stoppedAt: number | null = null;
let entries: Entry[] = [];
const totals = new Map<string, {stage:string; kind?:string; action?:string; calls:number; totalMs:number; maxMs:number}>();
export const commandTrace = {
  get active() {return enabled;},
  get captureId() {return generation;},
  start({maxEvents = 4000, log = false}: {maxEvents?:number; log?:boolean} = {}) {
    if (!Number.isSafeInteger(maxEvents) || maxEvents < 1) throw new Error('maxEvents must be a positive integer');
    limit = maxEvents; generation++; enabled = true; entries = []; totals.clear(); dropped = 0; cursor = 0;
    startedAt = Date.now(); stoppedAt = null;
    logEvents = log;
  },
  stop() {if (enabled) stoppedAt = Date.now(); enabled = false; return this.snapshot();},
  snapshot() {return {startedAt, stoppedAt, dropped, maxEvents:limit, entries:[...entries.slice(cursor), ...entries.slice(0,cursor)].map(row=>({...row})), summary:[...totals.values()].map(row=>({...row}))};},
  summary() {console.table(this.snapshot().summary.sort((a,b)=>b.totalMs-a.totalMs));},
};
export function commandSpan(stage:string, fields:Fields = {}): (result?:Fields)=>void {
  if (!enabled) return () => {};
  const started = performance.now(), at = Date.now(), session = generation;
  let finished = false;
  return (result = {}) => {
    if (finished || !enabled || session !== generation) return;
    finished = true;
    const durationMs = performance.now()-started;
    const row = {...fields, ...result, stage, at, durationMs};
    if (entries.length === limit) {entries[cursor] = row; cursor = (cursor+1)%limit; dropped++;}
    else entries.push(row);
    const key = JSON.stringify([stage,fields.kind,fields.action]);
    const total = totals.get(key) ?? {stage,kind:fields.kind,action:fields.action,calls:0,totalMs:0,maxMs:0};
    total.calls++; total.totalMs+=durationMs; total.maxMs=Math.max(total.maxMs,durationMs); totals.set(key,total);
    if (logEvents) console.debug('[command-trace]', JSON.stringify(row));
  };
}
if (typeof window !== 'undefined') Object.assign(window, {pulchraCommandTrace:commandTrace});
