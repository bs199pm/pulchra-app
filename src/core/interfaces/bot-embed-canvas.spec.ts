import {afterEach,describe,expect,it,vi} from 'vitest';
import {validateBotEmbed,type BotEmbedNode} from './bot-embed';
import {applyScriptResult,continuesCanvasScript} from './bot-embed-script';
import {createBotEmbedView} from './bot-embed-view';
import {createBotEmbedControls} from './bot-embed-controls';
import {renderBotEmbed} from './bot-embed-renderer';
import cases from '../../../contracts/bot-embeds/canvas-cases.json';

const drawing=(commands:unknown[]=[])=>({width:320,height:180,commands});
const node=(canvas:unknown=drawing())=>({tag:'canvas',text:'',styles:{},command:null,arguments:{},children:[],
  id:'board',attributes:{'aria-label':'Game board'},canvas}) as BotEmbedNode;
const board=(canvas:unknown=drawing()):BotEmbedNode=>({tag:'div',text:'',styles:{},command:null,arguments:{},children:[node(canvas)]});
afterEach(()=>vi.restoreAllMocks());

describe('bounded embed canvas',()=>{
  it('continues drawing only when authorization, bindings and layout remain unchanged',()=>{
    const initial=validateBotEmbed({...board(),revision:'a'.repeat(64),script_authorized:true,
      script:{version:1,source:'e=>({patches:[]})',events:{board:['pointermove']}}});
    expect(continuesCanvasScript(initial,{...initial,revision:'b'.repeat(64)})).toBe(true);
    for(const change of [
      {script_authorized:false}, {script:{...initial.script!,source:'e=>({patches:[],submit:true})'}},
      {script:{...initial.script!,events:{board:['pointerup']}}},
      {children:[{...initial.children[0],events:{pointermove:{id:'other',required_permissions:'0'}}}]},
      {children:[{...initial.children[0],canvas:{...initial.children[0].canvas!,width:640}}]},
      {attributes:{inert:'inert'}},
    ]) expect(continuesCanvasScript(initial,{...initial,...change})).toBe(false);
    const buttonScript={...initial,script:{...initial.script!,events:{go:['click']}}};
    expect(continuesCanvasScript(buttonScript,buttonScript)).toBe(false);
  });
  it('retains the drawing surface across signed frame updates but replaces it on script revocation',()=>{
    vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(null);
    const initial=validateBotEmbed({...board(),revision:'a'.repeat(64),script_authorized:true,
      script:{version:1,source:'e=>({patches:[]})',events:{board:['pointerdown','pointermove','pointerup','pointercancel']}}});
    const controls=createBotEmbedControls(document,async()=>({rows:[],next:null}));
    const view=createBotEmbedView(document,controls,()=>{}),host=document.createElement('div');
    host.append(view.update(initial));const canvas=host.querySelector('canvas');
    const next=validateBotEmbed({...initial,revision:'b'.repeat(64),children:[{...initial.children[0],canvas:drawing([['stroke',[20,80,80,80],'#fff',4]])}]});
    view.update(next);expect(host.querySelector('canvas')).toBe(canvas);
    view.update({...next,revision:'c'.repeat(64),script_authorized:false});
    expect(host.querySelector('canvas')).not.toBe(canvas);
    view.dispose();controls.dispose();
  });
  it('accepts a freehand stroke longer than 128 line commands with canvas pointer bindings',()=>{
    const points=Array.from({length:300},(_,i)=>[i,40]).flat();
    const tree={...board(drawing([['stroke',points,'#22c55e',4]])),revision:'a'.repeat(64),
      script:{version:1 as const,source:'e=>({patches:[]})',events:{board:['pointerdown','pointermove','pointerup','pointercancel']}}};
    tree.children[0].events={pointerup:{id:'save',required_permissions:'0'}};
    expect(()=>validateBotEmbed(tree)).not.toThrow();
    expect(()=>applyScriptResult(validateBotEmbed(tree),JSON.stringify({patches:[{id:'board',canvas:drawing([['stroke',points,'#fff',2]])}]}))).not.toThrow();
  });
  it('accepts a bot game drawing through the production tree validator',()=>{
    const tree={tag:'div',text:'',styles:{},command:null,arguments:{},children:[{
      tag:'canvas',text:'',styles:{},command:null,arguments:{},children:[],id:'board',
      attributes:{'aria-label':'Game board'},
      canvas:{width:320,height:180,commands:[['circle',48,100,16,'#22c55e']]},
    }]};
    expect(()=>validateBotEmbed(tree)).not.toThrow();
  });
  it('agrees with the native hostile corpus for source and atomic script updates',()=>{
    const initial=validateBotEmbed(board());
    for(const test of cases) {
      const validate=()=>validateBotEmbed(board(test.canvas));
      const patch=()=>applyScriptResult(initial,JSON.stringify({patches:[{id:'board',canvas:test.canvas}]}));
      if(test.valid) {expect(validate,test.name).not.toThrow();expect(patch,test.name).not.toThrow();}
      else {expect(validate,test.name).toThrow();expect(patch,test.name).toThrow();}
    }
    expect(initial.children[0].canvas?.commands).toEqual([]);
  });
  it('bounds aggregate pixels, commands, paths and structure',()=>{
    const stroke=['stroke',Array(2048).fill(1),'#fff',4];
    expect(()=>validateBotEmbed(board(drawing([stroke])))).not.toThrow();
    expect(()=>validateBotEmbed(board(drawing([['stroke',Array(2050).fill(1),'#fff',4]])))).toThrow();
    expect(()=>validateBotEmbed(board(drawing(Array(5).fill(stroke))))).toThrow();
    const many=(count:number,canvas:unknown)=>({...board(),children:Array.from({length:count},(_,i)=>({...node(canvas),id:`board-${i}`}))});
    expect(()=>validateBotEmbed(many(4,drawing()))).not.toThrow();
    expect(()=>validateBotEmbed(many(5,drawing()))).toThrow();
    expect(()=>validateBotEmbed(many(2,{width:640,height:480,commands:[]}))).toThrow();
    expect(()=>validateBotEmbed(many(3,drawing(Array.from({length:100},()=>['rect',0,0,1,1,'#fff']))))).toThrow();
    expect(()=>validateBotEmbed(many(3,drawing([['path','M 0 0 '+'L 1 1 '.repeat(127),'#fff']])))).toThrow();
    for(const mutation of [
      {attributes:{}},{attributes:{'aria-label':'  '}},{attributes:{'aria-label':'Board',role:'button'}},
      {attributes:{'aria-label':'Board',width:'99999'}},
      {children:[{tag:'text',text:'hidden',styles:{},command:null,arguments:{},children:[]}]},
      {tag:'div'},{canvas:undefined},{events:{click:{id:'x',required_permissions:'0'}}},
    ]) expect(()=>validateBotEmbed({...board(),children:[{...node(),...mutation}]})).toThrow();
    const script={version:1,source:'()=>({patches:[]})',events:{board:['click']}};
    expect(()=>validateBotEmbed({...board(),revision:'a'.repeat(64),script})).toThrow();
    for(const n of [NaN,Infinity,-Infinity]) expect(()=>validateBotEmbed(board(drawing([['circle',n,1,1,'#fff']])))).toThrow();
  });
  it('retains canvas elements, redraws changed frames only, and releases backing pixels on disposal',()=>{
    const context={beginPath:vi.fn(),arc:vi.fn(),fill:vi.fn(),fillStyle:''};
    const getContext=vi.spyOn(HTMLCanvasElement.prototype,'getContext').mockReturnValue(context as unknown as CanvasRenderingContext2D);
    const initial=validateBotEmbed(board(drawing([['circle',48,100,16,'#22c55e']])));
    const controls=createBotEmbedControls(document,async()=>({rows:[],next:null}));
    const view=createBotEmbedView(document,controls,()=>{});
    const host=document.createElement('div');host.append(view.update(initial));
    const canvas=host.querySelector('canvas')!;
    expect([canvas.width,canvas.height]).toEqual([320,180]);
    expect(canvas.getAttribute('role')).toBe('img');
    expect(context.arc).toHaveBeenLastCalledWith(48,100,16,0,Math.PI*2);
    view.update(validateBotEmbed(JSON.parse(JSON.stringify(initial))));
    expect(getContext).toHaveBeenCalledTimes(1);
    const next=applyScriptResult(initial,JSON.stringify({patches:[{id:'board',canvas:drawing([['circle',96,100,16,'#38bdf8']])}]})).tree;
    view.update(next);
    expect(host.querySelector('canvas')).toBe(canvas);
    expect(context.arc).toHaveBeenLastCalledWith(96,100,16,0,Math.PI*2);
    expect(context.fillStyle).toBe('#38bdf8');
    expect(()=>applyScriptResult(next,JSON.stringify({patches:[{id:'board',canvas:drawing([['getImageData',0,0,1,1]])}]}))).toThrow();
    expect(getContext).toHaveBeenCalledTimes(2);
    const preview=renderBotEmbed(next,document,()=>{}) as HTMLElement;
    expect(preview.querySelector('canvas')?.getAttribute('aria-label')).toBe('Game board');
    expect(context.arc).toHaveBeenLastCalledWith(96,100,16,0,Math.PI*2);
    view.dispose();controls.dispose();
    expect([canvas.width,canvas.height]).toEqual([0,0]);
  });
});
