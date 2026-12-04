import {embedIdent} from './bot-embed-style';

const states = new Set('hover active focus focus-visible focus-within enabled disabled checked indeterminate required optional invalid valid placeholder-shown open first-child last-child only-child empty'.split(' '));
const pseudoElements = new Set(['before','after','placeholder','selection']);
export const embedClass = (s: string) => /^[a-zA-Z0-9_.:/%()[\]!+\-]{1,128}$/.test(s);
export function localEmbedAttribute(name: string): boolean {
  return ['type','disabled','role','open','class'].includes(name) || /^(?:aria|data)-[a-z][a-z0-9-]*$/.test(name) && !name.startsWith('data-embed-') && !['data-bot', 'data-command', 'data-action', 'data-args', 'data-events', 'data-field', 'data-image', 'data-canvas', 'data-presentation', 'data-motion', 'data-id', 'data-visible-when', 'data-value-revision'].includes(name);
}
export function embedContainerCondition(s: string): boolean {
  const parts=s.split(' and ');
  return parts.length <= 4 && parts.every(p => {
    const m=/^\(\s*(min|max)-(width|height)\s*:\s*([0-9]+)px\s*\)$/.exec(p.trim());
    return !!m && Number(m[3]) > 0 && Number(m[3]) <= 640;
  });
}
export function embedContainerMatches(s: string, host: HTMLElement): boolean {
  return s.split(' and ').every(p => {
    const m=/^\(\s*(min|max)-(width|height)\s*:\s*([0-9]+)px\s*\)$/.exec(p.trim())!;
    const size = m[2] === 'width' ? host.clientWidth : host.clientHeight;
    return m[1] === 'min' ? size >= Number(m[3]) : size <= Number(m[3]);
  });
}
/** Returns a scoped selector, or undefined. Functional selectors share this parser. */
export function embedSelector(source: string): string | undefined {
  if (!source || new TextEncoder().encode(source).length > 2048 || /[\\\u0000-\u001f\u007f-\u009f]/.test(source)) return undefined;
  let i = 0, work = 0;
  const word = () => {const m = /^[a-zA-Z_][a-zA-Z0-9_-]*/.exec(source.slice(i)); if (!m || !embedIdent(m[0])) return ''; i += m[0].length; return m[0];};
  const spaces = () => {const start=i; while (source[i] === ' ') i++; return i > start;};
  const parse = (depth: number, relative = false, inHas = false): string | undefined => {
    if (depth > 8) return undefined;
    const list: string[] = [];
    do {
      spaces(); let out = '', compound = false, terminal = false;
      if (relative && ['>','+','~'].includes(source[i])) {out += source[i++]; spaces();}
      while (i < source.length && source[i] !== ')' && source[i] !== ',') {
        if (++work > 256) return undefined;
        const c = source[i];
        if (terminal) return undefined;
        if (c === '*' && !compound) {out += '*'; i++; compound=true;}
        else if (c === '#' || c === '.') {
          i++; const name=word(); if (!name) return undefined;
          out += c === '#' ? `[data-embed-id="${name}"]` : `.${name}`; compound=true;
        } else if (c === '[') {
          i++; spaces(); const name=word(); if (!localEmbedAttribute(name)) return undefined;
          out += `[${name}`; spaces();
          if (source[i] !== ']') {
            const op=/^(?:[~|^$*]?=)/.exec(source.slice(i)); if (!op) return undefined;
            out+=op[0]; i+=op[0].length; spaces();
            if (source[i] === '"' || source[i] === "'") {
              const quote=source[i++], start=i; while(i<source.length && source[i]!==quote) i++;
              if(i===source.length) return undefined; out += quote+source.slice(start,i++)+quote;
            } else {const value=word(); if(!value)return undefined;out+=value;}
            spaces();
          }
          if(source[i++]!==']')return undefined;out+=']';compound=true;
        } else if(c===':') {
          i++; const element=source[i]===':'; if(element)i++;
          const name=word(); if(!name)return undefined;
          if(element) {if(depth || !pseudoElements.has(name))return undefined;out+=`::${name}`;terminal=true;}
          else if(['not','is','where','has'].includes(name)) {
            if(source[i++]!=='(' || name==='has' && inHas)return undefined;
            const inner=parse(depth+1,name==='has',inHas||name==='has');
            if(!inner || source[i++]!==')')return undefined;out+=`:${name}(${inner})`;
          } else if(name==='nth-child') {
            if(source[i++]!=='(')return undefined; const end=source.indexOf(')',i);if(end<0)return undefined;
            const n=source.slice(i,end).trim();
            if(!/^(?:odd|even|[+-]?[0-9]+|[+-]?(?:[0-9]+)?n(?:\s*[+-]\s*[0-9]+)?)$/.test(n))return undefined;
            out+=`:nth-child(${n})`;i=end+1;
          } else {if(!states.has(name))return undefined;out+=`:${name}`;}
          compound=true;
        } else if(!compound) {const name=word();if(!name)return undefined;out+=name;compound=true;}
        else return undefined;
        const whitespace=spaces();
        if(['>','+','~'].includes(source[i])) {
          if(terminal)return undefined;out+=` ${source[i++]} `;spaces();compound=false;
        } else if(whitespace && i<source.length && source[i]!==')' && source[i]!==',') {out+=' ';compound=false;}
      }
      if(!compound)return undefined;list.push(out);
      if(source[i]!==',')break;i++;
    } while(i<source.length);
    if(source[i-1]===',')return undefined;
    return list.join(', ');
  };
  const result=parse(0);return result && i===source.length ? result : undefined;
}
