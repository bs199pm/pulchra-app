import {CommunityImageCropService} from '../community-image-crop';
import {TestBed} from '@angular/core/testing';
import {vi} from 'vitest';
import {TRUSTED_OPAQUE_HANDLE_PICKER} from './opaque-handle-picker';
import {BROWSER_FILES_PICKER, BROWSER_FILE_PICKER, SDK_MEDIA_UPLOAD, provideSdkOpaqueHandlePicker} from './sdk-opaque-handle-picker';
const cropChannel = vi.fn();
const selectBrowserFiles = vi.fn();
const selectBrowserFile = vi.fn();
const uploadStandardLibraryMedia = vi.fn();

describe('standard-library attachment picker', () => {
  afterEach(() => {TestBed.resetTestingModule(); vi.resetAllMocks();});
  function picker() {
    TestBed.configureTestingModule({providers:[...provideSdkOpaqueHandlePicker(),{provide:CommunityImageCropService,useValue:{channel:cropChannel,emoji:cropChannel}},{provide:BROWSER_FILES_PICKER,useValue:selectBrowserFiles},{provide:BROWSER_FILE_PICKER,useValue:selectBrowserFile},{provide:SDK_MEDIA_UPLOAD,useValue:uploadStandardLibraryMedia}]});
    return TestBed.inject(TRUSTED_OPAQUE_HANDLE_PICKER);
  }
  it('imports selected bytes through the SDK and returns the authorized opaque handle', async () => {
    const file = new File(['content'],'note.txt',{type:'text/plain'});
    vi.mocked(selectBrowserFile).mockResolvedValue(file);
    vi.mocked(uploadStandardLibraryMedia).mockResolvedValue({kind:'selected',source_handle:`media_source05_${'a'.repeat(64)}`,
      declared_size:'7',display_name:file.name,media_type:file.type});
    const result = await picker().pickAttachment();
    expect(uploadStandardLibraryMedia).toHaveBeenCalledWith(file);
    expect(result).toEqual({kind:'selected',handle:`media_source05_${'a'.repeat(64)}`,declaredSize:'7',displayName:'note.txt',mediaType:'text/plain'});
  });
  it('does not upload after cancellation or open another picker on failure', async () => {
    const service = picker();
    vi.mocked(selectBrowserFile).mockResolvedValue(null);
    expect(await service.pickAttachment()).toEqual({kind:'cancelled'});
    expect(uploadStandardLibraryMedia).not.toHaveBeenCalled();
    vi.mocked(selectBrowserFile).mockResolvedValue(new File(['x'],'x.txt'));
    vi.mocked(uploadStandardLibraryMedia).mockRejectedValue(new Error('revoked'));
    expect(await service.pickAttachment()).toEqual({kind:'unavailable'});
    expect(selectBrowserFile).toHaveBeenCalledTimes(2);
  });
  it('accepts a bounded native WebP thumbnail for a video and rejects remote or oversized previews', async () => {
    const file = new File(['video'], 'clip.mp4', {type:'video/mp4'});
    selectBrowserFile.mockResolvedValue(file);
    const selected = {kind:'selected', source_handle:`media_source05_${'a'.repeat(64)}`,
      declared_size:'5', display_name:file.name, media_type:file.type};
    const service = picker();
    uploadStandardLibraryMedia.mockResolvedValue({...selected, preview_data_url:'data:image/webp;base64,dGVzdA=='});
    expect(await service.pickAttachment()).toEqual(expect.objectContaining({kind:'selected', previewDataUrl:'data:image/webp;base64,dGVzdA=='}));
    for (const preview_data_url of ['https://example.com/thumbnail.webp', 'data:image/webp;base64,' + 'A'.repeat(32772)]) {
      uploadStandardLibraryMedia.mockResolvedValue({...selected, preview_data_url});
      expect(await service.pickAttachment()).toEqual({kind:'unavailable'});
    }
  });
  it.each(['community-emoji', 'channel-icon'] as const)('returns the selected %s and crop without a legacy media upload', async purpose => {
    const file = new File(['image'], 'emoji.png', {type:'image/png'});
    selectBrowserFile.mockResolvedValue(file);
    uploadStandardLibraryMedia.mockResolvedValue({kind:'selected',source_handle:`media_source05_${'a'.repeat(64)}`,
      declared_size:'5',display_name:file.name,media_type:file.type});
    const image=Object.assign(new Blob(['image'],{type:'image/png'}),{arrayBuffer:async()=>new TextEncoder().encode('image').buffer});
    cropChannel.mockResolvedValue({image,crop:{x:1,y:0,zoom:2}});
    const result = await picker().pickAttachment(undefined, purpose);
    expect(uploadStandardLibraryMedia).not.toHaveBeenCalled();
    expect(result).not.toHaveProperty('handle');
    expect(result).toEqual(expect.objectContaining({crop:{x:1,y:0,zoom:2}}));
    expect(result).toEqual(expect.objectContaining({kind:'selected',sourceFile:file,previewDataUrl:'data:image/png;base64,aW1hZ2U='}));
  });
  it.each(['community-emoji','channel-icon'] as const)('does not import the original when %s cropping is cancelled', async purpose => {
    selectBrowserFile.mockResolvedValue(new File(['image'],'icon.png',{type:'image/png'}));
    cropChannel.mockResolvedValue(null);
    expect(await picker().pickAttachment(undefined,purpose)).toEqual({kind:'cancelled'});
    expect(uploadStandardLibraryMedia).not.toHaveBeenCalled();
  });
  it('uploads every selection in order and continues after a rejected file', async () => {
    const files = ['first.txt', 'bad.txt', 'last.txt'].map(name => new File(['x'], name, {type:'text/plain'}));
    selectBrowserFiles.mockResolvedValue(files);
    uploadStandardLibraryMedia.mockImplementation(async (file: File) => {
      if (file.name === 'bad.txt') throw new Error('Invalid file');
      return {kind:'selected', source_handle:`media_source05_${'a'.repeat(64)}`,
        declared_size:'1', display_name:file.name, media_type:file.type};
    });
    const jobs = await picker().pickAttachments();
    expect(uploadStandardLibraryMedia).not.toHaveBeenCalled();
    const controller = new AbortController();
    expect((await jobs[0].upload(controller.signal)).kind).toBe('selected');
    await expect(jobs[1].upload(controller.signal)).rejects.toThrow('Invalid file');
    expect((await jobs[2].upload(controller.signal)).kind).toBe('selected');
    expect(uploadStandardLibraryMedia.mock.calls.map(call => call[0])).toEqual(files);
    expect(uploadStandardLibraryMedia).toHaveBeenLastCalledWith(files[2], controller.signal, undefined);
  });
  it('does not upload when multiple selection is cancelled', async () => {
    selectBrowserFiles.mockResolvedValue([]);
    expect(await picker().pickAttachments()).toEqual([]);
    expect(uploadStandardLibraryMedia).not.toHaveBeenCalled();
  });
  it('rejects a host result containing a filesystem path instead of an opaque handle', async () => {
    vi.mocked(selectBrowserFile).mockResolvedValue(new File(['x'],'x.txt'));
    vi.mocked(uploadStandardLibraryMedia).mockResolvedValue({kind:'selected',source_handle:'C:/private/key',
      declared_size:'1',display_name:'x.txt',media_type:'text/plain'});
    expect(await picker().pickAttachment()).toEqual({kind:'unavailable'});
  });
});
