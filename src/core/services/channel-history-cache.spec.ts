import {signal} from '@angular/core';
import {MessageBoardService} from './message-board.service';
import {accountTransition} from './standard-library-bridge';
import {CentralHostError} from '@pulchra/standard-library/browser';

function fixture(){
  const board=Object.create(MessageBoardService.prototype);
  const channels=signal(['a','b','c'].map(channelID=>({channelID,name:channelID,permissions:1})));
  const selected=signal('a');
  Object.assign(board,{
    boardChannels:channels,selectedChannelID:selected,selectedChannel:()=>channels().find(row=>row.channelID===selected()),
    boardSession:()=> 'session',ui:{unlocked:()=>true,view:{lock:()=>({phase:'unlocked'})}},
    dismissedNsfwID:signal(null),pendingNsfwID:signal(null),nsfwAdmission:signal(null),
    messagePages:new Map(),communityViews:new Map(),channelVisits:new Map(),messageRefreshGeneration:0,messagePageCount:1,
    loadedMessagesChannelID:'a',loadedMessagesSession:'session',messagesNeedRefresh:false,messageMetadataReady:true,
    messageLoadStateValue:signal('ready'),hasOlderMessages:signal(true),olderMessagesLoading:signal(false),olderMessagesError:signal(null),
    centralMessages:signal([{channelID:'a',messageID:'post-a',message:'Already loaded'}]),centralAnonymous:[],centralThrough:'7',
    centralTyping:signal(new Set()),centralPinEvents:signal([]),
    centralHistory:{scope:'a',session:accountTransition,before:'3'},
    v05PostRows:signal([]),v05MemberRows:signal([]),v05PinRows:signal([]),v05ReactionRows:signal([]),
    commandAttributions:signal(new Map()),botEmbeds:signal(new Map()),
    anonymous:{select:vi.fn(),acceptMessages:vi.fn()},
    watchCentralMessages:vi.fn(),refreshMessages:vi.fn().mockResolvedValue(undefined),
  });
  return board;
}

it('opens the December 22 page after a denied sync and multiple grant scans past December 16',async()=>{
  const board=fixture();
  const refresh=vi.fn()
    .mockResolvedValueOnce({status:'pending_client_grant',cursor:'7',grantScan:'11'})
    .mockResolvedValueOnce({status:'pending_client_grant',cursor:'7',grantScan:'15'})
    .mockResolvedValueOnce({cursor:'11',hasMore:true})
    .mockResolvedValueOnce({cursor:'15',hasMore:false});
  const message={
    sync:vi.fn().mockRejectedValue(Object.assign(new CentralHostError('rejected'),{status:403})),
    history:vi.fn().mockResolvedValue({messages:[{text:'December 22'}],localThrough:'15'})
  };
  Object.assign(board,{
    readHost:()=>({history:{refresh},message}),channelScope:()=> 'community',
    conversationChannel:()=>null,
    channelMessages:async (_id:string,rows:{text:string}[])=>rows.map(row=>({message:row.text})),
    reconcileSentMessages:vi.fn(),refreshUnreadCounts:vi.fn(),schedulePreload:vi.fn(),
    anonymous:{...board.anonymous,invalidateMessages:vi.fn()}
  });
  await board.loadChannelHistory(true);
  expect(refresh).toHaveBeenCalledTimes(4);
  expect(board.centralMessages()).toEqual([{message:'December 22'}]);
  expect(board.watchCentralMessages).toHaveBeenCalledWith('a','15');
});

it('opens local history and resumes live catch-up if the login sync is unavailable',async()=>{
  const board=fixture();
  const message={
    sync:vi.fn().mockRejectedValue(new CentralHostError('transport')),
    history:vi.fn().mockResolvedValue({messages:[{text:'Local page'}],localThrough:'15'})
  };
  Object.assign(board,{
    prototype:{boardOpening:()=>true},readHost:()=>({message}),channelScope:()=> 'community',
    conversationChannel:()=>null,channelMessages:async (_id:string,rows:unknown[])=>rows,
    reconcileSentMessages:vi.fn(),refreshUnreadCounts:vi.fn(),schedulePreload:vi.fn()
  });
  await board.loadChannelHistory(true);
  expect(message.sync).toHaveBeenCalledOnce();
  expect(board.centralMessages()).toEqual([{text:'Local page'}]);
  expect(board.watchCentralMessages).toHaveBeenCalledWith('a','15');
});

