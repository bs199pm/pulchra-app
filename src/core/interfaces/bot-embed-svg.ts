import {reportError} from '@core/services/report-error';
import policy from '../../../contracts/bot-embeds/policy.json';
import type {BotEmbedNode} from './bot-embed';

export const EMBED_SVG_NAMESPACE = 'http://www.w3.org/2000/svg';
const limits = policy.svg;
const attributes: Record<string, Record<string,string>> = limits.attributes;
const paint: Record<string,string> = limits.paint;
export const isEmbedSvg = (tag: string) => Object.hasOwn(attributes, tag);
const fail = (): never => {throw new Error('Unsupported embed drawing.');};
function number(value: string): number {
  if (value.length > 16 || !/^[+-]?(?:[0-9]+(?:\.[0-9]+)?|\.[0-9]+)$/.test(value)) return fail();
  const n = Number(value);
  if (!Number.isFinite(n) || Math.abs(n) > limits.maxCoordinate) return fail();
  return n;
}
function numbers(value: string): number[] {
  if (!value.trim()) return fail();
  return value.trim().split(/[ ,\t\r\n]+/).filter(Boolean).map(number);
}
export function embedSvgPathCommands(value: string): number {
  // Deliberately small grammar: explicit absolute commands, separated tokens.
  const tokens = value.trim().split(/[ ,\t\r\n]+/).filter(Boolean);
  if (tokens[0] !== 'M') return fail();
  let i = 0, count = 0;
  const arities: Record<string,number> = {M:2,L:2,H:1,V:1,Q:4,C:6,Z:0};
  while (i < tokens.length) {
    const command = tokens[i++];
    if (!Object.hasOwn(arities,command) || ++count > limits.maxPathCommands) return fail();
    const arity = arities[command];
    if (i + arity > tokens.length) return fail();
    for (let j = 0; j < arity; j++) number(tokens[i++]);
  }
  return count;
}
/** Only drawing attributes may be changed by a sandboxed script. */
export function validEmbedSvgAttribute(tag: string, key: string, value: string): boolean {
  if (!isEmbedSvg(tag) || value.length > 4096) return false;
  const kind = attributes[tag][key] ?? paint[key];
  if (!kind) return false;
  try {
    if (kind === 'paint') return ['none','currentColor'].includes(value) || /^#(?:[a-fA-F0-9]{3}|[a-fA-F0-9]{4}|[a-fA-F0-9]{6}|[a-fA-F0-9]{8})$/.test(value);
    if (kind === 'viewBox') {const v=numbers(value);return v.length===4 && v[2]>=1 && v[3]>=1;}
    if (kind === 'points') {const v=numbers(value);return v.length%2===0 && v.length>=(tag==='polygon'?6:4) && v.length<=limits.maxPoints*2;}
    if (kind === 'path') {embedSvgPathCommands(value);return true;}
    if (kind.includes('|')) return kind.split('|').includes(value);
    const n=number(value);
    return kind==='number' || kind==='size' && n>=0 || kind==='opacity' && n>=0 && n<=1
      || kind==='strokeWidth' && n>=0 && n<=32 || kind==='width' && n>=1 && n<=policy.maxWidth
      || kind==='height' && n>=1 && n<=policy.maxHeight;
  } catch (caughtError) {reportError(caughtError,'bot-embed-svg.ts:50');return false;}
}
export function validateEmbedSvgTree(root: BotEmbedNode): void {
  let count=0, segments=0, drawings=0;
  const visit=(node:BotEmbedNode,parent?:string) => {
    const svg=isEmbedSvg(node.tag), inside=parent!==undefined && isEmbedSvg(parent);
    if (svg) {
      if (node.tag==='svg' && ++drawings>limits.maxDrawings) return fail();
      if (++count>limits.maxNodes || (node.tag==='svg' ? inside : !inside)
        || inside && !['svg','g'].includes(parent!) || Object.keys(node.events??{}).length
        || node.motion || Object.keys(node.styles).length) return fail();
      for (const [key,value] of Object.entries(node.attributes??{})) {
        if (key==='aria-label') {if (!value.trim() || value.length>128 || /[\u0000-\u001f\u007f-\u009f]/.test(value)) return fail();}
        else if (!validEmbedSvgAttribute(node.tag,key,value)) return fail();
      }
      if (node.tag==='svg' && ['viewBox','width','height','aria-label'].some(key=>!node.attributes?.[key])) return fail();
      if (node.tag==='path' && !node.attributes?.['d'] || ['polygon','polyline'].includes(node.tag) && !node.attributes?.['points']) return fail();
      segments += node.tag==='path' ? embedSvgPathCommands(node.attributes!['d'])
        : ['polygon','polyline'].includes(node.tag) ? numbers(node.attributes!['points']).length/2 : 1;
      if (segments>limits.maxSegments) return fail();
    } else if (inside) return fail();
    node.children.forEach(child=>visit(child,node.tag));
  };
  visit(root);
}
export function createEmbedElement(document:Document,tag:string):HTMLElement|SVGElement {
  const element=isEmbedSvg(tag)?document.createElementNS(EMBED_SVG_NAMESPACE,tag):document.createElement(tag);
  if (tag==='svg') {element.setAttribute('role','img');element.setAttribute('focusable','false');}
  return element;
}
