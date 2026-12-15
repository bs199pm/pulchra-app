import {describe, expect, it} from 'vitest';
import {IMAGE_INPUT_ACCEPT, imageInputType, needsImagePreparation, prepareImageInput} from './image-input';

describe('shared image upload formats', () => {
  it.each(['Camera.TIF','scan.tiff'])('offers and recognizes %s when Windows supplies no image type', name => {
    const source = new File(['test'], name, {type: 'application/octet-stream'});
    expect(IMAGE_INPUT_ACCEPT.split(',')).toContain('.' + name.split('.').at(-1)!.toLowerCase());
    expect(imageInputType(name, source.type)).toBe('image/tiff');
    expect(needsImagePreparation(source)).toBe(true);
  });

  it.each([['motion.gif','image/gif'], ['motion.apng','image/apng']])('retains the full %s source for frame-aware encoding', async (name,type) => {
    const file = new File(['test'], name, {type});
    expect(await prepareImageInput(file)).toBe(file);
    expect((await prepareImageInput(new File([file], name))).type).toBe(type);
  });
});
