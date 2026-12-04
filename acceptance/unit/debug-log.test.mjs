import {spawnSync} from 'node:child_process';
import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createDebugLog,createRequestTrace,debugError,debugResult,debugAction,debugRoute,recordRendererConsole} from '../../desktop/debug-log.mjs';
import {logNativeDiagnostic} from '@pulchra/standard-library/logging';
import {testDirectory} from '../test-workspace.mjs';

test('renderer diagnostics exclude console content, bearer values and source URLs',async t=>{
  const filename=path.join(await testDirectory(t,'renderer-privacy-'),'debug.log');
  const log=createDebugLog(filename);
  try {
    recordRendererConsole(log,{level:'error',lineNumber:7,message:'private-marker Bearer disposable-marker',sourceId:'https://example.test/private-source'});
  } finally { await log.close(); }
  const output=await readFile(filename,'utf8');
  assert.match(output,/renderer_console.*"level":"error".*"line":7/);
  assert.doesNotMatch(output,/private-marker|disposable-marker|private-source/);
});

test('structured renderer failures retain operation and status without console payloads',async t=>{
  const filename=path.join(await testDirectory(t,'renderer-failure-'),'debug.log'),log=createDebugLog(filename);
  recordRendererConsole(log,{level:'error',message:'Pulchra UI error call.transport '+JSON.stringify({
    name:'CentralHostError',code:'unavailable',status:503,message:'private-message',stack:'private-stack',token:'private-token',
  })});
  await log.close();
  const output=await readFile(filename,'utf8');
  assert.match(output,/renderer_error.*"operation":"call.transport"/);
  assert.match(output,/"code":"unavailable","status":503/);
  assert.doesNotMatch(output,/private-/);
});

test('current SDK native records retain severity and authorization fields without payloads',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-structured-log-'));
  const filename=path.join(directory,'debug.log'),log=createDebugLog(filename);
  t.after(async()=>{await log.close();await rm(directory,{recursive:true,force:true});});
  logNativeDiagnostic(JSON.stringify({schemaVersion:1,timestamp:1,level:'warn',source:'native',communityId:null,
    module:null,command:null,invocationId:null,text:'Host API operation failed',
    fields:{route:'bot-commands',stage:'operation',status:403,correlationId:'native-123',
      error:{category:'Unauthorized',retry:'Never'},body:'private-message',password:'private-password'}}),log);
  await log.close();const content=await readFile(filename,'utf8');
  assert.match(content,/\[NATIVE WARN\] Host API operation failed/);
  assert.match(content,/"route":"bot-commands"/);
  assert.match(content,/"status":403/);assert.match(content,/"correlationId":"native-123"/);
  assert.match(content,/"category":"Unauthorized"/);assert.doesNotMatch(content,/private-/);
});

test('administration error replies retain their error code',()=>{
  assert.deepEqual(debugResult({message:{kind:'administration_response',value:{kind:'error',code:'unauthorized'}}}),{kind:'error',code:'unauthorized'});
});

test('compact browser invitations never appear in diagnostics',()=>{
  for(const link of ['https://pulchra.mors/connect/Ab_-9', 'https://pulchra.mors/join/Ab_-9', 'https://pulchra.mors:54321/join/~Ab_-9']) {
    const error=debugError(new Error(`Could not open ${link}`));
    assert.doesNotMatch(JSON.stringify(error),/Ab_-9/);
    assert.match(error.message,/\[redacted-link\]/);
    assert.doesNotMatch(debugRoute(link),/Ab_-9/);
  }
});

test('a saturated routine-log queue still persists errors',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-log-overflow-'));
  const filename=path.join(directory,'debug.log');const log=createDebugLog(filename);
  t.after(async()=>{await log.close();await rm(directory,{recursive:true,force:true});});
  for(let i=0;i<300;i++)log('routine '.repeat(900));
  log.error('overflow_acceptance',new Error('ERROR_MUST_SURVIVE'));
  await log.close();assert.match(await readFile(filename,'utf8'),/ERROR_MUST_SURVIVE/);
});

test('opening a new desktop session truncates the previous diagnostic log', async t => {
  const filename=path.join(await testDirectory(t,'desktop-session-log-'),'debug.log');
  const first=createDebugLog(filename);
  first.event('old_session');
  await first.close();
  const next=createDebugLog(filename);
  next.event('application_start');
  await next.close();
  const content=await readFile(filename,'utf8');
  assert.match(content,/application_start/);
  assert.doesNotMatch(content,/old_session/);
});

test('action and route logs retain fixed UI labels but exclude dynamic content and URL queries',()=>{
  assert.equal(debugAction({event:'click',action:'Send message'}).action,'Send message');
  assert.equal(debugAction({event:'click',action:'private message'}).action,undefined);
  assert.equal(debugAction({event:'keypress',action:'password'}),null);
  assert.equal(debugRoute('http://localhost/community-management/community_123/roles?secret=abc'),'/community-management/:id/roles');
});

test('repetitive reads are summarized while transitions and failures remain visible',()=>{
  const rows=[];
  const trace=createRequestTrace(message=>rows.push(message));
  const details={command:'network.status',status:200,phase:'ready',kind:'snapshot',duration_ms:12};
  for(let i=0;i<100;i++){
    trace('request',{command:details.command,id:i});
    trace('result',{...details,id:i});
  }
  trace('result',{...details,phase:'disconnected'});
  trace('request_failed',{...details,status:401});
  trace.close();
  assert.equal(rows.length,5);
  assert(rows.some(row=>row.includes('"phase":"disconnected"')));
  assert(rows.some(row=>row.startsWith('request_failed ')));
  const summary=JSON.parse(rows.find(row=>row.startsWith('read_summary ')).slice(13));
  assert.equal(summary.count,99);
  assert.equal(summary.samples,99);
  assert.equal(summary.p99_ms,12);
});

test('error diagnostics retain stack, nested causes and correlation while redacting credentials',()=>{
 const cause=Object.assign(new Error('dial failed token=private-token'),{code:'ECONNRESET'});
 const error=Object.assign(new Error('request failed passphrase="private-password"',{cause}),{correlation_id:'correlation_native-1'});
 error.request={password:'private-request'};
 const value=debugError(error),json=JSON.stringify(value);
 assert.match(json,/ECONNRESET/);assert.match(json,/correlation_native-1/);assert.match(json,/debug-log.test.mjs/);
 assert.doesNotMatch(json,/private-/);assert.equal(value.request,undefined);
 cause.cause=error;assert.match(JSON.stringify(debugError(error)),/circular error/);
});

test('a process crash leaves its original error and cause in the log',async()=>{
 const directory=await mkdtemp(path.join(tmpdir(),'pulchra-crash-log-'));const filename=path.join(directory,'debug.log');
 try{
  const result=spawnSync(process.execPath,['--input-type=module','-e',`
    import {createDebugLog} from ${JSON.stringify(new URL('../../desktop/debug-log.mjs',import.meta.url).href)};
    const log=createDebugLog(${JSON.stringify(filename)});
    process.on('uncaughtExceptionMonitor',error=>log.fatal('uncaught_exception',error));
    throw new Error('fatal-operation',{cause:new Error('original-fatal-cause')});
  `],{encoding:'utf8',windowsHide:true});
  assert.equal(result.status,1);
  const content=await readFile(filename,'utf8');assert.match(content,/fatal-operation/);assert.match(content,/original-fatal-cause/);
 }finally{await rm(directory,{recursive:true,force:true});}
});
