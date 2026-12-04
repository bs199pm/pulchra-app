import {describe,expect,it} from 'vitest';
import {validateBotEmbed,type BotEmbedNode} from './bot-embed';
import {renderBotEmbed} from './bot-embed-renderer';
import {applyScriptResult} from './bot-embed-script';
import {createBotEmbedView} from './bot-embed-view';
import {createBotEmbedControls} from './bot-embed-controls';
import cases from '../../../contracts/bot-embeds/svg-cases.json';

const node=(tag:string,attributes:Record<string,string>={},children:BotEmbedNode[]=[]):BotEmbedNode=>
  ({tag,attributes,children,text:'',styles:{},command:null,arguments:{}});
const board=(children:BotEmbedNode[])=>node('div',{},[node('svg',
  {viewBox:'0 0 320 200',width:'320',height:'200','aria-label':'Game board'},children)]);
describe('bounded embed SVG',()=>{
  it('validates and renders game shapes in the SVG namespace',()=>{
    const tree=validateBotEmbed(board([node('circle',{cx:'48',cy:'100',r:'16',fill:'#22c55e'})]));
    const host=document.createElement('div');host.append(renderBotEmbed(tree,document,()=>{}));
    expect(host.querySelector('svg')?.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(host.querySelector('circle')?.getAttribute('cx')).toBe('48');
  });
  it('agrees with the native attribute corpus',()=>{
    for(const test of cases) {
      const attrs=Object.fromEntries(Object.entries(test.attributes).map(([key,value])=>[key,String(value)]));
      const tree=board([node(test.tag,attrs)]);
      if(test.valid) expect(()=>validateBotEmbed(tree),JSON.stringify(test)).not.toThrow();
      else expect(()=>validateBotEmbed(tree),JSON.stringify(test)).toThrow();
    }
  });
  it('rejects executable content, references, mixed namespaces and excessive work',()=>{
    for(const tag of ['script','foreignObject','image','use','a','filter','pattern','animate','set','text','div'])
      expect(()=>validateBotEmbed(board([node(tag)])),tag).toThrow();
    expect(()=>validateBotEmbed(node('div',{},[node('circle')]))).toThrow();
    expect(()=>validateBotEmbed(board([board([]).children[0]]))).toThrow();
    expect(()=>validateBotEmbed(board([node('circle',{},[node('rect')])]))).toThrow();
    expect(()=>validateBotEmbed(board(Array.from({length:128},()=>node('circle'))))).toThrow();
    expect(()=>validateBotEmbed(node('div',{},Array.from({length:5},()=>board([]).children[0])))).toThrow();
    expect(()=>validateBotEmbed(board([node('path',{d:'M 0 0 '+'L 1 1 '.repeat(128)})]))).toThrow();
    expect(()=>validateBotEmbed(board([node('polyline',{points:'1 1 '.repeat(129)})]))).toThrow();
    expect(()=>validateBotEmbed(board(Array.from({length:5},()=>node('path',{d:'M 0 0 '+'L 1 1 '.repeat(127)}))))).toThrow();
    expect(()=>validateBotEmbed(board([{...node('circle'),styles:{filter:'blur(2px)'}}]))).toThrow();
    const svg=board([]);delete svg.children[0].attributes!['aria-label'];expect(()=>validateBotEmbed(svg)).toThrow();
  });
  it('updates retained SVG geometry through validated script patches and rejects unsafe proposals atomically',()=>{
    const tree=validateBotEmbed(board([{...node('circle',{cx:'48',cy:'100',r:'16',fill:'#22c55e'}),id:'player'}]));
    const controls=createBotEmbedControls(document,async()=>({rows:[],next:null}));
    const view=createBotEmbedView(document,controls,()=>{});
    const host=document.createElement('div');host.append(view.update(tree));
    const circle=host.querySelector('circle');
    const updated=applyScriptResult(tree,JSON.stringify({patches:[{id:'player',svg:{cx:'96',fill:'#38bdf8'}}]})).tree;
    view.update(updated);
    expect(host.querySelector('circle')).toBe(circle);
    expect(circle?.namespaceURI).toBe('http://www.w3.org/2000/svg');
    expect(circle?.getAttribute('cx')).toBe('96');
    expect(circle?.getAttribute('fill')).toBe('#38bdf8');
    for(const svg of [{onload:'alert(1)'},{href:'javascript:alert(1)'},{fill:'url(#x)'},{cx:'900000'},{'aria-label':'changed'}])
      expect(()=>applyScriptResult(updated,JSON.stringify({patches:[{id:'player',svg}]}))).toThrow();
    expect(circle?.getAttribute('cx')).toBe('96');
    view.dispose();controls.dispose();
  });
});
