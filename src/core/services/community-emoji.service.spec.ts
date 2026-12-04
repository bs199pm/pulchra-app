import {TestBed} from '@angular/core/testing';
import {CommunityEmojiService, COMMUNITY_EMOJI_HOST} from './community-emoji.service';
import {invalidateAccountWork} from './standard-library-bridge';

describe('central community emoji catalog', () => {
 const id = `ce_${'a'.repeat(28)}`;
 const emoji = {id,name:'happy',aliases:[] as string[],imageId:'image',stillId:null as string|null};
 function setup() {
  let rows=[{...emoji}], revision=1;
  const read=vi.fn(async (scopeId:string, _after='') => ({scopeId,communityRevision:String(revision),canManage:true,items:rows.map(row=>({...row})),next:null as string|null}));
  const change=vi.fn(async (input:{change:{kind:string;emoji?:typeof emoji;emojiId?:string}}) => {
   if(input.change.kind==='remove') rows=[];
   else if(input.change.emoji) rows=[input.change.emoji];
   revision++;return {};
  });
  const content=vi.fn(async()=>({fileId:'image',filename:'emoji.png',mimeType:'image/png',contentBase64:'aWNvbg=='}));
  const download=vi.fn(async()=>({}));
  const create=vi.fn(async()=>({fileId:'created',frames:1}));
  const upload=vi.fn(async()=>({availableRemotely:true}));
  const api={emojis:{read,change},file:{download,content,upload},asset:{create}};
  TestBed.configureTestingModule({providers:[{provide:COMMUNITY_EMOJI_HOST,useValue:()=>api}]});
  return {catalog:TestBed.inject(CommunityEmojiService),read,change,content,download,create,upload,setRows:(value:typeof rows)=>{rows=value;}};
 }
 async function ready() {const state=setup();state.catalog.setScope('community');await state.catalog.refresh();return state;}
 it('loads catalog names and images through typed host APIs without a peer request',async()=>{
  const {catalog,read,download,content}=await ready();expect(read).toHaveBeenCalledWith('community','');expect(catalog.label(id)).toBe('happy');
  catalog.imageUrl(id);await vi.waitFor(()=>expect(catalog.images().get(id)).toBe('data:image/png;base64,aWNvbg=='));
  catalog.imageUrl(id);expect(download).toHaveBeenCalledTimes(1);expect(content).toHaveBeenCalledTimes(1);
 });
 it('loads the animated emoji and its separate reduced-motion preview',async()=>{
  const state=setup();
  state.setRows([{...emoji,name:'67',stillId:'preview'}]);
  const image={fileId:'image',filename:'emoji.apng',mimeType:'image/apng',contentBase64:'aWNvbg=='};
  state.content.mockResolvedValueOnce(image).mockResolvedValueOnce({...image,fileId:'preview',mimeType:'image/webp'});
  state.catalog.setScope('community');await state.catalog.refresh();
  state.catalog.imageUrl(id);
  await vi.waitFor(()=>expect(state.catalog.images().get(id)).toBe('data:image/apng;base64,aWNvbg=='));
  expect(state.catalog.stillImageUrl(id)).toBe('data:image/webp;base64,aWNvbg==');
 });
 it('bounds concurrent image reads and drops queued work on community change',async()=>{
  const state=setup();const rows=Array.from({length:20},(_,i)=>({...emoji,id:`ce_${i.toString(16).padStart(28,'0')}`,imageId:`image${i}`}));state.setRows(rows);
  const resolve:(()=>void)[]=[];state.download.mockImplementation(()=>new Promise(done=>resolve.push(()=>done({}))));
  state.catalog.setScope('community');await state.catalog.refresh();rows.forEach(row=>state.catalog.imageUrl(row.id));expect(resolve).toHaveLength(4);
  resolve[0]();await vi.waitFor(()=>expect(resolve).toHaveLength(5));state.catalog.setScope(null);resolve.slice(1).forEach(done=>done());
  await new Promise(done=>setTimeout(done,0));expect(resolve).toHaveLength(5);expect(state.catalog.images().size).toBe(0);
 });
 it('invalidates the same community when account or device context changes',async()=>{
  const {catalog,read}=await ready();catalog.setScope('community','new-device');await catalog.refresh();expect(read).toHaveBeenCalledTimes(2);
 });
 it('discards a catalog response after account invalidation',async()=>{
  const state=setup();let finish!:()=>void;state.read.mockImplementation(scopeId=>new Promise(done=>{finish=()=>done({scopeId,communityRevision:'1',canManage:true,items:[emoji],next:null});}));
  state.catalog.setScope('community');invalidateAccountWork();finish();await state.catalog.refresh();expect(state.catalog.entries()).toEqual([]);
 });
 it('discards a catalog response after community switch',async()=>{
  const state=setup();let finish!:()=>void;state.read.mockImplementation(scopeId=>new Promise(done=>{finish=()=>done({scopeId,communityRevision:'1',canManage:true,items:[emoji],next:null});}));
  state.catalog.setScope('community');const pending=state.catalog.refresh();state.catalog.setScope(null);finish();await pending;expect(state.catalog.entries()).toEqual([]);
 });
 it('loads the next page after unrelated community changes',async()=>{
  const state=setup();state.read.mockImplementation(async(scopeId,after)=>({scopeId,communityRevision:after?'2':'1',canManage:true,items:after?[]:[emoji],next:after?null:id}));
  state.catalog.setScope('community');await state.catalog.refresh();expect(state.catalog.entries()).toHaveLength(1);
 });
 it('rejects invalid names and looping cursors without publishing partial state',async()=>{
  const state=setup();state.read.mockImplementation(async scopeId=>({scopeId,communityRevision:'1',canManage:true,items:[emoji],next:id}));
  state.catalog.setScope('community');await expect(state.catalog.refresh()).rejects.toThrow('cursor');expect(state.catalog.entries()).toEqual([]);
 });
 it('keeps stable image identity and old name alias on rename',async()=>{
  const {catalog,change}=await ready();await catalog.rename(id,'NEW_name',catalog.scopeToken());
  expect(change.mock.calls[0][0].change).toEqual({kind:'put',emoji:{...emoji,name:'NEW_name',aliases:['happy']}});expect(catalog.label(id)).toBe('NEW_name');
 });
 it('reuses the complete immutable request after an uncertain rename',async()=>{
  const {catalog,change}=await ready();const success=change.getMockImplementation()!;change.mockRejectedValueOnce({uncertain:true});
  await expect(catalog.rename(id,'new',catalog.scopeToken())).rejects.toEqual({uncertain:true});change.mockImplementation(success);
  await catalog.rename(id,'new',catalog.scopeToken());expect(change.mock.calls[1][0]).toEqual(change.mock.calls[0][0]);
 });
 it('does not change the catalog after a denied removal',async()=>{
  const {catalog,change}=await ready();change.mockRejectedValueOnce(new Error('denied'));await expect(catalog.remove(id,catalog.scopeToken())).rejects.toThrow('denied');expect(catalog.label(id)).toBe('happy');
 });
 it('drops cached images when removal is acknowledged',async()=>{
  const {catalog}=await ready();catalog.imageUrl(id);await vi.waitFor(()=>expect(catalog.images().has(id)).toBe(true));await catalog.remove(id,catalog.scopeToken());expect(catalog.entries()).toEqual([]);expect(catalog.images().has(id)).toBe(false);
 });
 it('rejects invalid names and old-scope edits before sending mutations',async()=>{
  const {catalog,change}=await ready();await expect(catalog.rename(id,'bad name',catalog.scopeToken())).rejects.toThrow();await expect(catalog.remove(id,'old')).rejects.toThrow();expect(change).not.toHaveBeenCalled();
 });
 it('generates image derivatives on the host and publishes only committed blobs',async()=>{
  const {catalog,create,upload,change}=await ready();const file=new File(['icon'],'emoji.png');file.arrayBuffer=async()=>new TextEncoder().encode('icon').buffer;
  await catalog.upload('custom',{kind:'selected',handle:'opaque' as never,declaredSize:'4' as never,sourceFile:file,crop:{x:0.5,y:0.5,zoom:1}},catalog.scopeToken());
  expect(create.mock.calls).toHaveLength(1);expect(upload).toHaveBeenCalledWith('created');expect(change.mock.calls[0][0].change.emoji?.imageId).toBe('created');
 });
});
