import test from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import {mkdtemp,readFile,writeFile,rm} from 'node:fs/promises';
import {execFileSync,spawnSync} from 'node:child_process';
import {createHash,randomBytes} from 'node:crypto';
import {createServer} from 'node:net';
import {once} from 'node:events';
import {setTimeout as delay} from 'node:timers/promises';
import {ensureHost} from './host-lifecycle.mjs';
import {installedBrowserAddress} from './setup/browser.mjs';

// Run on an isolated Mac with a GUI session and pulchra.mors resolving to 127.0.0.1.
test('Mac browser access keeps the standard origin across restarts and detects occupied HTTPS', {
  skip:process.platform!=='darwin'||process.env.PULCHRA_TEST_MAC_BROWSER!=='1',timeout:60000,
},async t=>{
  const dir=await mkdtemp('/tmp/pulchra-browser-');
  const domain='gui/'+process.getuid();
  const labels=['org.pulchra.browser.http','org.pulchra.browser.https','org.pulchra.test.occupied'];
  for(const label of labels)assert.notEqual(spawnSync('/bin/launchctl',['print',domain+'/'+label]).status,0,'Use a clean test session');
  const remove=label=>spawnSync('/bin/launchctl',['bootout',domain+'/'+label]);
  let pid;
  async function stop(){
    if(!pid)return;
    process.kill(pid);
    for(let i=0;i<150;i++){
      try{process.kill(pid,0);}catch{pid=undefined;return;}
      await delay(20);
    }
    assert.fail('Host did not stop');
  }
  t.after(async()=>{
    for(const label of labels)remove(label);
    await stop();
    await rm(dir,{recursive:true,force:true});
  });
  const password=randomBytes(16).toString('hex');
  const openssl=(...args)=>execFileSync('/usr/bin/openssl',args,{cwd:dir,stdio:'pipe'});
  await writeFile(path.join(dir,'cert.conf'),'[req]\nprompt=no\ndistinguished_name=dn\nx509_extensions=leaf\n[dn]\nCN=pulchra.mors\n[leaf]\nsubjectAltName=DNS:pulchra.mors\n');
  openssl('req','-x509','-newkey','rsa:2048','-nodes','-days','1','-config','cert.conf','-keyout','key','-out','server.pem');
  openssl('pkcs12','-export','-inkey','key','-in','server.pem','-passout','pass:'+password,'-out','server.pfx');
  await writeFile(path.join(dir,'tls.json'),JSON.stringify({hostname:'pulchra.mors',password}));
  await writeFile(path.join(dir,'index.html'),'Pulchra browser test');
  const binary=process.env.PULCHRA_V2_BINARY;
  const sha256=createHash('sha256').update(await readFile(binary)).digest('hex');
  const listener=createServer().listen(0,'127.0.0.1');
  await once(listener,'listening');
  const bind='127.0.0.1:'+listener.address().port;
  await new Promise(resolve=>listener.close(resolve));
  const config=path.join(dir,'host.json');
  await writeFile(config,JSON.stringify({bind,data_dir:path.join(dir,'vault'),local_token_stdin:true}));
  const safeStorage={isEncryptionAvailable:()=>true,encryptString:value=>Buffer.from(value),decryptString:value=>value.toString()};
  Object.assign(process.env,{PULCHRA_V2_UI_DIRECTORY:dir,PULCHRA_V2_BROWSER_DIRECTORY:dir,PULCHRA_V2_BROWSER_HTTP_PORT:'0'});
  const options={binary,sha256,config,stateFile:path.join(dir,'state'),safeStorage,autoPort:true,browserPort:8443,
    onPortBusy:(name,port)=>t.diagnostic(name+' unavailable '+port)};
  const curl=(...args)=>execFileSync('/usr/bin/curl',['--noproxy','*','-fsS','--max-time','6','--cacert','server.pem',...args],{cwd:dir,encoding:'utf8'});
  for(let run=0;run<2;run++){
    pid=(await ensureHost(options)).pid;
    const address=await installedBrowserAddress(dir);
    assert.equal(address,'https://pulchra.mors');
    assert.equal(curl(address),'Pulchra browser test');
    assert.equal(curl('-o','/dev/null','-w','%{redirect_url}','http://pulchra.mors/a/login?q=test'),address+'/a/login?q=test');
    const reply=JSON.parse(curl('-X','POST','-H','Origin: '+address,'-H','X-Pulchra-Bootstrap: 1',address+'/browser/bootstrap'));
    assert.equal(reply.endpoint,address);
    await stop();
  }
  remove(labels[1]);
  const plist=path.join(dir,'busy.plist');
  const job=(await readFile(path.join(dir,'https.plist'),'utf8')).replace(labels[1],labels[2]).replace('https.sock','unused.sock');
  await writeFile(plist,job);
  execFileSync('/bin/launchctl',['bootstrap',domain,plist]);
  pid=(await ensureHost(options)).pid;
  const fallback=await installedBrowserAddress(dir);
  assert.ok(new URL(fallback).port);
  assert.equal(curl(fallback),'Pulchra browser test');
  const redirect=curl('-I','http://pulchra.mors/login');
  assert.match(redirect,/^HTTP\/1.1 307/);
  assert.match(redirect,/cache-control: no-store/i);
  assert.ok(redirect.toLowerCase().includes('location: '+fallback+'/login'));
  assert.equal(curl('-L','http://pulchra.mors/login'),'Pulchra browser test');
});
