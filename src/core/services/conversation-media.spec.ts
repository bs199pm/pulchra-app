import {TestBed} from '@angular/core/testing';
import {Subject} from 'rxjs';
import {ApiService} from './api.service';
import {MediaService} from './media.service';
import {ProtocolMediaTransferService} from './protocol-media-transfer.service';
import {ChannelMediaTabComponent} from '../../shared/components/channel-display/channel-media-tab/channel-media-tab';

describe('DM media gallery', () => {
  const scope = 'scope_' + 'a'.repeat(52);
  const owner = 'pid_' + 'a'.repeat(52);
  const file = 'blob_' + 'a'.repeat(52);
  const operation = 'op_' + 'a'.repeat(52);
  afterEach(() => {window.dispatchEvent(new Event('pagehide')); vi.unstubAllGlobals();});

  function setup(hasMedia: boolean, attachments = [file]) {
    vi.stubGlobal('pulchraDesktop', {hostOrigin: 'http://127.0.0.1:43210', hostToken: 'b'.repeat(64)});
    const message = {sequence:'2', operationId:operation, acceptedAtMs:1700000000000, authorIdentity:owner,
      authorDevice:'pdev_'+'a'.repeat(52), anonymous:false, anonymousOwned:false, attachments,
      keyEpoch:1, lastReactionSequence:null, objectRevision:'1', text:''};
    vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
      const path = new URL(url).pathname;
      let result;
      if (path === '/v1/messages/history') {
        const {scopeId, before} = JSON.parse(String(init?.body));
        expect(scopeId).toBe(scope);
        result = {scopeId, messages:hasMedia && before === '3' ? [message] : [],
          nextBefore:hasMedia && !before ? '3' : null, localThrough:'4', coverage:'local_verified_records',
          serverHistoryComplete:false, maxRowsOpened:100};
      } else if (path === '/v1/server/session') {
        result = {authenticated:true,expiresAt:'9999999999',identityId:owner,deviceId:message.authorDevice};
      } else {
        const fileId = path.split('/')[3];
        expect(attachments).toContain(fileId);
        expect(path).toBe('/v1/files/'+fileId+'/description');
        result = {fileId, scopeId:scope, filename:'photo.png', mimeType:'image/png', plaintextBytes:5};
      }
      return Response.json(result);
    }));
    TestBed.configureTestingModule({providers:[
      {provide:ApiService,useValue:{sessionToken:()=>'test',sessionChanged:new Subject(),get:()=>{throw Error('Unsupported profile operation');}}},
      {provide:ProtocolMediaTransferService,useValue:{}},
      {provide:MediaService,useFactory:()=>new MediaService()},
    ]});
    return TestBed.inject(MediaService);
  }
  it('loads an empty DM gallery', async () => {
    const service = setup(false);
    expect(await service.APILoadChannelMediaPage(scope)).toEqual({items:[],cursor:null});
    expect(service.hasLoadedChannelMedia(scope)).toBe(true);
    const tab = TestBed.createComponent(ChannelMediaTabComponent);
    tab.componentRef.setInput('mediaLoaded', service.hasLoadedChannelMedia(scope));
    await tab.whenStable();
    expect(tab.nativeElement.textContent).toContain('No media yet');
  });
  it('continues within a message when its attachments span two pages', async () => {
    const second = 'blob_' + 'b'.repeat(51) + 'a';
    const service = setup(true, [file, second]);
    const page = await service.APILoadChannelMediaPage(scope, {limit:1});
    expect(page.items.map(item => item.mediaID)).toEqual([file]);
    expect(page.cursor).toBeTruthy();
    const last = await service.APILoadChannelMediaPage(scope, {limit:1, cursor:page.cursor!});
    expect(last.cursor).toBeNull();
    expect(service.getChannelMediaItems(scope).map(item => item.mediaID)).toEqual([file, second]);
  });
  it('finds an image in older history and links it to its message', async () => {
    const service = setup(true);
    await service.APILoadChannelMediaPage(scope);
    expect(service.getChannelMediaItems(scope)).toMatchObject([{mediaID:file, messageID:operation,
      channelID:scope, userID:owner, isOwnMessage:true, mimeType:'image/png', createdAt:1700000000}]);
  });
});
