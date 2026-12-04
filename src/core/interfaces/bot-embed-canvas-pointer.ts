/** Plain input data only; browser events and elements never enter the sandbox. */
export interface EmbedCanvasPointer {
  x: number; y: number; pointerId: number; pointerType: 'mouse' | 'pen' | 'touch';
  buttons: number; pressure: number;
}

export function canvasPointerCoordinates(canvas: HTMLCanvasElement, offsetX: number, offsetY: number) {
  const style=getComputedStyle(canvas);
  const px=(value:string)=>Number.parseFloat(value)||0;
  // Read offsetX/Y synchronously during dispatch: the browser removes element
  // and ancestor transforms and reports coordinates from the padding edge.
  const left=px(style.paddingLeft),top=px(style.paddingTop);
  const width=canvas.clientWidth-left-px(style.paddingRight);
  const height=canvas.clientHeight-top-px(style.paddingBottom);
  const scale=Math.min(width/canvas.width,height/canvas.height);
  if(!Number.isFinite(scale)||scale<=0||!Number.isFinite(offsetX)||!Number.isFinite(offsetY))return undefined;
  const x=(offsetX-left-(width-canvas.width*scale)/2)/scale;
  const y=(offsetY-top-(height-canvas.height*scale)/2)/scale;
  return {x:Math.round(Math.max(0,Math.min(canvas.width,x))*100)/100,
    y:Math.round(Math.max(0,Math.min(canvas.height,y))*100)/100};
}

/** One captured primary pointer, with at most 20 move deliveries per second. */
export function createCanvasPointerInput(canvas: HTMLCanvasElement, enabled:()=>boolean,
  dispatch:(type:string,pointer:EmbedCanvasPointer,trusted:boolean)=>void) {
  const abort=new AbortController();
  let active:number|undefined,last:EmbedCanvasPointer|undefined,pending:EmbedCanvasPointer|undefined;
  let timer:ReturnType<typeof setTimeout>|undefined;
  const clear=()=>{if(timer!==undefined)clearTimeout(timer);timer=undefined;pending=undefined;};
  const stop=()=>{const id=active;active=undefined;clear();if(id!==undefined&&canvas.hasPointerCapture(id))canvas.releasePointerCapture(id);};
  const data=(event:PointerEvent):EmbedCanvasPointer|undefined=>{
    const point=canvasPointerCoordinates(canvas,event.offsetX,event.offsetY);
    return point?{...point,pointerId:event.pointerId,pointerType:event.pointerType==='touch'?'touch':event.pointerType==='pen'?'pen':'mouse',
      buttons:event.buttons&31,pressure:Math.max(0,Math.min(1,event.pressure||0))}:undefined;
  };
  const listen=(type:string,handler:(e:PointerEvent)=>void)=>canvas.addEventListener(type,e=>handler(e as PointerEvent),{signal:abort.signal});
  listen('pointerdown',event=>{
    if(!event.isTrusted||!event.isPrimary||event.button!==0||active!==undefined||!enabled())return;
    const pointer=data(event);if(!pointer)return;
    active=event.pointerId;last=pointer;canvas.setPointerCapture(active);event.preventDefault();
    dispatch('pointerdown',pointer,true);
  });
  listen('pointermove',event=>{
    if(!event.isTrusted||active!==event.pointerId)return;
    if(!enabled()){stop();return;}
    pending=data(event);if(!pending)return;last=pending;event.preventDefault();
    if(timer===undefined)timer=setTimeout(()=>{
      const pointer=pending;timer=undefined;pending=undefined;
      if(pointer&&active!==undefined&&enabled())dispatch('pointermove',pointer,true);
    },50);
  });
  for(const type of ['pointerup','pointercancel'])listen(type,event=>{
    if(!event.isTrusted||active!==event.pointerId)return;
    const pointer=data(event)??last;const allowed=enabled();stop();
    if(pointer&&allowed)dispatch(type,pointer,true);
  });
  listen('lostpointercapture',event=>{
    if(!event.isTrusted||active!==event.pointerId)return;
    const pointer=last;stop();
    if(pointer&&enabled())dispatch('pointercancel',{...pointer,buttons:0,pressure:0},false);
  });
  return {dispose(){stop();abort.abort();}};
}
