import {signal} from '@angular/core';
import {MessageBoardService} from './message-board.service';
import {accountTransition} from './standard-library-bridge';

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
    centralTyping:signal(new Set()),
    centralHistory:{scope:'a',session:accountTransition,before:'3'},
    v05PostRows:signal([]),v05MemberRows:signal([]),v05PinRows:signal([]),v05ReactionRows:signal([]),
    commandAttributions:signal(new Map()),botEmbeds:signal(new Map()),
    anonymous:{select:vi.fn(),acceptMessages:vi.fn()},
    watchCentralMessages:vi.fn(),refreshMessages:vi.fn().mockResolvedValue(undefined),
  });
  return board;
}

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

it('evicts least recently visited pages by count and byte budget',()=>{
  const board=fixture(),page=board.captureMessagePage('session');
  for(let i=0;i<21;i++)board.messagePages.set(String(i),{...page,bytes:100});
  board.trimMessagePages();
  expect(board.messagePages.size).toBe(20);expect(board.messagePages.has('0')).toBe(false);
  board.messagePages.set('large',{...page,bytes:32*1024*1024});board.trimMessagePages();
  expect([...board.messagePages.keys()]).toEqual(['large']);
  board.messagePages.set('oversize',{...page,bytes:32*1024*1024+1});board.trimMessagePages();
  expect(board.messagePages.size).toBe(0);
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
