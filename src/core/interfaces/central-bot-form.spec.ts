import {centralBotForm,cardPresentationReader} from './central-bot-form';
import {botEmbedControls,validBotEmbedValue} from './bot-embed';
const form={format:'pulchra.bot-form.v1',title:'Private form',fields:{note:{kind:'text',required:false,maxLength:128},enabled:{kind:'boolean',required:true},count:{kind:'integer',required:true,min:0,max:5},choice:{kind:'select',required:true,options:['yes','no']}},values:{note:''}};
describe('central bot forms use retained helpers',()=>{
 it('maps four native field types and ordered revisions without scripts',()=>{const tree=centralBotForm(form,'2',[{actionId:'action_'+'a'.repeat(52),permissions:0}]);const controls=botEmbedControls(tree);expect(controls.fields).toHaveLength(4);expect(controls.buttons).toHaveLength(1);expect(tree.script).toBeUndefined();expect(tree.revision).toBe('2');expect(validBotEmbedValue('input',controls.fields[0].field!,'')).toBe(true);expect(validBotEmbedValue('input',controls.fields[2].field!,99)).toBe(false);});
 it('rejects unsafe field names and unbounded revisions',()=>{expect(()=>centralBotForm({...form,fields:{constructor:{kind:'boolean',required:false}}},'1',[])).toThrow();expect(()=>centralBotForm(form,'100',[])).toThrow();});

 it('requires a signed control at the displayed revision before rendering a rich button',async()=>{
   const action={actionId:'action_'+'a'.repeat(52),permissions:0};
   const tree=centralBotForm({...form,fields:{},values:{}},'1',[action]);
   const blob=new Response(JSON.stringify({tree})).body!.pipeThrough(new CompressionStream('gzip'));
   const encoded=btoa(String.fromCharCode(...new Uint8Array(await new Response(blob).arrayBuffer())));
   const read=cardPresentationReader();
   expect((await read(encoded,'2',[action]))?.revision).toBe('2');
   expect(await read(encoded,'2',[])).toBeNull();
   expect((await read(encoded,'3',[action]))?.revision).toBe('3');
 });
});