it('stops a grant scan that wraps to the message cursor without a grant',async()=>{
  const board=fixture();
  const refresh=vi.fn()
    .mockResolvedValueOnce({status:'pending_client_grant',cursor:'7',grantScan:'11'})
    .mockResolvedValue({status:'pending_client_grant',cursor:'7',grantScan:'7'});
  board.readHost=()=>({history:{refresh}});
  await expect(board.receiveChannelHistory('a')).rejects.toThrow(/awaiting a key grant/);
  expect(refresh).toHaveBeenCalledTimes(2);
});

it('restores the current host message page and older cursor immediately and resumes events without rereading history',async()=>{
  const board=fixture();
  expect(board.selectChannel(board.boardChannels()[1])).toBe(true);
  expect(board.centralMessages()).toEqual([]);
  expect(board.selectChannel(board.boardChannels()[0])).toBe(true);
  expect(board.centralMessages().map((row:any)=>row.message)).toEqual(['Already loaded']);
  expect(board.messageLoadStateValue()).toBe('ready');
  expect(board.centralHistory.before).toBe('3');
  expect(board.hasOlderMessages()).toBe(true);
  await board.ensureMessages();
  expect(board.refreshMessages).not.toHaveBeenCalled();
  expect(board.watchCentralMessages).toHaveBeenCalledWith('a','7');
  await board.ensureMessages(true);
  expect(board.refreshMessages).toHaveBeenCalledTimes(1);
});

it('retains hundreds of small pages and evicts by the shared 500 MiB budget',()=>{
  const board=fixture(),page=board.captureMessagePage('session');
  for(let i=0;i<300;i++)board.messagePages.set(String(i),{...page,bytes:100});
  board.trimMessagePages();
  expect(board.messagePages.size).toBe(300);
  board.messagePages.set('large',{...page,bytes:500*1024*1024});board.trimMessagePages();
  expect([...board.messagePages.keys()]).toEqual(['large']);
  board.messagePages.set('oversize',{...page,bytes:500*1024*1024+1});board.trimMessagePages();
  expect(board.messagePages.size).toBe(0);
});

it('includes community metadata in the global budget and counts shared pages once',()=>{
  const board=fixture(),page={...board.captureMessagePage('session'),bytes:200*1024*1024};
  board.messagePages.set('a',page);
  board.communityViews.set('old',{bytes:100*1024*1024,page,pages:new Map([['a',page]])});
  board.communityViews.set('new',{bytes:100*1024*1024,page,pages:new Map()});
  board.trimMessagePages();
  expect(board.communityViews.size).toBe(2);
  board.messagePages.set('b',{...page,bytes:150*1024*1024});
  board.trimMessagePages();
  expect([...board.communityViews.keys()]).toEqual(['new']);
  expect(board.messagePages.size).toBe(2);
});

it('accounts for retained metadata, maps, and message presentation objects',()=>{
  const board=fixture(),before=board.captureMessagePage('session').bytes;
  board.v05MemberRows.set([{profile_id:'member',name:'x'.repeat(10000)}]);
  expect(board.captureMessagePage('session').bytes).toBeGreaterThan(before+20000);
});

it('does not restore a different account session or locked content',()=>{
  for(const locked of [false,true]){
    const board=fixture(),page=board.captureMessagePage(locked?'session':'previous-account');
    board.messagePages.set('b',page);
    if(locked)board.ui.view.lock=()=>({phase:'locked'});
    board.selectChannel(board.boardChannels()[1]);
    expect(board.centralMessages()).toEqual([]);expect(board.messageLoadStateValue()).toBe('loading');
  }
});

