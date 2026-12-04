import {centralInviteUri} from './central-invite-uri';
import {TestBed} from '@angular/core/testing';
import {BROWSER_FILE_SAVE,BROWSER_FILE_SELECT} from './browser-files';
import {SdkPrototypeClient,PrototypeBoundaryError} from './sdk-prototype-client';
import {SDK_REQUEST} from './standard-library-bridge';
import {CommunityImageCropService} from './community-image-crop';


describe('browser image and setup file adapters', () => {
  // jsdom's File lacks Blob.arrayBuffer/text; provide those standard browser methods.
  function file(content:string | Uint8Array,name:string,type=''):File {
    const bytes=typeof content==='string' ? new TextEncoder().encode(content) : new Uint8Array(content);
    return Object.assign(new File([bytes],name,{type}),{
      arrayBuffer:async()=>bytes.buffer.slice(bytes.byteOffset,bytes.byteOffset+bytes.byteLength),
      text:async()=>new TextDecoder().decode(bytes),
    });
  }
  function setup(file: File | null, reply: unknown={outcome:'completed'}) {
    const select=vi.fn(async()=>file), save=vi.fn();
    const invoke=vi.fn(async(_command: string,_body: unknown)=>(reply));
    const crop=vi.fn(async (image: File): Promise<Blob | null> => image);
    TestBed.configureTestingModule({providers:[SdkPrototypeClient,
      {provide:BROWSER_FILE_SELECT,useValue:select},{provide:BROWSER_FILE_SAVE,useValue:save},
      {provide:SDK_REQUEST,useValue:invoke}]});
    TestBed.overrideProvider(CommunityImageCropService,{useValue:{prepare:crop}});
    return {client:TestBed.inject(SdkPrototypeClient),select,save,invoke,crop};
  }
  it('keeps selected image bytes in the frontend until the branding save',async()=>{
    const {client,invoke}=setup(file('image','photo.png','image/png'));
    expect(await client.pickCommunityImage('avatar')).toEqual({kind:'selected',content_base64:'aW1hZ2U=',preview_data_url:'data:image/png;base64,aW1hZ2U='});
    expect(invoke).not.toHaveBeenCalled();
  });
  it('cancels file selection without a host mutation',async()=>{
    const {client,invoke}=setup(null);
    const preparing = vi.fn();
    expect(await client.pickCommunityImage('avatar', preparing)).toEqual({kind:'cancelled'});
    expect(preparing).not.toHaveBeenCalled();
    expect(await client.importInvitation()).toBeNull();
    expect(invoke).not.toHaveBeenCalled();
  });
  it('uses the prepared crop bytes and treats crop dismissal as cancellation', async () => {
    const {client,crop,invoke}=setup(file('original','photo.jpg','image/jpeg'));
    crop.mockResolvedValueOnce(file('crop','crop.png','image/png'));
    expect(await client.pickCommunityImage('avatar')).toEqual({kind:'selected',content_base64:'Y3JvcA==',preview_data_url:'data:image/png;base64,Y3JvcA=='});
    crop.mockResolvedValueOnce(null);
    expect(await client.pickCommunityImage('avatar')).toEqual({kind:'cancelled'});
    expect(invoke).not.toHaveBeenCalled();
  });
  it('prepares banners using the banner crop', async () => {
    const {client,crop}=setup(file('banner','banner.jpg','image/jpeg'));
    expect((await client.pickCommunityImage('banner')).kind).toBe('selected');
    expect(crop).toHaveBeenCalledWith(expect.any(File),'banner');
  });
  it('starts preparation only after the file chooser returns an image', async () => {
    const {client,select} = setup(null);
    let choose!: (value: File | null) => void;
    select.mockReturnValueOnce(new Promise<File | null>(resolve => { choose = resolve; }));
    const preparing = vi.fn();
    const result = client.pickCommunityImage('avatar', preparing);
    expect(preparing).not.toHaveBeenCalled();
    choose(file('image', 'photo.png', 'image/png'));
    expect((await result).kind).toBe('selected');
    expect(preparing).toHaveBeenCalledOnce();
  });
  it('reads an invitation URI without approving or joining automatically',async()=>{
    const uri=centralInviteUri({scopeId:'scope_'+'a'.repeat(52),inviteId:'invite_'+'b'.repeat(51)+'a',serverUrl:'https://central.example',networkId:'01'.repeat(32),token:btoa('a'.repeat(32)),previewCapability:btoa('b'.repeat(32))});
    const {client,invoke}=setup(file(uri+'\n','invitation.txt','text/plain'));
    expect(await client.importInvitation()).toBe(uri);
    expect(invoke).not.toHaveBeenCalled();
  });
  it('rejects an unrelated file before contacting the host',async()=>{
    const {client,invoke}=setup(file('https://example.com','invite.txt','text/plain'));
    await expect(client.importInvitation()).rejects.toBeInstanceOf(PrototypeBoundaryError);
    expect(invoke).not.toHaveBeenCalled();
  });
});
