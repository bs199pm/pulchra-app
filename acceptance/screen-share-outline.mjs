import test from 'node:test';
import assert from 'node:assert/strict';
import {EventEmitter} from 'node:events';
import {installScreenSharing} from '../desktop/screen-share.mjs';

test('monitor outline follows the selected display and clears on stop and renderer loss', async () => {
  const handlers=new Map(), windows=[];
  const wc=new EventEmitter(); wc.mainFrame={url:'http://localhost/'};
  let request, sources;
  wc.session={setDisplayMediaRequestHandler:handler=>request=handler};
  wc.send=(_channel,data)=>sources=data;
  const window=new EventEmitter();window.webContents=wc;window.isDestroyed=()=>false;
  class Border {
    constructor(options){this.options=options;windows.push(this);}
    setIgnoreMouseEvents(value){this.clickThrough=value;}
    setAlwaysOnTop(value){this.top=value;}
    setContentProtection(value){this.protected=value;}
    async loadURL(url){this.url=url;}
    showInactive(){this.visible=true;}
    isDestroyed(){return !!this.destroyed;}
    destroy(){this.destroyed=true;}
  }
  installScreenSharing(window,'http://localhost',{
    ipcMain:{handle:(name,fn)=>handlers.set(name,fn),removeHandler:name=>handlers.delete(name)},
    desktopCapturer:{getSources:async()=>[{id:'screen:2',display_id:'22',name:'Screen 2',thumbnail:{isEmpty:()=>true}}]},
    BrowserWindow:Border, screen:{getAllDisplays:()=>[{id:22,bounds:{x:-1920,y:0,width:1920,height:1080}}]},log:{error:assert.fail},
  });
  const event={sender:wc,senderFrame:wc.mainFrame};
  async function select(){
    await request({frame:wc.mainFrame,securityOrigin:'http://localhost',userGesture:true,videoRequested:true},()=>{});
    assert.equal(handlers.get('desktop:screen-share-select')(event,sources.requestId,'screen:2'),true);
    return sources.requestId;
  }
  const id=await select();
  assert.equal(await handlers.get('desktop:screen-share-indicator')(event,'stale',true),false);
  await handlers.get('desktop:screen-share-indicator')(event,id,true);
  assert.equal(windows[0].options.x,-1920);assert.equal(windows[0].options.width,1920);
  assert.ok(windows[0].visible && windows[0].clickThrough && windows[0].protected && windows[0].top);
  assert.match(decodeURIComponent(windows[0].url),/border:3px solid #ef4444/);
  await handlers.get('desktop:screen-share-indicator')(event,id,false);
  assert.ok(windows[0].destroyed);
  await handlers.get('desktop:screen-share-indicator')(event,await select(),true);
  wc.emit('render-process-gone');assert.ok(windows[1].destroyed);
  window.emit('closed');assert.equal(handlers.size,0);
});
