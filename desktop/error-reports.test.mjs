import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import path from 'node:path';
import {createServer} from 'node:http';
import {once} from 'node:events';
import {errorReports} from './error-reports.mjs';
import {createDebugLog,hostFailure,recordRendererConsole} from './debug-log.mjs';

test('private host references stay local and error reports receive only a category',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-errors-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const sent=[],url='http://127.0.0.1:4318/v1/messages/private?token=secret';
  const ref='ab'.repeat(16);
  const details=hostFailure({url,statusCode:503,responseHeaders:{'X-Pulchra-Request-Id':[ref],'x-pulchra-diagnostic':['ROUTE_TIMEOUT']}});
  assert.deepEqual(details,{area:'messages',status:503,correlation_id:ref,diagnosticCode:'ROUTE_TIMEOUT'});
  const reports=errorReports({directory,version:'1.2.3',hostVersion:'1.0.4',server:'https://example.org',send:(_s,_c,body)=>sent.push(JSON.parse(body))});
  reports.set(true);
  reports.hostResponse(url,503,details.diagnosticCode);
  assert.deepEqual(sent,[{version:'1.2.3',hostVersion:'1.0.4',os:process.platform,component:'host',area:'messages',failure:'timeout'}]);
  assert.deepEqual(hostFailure({url,statusCode:403,responseHeaders:{'x-pulchra-request-id':['secret'],'x-pulchra-diagnostic':['SECRET']}}),
    {area:'messages',status:403,diagnosticCode:'HOST_HTTP_403'});
});

test('reporting requires server-specific consent, deduplicates and aborts on opt-out',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-errors-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const sent=[];
  const options={directory,version:'1.2.3',hostVersion:'1.0.4',server:'https://example.org',send:(...args)=>sent.push(args)};
  const reports=errorReports(options);
  const trigger=()=>reports.hostResponse('http://127.0.0.1:4318/v1/communities/private-id?key=secret',503);
  trigger();
  assert.equal(sent.length,0);
  assert.throws(()=>reports.set('true'));
  reports.set(true);
  assert.equal(errorReports(options).state().enabled,true);
  assert.equal(errorReports({...options,server:'https://example.com'}).state().enabled,false);
  trigger();trigger();
  reports.error('login',{code:'rejected'});
  assert.equal(sent.length,1);
  assert.deepEqual(JSON.parse(sent[0][2]),{version:'1.2.3',hostVersion:'1.0.4',os:process.platform,
    component:'host',area:'communities',failure:'unavailable'});
  reports.set(false);
  assert.equal(sent[0][3].aborted,true);
  trigger();
  assert.equal(sent.length,1);
  assert.equal(errorReports(options).state().enabled,false);
});

test('only fixed diagnostic fields cross the network, without credentials or redirects',async t=>{
  const directory=await mkdtemp(path.join(tmpdir(),'pulchra-errors-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const received=[];
  const server=createServer(async(req,res)=>{
    let body='';
    for await(const chunk of req)body+=chunk;
    received.push({url:req.url,headers:req.headers,body:JSON.parse(body)});
    res.writeHead(307,{location:'/unexpected'}).end();
  });
  server.listen(0,'127.0.0.1');
  await once(server,'listening');
  t.after(()=>server.close());
  const reports=errorReports({directory,version:'1.2.3',hostVersion:'1.0.4',server:'http://127.0.0.1:'+server.address().port});
  const log=createDebugLog(path.join(directory,'debug.log'),()=>reports);
  reports.set(true);
  recordRendererConsole(log,{level:'error',message:'Pulchra UI error messages.private_name {"name":"TypeError","correlation_id":"secret","code":"private","message":"password"}'});
  log.error('host_restart',new Error('private file path'));
  log.event('action',{action:'Sign in'});
  await log.close();
  for(let i=0;i<100&&received.length<2;i++)await new Promise(r=>setTimeout(r,10));
  assert.equal(received.length,2);
  for(const {url,headers,body} of received){
    assert.equal(url,'/v1/error-reports');
    for(const header of ['authorization','cookie','referer','user-agent'])assert.equal(headers[header],undefined);
    assert.deepEqual(body,{version:'1.2.3',hostVersion:'1.0.4',os:process.platform,
      ...(body.component==='host'?{component:'host',area:'runtime',failure:'restart'}:{component:'app',area:'messages',failure:'type'})});
  }
});
