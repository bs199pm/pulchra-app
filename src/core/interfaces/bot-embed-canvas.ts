import policy from '../../../contracts/bot-embeds/policy.json';
import type {BotEmbedNode} from './bot-embed';
import {embedSvgPathCommands,validEmbedSvgAttribute} from './bot-embed-svg';

export type EmbedCanvasCommand =
  | ['rect',number,number,number,number,string]
  | ['gradientRect',number,number,number,number,string,string]
  | ['circle',number,number,number,string]
  | ['line',number,number,number,number,string,number]
  | ['stroke',number[],string,number]
  | ['path',string,string]
  | ['text',number,number,string,number,string];
export interface EmbedCanvas {width:number; height:number; commands:EmbedCanvasCommand[]}
const limits=policy.canvas;
const fail=():never=>{throw new Error('Unsupported embed canvas.');};
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
const number=(v:unknown):v is number=>typeof v==='number'&&Number.isFinite(v)&&Math.abs(v)<=limits.maxCoordinate;
const range=(v:unknown,min:number,max:number)=>number(v)&&v>=min&&v<=max;
const color=(v:unknown)=>typeof v==='string'&&/^#(?:[\da-fA-F]{3}|[\da-fA-F]{4}|[\da-fA-F]{6}|[\da-fA-F]{8})$/.test(v);

/** Closed, stateless drawing operations. Never dispatch a bot-supplied method name. */
export function validateEmbedCanvas(value:unknown):EmbedCanvas {
  if (!record(value)||Object.keys(value).sort().join(',')!=='commands,height,width'
    ||!Number.isInteger(value['width'])||!range(value['width'],1,policy.maxWidth)
    ||!Number.isInteger(value['height'])||!range(value['height'],1,policy.maxHeight)
    ||!Array.isArray(value['commands'])||value['commands'].length>limits.maxCommands) return fail();
  for (const c of value['commands']) {
    if (!Array.isArray(c)) return fail();
    switch(c[0]) {
      case 'rect': case 'gradientRect':
        if(c.length!==(c[0]==='rect'?6:7)||!number(c[1])||!number(c[2])
          ||!range(c[3],0,limits.maxCoordinate)||!range(c[4],0,limits.maxCoordinate)||!color(c[5])
          ||c[0]==='gradientRect'&&!color(c[6])) return fail();
        break;
      case 'circle':
        if(c.length!==5||!number(c[1])||!number(c[2])||!range(c[3],0,limits.maxCoordinate)||!color(c[4])) return fail();
        break;
      case 'line':
        if(c.length!==7||!c.slice(1,5).every(number)||!color(c[5])||!range(c[6],0.1,32)) return fail();
        break;
      case 'path':
        if(c.length!==3||typeof c[1]!=='string'||!validEmbedSvgAttribute('path','d',c[1])||!color(c[2])) return fail();
        break;
      case 'stroke':
        if(c.length!==4||!Array.isArray(c[1])||c[1].length<2||c[1].length%2!==0
          ||c[1].length>limits.maxStrokePoints*2||!c[1].every(number)||!color(c[2])||!range(c[3],0.1,32)) return fail();
        break;
      case 'text':
        if(c.length!==6||!number(c[1])||!number(c[2])||typeof c[3]!=='string'
          ||new TextEncoder().encode(c[3]).length>limits.maxTextBytes||/[\u0000-\u001f\u007f-\u009f]/.test(c[3])
          ||!range(c[4],1,64)||!color(c[5])) return fail();
        break;
      default:return fail();
    }
  }
  return value as unknown as EmbedCanvas;
}

export function validateEmbedCanvasTree(root:BotEmbedNode):void {
  let count=0,pixels=0,commands=0,segments=0,strokePoints=0;
  const visit=(node:BotEmbedNode)=>{
    if(node.tag==='canvas') {
      const c=validateEmbedCanvas(node.canvas);
      if(!node.attributes?.['aria-label']?.trim()||node.children.length||Object.keys(node.events??{}).some(e=>!['pointerdown','pointermove','pointerup','pointercancel'].includes(e))
        ||Object.keys(node.attributes??{}).some(key=>!['aria-label','aria-description','title','class'].includes(key))) return fail();
      pixels+=c.width*c.height;commands+=c.commands.length;
      for(const command of c.commands) if(command[0]==='path') segments+=embedSvgPathCommands(command[1]);
      for(const command of c.commands) if(command[0]==='stroke') strokePoints+=command[1].length/2;
      if(strokePoints>limits.maxTotalStrokePoints) return fail();
      if(++count>limits.maxDrawings||pixels>limits.maxPixels||commands>limits.maxTotalCommands||segments>limits.maxPathSegments) return fail();
    } else if(node.canvas!==undefined) return fail();
    node.children.forEach(visit);
  };
  visit(root);
}

/** Only trusted UI code receives the context. No images, reads, exports or callbacks. */
export function drawEmbedCanvas(element:HTMLCanvasElement,drawing:EmbedCanvas):void {
  // Dimension assignment also clears all state, paths and pixels between frames.
  element.width=drawing.width;element.height=drawing.height;
  element.setAttribute('role','img');
  const ctx=element.getContext('2d');
  if(!ctx) return;
  for(const c of drawing.commands) switch(c[0]) {
    case 'rect':ctx.fillStyle=c[5];ctx.fillRect(c[1],c[2],c[3],c[4]);break;
    case 'gradientRect':{
      const fill=ctx.createLinearGradient(c[1],c[2],c[1],c[2]+c[4]);
      fill.addColorStop(0,c[5]);fill.addColorStop(1,c[6]);
      ctx.fillStyle=fill;ctx.fillRect(c[1],c[2],c[3],c[4]);break;
    }
    case 'circle':ctx.beginPath();ctx.arc(c[1],c[2],c[3],0,Math.PI*2);ctx.fillStyle=c[4];ctx.fill();break;
    case 'line':ctx.beginPath();ctx.moveTo(c[1],c[2]);ctx.lineTo(c[3],c[4]);ctx.strokeStyle=c[5];ctx.lineWidth=c[6];ctx.stroke();break;
    case 'stroke':{
      const points=c[1];ctx.beginPath();
      if(points.length===2) {ctx.arc(points[0],points[1],c[3]/2,0,Math.PI*2);ctx.fillStyle=c[2];ctx.fill();}
      else {ctx.moveTo(points[0],points[1]);for(let i=2;i<points.length;i+=2)ctx.lineTo(points[i],points[i+1]);
        ctx.strokeStyle=c[2];ctx.lineWidth=c[3];ctx.lineCap='round';ctx.lineJoin='round';ctx.stroke();ctx.lineCap='butt';ctx.lineJoin='miter';}
      break;
    }
    case 'path':ctx.fillStyle=c[2];ctx.fill(new Path2D(c[1]));break;
    case 'text':ctx.fillStyle=c[5];ctx.font=`${c[4]}px monospace`;ctx.textBaseline='top';ctx.fillText(c[3],c[1],c[2],drawing.width);break;
  }
}
