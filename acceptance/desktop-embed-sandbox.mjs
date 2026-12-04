import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdir,writeFile,readFile,copyFile} from 'node:fs/promises';
import path from 'node:path';
import {pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {build} from 'esbuild';
import {_electron as electron} from 'playwright-core';
import {testDirectory,onCleanup} from './test-workspace.mjs';

test('packaged-origin embed scripts run under the production worker CSP',async t=>{
  const dir=await testDirectory(t,'desktop-embed-'),root=path.join(dir,'ui');
  await mkdir(path.join(root,'bot-embed-sandbox'),{recursive:true});
  await copyFile('public/bot-embed-sandbox/worker.js',path.join(root,'bot-embed-sandbox/worker.js'));
  await writeFile(path.join(root,'index.html'),'<html><head><script src="/runner.js"></script></head><body style="margin:24px;background:linear-gradient(120deg,#591d12,#10000a);color:white"></body></html>');
  await build({stdin:{contents:`import {createEmbedScriptRunner} from './src/core/interfaces/bot-embed-script-runner';
    import {BOT_EMBED_STYLES} from './src/core/interfaces/bot-embed-renderer';
    import {createBotEmbedView} from './src/core/interfaces/bot-embed-view';
    import {createBotEmbedControls} from './src/core/interfaces/bot-embed-controls';
    import {createEmbedPresentation} from './src/core/interfaces/bot-embed-presentation';
    import {createEmbedScriptController} from './src/core/interfaces/bot-embed-script-controller';
    globalThis.runScript=async script=>{const runner=createEmbedScriptRunner(script);try{await runner.ready;return JSON.parse(await runner.run({type:'click',id:'channel-trigger',values:{choice:'-1',query:'',picker_open:'false'}}));}finally{runner.dispose();}};
    globalThis.cardErrors=[];
    globalThis.checkBackdropUpdates=()=>{
      const host=document.createElement('div');document.body.append(host);
      const controls=createBotEmbedControls(document,async()=>({rows:[],next:null}));
      const view=createBotEmbedView(document,controls,()=>{});
      const tree={tag:'div',id:'glass',text:'',command:null,arguments:{},styles:{'background-color':'#00000020','background-image':'linear-gradient(135deg, #ffffff1f 0%, #ffffff05 60%, #ffffff0d 100%)','backdrop-filter':'blur(12px)'},children:[{tag:'text',text:'Levels',styles:{},command:null,arguments:{},children:[]}]};
      const root=view.update(tree);host.append(root);
      const observer=new MutationObserver(()=>{});observer.observe(root,{attributes:true,attributeFilter:['style']});
      try{
        for(let i=0;i<30;i++)view.update({...tree,children:[{...tree.children[0],text:i%2?'Daily Streaks':'Levels'}]});
        const result={styleMutations:observer.takeRecords().length,sameRoot:host.firstChild===root,blur:getComputedStyle(root).backdropFilter};
        view.update({...tree,styles:{'background-color':'#123456'}});
        return {...result,updatedBackground:getComputedStyle(root).backgroundColor,removedBlur:getComputedStyle(root).backdropFilter};
      }finally{observer.disconnect();view.dispose();controls.dispose();host.remove();}
    };
    globalThis.scrollbarProbe=()=>{const host=document.createElement('div');document.body.append(host);const shadow=host.attachShadow({mode:'open'}),style=document.createElement('style'),scroll=document.createElement('div');style.textContent=BOT_EMBED_STYLES;scroll.id='embed-scroll';scroll.style.cssText='height:50px;overflow:auto';scroll.innerHTML='<div style="height:200px">Scroll</div>';shadow.append(style,scroll);return scroll;};
    globalThis.showCards=cards=>{for(const {name,tree:compiled} of cards){
      const tree={...compiled,script_authorized:true,revision:'ab'.repeat(32)};
      const host=document.createElement('div');host.dataset.card=name;host.style.cssText='margin-bottom:24px;width:640px;max-width:100%';document.body.append(host);
      const shadow=host.attachShadow({mode:'open'}),style=document.createElement('style'),section=document.createElement('section');style.textContent=BOT_EMBED_STYLES;shadow.append(style,section);
      let current=tree,controller;
      const controls=createBotEmbedControls(document,async()=>({rows:[],next:null}));
      const view=createBotEmbedView(document,controls,(node,event,trusted)=>controller?.dispatch(node,event,trusted,()=>{}));
      section.append(view.update(tree));const presentation=createEmbedPresentation(host,shadow);presentation.update(tree);
      const find=(node,id)=>node.id===id?node:node.children.map(child=>find(child,id)).find(Boolean);
      controller=createEmbedScriptController(host,tree,{tree:()=>current,values:()=>controls.values(current,true),isVisible:node=>view.visible(node),element:id=>{const node=find(current,id);return node&&view.element(node);},apply:value=>{current=value;view.update(value);presentation.update(value);},error:reason=>globalThis.cardErrors.push({name,reason})});
    }};`,resolveDir:process.cwd()},bundle:true,platform:'browser',tsconfig:'tsconfig.json',outfile:path.join(root,'runner.js')});
  const main=path.join(dir,'main.mjs');
  await writeFile(main,`import {app,BrowserWindow,protocol,ipcMain} from 'electron';
    import {installUiProtocol} from ${JSON.stringify(pathToFileURL(path.resolve('desktop/ui-protocol.mjs')).href)};
    import {uiOrigin} from ${JSON.stringify(pathToFileURL(path.resolve('desktop/origin.mjs')).href)};
    protocol.registerSchemesAsPrivileged([{scheme:'pulchra-ui',privileges:{standard:true,secure:true,supportFetchAPI:true,corsEnabled:true,stream:true}}]);
    app.setPath('userData',${JSON.stringify(path.join(dir,'profile'))});
    void app.whenReady().then(async()=>{installUiProtocol({protocol,root:${JSON.stringify(root)},hostOrigin:'http://127.0.0.1:1'});
    const window=new BrowserWindow({show:false,width:900,height:1000,webPreferences:{preload:${JSON.stringify(path.resolve('desktop/preload.cjs'))},contextIsolation:true,nodeIntegration:false,sandbox:true}});
    ipcMain.on('desktop:sandbox-origin',event=>{event.returnValue=event.sender===window.webContents&&event.senderFrame===window.webContents.mainFrame&&uiOrigin(event.senderFrame.url)==='pulchra-ui://app'?'pulchra-ui://app':null;});
    for(const key of ['host-origin','host-token','parent-window-handle'])ipcMain.on('desktop:'+key,event=>{event.returnValue=null;});
    await window.loadURL('pulchra-ui://app');});`);
  const env={...process.env};delete env.ELECTRON_RUN_AS_NODE;
  const app=await electron.launch({executablePath:createRequire(import.meta.url)('electron'),args:[main],env});onCleanup(t,attempt=>attempt(()=>app.close()));
  const page=await app.firstWindow();
  const policy=await page.evaluate(async()=>({origin:window.pulchraDesktop.sandboxOrigin,csp:(await fetch('/bot-embed-sandbox/worker.js')).headers.get('content-security-policy')}));
  assert.equal(policy.origin,'pulchra-ui://app');assert.match(policy.csp,/connect-src 'none'/);assert.match(policy.csp,/worker-src 'none'/);
  const result=await page.evaluate(()=>window.runScript({version:1,source:'event=>({patches:[],environment:[typeof fetch,typeof WebSocket,typeof process,typeof document],event:event.type})',events:{}}));
  assert.deepEqual(result,{patches:[],environment:['undefined','undefined','undefined','undefined'],event:'click'});
  assert.deepEqual(await page.evaluate(()=>window.checkBackdropUpdates()),{styleMutations:0,sameRoot:true,blur:'blur(12px)',updatedBackground:'rgb(18, 52, 86)',removedBlur:'none'},'Content updates must retain the glass backdrop while actual style changes still apply');
  const appStyles=await readFile('src/styles.scss','utf8');
  const start=appStyles.indexOf('  *::-webkit-scrollbar {');
  const scrollbarRules=appStyles.slice(start,appStyles.indexOf('  html {',start));
  const colors=await page.evaluate(css=>{
    const style=document.createElement('style');style.textContent=css;document.head.append(style);
    const outside=document.createElement('div');outside.style.cssText='height:50px;overflow:auto';outside.innerHTML='<div style="height:200px">Scroll</div>';document.body.append(outside);
    const inside=window.scrollbarProbe();
    const read=element=>Object.fromEntries(['::-webkit-scrollbar','::-webkit-scrollbar-thumb','::-webkit-scrollbar-track','::-webkit-scrollbar-button'].map(pseudo=>{const s=getComputedStyle(element,pseudo);return [pseudo,[s.width,s.height,s.backgroundColor,s.borderRadius,s.borderWidth,s.backgroundClip,s.display]];}));
    const values=['#b7a69f','#69b7ce'].map(color=>{document.documentElement.style.setProperty('--muted-foreground',color);return {app:read(outside),embed:read(inside)};});
    outside.remove();inside.getRootNode().host.remove();return values;
  },scrollbarRules);
  for(const theme of colors)assert.deepEqual(theme.embed,theme.app);
  assert.notEqual(colors[0].embed['::-webkit-scrollbar-thumb'][2],colors[1].embed['::-webkit-scrollbar-thumb'][2]);
  if(process.env.PULCHRA_EMBED_FIXTURE){
    const cards=JSON.parse(await readFile(process.env.PULCHRA_EMBED_FIXTURE,'utf8'));
    await page.evaluate(cards=>window.showCards(cards),cards);
    for(const card of cards){
      const styles=await page.locator(`[data-card="${card.name}"]`).evaluate(host=>{const style=getComputedStyle(host.shadowRoot.querySelector('[data-embed-root]')??host.shadowRoot.lastElementChild);return {background:style.backgroundColor,blur:style.backdropFilter,gradient:style.backgroundImage};});
      assert.equal(styles.background,'rgba(0, 0, 0, 0.125)');assert.equal(styles.blur,'blur(12px)');assert.match(styles.gradient,/linear-gradient/);
      if(card.tree.script){const output=await page.evaluate(script=>window.runScript(script),card.tree.script);assert.ok(output.patches.length>0);}
    }
    await app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows()[0].show());
    await page.screenshot({path:'test-results/desktop-embed-glass.png',fullPage:true});
    const roles=page.locator('[data-card="roles"]');
    await roles.locator('#embed-channel-trigger').click();
    await roles.locator('#embed-channel-popup').waitFor({state:'visible'});
    // Clicking elsewhere in the card, elsewhere in the app, and Escape all
    // dismiss the local popup without a bot callback.
    await roles.locator('h2').click();
    await roles.locator('#embed-channel-popup').waitFor({state:'hidden'});
    await roles.locator('#embed-channel-trigger').click();
    await roles.locator('#embed-channel-popup').waitFor({state:'visible'});
    await page.mouse.click(5, 5);
    await roles.locator('#embed-channel-popup').waitFor({state:'hidden'});
    await roles.locator('#embed-channel-trigger').click();
    await roles.locator('#embed-channel-popup').waitFor({state:'visible'});
    await roles.locator('#embed-channel-query').fill('general');
    await roles.locator('#embed-channel-popup').waitFor({state:'visible'});
    await roles.locator('#embed-choose-0').click();
    await roles.locator('#embed-channel-popup').waitFor({state:'hidden'});
    assert.equal(await roles.locator('#embed-channel-trigger').innerText(),'#general');
    await roles.locator('#embed-channel-trigger').click();
    await roles.locator('#embed-channel-popup').waitFor({state:'visible'});
    await page.keyboard.press('Escape');
    await roles.locator('#embed-channel-popup').waitFor({state:'hidden'});
    assert.equal(await roles.locator('#embed-channel-trigger').evaluate(el=>el.getRootNode().activeElement===el),true);
    await page.mouse.move(5,5);
    const themed=await roles.evaluate(host=>{
      const root=host.shadowRoot;
      document.documentElement.classList.add('dark');
      return ['#912424','#245591'].map(color=>{
        document.documentElement.style.setProperty('--input',color);
        document.documentElement.style.setProperty('--popover',color);
        return ['select','#embed-channel-trigger','#embed-channel-query','#embed-channel-popup'].map(selector=>getComputedStyle(root.querySelector(selector)).backgroundColor);
      });
    });
    assert.ok(themed.every(colors=>colors.slice(0,3).every(color=>color===colors[0])));
    assert.notEqual(themed[0][0],themed[1][0]);
    assert.equal(await roles.locator('select').evaluate(el=>getComputedStyle(el).appearance),'none');
    await roles.locator('#embed-channel-trigger').click();
    await roles.locator('#embed-channel-popup').waitFor({state:'visible'});
    assert.deepEqual(await page.evaluate(()=>window.cardErrors),[]);
    await page.screenshot({path:'test-results/desktop-embed-picker.png',fullPage:true});
  }
});
