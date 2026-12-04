import test from 'node:test';
import assert from 'node:assert/strict';
import {packagedDesktop} from './packaged-desktop-fixture.mjs';
import {onCleanup} from './test-workspace.mjs';
import {openRadio} from '../../morsbot/modules/music/runtime.mjs';
import {installRadioActivity} from '../../morsbot/modules/music/activity.mjs';

// Isolate the actual Radio document and Desktop sandbox from media transport.
test('real Radio view is responsive in the packaged sandbox without media transport',{timeout:45000},async t=>{
  const fixture=await packagedDesktop(t,'radio-view-');
  const page=await fixture.launch();
  await fixture.app.evaluate(({BrowserWindow})=>BrowserWindow.getAllWindows().forEach(window=>{
    window.webContents.setAudioMuted(true);window.webContents.setBackgroundThrottling(false);
  }));
  const radio=await openRadio();onCleanup(t,attempt=>attempt(()=>radio.close()));
  await installRadioActivity(radio.page);
  const html=await radio.page.evaluate(()=>window.radioDefinition.page.html);
  const transfers=[];
  await page.exposeFunction('radioProbeRequest',async request=>{
    const started=Date.now();
    const value=await radio.page.evaluate(async request=>{
      if(request.kind!=='resource')return window.radioDefinition.request(request.method,request.args);
      const response=await window.radioDefinition.resource(request.args.path);
      return {body:new Uint8Array(await response.arrayBuffer()).toBase64(),type:response.headers.get('content-type')};
    },request);
    transfers.push({kind:request.kind,ms:Date.now()-started,bytes:value.body?.length});return value;
  });
  const started=Date.now();
  await page.evaluate(html=>{
    const frame=document.createElement('iframe');frame.id='radio-probe';frame.width='1000';frame.height='700';frame.sandbox='allow-scripts allow-forms';
    frame.src='/call-activity/index.html';
    frame.addEventListener('load',()=>{
      const channel=new MessageChannel();channel.port1.onmessage=async({data})=>{
        try{channel.port1.postMessage({id:data.id,value:await window.radioProbeRequest(data)});}
        catch(error){channel.port1.postMessage({id:data.id,error:error.message});}
      };
      frame.contentWindow.postMessage({type:'open-activity',html},'*',[channel.port2]);
      setInterval(()=>channel.port1.postMessage({type:'audio-levels',levels:Array.from({length:64},(_,i)=>(1+Math.sin(performance.now()/100+i))/2)}),16);
    },{once:true});
    document.body.replaceChildren(frame);
  },html);
  const view=page.frameLocator('#radio-probe');
  await view.locator('.song-name').filter({hasNotText:'Loading song'}).waitFor({timeout:5000});
  const controlsMs=Date.now()-started;
  await view.locator('.album-art').evaluate(image=>image.decode(),undefined,{timeout:5000});
  const artworkMs=Date.now()-started;
  await new Promise(resolve=>setTimeout(resolve,5000));
  const navigationAt=Date.now();await view.locator('.artist-name').click();
  await view.locator('.artist-albums a').first().waitFor({timeout:5000});
  const navigationMs=Date.now()-navigationAt;
  t.diagnostic(JSON.stringify({controlsMs,artworkMs,navigationMs,transfers}));
  assert.ok(controlsMs<5000&&artworkMs<5000&&navigationMs<5000);
});