it('cancels optional warmup on navigation and does not preload NSFW channels',()=>{
  vi.useFakeTimers();
  try{
    const board=fixture();board.channelVisits.set('b',4);
    board.schedulePreload();expect(vi.getTimerCount()).toBe(1);
    board.selectChannel(board.boardChannels()[2]);expect(vi.getTimerCount()).toBe(0);
    const read=new AbortController();board.preloadRead=read;board.cancelPreload();expect(read.signal.aborted).toBe(true);
    board.boardChannels.set([{channelID:'b',name:'b',permissions:1,nsfw:true}]);
    board.schedulePreload();expect(vi.getTimerCount()).toBe(0);
  }finally{vi.useRealTimers();}
});

it('preloads a popular channel without selecting it or writing a read marker, then opens its cached page',async()=>{
  vi.useFakeTimers();
  try{
    const board=fixture();board.channelVisits.set('b',3);
    const host={message:{sync:vi.fn().mockResolvedValue({hasMore:false}),history:vi.fn().mockResolvedValue({messages:[],localThrough:'8',nextBefore:null})},readState:{set:vi.fn()}};
    board.readHost=()=>host;board.channelMessages=vi.fn().mockResolvedValue([{channelID:'b',messageID:'post-b',message:'Preloaded'}]);
    board.schedulePreload();
    expect(host.message.sync).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(750);
    expect(host.message.history).toHaveBeenCalledTimes(1);
    expect(board.selectedChannelID()).toBe('a');expect(host.readState.set).not.toHaveBeenCalled();
    board.selectChannel(board.boardChannels()[1]);await board.ensureMessages();
    expect(board.centralMessages()[0].message).toBe('Preloaded');
    expect(board.refreshMessages).not.toHaveBeenCalled();
    expect(board.watchCentralMessages).toHaveBeenCalledWith('b','8');
  }finally{vi.clearAllTimers();vi.useRealTimers();}
});

it('shares the authorized login icon read once and rechecks access on later visits',async()=>{
  const board=fixture();
  const contentPiece=vi.fn(async(fileId:string,index:number)=>({fileId,index,totalPieces:1,plaintextBytes:1,
    filename:'icon.png',mimeType:'image/png',contentBase64:btoa('x')}));
  Object.assign(board,{loginIcons:new Map(),imageCache:new Map(),imageCacheBytes:0,isChannelIcon:()=>true,
    messages:()=>[],centralPins:()=>[],readHost:()=>({file:{contentPiece}}),canOpenChannel:()=>true});
  let done!:()=>void;
  const ready=new Promise<void>(resolve=>{done=resolve;});
  const channels=[{channelID:'a',mediaID:'animated',stillMediaID:'still'},{channelID:'b',mediaID:'other'}];
  board.prepareLoginIcons(channels,()=>true,ready);
  board.prepareLoginIcons(channels,()=>true,ready);
  expect(contentPiece).toHaveBeenCalledTimes(2);
  const load=()=>board.readAuthorizedMedia('a','still',false,()=>{},false,()=>{});
  expect((await load()).bytes[0]).toBe(120);
  expect(contentPiece).toHaveBeenCalledTimes(2);
  done();await ready;
  expect(board.loginIcons.size).toBe(0);
  await load();
  expect(contentPiece).toHaveBeenCalledTimes(3);
});

