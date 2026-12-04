import assert from 'node:assert/strict';
import {randomBytes} from 'node:crypto';
import {once} from 'node:events';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {createServer} from 'node:net';
import path from 'node:path';
import {_electron as electron} from 'playwright-core';
import {connectCentralHost} from '@pulchra/standard-library/browser';
import {centralServer} from './central-server-fixture.mjs';
import {onCleanup,testDirectory} from './test-workspace.mjs';

export async function packagedDesktop(t,prefix,{withServer=false,enableMedia=false,hostArtifact,serverArtifact}={}) {
  const executablePath=path.resolve(process.env.PULCHRA_DESKTOP_EXECUTABLE??'.package-work/output/win-unpacked/Pulchra Desktop.exe');
  const directory=await testDirectory(t,prefix),root=path.join(directory,'account');
  const packagedHost=path.join(path.dirname(executablePath),'resources/host/pulchra-host-v2.exe');
  const config=path.join(root,'host.json');
  const port=createServer();
  port.listen(0,'127.0.0.1');await once(port,'listening');
  const bind='127.0.0.1:'+port.address().port;await new Promise(resolve=>port.close(resolve));
  const endpoint='http://'+bind;
  const env={...process.env,PULCHRA_V2_CONFIG:config,PULCHRA_HOST_ORIGIN:endpoint,PULCHRA_DESKTOP_DATA_ROOT:root,
    PULCHRA_V2_BROWSER_DIRECTORY:path.join(directory,'browser')};
  for(const key of ['PULCHRA_V2_BINARY','PULCHRA_V2_SHA256','PULCHRA_SERVER_URL','ELECTRON_RUN_AS_NODE'])delete env[key];
  if(hostArtifact){
    env.PULCHRA_V2_BINARY=hostArtifact.path;
    env.PULCHRA_V2_SHA256=hostArtifact.sha256;
  }
  if(withServer){
    assert.ok(env.PULCHRA_SERVER_BINARY,'Set PULCHRA_SERVER_BINARY to the server qualified with this desktop package.');
    const compatibility=JSON.parse(await readFile(path.join(path.dirname(packagedHost),'../node_modules/@pulchra/standard-library/SDK_COMPATIBILITY.json'),'utf8'));
    const remote=await centralServer(t,serverArtifact??{path:env.PULCHRA_SERVER_BINARY,sha256:compatibility.serverSha256},{enableMedia});
    // Reproduce the one-click installer's address handoff on fresh Desktop signup.
    delete env.PULCHRA_V2_CONFIG;
    env.LOCALAPPDATA=path.join(directory,'local-app-data');
    const installer=path.join(env.LOCALAPPDATA,'PulchraServer');
    await mkdir(installer,{recursive:true});
    await writeFile(path.join(installer,'Server address.txt'),remote.origin);
  }else{
    await mkdir(root);
    await writeFile(config,JSON.stringify({bind,data_dir:path.join(root,'vault'),local_token_stdin:true,browser_origins:['pulchra-ui://app']}));
  }
  const username='desktop_test',password='Desktop!21-'+randomBytes(20).toString('hex');
  let app,page,client,appProcess;
  const close=async()=>{
    if(app&&appProcess.exitCode===null){
      const exited=once(appProcess,'exit',{signal:AbortSignal.timeout(12000)});
      await app.evaluate(({app})=>{setTimeout(()=>app.quit(),0);});await exited;
    }
    app=undefined;
  };
  onCleanup(t,async attempt=>{
    await attempt(close);
    if(client)await attempt(async()=>{
      if((await client.account.status()).kind==='ready'){
        if((await client.account.session()).phase!=='authenticated')await client.account.unlock({passphrase:password});
        await client.account.remove();
      }
    });
    client?.disconnect();
    await attempt(async()=>{
      let saved;
      try{saved=JSON.parse(await readFile(path.join(root,'host-session.json'),'utf8'));}catch(e){if(e.code==='ENOENT')return;throw e;}
      assert.equal(saved.binary,hostArtifact?.path??packagedHost);assert.equal(saved.config,config);assert.equal(saved.endpoint,endpoint);
      assert.ok(Number.isSafeInteger(saved.pid)&&saved.pid>0);
      try{process.kill(saved.pid);}catch(e){if(e.code!=='ESRCH')throw e;}
    });
  });
  return {directory,env,executablePath,username,password,close,disconnectClient(){client?.disconnect();client=undefined;},get app(){return app;},get client(){return client;},
    async launch(args=[]){
      app=await electron.launch({executablePath,env,args:['--user-data-dir='+directory,...args],timeout:30000});
      appProcess=app.process();
      page=await app.firstWindow();page.setDefaultTimeout(20000);
      await page.waitForURL('pulchra-ui://app/**');
      const credentials=await page.evaluate(()=>({endpoint:window.pulchraDesktop.hostOrigin,token:window.pulchraDesktop.hostToken}));
      assert.equal(credentials.endpoint,endpoint);client?.disconnect();client=connectCentralHost(credentials);
      return page;
    },
    async enroll(){
      await page.locator('#register-username').fill(username);await page.locator('#register-passphrase').fill(password);
      await page.locator('#register-repeat-passphrase').fill(password);
      for(let i=0;i<3;i++)await page.locator('.account-form--enrollment button[type=submit]').click();
      await page.locator('app-community-hub').waitFor();
    },
    async community(){
      await page.getByRole('button',{name:'Create community',exact:true}).click();
      await page.locator('#prototype-display-name').fill('Desktop community');
      await page.locator('#prototype-description').fill('Packaged release check');
      await page.locator('.create-community-action').click();
      await page.waitForURL(url=>url.pathname==='/message-boards'||url.pathname.startsWith('/a/c/'));
      const {scopeId}= (await client.community.list()).communities.find(row=>row.name==='Desktop community');
      return scopeId;
    },
    async openBoard(){
      const hub=page.locator('app-community-hub');
      const board=page.locator('.channel-button:visible').filter({hasText:'general'});
      const community=hub.getByRole('button',{name:'Open Desktop community',exact:true});
      const menu=page.getByRole('button',{name:'Open communities',exact:true});
      // Sign-in can restore the board directly or open the community hub.
      // Wait for an actionable destination before choosing a navigation path.
      await board.or(community).or(menu).filter({visible:true}).first().waitFor();
      if(!await board.isVisible() && !await hub.isVisible()){
        await menu.click();
        await page.locator('a.community-hub-link').click();
        await hub.waitFor();
      }
      if(await hub.isVisible())await community.click();
      await board.click();
    }
  };
}
