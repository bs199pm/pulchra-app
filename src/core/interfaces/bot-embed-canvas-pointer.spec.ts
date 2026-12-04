import {canvasPointerCoordinates,createCanvasPointerInput} from './bot-embed-canvas-pointer';

describe('canvas pointer input',()=>{
  afterEach(()=>vi.restoreAllMocks());
  it('maps browser transform-independent offsets through padding and letterboxing',()=>{
    const canvas=document.createElement('canvas');canvas.width=320;canvas.height=180;
    canvas.style.cssText='border:2px solid black;padding:8px';
    vi.spyOn(canvas,'clientWidth','get').mockReturnValue(336);
    vi.spyOn(canvas,'clientHeight','get').mockReturnValue(236);
    expect(canvasPointerCoordinates(canvas,8,28)).toEqual({x:0,y:0});
    expect(canvasPointerCoordinates(canvas,168,118)).toEqual({x:160,y:90});
    expect(canvasPointerCoordinates(canvas,1000,-1000)).toEqual({x:320,y:0});
    expect(canvasPointerCoordinates(canvas,NaN,0)).toBeUndefined();
  });
  it('ignores synthetic pointer input and releases listeners on disposal',()=>{
    const canvas=document.createElement('canvas'),dispatch=vi.fn();
    const input=createCanvasPointerInput(canvas,()=>true,dispatch);
    canvas.dispatchEvent(new PointerEvent('pointerdown',{isPrimary:true,button:0,pointerId:1}));
    canvas.dispatchEvent(new PointerEvent('pointermove',{isPrimary:true,buttons:1,pointerId:1}));
    canvas.dispatchEvent(new PointerEvent('pointerup',{isPrimary:true,pointerId:1}));
    expect(dispatch).not.toHaveBeenCalled();input.dispose();
  });
});
