import {validateBotEmbed,type BotEmbedNode,type BotEmbedField} from './bot-embed';
const record=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v);
/** Adapt the host-validated bounded form to the existing renderer; no scripts. */
export function centralBotForm(value:unknown,revision:string,controls:readonly {actionId:string;permissions:number}[]):BotEmbedNode {
  if(!record(value)||value['format']!=='pulchra.bot-form.v1'||typeof value['title']!=='string'||!record(value['fields'])||!record(value['values'])||Object.keys(value['fields']).length>32||controls.length>32)throw Error('Invalid central bot form.');
  const node=(tag:string,text='',extra:Partial<BotEmbedNode>={}):BotEmbedNode=>({tag,text:tag==='text'?text:'',styles:{},command:null,arguments:{},children:tag!=='text'&&text?[{tag:'text',text,styles:{},command:null,arguments:{},children:[]}]:[],...extra});
  const children:BotEmbedNode[]=[node('p',value['title'])];
  for(const [name,input] of Object.entries(value['fields'])){
    if(!record(input)||typeof input['required']!=='boolean')throw Error('Invalid central bot field.');
    const saved=value['values'][name];let tag='input';let field:BotEmbedField={name,label:name,required:input['required'],...(saved!==undefined&&saved!==null?{value:saved as string|number|boolean}:{})};
    switch(input['kind']){
      case 'text':field={...field,kind:'text',max_length:input['maxLength'] as number};break;
      case 'boolean':field={...field,kind:'checkbox'};break;
      case 'integer':field={...field,kind:'number',min:input['min'] as number,max:input['max'] as number};break;
      case 'select':if(!Array.isArray(input['options']))throw Error('Invalid choices.');tag='select';field={...field,options:input['options'].map(value=>({label:value,value}))};break;
      default:throw Error('Unsupported central bot field.');
    }
    children.push(node(tag,'',{field}));
  }
  for(const control of controls){if(!/^action_[a-z2-7]{51}[aq]$/.test(control.actionId)||!Number.isSafeInteger(control.permissions)||control.permissions<0)throw Error('Invalid central bot control.');children.push(node('button','Submit',{action:{id:control.actionId,required_permissions:String(control.permissions)}}));}
  return validateBotEmbed(node('div','',{revision,children}));
}


async function decodeCardTree(encoded:string):Promise<Record<string,unknown>>{
  if(encoded.length>16384)throw Error('Invalid bot card size.');
  const bytes=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0));
  const reader=new Response(bytes).body!.pipeThrough(new DecompressionStream('gzip')).getReader();
  const chunks:Uint8Array<ArrayBuffer>[]=[];
  let size=0;
  try{
    for(;;){
      const result=await reader.read();
      if(result.done)break;
      size+=result.value.length;
      if(size>512*1024){await reader.cancel();throw Error('Invalid expanded bot card size.');}
      chunks.push(new Uint8Array(result.value));
    }
  }finally{reader.releaseLock();}
  const expanded=new Uint8Array(size);
  let offset=0;for(const chunk of chunks){expanded.set(chunk,offset);offset+=chunk.length;}
  const payload:unknown=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(expanded));
  if(!record(payload)||!record(payload['tree']))throw Error('Invalid bot card.');
  return payload['tree'];
}

// Identical cards are common in bot feeds. Share only the decoded template,
// scoped to this read. Revisions and signed controls are checked on every use.
export function cardPresentationReader():typeof centralCardPresentation {
  let recent:{encoded:string; tree:ReturnType<typeof decodeCardTree>} | undefined;
  return async (encoded,revision,controls)=>{
    if(recent?.encoded!==encoded)recent={encoded,tree:decodeCardTree(encoded)};
    return checkedCardTree(await recent.tree,revision,controls);
  };
}

export async function centralCardPresentation(encoded:string,revision:string,controls:readonly {actionId:string;permissions:number}[]):Promise<BotEmbedNode|null>{
  return checkedCardTree(await decodeCardTree(encoded),revision,controls);
}

function checkedCardTree(raw:Record<string,unknown>,revision:string,controls:readonly {actionId:string;permissions:number}[]):BotEmbedNode|null{
  const tree=validateBotEmbed({...raw,revision});
  const permissions=new Map(controls.map(c=>[c.actionId,String(c.permissions)]));
  let awaitingControls=false;
  function check(node:BotEmbedNode){
    if(node.script_authorized||node.command||node.events||node.viewer_state)throw Error('Unexpected executable bot card content.');
    if(node.action && permissions.get(node.action.id)!==node.action.required_permissions)awaitingControls=true;
    node.children.forEach(check);
  }
  check(tree);
  return awaitingControls?null:tree;
}
