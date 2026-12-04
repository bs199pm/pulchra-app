import {afterEach, describe, expect, it, vi} from 'vitest';
import {prepareProfileImage} from './profile-image';

describe('Profile SVG upload preparation', () => {
  afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

  function image(width: number, height: number) {
    vi.stubGlobal('Image', class {
      naturalWidth = width;
      naturalHeight = height;
      onload?: () => void;
      set src(_value: string) { queueMicrotask(() => this.onload?.()); }
    });
    const create = vi.spyOn(URL, 'createObjectURL').mockReturnValue('blob:svg-input');
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => undefined);
    return {create, revoke};
  }

  it('keeps ordinary media bytes unchanged', async () => {
    const file = new File(['original'], 'photo.png', {type: 'image/png'});
    expect(await prepareProfileImage(file)).toBe(file);
  });

  it('bounds dimensions before allocating a canvas and releases the image URL on rejection', async () => {
    const {revoke} = image(100_000, 100_000);
    const canvas = vi.spyOn(HTMLCanvasElement.prototype, 'getContext');
    await expect(prepareProfileImage(new File(['svg'], 'huge.svg', {type: 'image/svg+xml'}))).rejects.toThrow('dimensions');
    expect(canvas).not.toHaveBeenCalled();
    expect(revoke).toHaveBeenCalledWith('blob:svg-input');
  });

  it('rasterizes bounded SVG into PNG bytes with the correct MIME type', async () => {
    const {revoke} = image(4000, 2000);
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({drawImage} as unknown as CanvasRenderingContext2D);
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(callback => callback(new Blob(['png'], {type: 'image/png'})));
    const result = await prepareProfileImage(new File(['svg'], 'shape.svg', {type: 'image/svg+xml'}));
    expect(result.type).toBe('image/png');
    expect(result.name).toBe('shape.png');
    expect(drawImage).toHaveBeenCalledWith(expect.anything(), 0, 0, 2560, 1280);
    expect(revoke).toHaveBeenCalledWith('blob:svg-input');
  });
});