it('reuses image bytes after authorization without sharing mutable buffers with views',async()=>{
  const board=fixture(),size=1024*1024+1;
  Object.assign(board,{imageCache:new Map(),imageCacheBytes:0,stagedAttachments:new Map(),stagedIcons:new Map(),isChannelIcon:()=>false,
    messages:()=>[{channelID:'a',state:'ready',attachmentIDs:['image']}],centralPins:()=>[]});
  const contentPiece=vi.fn(async(fileId:string,index:number)=>({fileId,index,totalPieces:2,plaintextBytes:size,filename:'image.png',mimeType:'image/png',
    contentBase64:index===0?btoa('x'.repeat(1024*1024)):btoa('y')}));
  board.readHost=()=>({file:{contentPiece}});
  const load=()=>board.readAuthorizedMedia('a','image',false,()=>{},false,()=>{});
  const first=await load();expect(contentPiece).toHaveBeenCalledTimes(2);
  first.bytes.fill(0);
  const second=await load();expect(contentPiece).toHaveBeenCalledTimes(3);
  expect(second.bytes[0]).toBe(120);expect(second.bytes[size-1]).toBe(121);
  expect(board.imageCacheBytes).toBe(size);
  board.clearImageCache();expect(board.imageCache.size).toBe(0);expect(board.imageCacheBytes).toBe(0);
  expect(second.bytes[0]).toBe(120);
});


it('shows ordinary messages in order while the bot card is pending', async () => {
  const board = fixture();
  let resolveCard!: (embed: object) => void;
  const card = new Promise<object>(resolve => resolveCard = resolve);
  board.centralMessage = (_scope: string, row: {text: string}) => ({message: row.text});
  board.botCommands = {publicCardReader: () => () => card};
  const preview = vi.fn();
  const done = board.channelMessages('a', [
    {text: 'Before'},
    {text: '{"format":"pulchra.bot-form.v1","title":"Card"}'},
    {text: 'After'},
  ], new AbortController().signal, preview);
  expect(preview).toHaveBeenCalledWith([
    {message: 'Before'}, {message: '', pendingBotCard: true}, {message: 'After'},
  ]);
  const embed = {tag: 'text', text: 'Card'};
  resolveCard(embed);
  expect(await done).toEqual([
    {message: 'Before'}, {message: '', embed, botReplyScope: 'a'}, {message: 'After'},
  ]);
});

it('starts a changed card before newer unchanged cards on a live board',async()=>{
  const board=fixture(), read=vi.fn(async(row:{objectRevision:string})=>({revision:row.objectRevision}));
  board.botCommands={publicCardReader:()=>read};
  board.centralMessage=(_scope:string,row:{operationId:string})=>({messageID:row.operationId});
  const rows=Array.from({length:8},(_,i)=>({operationId:String(i),objectRevision:i===0?'2':'1',
    text:'{"format":"pulchra.bot-form.v1","title":"Game"}'}));
  board.centralMessages.set(rows.map(row=>({messageID:row.operationId,botReplyScope:'a',embed:{revision:'1'}})));
  const result=await board.channelMessages('a',rows,new AbortController().signal);
  expect(read.mock.calls[0][0]).toBe(rows[0]);
  expect(result[0].embed.revision).toBe('2');
  expect(result[7].messageID).toBe('7');
});

it('displays a completed recent card while an older card is still waiting', async () => {
  const board = fixture();
  let release!: () => void;
  const delayed = new Promise<void>(resolve => release = resolve);
  const read = vi.fn(async (row: {id: number}) => {
    if (row.id === 0) await delayed;
    return {text: String(row.id)};
  });
  board.centralMessage = (_scope: string, row: {id: number}) => ({messageID: String(row.id), message: ''});
  board.botCommands = {publicCardReader: () => read};
  const rows = Array.from({length: 7}, (_, id) => ({id, text: '{"format":"pulchra.bot-form.v1","title":"Test"}'}));
  const progress = vi.fn();
  const done = board.channelMessages('a', rows, new AbortController().signal, progress);
  try {
    expect(read.mock.calls.slice(0, 4).map(([row]) => row.id)).toEqual([6, 5, 4, 3]);
    await vi.waitFor(() => {
      const displayed = progress.mock.lastCall?.[0];
      expect(displayed?.[0]?.pendingBotCard).toBe(true);
      expect(displayed?.[6]?.embed?.text).toBe('6');
    });
  } finally {
    release();
    await done;
  }
  expect((await done).map((message: {messageID: string}) => message.messageID)).toEqual(rows.map(row => String(row.id)));
});
